// =============================================
//      HackHub AI — Execution Service
// =============================================
// Coordinates isolated code execution jobs initiated by judges.
// Manages:
//   - Judge authorization & submission validation
//   - Execution job persistence and state machine
//   - Worker dispatch & concurrency control
//   - Live log ingestion and progress tracking
//   - Python AI Evaluation Engine integration
//   - Cancellation and retry lifecycle
// =============================================

const crypto = require("crypto");
const zlib = require("zlib");
const mongoose = require("mongoose");
const ExecutionJob = require("../models/ExecutionJob");
const Submission = require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const JudgeAssignment = require("../models/JudgeAssignment");
const Team = require("../models/Team");
const User = require("../models/User");
const jwt = require("jsonwebtoken");
require("../models/ProblemStatement");
const githubOAuthService = require("./githubOAuthService");
const { hasMentorOrCOIConflict } = require("./roundRoleService");
const pythonAiClient = require("./pythonAiClient");
const githubService = require("./githubService");
const projectClassifierService = require("./projectClassifierService");
const workerRegistry = require("./workerRegistryService");
const executionScheduler = require("./executionSchedulerService");
const { isHardenedEnv } = require("../config/env");
const { normalizeServiceUrl } = require("../utils/serviceUrl");
const { getFrontendUrl, CANONICAL_PRODUCTION_FRONTEND } = require("../utils/frontendUrl");

const TERMINAL_STATUSES = [
  "COMPLETED",
  "PARTIAL_SUCCESS",
  "FAILED",
  "TIMED_OUT",
  "CANCELLED",
  "UNSUPPORTED",
];

const ACTIVE_STATUSES = [
  "QUEUED",
  "PREPARING",
  "CLONING_SOURCE",
  "VALIDATING_SOURCE",
  "DETECTING_RUNTIME",
  "INSTALLING_DEPENDENCIES",
  "BUILDING",
  "RUNNING_TESTS",
  "STARTING_APPLICATION",
  "CAPTURING_EVIDENCE",
  "ANALYZING_RESULTS",
];

const WORKER_STATUS_NORMALIZATION = {
  ENVIRONMENT_UNAVAILABLE: { status: "UNSUPPORTED", errorCode: "ENVIRONMENT_UNAVAILABLE" },
  SANDBOX_INITIALIZATION_FAILED: { status: "FAILED", errorCode: "SANDBOX_INITIALIZATION_FAILED" },
  SECURITY_BLOCKED: { status: "FAILED", errorCode: "SECURITY_BLOCKED" },
};

const activeWorkerSyncs = new Map();

function normalizeWorkerReport(rawReport) {
  if (!rawReport || typeof rawReport !== "object") return rawReport;
  const rawStatus = String(rawReport.status || "").trim();
  const mapped = WORKER_STATUS_NORMALIZATION[rawStatus];
  if (!mapped) return rawReport;
  return {
    ...rawReport,
    status: mapped.status,
    errorCode: rawReport.errorCode || mapped.errorCode,
  };
}

/**
 * Verifies that the user is an authorized judge or organizer for this hackathon and team.
 */
async function verifyJudgeExecutionAccess(hackathonId, teamId, userId, userRole, roundId = null) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // Organizers and admins always have execution access
  if (userRole === "organizer" || userRole === "admin") {
    if (userRole === "organizer" && hackathon.organizer.toString() !== userId.toString()) {
      const err = new Error("Not authorized. You are not the organizer of this hackathon.");
      err.statusCode = 403;
      throw err;
    }
    return { hackathon, authorizedRole: userRole };
  }

  if (teamId) {
    const coi = await hasMentorOrCOIConflict(hackathonId, userId, teamId);
    if (coi) {
      const err = new Error("Forbidden: conflict of interest (assigned mentor cannot evaluate this team's execution).");
      err.statusCode = 403;
      throw err;
    }
  }

  // Verify round/team scoped evaluator assignment first
  const activeAssignmentQuery = {
    hackathon: hackathonId,
    judge: userId,
    assignmentStatus: { $ne: "reassigned" },
    roleMode: { $in: ["judge", "jury", "evaluator"] },
    ...(roundId ? { round: roundId } : {}),
    ...(teamId ? { team: teamId } : {}),
  };
  const specificAssignment = await JudgeAssignment.findOne(activeAssignmentQuery);

  if (!specificAssignment) {
    // Check if this round has explicit evaluator assignments; if so, require explicit assignment
    const roundHasExplicitAssignments = roundId
      ? await JudgeAssignment.exists({
          hackathon: hackathonId,
          round: roundId,
          assignmentStatus: { $ne: "reassigned" },
          roleMode: { $in: ["judge", "jury", "evaluator"] },
        })
      : false;

    if (roundHasExplicitAssignments) {
      const err = new Error("Not authorized. You are not assigned as an evaluator for this team/round.");
      err.statusCode = 403;
      throw err;
    }

    const isAssigned = (hackathon.assignedJudges || []).some(
      (jId) => jId.toString() === userId.toString()
    );
    if (!isAssigned) {
      const err = new Error("Not authorized. You are not an assigned judge for this hackathon.");
      err.statusCode = 403;
      throw err;
    }

    // Block mentor-only users from triggering/reading execution jobs unless assigned as evaluator
    const hasMentorAssign = await JudgeAssignment.exists({
      hackathon: hackathonId,
      judge: userId,
      assignmentStatus: { $ne: "reassigned" },
      roleMode: "mentor",
    });
    const hasAnyEvalAssign = await JudgeAssignment.exists({
      hackathon: hackathonId,
      judge: userId,
      assignmentStatus: { $ne: "reassigned" },
      roleMode: { $in: ["judge", "jury", "evaluator"] },
    });
    if (hasMentorAssign && !hasAnyEvalAssign) {
      const err = new Error("Not authorized. Mentor-only users cannot trigger or manage execution jobs.");
      err.statusCode = 403;
      throw err;
    }
  }

  return { hackathon, authorizedRole: "judge" };
}

/**
 * Verifies that a student user is an active leader or member of the submission's team
 * in the matching hackathon (and not disqualified/eliminated). Prevents cross-student access.
 */
async function verifyStudentExecutionAccess(hackathonId, teamId, userId) {
  if (!teamId || !userId) {
    const err = new Error("Forbidden: team membership required for student execution access.");
    err.statusCode = 403;
    throw err;
  }
  const team = typeof Team?.findById === "function"
    ? await Team.findById(teamId).select("_id hackathon leader members disqualified eliminationStatus").lean().catch(() => null)
    : null;
  if (!team || (team.hackathon && String(team.hackathon) !== String(hackathonId))) {
    const err = new Error("Forbidden: execution access is restricted to verified members of the submitting team.");
    err.statusCode = 403;
    throw err;
  }
  if (team.disqualified || team.eliminationStatus === "eliminated") {
    const err = new Error("Forbidden: team is not eligible for Round 2 execution.");
    err.statusCode = 403;
    throw err;
  }
  const uid = String(userId);
  const isLeader = String(team.leader?._id || team.leader || "") === uid;
  const isActiveMember = (team.members || []).some((m) => {
    const mid = String(m?.user?._id || m?.user || m || "");
    const status = String(m?.status || "active").toLowerCase();
    return mid === uid && status === "active";
  });
  if (!isLeader && !isActiveMember) {
    const err = new Error("Forbidden: only members of this team can view or run its live preview.");
    err.statusCode = 403;
    throw err;
  }
  return { team, authorizedRole: "student" };
}

const MAX_WORKER_URL_LENGTH = 512;

function isPrivateOrMetadataIp(hostname) {
  const clean = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!clean) return true;
  if (clean === "0.0.0.0" || clean === "::" || clean === "localhost" || clean === "::1") return true;
  if (/^127\./.test(clean)) return true;
  if (/^169\.254\./.test(clean)) return true;
  if (/^10\./.test(clean)) return true;
  if (/^192\.168\./.test(clean)) return true;
  const m172 = clean.match(/^172\.(\d{1,3})\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(clean)) return true;
  if (/^fe80:/i.test(clean) || /^f[cd][0-9a-f]{2}:/i.test(clean)) return true;
  if (clean.startsWith("::ffff:")) {
    return isPrivateOrMetadataIp(clean.slice(7));
  }
  return false;
}

/**
 * Validates and normalizes an internal worker URL before issuing outbound requests.
 * Always rejects embedded credentials, non-HTTP(S) schemes, and metadata IPs.
 * In hardened environments, requires HTTPS and rejects private/loopback/internal hosts.
 */
function validateAssignedWorkerUrl(rawUrl) {
  const normalized = normalizeServiceUrl(rawUrl);
  if (!normalized || normalized.length > MAX_WORKER_URL_LENGTH) {
    return { valid: false, url: "", reason: "Worker URL is missing or exceeds allowed length." };
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, url: "", reason: "Unsupported worker URL protocol." };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, url: "", reason: "Worker URL must not contain embedded credentials." };
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) {
      return { valid: false, url: "", reason: "Worker URL hostname is empty." };
    }
    if (/^169\.254\./.test(host) || host === "0.0.0.0" || host === "::" || /^fe80:/i.test(host)) {
      return { valid: false, url: "", reason: "Worker URL targets forbidden metadata or unspecified address." };
    }
    if (isHardenedEnv()) {
      if (parsed.protocol !== "https:") {
        return { valid: false, url: "", reason: "Production worker URL must use https://." };
      }
      if (
        isPrivateOrMetadataIp(host) ||
        host.endsWith(".local") ||
        host.endsWith(".internal") ||
        !host.includes(".")
      ) {
        return { valid: false, url: "", reason: "Production worker URL cannot target private or loopback host." };
      }
    }
    return { valid: true, url: normalized, reason: "" };
  } catch (_) {
    return { valid: false, url: "", reason: "Worker URL is malformed." };
  }
}

/**
 * Resolves the exact worker URL assigned to an ExecutionJob using selectedWorkerId
 * and the live worker registry (with persisted selectedWorkerUrl backup).
 * Never silently reroutes an explicitly assigned job to a different worker.
 */
function resolveAssignedWorkerForJob(job, { allowEnvFallback = true } = {}) {
  const assignedWorkerId = String(job?.selectedWorkerId || "").trim();
  const persistedUrl = String(job?.selectedWorkerUrl || "").trim();

  if (assignedWorkerId && assignedWorkerId !== "env_default_worker") {
    const regRecord =
      typeof workerRegistry._getInternalWorkerRecord === "function"
        ? workerRegistry._getInternalWorkerRecord(assignedWorkerId)
        : null;
    if (regRecord && regRecord.internalUrl) {
      const check = validateAssignedWorkerUrl(regRecord.internalUrl);
      if (check.valid) {
        return {
          ok: true,
          workerId: assignedWorkerId,
          workerUrl: check.url,
          source: "registry",
        };
      }
      return {
        ok: false,
        workerId: assignedWorkerId,
        workerUrl: "",
        errorCode: "WORKER_UNAVAILABLE",
        reason: `Assigned execution worker '${assignedWorkerId}' has an invalid URL: ${check.reason}`,
      };
    }

    if (persistedUrl) {
      const persistedCheck = validateAssignedWorkerUrl(persistedUrl);
      if (persistedCheck.valid) {
        return {
          ok: true,
          workerId: assignedWorkerId,
          workerUrl: persistedCheck.url,
          source: "persisted",
        };
      }
      return {
        ok: false,
        workerId: assignedWorkerId,
        workerUrl: "",
        errorCode: "WORKER_UNAVAILABLE",
        reason: `Persisted URL for assigned worker '${assignedWorkerId}' failed security validation.`,
      };
    }

    return {
      ok: false,
      workerId: assignedWorkerId,
      workerUrl: "",
      errorCode: "WORKER_UNAVAILABLE",
      reason: `Assigned execution worker '${assignedWorkerId}' is no longer registered or reachable.`,
    };
  }

  if (persistedUrl) {
    const persistedCheck = validateAssignedWorkerUrl(persistedUrl);
    if (persistedCheck.valid) {
      return {
        ok: true,
        workerId: assignedWorkerId || "env_default_worker",
        workerUrl: persistedCheck.url,
        source: "persisted",
      };
    }
    return {
      ok: false,
      workerId: assignedWorkerId,
      workerUrl: "",
      errorCode: "WORKER_UNAVAILABLE",
      reason: "Stored execution worker URL failed security validation.",
    };
  }

  if (allowEnvFallback) {
    const envRaw = String(process.env.EXECUTION_WORKER_URL || "").trim();
    if (!envRaw) {
      return {
        ok: false,
        workerId: "",
        workerUrl: "",
        errorCode: "ENVIRONMENT_UNAVAILABLE",
        reason: "Execution worker URL is not configured.",
      };
    }
    const envCheck = validateAssignedWorkerUrl(envRaw);
    if (!envCheck.valid) {
      return {
        ok: false,
        workerId: "",
        workerUrl: "",
        errorCode: "WORKER_UNAVAILABLE",
        reason: `Configured EXECUTION_WORKER_URL failed validation: ${envCheck.reason}`,
      };
    }
    return {
      ok: true,
      workerId: assignedWorkerId || "env_default_worker",
      workerUrl: envCheck.url,
      source: "env_fallback",
    };
  }

  return {
    ok: false,
    workerId: assignedWorkerId,
    workerUrl: "",
    errorCode: "WORKER_UNAVAILABLE",
    reason: "No execution worker URL available for job.",
  };
}

function stripUnpublishedAiFromExecution(jobDoc) {
  if (!jobDoc || typeof jobDoc !== "object") return jobDoc;
  const plain = typeof jobDoc.toObject === "function" ? jobDoc.toObject() : { ...jobDoc };
  delete plain.aiAnalysis;
  delete plain.selectedWorkerId;
  delete plain.selectedWorkerUrl;
  if (plain.structuredError && typeof plain.structuredError === "object") {
    plain.structuredError = { ...plain.structuredError };
    delete plain.structuredError.internalContext;
  }
  if (Array.isArray(plain.executionEvents)) {
    plain.executionEvents = plain.executionEvents.map((e) => {
      if (!e || typeof e !== "object") return e;
      const copy = { ...e };
      delete copy.workerId;
      return copy;
    });
  }
  return plain;
}

async function reapStaleExecutionJobs(submissionId, roundNumber = null) {
  if (typeof ExecutionJob.updateMany !== "function") return;
  const cutoff = new Date(Date.now() - 10 * 60 * 1000);
  const staleFilter = {
    submission: submissionId,
    ...(roundNumber != null ? { roundNumber } : {}),
    status: { $in: ACTIVE_STATUSES },
    updatedAt: { $lt: cutoff },
  };
  try {
    let staleJobIds = [];
    const canFindStale =
      typeof ExecutionJob.find === "function" &&
      (ExecutionJob.find !== mongoose.Model.find || mongoose.connection?.readyState === 1);
    if (canFindStale) {
      try {
        const q = ExecutionJob.find(staleFilter);
        const docs = typeof q?.select === "function"
          ? await q.select("jobId").lean()
          : await q;
        if (Array.isArray(docs)) {
          staleJobIds = docs.map((d) => String(d?.jobId || "").trim()).filter(Boolean);
        }
      } catch (_) {}
    }

    await ExecutionJob.updateMany(
      staleFilter,
      {
        $set: {
          status: "TIMED_OUT",
          progressStage: "TIMED_OUT",
          errorCode: "EXECUTION_TIMEOUT",
          failureReason: "Execution timed out waiting for worker response.",
          completedAt: new Date(),
        },
      }
    );

    for (const jid of staleJobIds) {
      workerRegistry.releaseWorkerReservation(jid);
    }
  } catch (_) {}
}

const INTERNAL_EXECUTION_SYMBOL = Symbol("hackhub.internalExecution");

function isExactGithubRepoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return false;
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.length >= 2;
  } catch {
    return false;
  }
}

function normalizeGithubComparable(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl.trim());
    const parts = parsed.pathname.replace(/\.git$/i, "").split("/").filter(Boolean);
    if (parts.length < 2) return "";
    return `${parsed.hostname.toLowerCase().replace(/^www\./, "")}/${parts[0].toLowerCase()}/${parts[1].toLowerCase()}`;
  } catch {
    return "";
  }
}

function assertIdempotencyOwnership(existingJob, { submissionId, hackathonId, teamId, roundNumber }) {
  const sameSubmission = String(existingJob.submission?._id || existingJob.submission || "") === String(submissionId);
  const sameHackathon = String(existingJob.hackathon?._id || existingJob.hackathon || "") === String(hackathonId);
  const sameTeam = String(existingJob.team?._id || existingJob.team || "") === String(teamId);
  const sameRound = Number(existingJob.roundNumber) === Number(roundNumber);
  if (!sameSubmission || !sameHackathon || !sameTeam || !sameRound) {
    const err = new Error("Conflict: idempotencyKey is already bound to a different submission, team, hackathon, or round.");
    err.statusCode = 409;
    err.errorCode = "IDEMPOTENCY_KEY_MISMATCH";
    throw err;
  }
}

/**
 * Initiates an isolated code execution job for a submission.
 * Public callers are strictly allowlisted and NEVER permitted to override
 * sourceUrl, branch, commitSha, files, triggerSource, evaluationBatchId,
 * waitForCompletion, callbackUrl, or ephemeralAuthToken.
 */
async function startExecution(submissionId, requestingUser, options = {}, internalMarker = null) {
  const isTrustedInternal = internalMarker === INTERNAL_EXECUTION_SYMBOL;
  const userId = requestingUser._id;
  const userRole = requestingUser.role;

  if (!isTrustedInternal && options && typeof options === "object") {
    const forbiddenOverrides = [
      "sourceUrl",
      "branch",
      "commitSha",
      "files",
      "triggerSource",
      "evaluationBatchId",
      "ephemeralAuthToken",
      "callbackUrl",
      "waitForCompletion",
      "previousJobId",
      "interactive",
    ].filter((key) => options[key] !== undefined);
    if (forbiddenOverrides.length > 0) {
      const err = new Error(
        `Execution requests cannot override server-derived fields: ${forbiddenOverrides.join(", ")}.`
      );
      err.statusCode = 400;
      err.errorCode = "DISALLOWED_EXECUTION_FIELDS";
      throw err;
    }
  }

  const submission = await Submission.findById(submissionId).populate("team", "_id teamName teamNumber leader members hackathon");
  if (!submission) {
    const err = new Error("Submission not found");
    err.statusCode = 404;
    throw err;
  }

  const hackathonId = submission.hackathon;
  const teamId = submission.team._id || submission.team;
  if (submission.team?.hackathon && String(submission.team.hackathon) !== String(hackathonId)) {
    const err = new Error("Forbidden: submission team does not belong to the submission hackathon.");
    err.statusCode = 403;
    throw err;
  }

  if (userRole === "student") {
    await verifyStudentExecutionAccess(hackathonId, teamId, userId);
  } else {
    await verifyJudgeExecutionAccess(hackathonId, teamId, userId, userRole);
  }

  const roundNumber = Number(options.roundNumber || submission.roundNumber || 2);
  if (roundNumber === 1) {
    const err = new Error(
      "Round 1 (Idea Submission) is evaluated solely by the AI pipeline. Containerized repository execution is only available for Round 2+."
    );
    err.statusCode = 400;
    throw err;
  }
  let reviewRound = await ReviewRound.findOne({
    hackathon: hackathonId,
    roundNumber,
  });

  if (!reviewRound) {
    reviewRound = await ReviewRound.findOne({ hackathon: hackathonId, status: "active" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  }

  if (userRole !== "student") {
    await verifyJudgeExecutionAccess(hackathonId, teamId, userId, userRole, reviewRound?._id || null);
  }
  await reapStaleExecutionJobs(submissionId, roundNumber);

  const cleanIdempotencyKey =
    typeof options.idempotencyKey === "string" && options.idempotencyKey.trim()
      ? options.idempotencyKey.trim().slice(0, 128)
      : "";

  // Check idempotency BEFORE concurrency 409 — strictly verify ownership match!
  if (cleanIdempotencyKey) {
    const existingByIdem = await ExecutionJob.findOne({ idempotencyKey: cleanIdempotencyKey });
    if (existingByIdem) {
      assertIdempotencyOwnership(existingByIdem, { submissionId, hackathonId, teamId, roundNumber });
      return existingByIdem;
    }
  }

  // Validate previousJobId ownership if supplied internally (e.g. retryExecution)
  let verifiedPreviousJobId = null;
  if (isTrustedInternal && options.previousJobId) {
    const prevJob = await ExecutionJob.findById(options.previousJobId).select("_id submission hackathon team roundNumber").lean();
    if (
      !prevJob ||
      String(prevJob.submission) !== String(submissionId) ||
      String(prevJob.hackathon) !== String(hackathonId) ||
      String(prevJob.team) !== String(teamId) ||
      Number(prevJob.roundNumber) !== roundNumber
    ) {
      const err = new Error("Forbidden: previousJobId does not belong to this submission/round.");
      err.statusCode = 403;
      throw err;
    }
    verifiedPreviousJobId = prevJob._id;
  }

  // Concurrency check: Do not allow multiple concurrent executions for the same submission/round
  const existingRunning = await ExecutionJob.findOne({
    submission: submissionId,
    roundNumber,
    status: { $in: ACTIVE_STATUSES },
  });

  if (existingRunning) {
    const err = new Error(`An execution job (${existingRunning.jobId}) is already running for this submission.`);
    err.statusCode = 409;
    throw err;
  }

  // Extract round-specific GitHub source delivery information STRICTLY from persisted submission
  const roundSub = (submission.roundSubmissions || []).find((r) => Number(r.roundNumber) === roundNumber);
  const persistedSourceUrl = String(
    roundSub?.githubLink ||
      (roundNumber === 1 || !submission.roundSubmissions?.length ? submission.githubLink : "") ||
      ""
  ).trim();
  const persistedBranch = String(roundSub?.branch || "").trim();
  const persistedCommitSha = String(roundSub?.commitSha || "").trim();

  let sourceUrl = persistedSourceUrl;
  let sourceBranch = persistedBranch;
  let targetCommitSha = persistedCommitSha;

  if (isTrustedInternal && options.sourceUrl) {
    const candidateNorm = normalizeGithubComparable(options.sourceUrl);
    const persistedNorm = normalizeGithubComparable(persistedSourceUrl);
    if (!persistedNorm || candidateNorm !== persistedNorm) {
      const err = new Error("Refusing to execute repository URL that does not match the persisted submission.");
      err.statusCode = 400;
      err.errorCode = "SOURCE_URL_MISMATCH";
      throw err;
    }
    sourceUrl = persistedSourceUrl;
  }
  if (isTrustedInternal && options.branch && !sourceBranch) {
    sourceBranch = String(options.branch).trim();
  }
  if (isTrustedInternal && options.commitSha && !targetCommitSha) {
    targetCommitSha = String(options.commitSha).trim();
  }

  const internalFiles = isTrustedInternal && Array.isArray(options.files) ? options.files : [];
  const sourceType = "github";

  if (!sourceUrl && internalFiles.length === 0) {
    const err = new Error("This submission does not contain a GitHub repository URL or downloadable source files to execute.");
    err.statusCode = 400;
    throw err;
  }

  if (sourceUrl && !isExactGithubRepoUrl(sourceUrl)) {
    const err = new Error("Only HTTPS github.com repository URLs are permitted for execution.");
    err.statusCode = 400;
    err.errorCode = "INVALID_GITHUB_URL";
    throw err;
  }

  // Revalidate verified repository ownership before execution when team/repo ownership provenance is recorded
  if (sourceUrl && !internalFiles.length) {
    if (roundSub?.repoVerified === true && roundSub?.ownershipVerified === false) {
      const err = new Error(
        "Execution blocked: submitted GitHub repository failed team ownership verification."
      );
      err.statusCode = 403;
      err.errorCode = "REPO_OWNERSHIP_REVOKED";
      throw err;
    }
    const storedOwnerId = String(roundSub?.repoOwnerId || "").trim();
    if (storedOwnerId && /^\d+$/.test(storedOwnerId) && typeof Team?.findById === "function") {
      const latestTeam = await Team.findById(teamId)
        .populate("leader members", "githubId githubUserId githubVerified")
        .lean()
        .catch(() => null);
      if (latestTeam) {
        const currentVerifiedIds = new Set();
        const collectId = (u) => {
          if (!u || typeof u !== "object") return;
          const nid = String(u.githubId || u.githubUserId || "").trim();
          if (u.githubVerified !== false && /^\d+$/.test(nid)) currentVerifiedIds.add(nid);
        };
        collectId(latestTeam.leader);
        for (const m of latestTeam.members || []) collectId(m?.user || m);
        if (roundSub?.repoOwnerType === "Organization") {
          if (currentVerifiedIds.size === 0) {
            const err = new Error(
              "Execution blocked: team no longer has a verified GitHub member associated with this repository."
            );
            err.statusCode = 403;
            err.errorCode = "REPO_OWNERSHIP_REVOKED";
            throw err;
          }
        } else if (!currentVerifiedIds.has(storedOwnerId)) {
          const err = new Error(
            `Execution blocked: repository owner (GitHub ID #${storedOwnerId}) is no longer an active verified member of this team.`
          );
          err.statusCode = 403;
          err.errorCode = "REPO_OWNERSHIP_REVOKED";
          throw err;
        }
      }
    }
  }

  const prevAttemptsCount = await ExecutionJob.countDocuments({ submission: submissionId, roundNumber });
  const jobId = `exec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const isInteractiveRun = !isTrustedInternal || Boolean(options.interactive);
  const triggerSource = isTrustedInternal && options.triggerSource
    ? options.triggerSource
    : userRole === "student"
      ? (options.previousJobId ? "student_retry" : "student")
      : (isInteractiveRun
          ? (options.previousJobId && userRole === "organizer" ? "organizer_retry" : "judge")
          : (userRole === "organizer" ? "organizer_batch" : "judge"));
  const evaluationBatchId = isTrustedInternal && options.evaluationBatchId ? options.evaluationBatchId : null;

  let executionJob;
  try {
    executionJob = await ExecutionJob.create({
      jobId,
      hackathon: hackathonId,
      round: reviewRound ? reviewRound._id : submission.round,
      roundNumber,
      submission: submissionId,
      team: teamId,
      judge: userRole === "judge" ? userId : null,
      triggerSource,
      evaluationBatch: evaluationBatchId,
      ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
      sourceType,
      sourceUrl,
      sourceBranch,
      targetCommitSha,
      sourceRevision: targetCommitSha || "",
      repoOwnerId: String(roundSub?.repoOwnerId || ""),
      status: "QUEUED",
      progressStage: "QUEUED",
      progressPercent: 5,
      attemptNumber: prevAttemptsCount + 1,
      previousJob: verifiedPreviousJobId,
      startedAt: new Date(),
      logs: [
        {
          timestamp: new Date(),
          stage: "QUEUED",
          level: "info",
          message: `Execution job ${jobId} queued by ${requestingUser.name || userRole} for Team #${submission.team.teamNumber || ""}.`,
        },
      ],
    });
  } catch (createErr) {
    if (createErr?.code === 11000 && cleanIdempotencyKey) {
      const raceWinner = await ExecutionJob.findOne({ idempotencyKey: cleanIdempotencyKey });
      if (raceWinner) {
        assertIdempotencyOwnership(raceWinner, { submissionId, hackathonId, teamId, roundNumber });
        return raceWinner;
      }
    }
    throw createErr;
  }

  // Only resolve & attach the authorized submission team's GitHub OAuth token when URL is verified exact github.com matching persisted submission
  let ephemeralAuthToken = "";
  if (sourceUrl && isExactGithubRepoUrl(sourceUrl) && normalizeGithubComparable(sourceUrl) === normalizeGithubComparable(persistedSourceUrl)) {
    const teamDoc = await Team.findOne({ _id: teamId, hackathon: hackathonId })
      .select("leader members")
      .lean()
      .catch(() => null);
    if (teamDoc) {
      ephemeralAuthToken = await githubOAuthService.resolveTeamGithubToken({
        team: teamDoc,
      }).catch(() => "");
    }
  }

  const dispatchMeta = {
    projectTitle: roundSub?.title || submission.title,
    projectDescription: roundSub?.description || submission.description,
    techStack: roundSub?.techStack || submission.techStack || [],
    files: internalFiles,
    branch: sourceBranch,
    targetCommitSha,
    ephemeralAuthToken,
    keepPreviewAliveMs:
      isInteractiveRun || triggerSource === "judge"
        ? Math.min(300000, Math.max(0, Number(options.keepPreviewAliveMs ?? 180000)))
        : Math.min(300000, Math.max(0, Number(options.keepPreviewAliveMs || 0))),
  };

  if (isTrustedInternal && options.waitForCompletion) {
    await dispatchJobToWorker(executionJob, dispatchMeta, { waitForCompletion: true });
    const doneDoc = await ExecutionJob.findOne({ jobId });
    return userRole === "student" ? stripUnpublishedAiFromExecution(doneDoc) : doneDoc;
  }

  // Asynchronously dispatch job to remote isolated execution worker
  dispatchJobToWorker(executionJob, dispatchMeta).catch((err) => {
    console.error(`[ExecutionService] Failed to dispatch job ${jobId}:`, err.message);
  });

  return userRole === "student" ? stripUnpublishedAiFromExecution(executionJob) : executionJob;
}

async function startInternalExecution(submissionId, requestingUser, options = {}) {
  return startExecution(submissionId, requestingUser, options, INTERNAL_EXECUTION_SYMBOL);
}

const DEFAULT_EXECUTION_WAIT_TIMEOUT_MS = 330000;
const EXECUTION_WAIT_BUFFER_MS = 30000;
const KNOWN_PROFILE_EXECUTION_TIMEOUTS_MS = Object.freeze({
  small_web: 180000,
  standard_web: 180000,
  large_frontend: 240000,
  scientific_python: 240000,
  computer_vision: 240000,
  multi_service: 240000,
  java_build: 240000,
  systems_compiled: 240000,
  ml_heavyweight: 300000,
});

function validateWorkerExecutionTimeoutMs(reportedTimeoutMs, reportedProfile = "") {
  const profileName = String(reportedProfile || "").trim();
  const profileMaxMs = Object.prototype.hasOwnProperty.call(KNOWN_PROFILE_EXECUTION_TIMEOUTS_MS, profileName)
    ? KNOWN_PROFILE_EXECUTION_TIMEOUTS_MS[profileName]
    : null;
  const raw = Number(reportedTimeoutMs);
  if (!Number.isFinite(raw) || raw <= 0) {
    return profileMaxMs;
  }
  const ceilingMs = profileMaxMs || 300000;
  return Math.min(ceilingMs, Math.max(15000, Math.floor(raw)));
}

function resolveExecutionWaitTimeoutMs(envValue = process.env.EXECUTION_WAIT_TIMEOUT_MS) {
  const hasExplicit =
    envValue !== undefined && envValue !== null && String(envValue).trim() !== "";
  if (hasExplicit) {
    const rawEnv = Number(envValue);
    if (Number.isFinite(rawEnv) && rawEnv > 0) {
      return Math.min(600000, Math.max(50, Math.floor(rawEnv)));
    }
  }
  return DEFAULT_EXECUTION_WAIT_TIMEOUT_MS;
}

async function pollWorkerUntilComplete(
  workerUrl,
  workerSecret,
  jobId,
  timeoutMs = resolveExecutionWaitTimeoutMs(),
  { allowWorkerProfileAlignment = false, pollIntervalMs = 1500 } = {}
) {
  const startTime = Date.now();
  let effectiveTimeoutMs = Math.max(1, Number(timeoutMs) || DEFAULT_EXECUTION_WAIT_TIMEOUT_MS);
  let deadline = startTime + effectiveTimeoutMs;
  while (Date.now() < deadline) {
    // Wait for BOTH terminal execution status AND persisted advisory AI outcome
    const dbJob = await ExecutionJob.findOne({ jobId })
      .select("status completedAt aiAnalysis.status")
      .lean();
    if (
      dbJob &&
      TERMINAL_STATUSES.includes(dbJob.status) &&
      dbJob.completedAt &&
      ["completed", "failed", "skipped"].includes(dbJob.aiAnalysis?.status)
    ) {
      return;
    }

    // If webhook already marked terminal status and AI analysis is still in-flight, wait briefly before polling worker
    if (dbJob && TERMINAL_STATUSES.includes(dbJob.status) && dbJob.completedAt) {
      await new Promise((r) => setTimeout(r, Math.min(800, pollIntervalMs)));
      continue;
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(`${workerUrl}/status/${encodeURIComponent(jobId)}`, {
        headers: workerSecret ? { "X-Execution-Secret": workerSecret } : {},
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (res.ok) {
        const data = await res.json();
        const rawReport = data.report || data;
        if (allowWorkerProfileAlignment && rawReport && typeof rawReport === "object") {
          const reportedProfile =
            rawReport.resourcePlan?.profile || rawReport.isolation?.limits?.resourceProfile || "";
          const reportedExecTimeoutMs =
            rawReport.resourcePlan?.limits?.executionTimeoutMs ||
            rawReport.isolation?.limits?.executionTimeoutMs ||
            null;
          const validatedWorkerTimeoutMs = validateWorkerExecutionTimeoutMs(
            reportedExecTimeoutMs,
            reportedProfile
          );
          if (validatedWorkerTimeoutMs !== null) {
            const alignedWaitMs = validatedWorkerTimeoutMs + EXECUTION_WAIT_BUFFER_MS;
            effectiveTimeoutMs = Math.min(DEFAULT_EXECUTION_WAIT_TIMEOUT_MS, alignedWaitMs);
            deadline = Math.min(deadline, startTime + effectiveTimeoutMs);
          }
        }
        const normalizedReport = normalizeWorkerReport(rawReport);
        const remoteStatus = normalizedReport?.status;
        if (remoteStatus && TERMINAL_STATUSES.includes(remoteStatus)) {
          const completedJob = await handleJobCompletion(jobId, normalizedReport);
          if (completedJob && completedJob.aiAnalysis && completedJob.aiAnalysis.status && completedJob.aiAnalysis.status !== "pending") {
            return;
          }
          // Webhook claim may still be finalizing AI analysis — re-check loop cleanly
          await new Promise((r) => setTimeout(r, Math.min(800, pollIntervalMs)));
          continue;
        }
      }
    } catch (pollErr) {
      console.warn(`[ExecutionService] Poll check for ${jobId} failed: ${pollErr.message}`);
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  // Timeout reached while waiting for remote worker
  workerRegistry.releaseWorkerReservation(jobId);
  await ExecutionJob.updateOne(
    { jobId, status: { $in: ACTIVE_STATUSES } },
    {
      $set: {
        status: "TIMED_OUT",
        progressStage: "TIMED_OUT",
        errorCode: "EXECUTION_TIMEOUT",
        failureReason: `Timed out after ${Math.round(effectiveTimeoutMs / 1000)}s waiting for isolated execution worker completion.`,
        completedAt: new Date(),
      },
      $push: {
        logs: {
          timestamp: new Date(),
          stage: "TIMED_OUT",
          level: "error",
          message: `Timed out after ${Math.round(effectiveTimeoutMs / 1000)}s waiting for worker completion.`,
        },
      },
    }
  );
}

async function resolvePreDispatchProjectProfile(job, metadata = {}) {
  if (metadata.projectProfile && typeof metadata.projectProfile === "object") {
    return { ok: true, projectProfile: metadata.projectProfile };
  }
  if (job.projectProfile && typeof job.projectProfile === "object") {
    return { ok: true, projectProfile: job.projectProfile };
  }

  if (Array.isArray(metadata.files) && metadata.files.length > 0) {
    const profile = projectClassifierService.classifyProjectFromInlineFiles(metadata.files);
    if (profile.rejectedPaths?.length > 0 && profile.classificationStatus === "no_manifests" && profile.dependencies.length === 0) {
      return {
        ok: false,
        fatal: true,
        errorCode: "SECURITY_BLOCKED",
        retryable: false,
        failureReason: `Rejected unsafe or symlink manifest path(s): ${profile.rejectedPaths.slice(0, 5).join(", ")}.`,
      };
    }
    if (profile.malformedManifests?.length > 0) {
      return {
        ok: false,
        fatal: true,
        errorCode: "MANIFEST_INVALID",
        retryable: false,
        failureReason: `Malformed project manifest(s) detected during pre-dispatch inspection: ${profile.malformedManifests.join(", ")}.`,
      };
    }
    return { ok: true, projectProfile: profile };
  }

  if (job.sourceType === "github" && job.sourceUrl) {
    const inspectRes = await githubService.inspectRepositoryManifests(job.sourceUrl, {
      branch: metadata.branch || job.sourceBranch || "",
      commitSha: metadata.targetCommitSha || job.targetCommitSha || "",
      authToken: metadata.ephemeralAuthToken || "",
      timeoutMs: Number(process.env.PRE_DISPATCH_CLASSIFICATION_TIMEOUT_MS) || 6000,
    });

    if (inspectRes?.securityViolation && (!Array.isArray(inspectRes.files) || inspectRes.files.length === 0)) {
      return {
        ok: false,
        fatal: true,
        errorCode: "SECURITY_BLOCKED",
        retryable: false,
        failureReason: inspectRes.error || "Pre-dispatch manifest inspection blocked unsafe path or symlink.",
      };
    }

    if (inspectRes?.ok) {
      const profile = projectClassifierService.classifyProjectFromInlineFiles(inspectRes.files || []);
      if (profile.malformedManifests?.length > 0) {
        return {
          ok: false,
          fatal: true,
          errorCode: "MANIFEST_INVALID",
          retryable: false,
          failureReason: `Malformed project manifest(s) detected during pre-dispatch inspection: ${profile.malformedManifests.join(", ")}.`,
        };
      }
      return { ok: true, projectProfile: profile };
    }

    const registeredWorkers = workerRegistry.listWorkers({ includeStale: true });
    const hasMultiPoolCluster =
      registeredWorkers.length > 0 ||
      process.env.PRE_DISPATCH_CLASSIFICATION_FAIL_CLOSED === "true";

    if (hasMultiPoolCluster) {
      const code = inspectRes?.timedOut ? "QUEUE_TIMEOUT" : (inspectRes?.errorCode || "REPOSITORY_ACCESS_FAILED");
      return {
        ok: false,
        fatal: true,
        errorCode: code,
        retryable: true,
        failureReason: `Pre-dispatch repository classification failed (${inspectRes?.error || "GitHub manifest inspection unavailable"}); refusing to silently route an unclassified repository to the standard worker pool.`,
      };
    }

    // Explicit fallback ONLY when no pool cluster is registered (single env worker mode),
    // where worker Stage A enforces on-disk classification and GPU/resource gates before any install.
    return {
      ok: true,
      projectProfile: {
        projectType: "unclassified_fallback",
        classificationStatus: inspectRes?.timedOut ? "timeout_fallback_single_worker" : "fallback_single_worker",
        classificationFallback: true,
        classificationFailureReason: inspectRes?.error || "GitHub manifest inspection unavailable.",
        recommendedWorkerPool: "standard",
        allowStandardFallback: true,
        requiresGPU: false,
        systemLibraries: [],
        estimatedResources: { profile: "standard_web", memoryMb: 1024, workspaceMb: 250, scratchMb: 250 },
      },
    };
  }

  return { ok: true, projectProfile: null };
}

/**
 * Dispatches the job ONLY to the remote isolated execution worker.
 * FAIL-CLOSED: Never executes untrusted repository code in-process inside the backend server.
 */
async function dispatchJobToWorker(job, metadata = {}, dispatchOpts = {}) {
  const envWorkerUrl = normalizeServiceUrl(process.env.EXECUTION_WORKER_URL || "");
  const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();
  const backendPort = process.env.PORT || 5000;
  const backendCallbackUrl = normalizeServiceUrl(
    process.env.BACKEND_INTERNAL_URL || "",
    isHardenedEnv() ? "" : `http://127.0.0.1:${backendPort}/api/internal/executions`
  );

  // Pre-dispatch static manifest classification BEFORE worker selection
  const classificationRes = await resolvePreDispatchProjectProfile(job, metadata);
  if (!classificationRes.ok) {
    const errCode = classificationRes.errorCode || "REPOSITORY_ACCESS_FAILED";
    const termStatus = errCode === "TIMED_OUT" ? "TIMED_OUT" : "FAILED";
    await ExecutionJob.updateOne(
      { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: termStatus,
          progressStage: termStatus,
          errorCode: errCode,
          retryable: Boolean(classificationRes.retryable),
          failureReason: classificationRes.failureReason,
          structuredError: {
            code: errCode,
            diagnosticCode: errCode,
            retryable: Boolean(classificationRes.retryable),
            likelyCause: classificationRes.failureReason,
            recommendedNextAction:
              errCode === "MANIFEST_INVALID" || errCode === "SECURITY_BLOCKED"
                ? "Fix malformed or unsafe repository manifest files and resubmit."
                : "Verify GitHub repository accessibility and retry execution.",
          },
          completedAt: new Date(),
          "evidence.limitations": [classificationRes.failureReason],
        },
        $push: {
          logs: {
            timestamp: new Date(),
            stage: termStatus,
            level: "error",
            message: classificationRes.failureReason,
          },
        },
      }
    );
    return;
  }

  const resolvedProfile = classificationRes.projectProfile || null;
  if (resolvedProfile && !job.projectProfile) {
    job.projectProfile = resolvedProfile;
  }

  // Schedule against capability-aware worker pools using resolved projectProfile
  const scheduleResult = executionScheduler.selectAndReserveWorker({
    jobId: job.jobId,
    projectProfile: resolvedProfile,
    allowUnregisteredEnvWorker: envWorkerUrl
      ? {
          internalUrl: envWorkerUrl,
          workerId: "env_default_worker",
          poolType: String(process.env.WORKER_POOL_TYPE || "standard").toLowerCase(),
          systemLibraries: String(process.env.WORKER_VERIFIED_SYSTEM_LIBRARIES || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          gpu: { available: process.env.ENABLE_GPU_WORKER === "true" },
        }
      : null,
  });

  if (!scheduleResult.scheduled) {
    const isUnavail =
      !envWorkerUrl &&
      workerRegistry.listWorkers({ includeStale: true }).length === 0;
    const msg = isUnavail
      ? "ENVIRONMENT_UNAVAILABLE: EXECUTION_WORKER_URL is not configured. Untrusted repository execution is disabled in-process for security."
      : scheduleResult.failureReason;
    const errCode = isUnavail ? "ENVIRONMENT_UNAVAILABLE" : (scheduleResult.errorCode || "WORKER_UNAVAILABLE");
    const termStatus = ["INSUFFICIENT_RAM", "INSUFFICIENT_DISK", "RESOURCE_RESERVATION_FAILURE", "ISOLATION_FAILURE", "WORKER_HEARTBEAT_TIMEOUT"].includes(errCode)
      ? "FAILED"
      : "UNSUPPORTED";
    await ExecutionJob.updateOne(
      { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: termStatus,
          progressStage: termStatus,
          errorCode: errCode,
          retryable: Boolean(scheduleResult.retryable),
          ...(resolvedProfile ? { projectProfile: resolvedProfile } : {}),
          selectedWorkerPool: scheduleResult.routingDecision?.selectedPool || "",
          routingDecision: scheduleResult.routingDecision || null,
          failureReason: msg,
          structuredError: {
            code: errCode,
            diagnosticCode: errCode,
            retryable: Boolean(scheduleResult.retryable),
            likelyCause: msg,
            recommendedNextAction:
              errCode === "GPU_UNAVAILABLE"
                ? "Route this project to a GPU-enabled worker pool or remove CUDA-only dependencies."
                : errCode === "MISSING_WORKER_CAPABILITY"
                ? "Register or route to a scientific worker pool providing the required native libraries."
                : "Retry once a healthy compatible worker pool becomes available.",
          },
          completedAt: new Date(),
          "evidence.limitations": [msg],
        },
        $push: {
          logs: {
            timestamp: new Date(),
            stage: termStatus,
            level: "error",
            message: msg,
          },
        },
      }
    );
    return;
  }

  const rawSelectedWorkerUrl = scheduleResult.workerUrl || envWorkerUrl;
  const workerUrlCheck = validateAssignedWorkerUrl(rawSelectedWorkerUrl);
  const reservationHeld = Boolean(scheduleResult.usedRegistry);
  if (!workerUrlCheck.valid) {
    if (reservationHeld) workerRegistry.releaseWorkerReservation(job.jobId);
    const urlReason = `Assigned execution worker URL failed security validation: ${workerUrlCheck.reason}`;
    await ExecutionJob.updateOne(
      { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: "FAILED",
          progressStage: "FAILED",
          errorCode: "WORKER_UNAVAILABLE",
          retryable: false,
          selectedWorkerPool: scheduleResult.poolType || "",
          selectedWorkerId: scheduleResult.workerId || "",
          routingDecision: scheduleResult.routingDecision || null,
          failureReason: urlReason,
          completedAt: new Date(),
        },
        $push: {
          logs: {
            timestamp: new Date(),
            stage: "FAILED",
            level: "error",
            message: urlReason,
          },
        },
      }
    );
    return;
  }
  const workerUrl = workerUrlCheck.url;

  // Record assigned worker identity & URL on ExecutionJob BEFORE dispatching fetch so concurrent
  // cancelExecution or syncExecutionJobFromWorker always addresses the exact assigned worker.
  await ExecutionJob.updateOne(
    { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
    {
      $set: {
        selectedWorkerPool: scheduleResult.poolType || "standard",
        selectedWorkerId: scheduleResult.workerId || "",
        selectedWorkerUrl: workerUrl,
        ...(resolvedProfile ? { projectProfile: resolvedProfile } : {}),
        routingDecision: scheduleResult.routingDecision || null,
      },
    }
  ).catch(() => {});

  const payload = {
    jobId: job.jobId,
    hackathonId: job.hackathon.toString(),
    roundNumber: job.roundNumber,
    teamId: job.team.toString(),
    sourceType: job.sourceType,
    sourceUrl: job.sourceUrl,
    branch: metadata.branch || job.sourceBranch || "",
    targetCommitSha: metadata.targetCommitSha || job.targetCommitSha || "",
    ephemeralAuthToken: metadata.ephemeralAuthToken || "",
    files: metadata.files || [],
    keepPreviewAliveMs: Number(metadata.keepPreviewAliveMs || 0),
    projectProfile: resolvedProfile,
    routingDecision: scheduleResult.routingDecision || null,
    selectedWorkerPool: scheduleResult.poolType || "standard",
    callbackUrl: backendCallbackUrl,
  };

  try {
    let res = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      res = await fetch(`${workerUrl}/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(workerSecret ? { "X-Execution-Secret": workerSecret } : {}),
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (res.status !== 429 || attempt === 2) {
        break;
      }
      const retryAfterHdr = Number(res.headers?.get?.("retry-after") || 0);
      const waitMs = retryAfterHdr > 0 ? Math.min(retryAfterHdr * 1000, 5000) : 1000 * (attempt + 1);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    if (!res.ok) {
      if (reservationHeld) workerRegistry.releaseWorkerReservation(job.jobId);
      let errBody = {};
      try {
        errBody = await res.json();
      } catch (_) {}
      const isGatewayOrTunnelError = [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status);
      const isEnvUnavailable =
        res.status === 503 ||
        errBody.errorCode === "ENVIRONMENT_UNAVAILABLE" ||
        (isGatewayOrTunnelError && !errBody.errorCode);
      const reason =
        errBody.error ||
        errBody.message ||
        (res.status === 530
          ? "Execution worker tunnel returned HTTP 530 (Cloudflare Tunnel unreachable or EXECUTION_WORKER_URL stale after tunnel restart)."
          : isGatewayOrTunnelError
          ? `Execution worker gateway is unreachable (HTTP ${res.status}).`
          : `Execution worker rejected job with HTTP ${res.status}`);
      const terminalStatus = isEnvUnavailable ? "UNSUPPORTED" : "FAILED";
      await ExecutionJob.updateOne(
        { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
        {
          $set: {
            status: terminalStatus,
            progressStage: terminalStatus,
            ...(isEnvUnavailable
              ? { errorCode: "ENVIRONMENT_UNAVAILABLE" }
              : errBody.errorCode
              ? { errorCode: errBody.errorCode }
              : {}),
            failureReason: isEnvUnavailable ? `ENVIRONMENT_UNAVAILABLE: ${reason}` : reason,
            completedAt: new Date(),
            ...(errBody.isolation ? { isolation: errBody.isolation } : {}),
            "evidence.limitations": [reason],
          },
          $push: {
            logs: {
              timestamp: new Date(),
              stage: terminalStatus,
              level: "error",
              message: `Remote execution worker rejected job (HTTP ${res.status}): ${reason}`,
            },
          },
        }
      );
      return;
    }

    await ExecutionJob.updateOne(
      { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: "PREPARING",
          progressStage: "PREPARING",
          progressPercent: 10,
          selectedWorkerPool: scheduleResult.poolType || "standard",
          selectedWorkerId: scheduleResult.workerId || "",
          selectedWorkerUrl: workerUrl,
          ...(resolvedProfile ? { projectProfile: resolvedProfile } : {}),
          routingDecision: scheduleResult.routingDecision || null,
        },
        $push: {
          logs: {
            timestamp: new Date(),
            stage: "PREPARING",
            level: "info",
            message: scheduleResult.routingDecision?.reason
              ? `Job dispatched: ${scheduleResult.routingDecision.reason}`
              : "Job dispatched to isolated execution worker.",
          },
          executionEvents: {
            eventType: "WORKER_SELECTED",
            timestamp: new Date().toISOString(),
            jobId: job.jobId,
            selectedPool: scheduleResult.poolType || "standard",
            stage: "PREPARING",
            detail: scheduleResult.routingDecision?.reason || "",
          },
        },
      }
    );

    if (dispatchOpts.waitForCompletion) {
      const explicitEnvWait =
        process.env.EXECUTION_WAIT_TIMEOUT_MS !== undefined &&
        String(process.env.EXECUTION_WAIT_TIMEOUT_MS).trim() !== "";
      const waitMs = resolveExecutionWaitTimeoutMs(process.env.EXECUTION_WAIT_TIMEOUT_MS);
      await pollWorkerUntilComplete(workerUrl, workerSecret, job.jobId, waitMs, {
        allowWorkerProfileAlignment: !explicitEnvWait,
      });
    }
  } catch (netErr) {
    if (reservationHeld) workerRegistry.releaseWorkerReservation(job.jobId);
    const reason = `ENVIRONMENT_UNAVAILABLE: Isolated execution worker at ${workerUrl} is unreachable (${netErr.message}). In-process execution is disabled for security.`;
    await ExecutionJob.updateOne(
      { jobId: job.jobId, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: "UNSUPPORTED",
          progressStage: "UNSUPPORTED",
          failureReason: reason,
          completedAt: new Date(),
          "evidence.limitations": [reason],
        },
        $push: {
          logs: {
            timestamp: new Date(),
            stage: "UNSUPPORTED",
            level: "error",
            message: reason,
          },
        },
      }
    );
  }
}

/**
 * Handles progress event emitted by worker webhook.
 */
async function handleProgressUpdate(jobId, event) {
  if (!event || typeof event !== "object") return;
  if (event.type === "stage") {
    if (!ACTIVE_STATUSES.includes(event.stage)) return;
    const pct = Number.isFinite(Number(event.percent)) ? Math.max(0, Math.min(100, Number(event.percent))) : undefined;
    const $set = { status: event.stage, progressStage: event.stage };
    if (pct !== undefined) $set.progressPercent = pct;
    await ExecutionJob.updateOne(
      { jobId, status: { $in: ACTIVE_STATUSES } },
      { $set }
    );
  } else if (event.type === "event" && event.event) {
    await ExecutionJob.updateOne(
      { jobId, status: { $in: ACTIVE_STATUSES } },
      { $push: { executionEvents: { $each: [event.event], $slice: -100 } } }
    );
  } else if (event.type === "log" && event.log) {
    await ExecutionJob.updateOne(
      { jobId, status: { $in: ACTIVE_STATUSES } },
      { $push: { logs: { $each: [event.log], $slice: -500 } }, $inc: { logCount: 1 } }
    );
  }
}

/**
 * Handles terminal completion of a sandbox job atomically & idempotently.
 * Gathers evidence and calls Python AI Evaluation Engine for advisory analysis.
 */
async function handleJobCompletion(jobId, report) {
  workerRegistry.releaseWorkerReservation(jobId);
  const finalStatus = TERMINAL_STATUSES.includes(report?.status)
    ? report.status
    : "COMPLETED";
  const now = new Date();

  const updateFields = {
    status: finalStatus,
    progressStage: finalStatus,
    progressPercent: 100,
    failureReason: report?.failureReason || "",
    completedAt: now,
  };
  const VALID_ERROR_CODES = new Set([
    "ENVIRONMENT_UNAVAILABLE",
    "SANDBOX_INITIALIZATION_FAILED",
    "SECURITY_BLOCKED",
    "INVALID_SUBMISSION",
    "REPOSITORY_ACCESS_FAILED",
    "COMMIT_VERIFICATION_FAILED",
    "UNSUPPORTED_STACK",
    "UNSUPPORTED_FRAMEWORK",
    "MISSING_WORKER_CAPABILITY",
    "GPU_UNAVAILABLE",
    "INSUFFICIENT_RAM",
    "INSUFFICIENT_DISK",
    "RESOURCE_LIMIT_EXCEEDED",
    "DISK_QUOTA_EXCEEDED",
    "INSTALLATION_FAILED",
    "NATIVE_LIBRARY_FAILURE",
    "CACHE_FAILURE",
    "WORKER_UNAVAILABLE",
    "QUEUE_TIMEOUT",
    "RESOURCE_RESERVATION_FAILURE",
    "ISOLATION_FAILURE",
    "WORKER_HEARTBEAT_TIMEOUT",
    "MULTI_SERVICE_STARTUP_FAILURE",
    "BUILD_FAILED",
    "STARTUP_FAILED",
    "RUNTIME_UNHEALTHY",
    "TESTS_FAILED",
    "EXECUTION_TIMEOUT",
    "JOB_CANCELLED",
    "AI_EVALUATION_FAILED",
    "PARTIAL_REVIEW",
  ]);
  if (report?.errorCode && VALID_ERROR_CODES.has(report.errorCode)) {
    updateFields.errorCode = report.errorCode;
  } else if (finalStatus === "TIMED_OUT") {
    updateFields.errorCode = "EXECUTION_TIMEOUT";
  } else if (finalStatus === "CANCELLED") {
    updateFields.errorCode = "JOB_CANCELLED";
  }
  if (report?.structuredError) {
    updateFields.structuredError = report.structuredError;
    if (typeof report.structuredError.retryable === "boolean") {
      updateFields.retryable = report.structuredError.retryable;
    }
  }
  if (report?.projectProfile) updateFields.projectProfile = report.projectProfile;
  if (report?.selectedWorkerPool) updateFields.selectedWorkerPool = report.selectedWorkerPool;
  if (report?.routingDecision) updateFields.routingDecision = report.routingDecision;
  if (Array.isArray(report?.executionEvents) && report.executionEvents.length > 0) {
    updateFields.executionEvents = report.executionEvents.slice(-100);
  }
  if (report?.resourcePlan) updateFields.resourcePlan = report.resourcePlan;
  if (report?.sourceRevision) updateFields.sourceRevision = report.sourceRevision;
  if (report?.gitProvenance) updateFields.gitProvenance = report.gitProvenance;
  if (report?.installResult) updateFields.installResult = report.installResult;
  if (report?.smokeTestResult) updateFields.smokeTestResult = report.smokeTestResult;
  if (report?.repoIntelligence) updateFields.repoIntelligence = report.repoIntelligence;
  if (report?.detectedRuntime) updateFields.detectedRuntime = report.detectedRuntime;
  if (report?.buildResult) updateFields.buildResult = report.buildResult;
  if (report?.testResult) updateFields.testResult = report.testResult;
  if (report?.runtimeResult) updateFields.runtimeResult = report.runtimeResult;
  if (report?.runtimeResult?.previewAvailable) {
    updateFields.previewSession = {
      active: true,
      expiresAt: report.runtimeResult.previewExpiresAt || null,
      issuedAt: now,
    };
  }
  if (report?.evidence) updateFields.evidence = report.evidence;
  if (report?.isolation) updateFields.isolation = report.isolation;
  if (typeof report?.durationMs === "number") updateFields.durationMs = report.durationMs;

  const updateOp = { $set: updateFields };
  if (Array.isArray(report?.logs) && report.logs.length > 0) {
    updateOp.$push = { logs: { $each: report.logs.slice(-200), $slice: -500 } };
  }

  let job = null;
  if (typeof ExecutionJob.findOneAndUpdate === "function") {
    job = await ExecutionJob.findOneAndUpdate(
      { jobId, status: { $in: ACTIVE_STATUSES } },
      updateOp,
      { new: true }
    ).populate({
      path: "submission",
      populate: { path: "team", select: "teamName assignedProblem", populate: { path: "assignedProblem", select: "title description objectives functionalRequirements acceptanceCriteria" } },
    });
    if (!job) {
      return await ExecutionJob.findOne({ jobId });
    }
  } else {
    job = await ExecutionJob.findOne({ jobId }).populate("submission");
    if (!job || (TERMINAL_STATUSES.includes(job.status) && job.completedAt)) return job;
    Object.assign(job, updateFields);
    if (Array.isArray(report?.logs) && report.logs.length > 0) {
      job.logs = [...(job.logs || []), ...report.logs.slice(-200)].slice(-500);
    }
  }

  if (!job.durationMs) {
    job.durationMs = Date.now() - (job.startedAt ? new Date(job.startedAt).getTime() : Date.now());
  }
  job.logCount = (job.logs || []).length;

  // Call Python AI Evaluation Engine for advisory evidence-backed evaluation using round-specific data
  try {
    const submission = job.submission && typeof job.submission === "object"
      ? job.submission
      : await Submission.findById(job.submission);
    const hackathon = await Hackathon.findById(job.hackathon);
    const roundSub = (submission?.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(job.roundNumber)
    );
    const assignedProb = submission?.team?.assignedProblem || null;

    const aiReq = {
      hackathon_id: job.hackathon.toString(),
      round_id: job.round ? job.round.toString() : "",
      round_number: job.roundNumber,
      team_id: job.team.toString(),
      submission_id: submission ? (submission._id || submission).toString() : "",
      project_title: roundSub?.title || submission?.title || "Hackathon Project",
      project_description: roundSub?.description || submission?.description || "",
      problem_statement: assignedProb
        ? {
            title: assignedProb.title || "",
            description: assignedProb.description || "",
            objectives: assignedProb.objectives || [],
            functionalRequirements: assignedProb.functionalRequirements || [],
            acceptanceCriteria: assignedProb.acceptanceCriteria || [],
          }
        : hackathon
          ? { title: hackathon.title, description: hackathon.description }
          : {},
      tech_stack: roundSub?.techStack || submission?.techStack || [],
      github_link: job.sourceUrl,
      setup_instructions: roundSub?.setupInstructions || "",
      env_docs: roundSub?.envDocs || "",
      branch: job.sourceBranch || roundSub?.branch || "",
      commit_sha: job.sourceRevision || job.targetCommitSha || roundSub?.commitSha || "",
      execution_evidence: {
        runtimeAdapter: job.detectedRuntime?.runtimeAdapter,
        language: job.detectedRuntime?.language,
        framework: job.detectedRuntime?.framework,
        packageManager: job.detectedRuntime?.packageManager,
        installResult: job.installResult,
        buildResult: job.buildResult,
        testResult: job.testResult,
        runtimeResult: job.runtimeResult,
        smokeTestResult: job.smokeTestResult,
        screenshotsCount: (job.evidence?.screenshots || []).length,
        limitations: job.evidence?.limitations || [],
      },
    };

    const aiRes = await pythonAiClient.analyzeCodeExecutionEvidence(aiReq);
    if (aiRes) {
      job.aiAnalysis = {
        status: "completed",
        summary: aiRes.summary || "",
        alignmentScore: aiRes.alignmentScore,
        confidence: aiRes.confidence || "medium",
        criterionSuggestions: aiRes.criterionSuggestions || [],
        observedStrengths: aiRes.observedStrengths || [],
        observedRisks: aiRes.observedRisks || [],
        limitationsAndMissingEvidence: aiRes.limitationsAndMissingEvidence || [],
        analyzedAt: new Date(),
      };
    }
  } catch (aiErr) {
    console.warn(`[ExecutionService] Advisory AI analysis failed for job ${jobId}: ${aiErr.message}`);
    job.aiAnalysis = {
      status: "failed",
      summary: "Advisory AI evaluation service was temporarily unavailable. Execution report preserved.",
      confidence: "low",
      criterionSuggestions: [],
      observedStrengths: [],
      observedRisks: [],
      limitationsAndMissingEvidence: ["AI evaluation service connection error"],
      error: aiErr.message,
      analyzedAt: new Date(),
    };
  }

  await job.save();
  return job;
}

async function reloadPopulatedExecutionJob(jobKey) {
  try {
    return await ExecutionJob.findOne({ jobId: jobKey })
      .populate("team", "_id teamName teamNumber")
      .populate("judge", "_id name email");
  } catch (_) {
    return null;
  }
}

/**
 * Fallback status synchronization when worker completion or progress webhooks fail.
 * Coalesces concurrent status fetches per jobId and never breaks offline/stale-grace jobs.
 */
async function syncExecutionJobFromWorker(job) {
  if (!job || !ACTIVE_STATUSES.includes(job.status)) return job;
  const resolvedWorker = resolveAssignedWorkerForJob(job, { allowEnvFallback: true });
  if (!resolvedWorker.ok) return job;
  const workerUrl = resolvedWorker.workerUrl;

  const jobKey = String(job.jobId || "").trim();
  if (!jobKey) return job;

  if (activeWorkerSyncs.has(jobKey)) {
    return await activeWorkerSyncs.get(jobKey);
  }

  const syncPromise = (async () => {
    const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    let res;
    try {
      res = await fetch(`${workerUrl}/status/${encodeURIComponent(jobKey)}`, {
        headers: workerSecret ? { "X-Execution-Secret": workerSecret } : {},
        signal: ctrl.signal,
      });
    } catch (_) {
      return job;
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 404) {
      const refTime = job.updatedAt || job.startedAt;
      const refMs = refTime ? new Date(refTime).getTime() : NaN;
      const ageMs = Number.isFinite(refMs) ? Date.now() - refMs : 0;
      const stale404ThresholdMs = job.status === "QUEUED" ? 30000 : 15000;
      if (ageMs >= stale404ThresholdMs) {
        workerRegistry.releaseWorkerReservation(jobKey);
        const lostMsg =
          "Execution worker no longer holds active state for this job (worker restarted or cache expired before completion webhook arrived).";
        const lostUpdate = {
          $set: {
            status: "FAILED",
            progressStage: "FAILED",
            errorCode: "SANDBOX_INITIALIZATION_FAILED",
            failureReason: lostMsg,
            completedAt: new Date(),
          },
          $push: {
            logs: {
              timestamp: new Date(),
              stage: "FAILED",
              level: "error",
              message: lostMsg,
            },
          },
        };
        if (typeof ExecutionJob.findOneAndUpdate === "function") {
          await ExecutionJob.findOneAndUpdate(
            { jobId: jobKey, status: { $in: ACTIVE_STATUSES } },
            lostUpdate,
            { new: true }
          ).catch(() => null);
          return (await reloadPopulatedExecutionJob(jobKey)) || job;
        }
        Object.assign(job, lostUpdate.$set);
        if (Array.isArray(job.logs)) job.logs.push(lostUpdate.$push.logs);
        if (typeof job.save === "function") {
          await job.save().catch(() => {});
        }
      }
      return job;
    }

    if (!res.ok) return job;

    const data = await res.json().catch(() => null);
    const normalizedReport = normalizeWorkerReport(data?.report || data);
    if (!normalizedReport || typeof normalizedReport !== "object") return job;

    const effectiveStatus = String(normalizedReport.status || "").trim();
    if (effectiveStatus && TERMINAL_STATUSES.includes(effectiveStatus)) {
      const completedJob = await handleJobCompletion(jobKey, normalizedReport).catch(() => null);
      const reloaded = await reloadPopulatedExecutionJob(jobKey);
      if (reloaded && TERMINAL_STATUSES.includes(reloaded.status)) {
        return reloaded;
      }
      if (completedJob) {
        if (job.team && (!completedJob.team || typeof completedJob.team !== "object")) {
          completedJob.team = job.team;
        }
        if (job.judge && (!completedJob.judge || typeof completedJob.judge !== "object")) {
          completedJob.judge = job.judge;
        }
        return completedJob;
      }
      return job;
    }

    if (effectiveStatus && ACTIVE_STATUSES.includes(effectiveStatus)) {
      const nextPct = Number.isFinite(Number(normalizedReport.progressPercent))
        ? Math.max(0, Math.min(100, Number(normalizedReport.progressPercent)))
        : undefined;
      const shouldUpdate =
        effectiveStatus !== job.status ||
        (nextPct !== undefined && nextPct > Number(job.progressPercent || 0));
      if (shouldUpdate) {
        const $set = { status: effectiveStatus, progressStage: effectiveStatus };
        if (nextPct !== undefined) $set.progressPercent = nextPct;
        if (typeof ExecutionJob.updateOne === "function") {
          await ExecutionJob.updateOne(
            { jobId: jobKey, status: { $in: ACTIVE_STATUSES } },
            { $set }
          ).catch(() => {});
        }
        Object.assign(job, $set);
      }
    }

    return job;
  })().finally(() => {
    activeWorkerSyncs.delete(jobKey);
  });

  activeWorkerSyncs.set(jobKey, syncPromise);
  return await syncPromise;
}

/**
 * Retrieves execution job status by ID.
 */
async function getAuthorizedExecutionJob(jobIdOrId, requestingUser) {
  const filters = [{ jobId: String(jobIdOrId || "") }];
  if (jobIdOrId && mongoose.Types.ObjectId.isValid(String(jobIdOrId)) && String(jobIdOrId).length === 24) {
    filters.push({ _id: jobIdOrId });
  }
  const job = await ExecutionJob.findOne({ $or: filters })
    .populate("team", "_id teamName teamNumber")
    .populate("judge", "_id name email");

  if (!job) {
    const err = new Error("Execution job not found");
    err.statusCode = 404;
    throw err;
  }

  if (requestingUser.role === "student") {
    await verifyStudentExecutionAccess(job.hackathon, job.team._id || job.team, requestingUser._id);
  } else {
    await verifyJudgeExecutionAccess(job.hackathon, job.team._id || job.team, requestingUser._id, requestingUser.role, job.round || null);
  }

  return await syncExecutionJobFromWorker(job);
}

/**
 * Retrieves execution job status by ID.
 */
async function getExecutionStatus(jobIdOrId, requestingUser) {
  const synced = await getAuthorizedExecutionJob(jobIdOrId, requestingUser);
  if (requestingUser.role === "student") {
    return stripUnpublishedAiFromExecution(synced);
  }
  return synced;
}

/**
 * Retrieves bounded, sanitized logs for an execution job.
 */
async function getExecutionLogs(jobIdOrId, requestingUser, options = {}) {
  const job = await getExecutionStatus(jobIdOrId, requestingUser);
  const { limit = 300, cursor = 0 } = options;

  const totalLogs = (job.logs || []).length;
  const startIndex = Math.max(0, parseInt(cursor, 10) || 0);
  const boundedLimit = Math.min(parseInt(limit, 10) || 300, 500);
  const paginatedLogs = (job.logs || []).slice(startIndex, startIndex + boundedLimit);

  return {
    jobId: job.jobId,
    status: job.status,
    progressStage: job.progressStage,
    progressPercent: job.progressPercent,
    logs: paginatedLogs,
    nextCursor: startIndex + paginatedLogs.length < totalLogs ? startIndex + paginatedLogs.length : null,
    totalLogs,
  };
}

/**
 * Retrieves the full execution report including build/test/runtime results and AI analysis.
 */
async function getExecutionReport(jobIdOrId, requestingUser) {
  const job = await getExecutionStatus(jobIdOrId, requestingUser);
  return {
    jobId: job.jobId,
    attemptNumber: job.attemptNumber,
    hackathon: job.hackathon,
    roundNumber: job.roundNumber,
    submission: job.submission,
    team: job.team,
    status: job.status,
    progressStage: job.progressStage,
    progressPercent: job.progressPercent,
    sourceType: job.sourceType,
    sourceUrl: job.sourceUrl,
    sourceBranch: job.sourceBranch || "",
    targetCommitSha: job.targetCommitSha || "",
    sourceRevision: job.sourceRevision,
    gitProvenance: job.gitProvenance || null,
    installResult: job.installResult || null,
    detectedRuntime: job.detectedRuntime,
    buildResult: job.buildResult,
    testResult: job.testResult,
    runtimeResult: job.runtimeResult,
    smokeTestResult: job.smokeTestResult || null,
    repoIntelligence: job.repoIntelligence || null,
    projectProfile: job.projectProfile || null,
    selectedWorkerPool: job.selectedWorkerPool || "",
    routingDecision: job.routingDecision || null,
    executionEvents: job.executionEvents || [],
    retryable: Boolean(job.retryable || job.structuredError?.retryable),
    resourcePlan: job.resourcePlan || null,
    structuredError: job.structuredError || null,
    errorCode: job.errorCode || "",
    isolation: job.isolation || null,
    evidence: job.evidence,
    aiAnalysis: job.aiAnalysis,
    failureReason: job.failureReason,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    durationMs: job.durationMs,
  };
}

/**
 * Cancels an active execution job.
 */
async function cancelExecution(jobIdOrId, requestingUser) {
  const job = await getAuthorizedExecutionJob(jobIdOrId, requestingUser);

  if (!ACTIVE_STATUSES.includes(job.status)) {
    const err = new Error(`Job cannot be cancelled in terminal status '${job.status}'.`);
    err.statusCode = 400;
    throw err;
  }
  workerRegistry.releaseWorkerReservation(job.jobId);

  // Request worker cancellation from the exact assigned worker (never silently reroute to a different worker)
  const resolvedWorker = resolveAssignedWorkerForJob(job, { allowEnvFallback: true });
  const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();

  if (resolvedWorker.ok) {
    try {
      const cancelRes = await fetch(`${resolvedWorker.workerUrl}/cancel/${encodeURIComponent(job.jobId)}`, {
        method: "POST",
        headers: {
          ...(workerSecret ? { "X-Execution-Secret": workerSecret } : {}),
        },
      });
      if (!cancelRes.ok) {
        console.warn(`[ExecutionService] Worker cancel returned HTTP ${cancelRes.status} for job ${job.jobId}`);
      }
    } catch (e) {
      console.warn(`[ExecutionService] Failed to contact worker to cancel job ${job.jobId}: ${e.message}`);
    }
  } else if (resolvedWorker.reason) {
    console.warn(`[ExecutionService] Skipping remote cancel for job ${job.jobId}: ${resolvedWorker.reason}`);
  }

  const cancelNote = {
    timestamp: new Date(),
    stage: "CANCELLED",
    level: "warn",
    message: `Job cancelled by ${requestingUser.name || requestingUser._id}.`,
  };

  if (typeof ExecutionJob.findOneAndUpdate === "function") {
    const updated = await ExecutionJob.findOneAndUpdate(
      { _id: job._id, status: { $in: ACTIVE_STATUSES } },
      {
        $set: {
          status: "CANCELLED",
          progressStage: "CANCELLED",
          cancellationRequested: true,
          completedAt: new Date(),
        },
        $push: { logs: cancelNote },
      },
      { new: true }
    );
    if (!updated) {
      const latest = await ExecutionJob.findById(job._id);
      const err = new Error(`Job cannot be cancelled in terminal status '${latest?.status || "unknown"}'.`);
      err.statusCode = 409;
      throw err;
    }
    return requestingUser.role === "student" ? stripUnpublishedAiFromExecution(updated) : updated;
  }

  job.status = "CANCELLED";
  job.progressStage = "CANCELLED";
  job.cancellationRequested = true;
  job.completedAt = new Date();
  job.logs.push(cancelNote);

  await job.save();
  return requestingUser.role === "student" ? stripUnpublishedAiFromExecution(job) : job;
}

/**
 * Lists execution history for a specific submission.
 */
async function listSubmissionExecutions(submissionId, requestingUser) {
  const submission = await Submission.findById(submissionId);
  if (!submission) {
    const err = new Error("Submission not found");
    err.statusCode = 404;
    throw err;
  }

  const isStudent = requestingUser.role === "student";
  if (isStudent) {
    await verifyStudentExecutionAccess(submission.hackathon, submission.team, requestingUser._id);
  } else {
    await verifyJudgeExecutionAccess(submission.hackathon, submission.team, requestingUser._id, requestingUser.role);
  }

  const executions = await ExecutionJob.find({ submission: submissionId })
    .sort({ createdAt: -1 })
    .select("jobId attemptNumber roundNumber status progressStage progressPercent sourceUrl sourceBranch targetCommitSha sourceRevision errorCode structuredError retryable projectProfile selectedWorkerPool routingDecision executionEvents resourcePlan failureReason detectedRuntime installResult buildResult.status buildResult.outputSummary testResult.status testResult.totalTests testResult.passedTests testResult.failedTests runtimeResult previewSession evidence.limitations durationMs startedAt completedAt updatedAt createdAt");

  if (Array.isArray(executions) && executions.some((ex) => ACTIVE_STATUSES.includes(ex?.status))) {
    const synced = await Promise.all(
      executions.map((ex) => (ACTIVE_STATUSES.includes(ex?.status) ? syncExecutionJobFromWorker(ex) : ex))
    );
    return isStudent ? synced.map(stripUnpublishedAiFromExecution) : synced;
  }

  return isStudent ? executions.map(stripUnpublishedAiFromExecution) : executions;
}

function derivePreviewHmacKey() {
  const base = String(process.env.EXECUTION_PREVIEW_SECRET || process.env.JWT_SECRET || "").trim();
  if (!base) {
    if (isHardenedEnv()) {
      const err = new Error("Preview signing secret is not configured.");
      err.statusCode = 503;
      throw err;
    }
    return crypto.createHmac("sha256", "hackhub_dev_preview_fallback").update("execution_preview_v1").digest();
  }
  return crypto.createHmac("sha256", base).update("hackhub:execution_preview_v1").digest();
}

function signPreviewToken({ jobId, userId, role, expMs }) {
  const payload = {
    scope: "execution_preview",
    jobId: String(jobId),
    userId: String(userId),
    role: String(role || "judge"),
    exp: Number(expMs),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", derivePreviewHmacKey()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyPreviewToken(token, expectedJobId) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;
  const expectedSig = crypto.createHmac("sha256", derivePreviewHmacKey()).update(encoded).digest("base64url");
  const bufA = Buffer.from(providedSig, "utf8");
  const bufB = Buffer.from(expectedSig, "utf8");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (parsed?.scope !== "execution_preview") return null;
    if (expectedJobId && String(parsed.jobId) !== String(expectedJobId)) return null;
    if (!parsed.exp || Date.now() >= Number(parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getAllowedPreviewFrameAncestors() {
  const ancestors = new Set(["'self'"]);
  for (const cand of [
    getFrontendUrl(),
    CANONICAL_PRODUCTION_FRONTEND,
    process.env.FRONTEND_URL,
    process.env.CORS_ORIGIN,
    ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(",") : []),
    ...(!isHardenedEnv() ? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000"] : []),
  ]) {
    const clean = String(cand || "").trim();
    if (!clean) continue;
    try {
      ancestors.add(new URL(clean).origin);
    } catch (_) {}
  }
  return Array.from(ancestors);
}

async function issuePreviewSession(jobIdOrId, requestingUser) {
  const job = await getAuthorizedExecutionJob(jobIdOrId, requestingUser);
  const resolvedWorker = resolveAssignedWorkerForJob(job, { allowEnvFallback: true });
  const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();
  if (!resolvedWorker.ok) {
    return {
      active: false,
      previewUrl: "",
      reason: requestingUser.role === "student"
        ? "Assigned execution sandbox is unavailable; please retry execution."
        : (resolvedWorker.reason || "Execution worker URL is unavailable; live preview cannot be reached."),
    };
  }
  const workerUrl = resolvedWorker.workerUrl;

  let workerStatus = { active: false };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${workerUrl}/preview/${encodeURIComponent(job.jobId)}/status`, {
      headers: workerSecret ? { "X-Execution-Secret": workerSecret } : {},
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    if (res.ok) workerStatus = await res.json();
  } catch (_) {}

  if (!workerStatus?.active) {
    await ExecutionJob.updateOne(
      { _id: job._id },
      { $set: { "previewSession.active": false, "runtimeResult.previewAvailable": false } }
    ).catch(() => {});
    return {
      active: false,
      previewUrl: "",
      reason: "Live preview container is no longer running. Click Run Project or Rerun to start a fresh interactive preview.",
    };
  }

  const expiresAtMs = workerStatus.expiresAt
    ? new Date(workerStatus.expiresAt).getTime()
    : Date.now() + 180000;
  const pt = signPreviewToken({
    jobId: job.jobId,
    userId: requestingUser._id,
    role: requestingUser.role,
    expMs: expiresAtMs,
  });

  await ExecutionJob.updateOne(
    { _id: job._id },
    {
      $set: {
        previewSession: {
          active: true,
          issuedToJudge: requestingUser._id,
          issuedAt: new Date(),
          expiresAt: new Date(expiresAtMs),
        },
        "runtimeResult.previewAvailable": true,
        "runtimeResult.previewExpiresAt": new Date(expiresAtMs),
      },
    }
  ).catch(() => {});

  const encodedJob = encodeURIComponent(job.jobId);
  const encodedPt = encodeURIComponent(pt);
  const routePrefix = requestingUser.role === "student" ? "submissions" : "judge";
  const previewRouting = workerStatus.previewRouting || job.runtimeResult?.previewRouting || null;
  return {
    active: true,
    jobId: job.jobId,
    expiresAt: new Date(expiresAtMs).toISOString(),
    previewUrl: `/${routePrefix}/executions/${encodedJob}/preview/?pt=${encodedPt}`,
    apiPreviewUrl: `/api/${routePrefix}/executions/${encodedJob}/preview/?pt=${encodedPt}`,
    ...(previewRouting ? { previewRouting } : {}),
  };
}

async function stopPreviewSessionForJob(jobIdOrId, requestingUser) {
  const job = await getAuthorizedExecutionJob(jobIdOrId, requestingUser);
  const resolvedWorker = resolveAssignedWorkerForJob(job, { allowEnvFallback: true });
  const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();
  let stopped = false;
  if (resolvedWorker.ok) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(`${resolvedWorker.workerUrl}/preview/${encodeURIComponent(job.jobId)}/stop`, {
        method: "POST",
        headers: workerSecret ? { "X-Execution-Secret": workerSecret } : {},
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const d = await res.json();
        stopped = Boolean(d?.stopped);
      }
    } catch (_) {}
  }

  await ExecutionJob.updateOne(
    { _id: job._id },
    {
      $set: {
        "previewSession.active": false,
        "previewSession.stoppedAt": new Date(),
        "runtimeResult.previewAvailable": false,
      },
    }
  ).catch(() => {});

  return { success: true, stopped, active: false };
}

async function proxyPreviewRequest(jobIdOrId, authContext = {}, reqDetails = {}) {
  const filters = [{ jobId: String(jobIdOrId || "") }];
  if (jobIdOrId && mongoose.Types.ObjectId.isValid(String(jobIdOrId)) && String(jobIdOrId).length === 24) {
    filters.push({ _id: jobIdOrId });
  }
  const job = await ExecutionJob.findOne({ $or: filters });
  if (!job) {
    const err = new Error("Execution job not found.");
    err.statusCode = 404;
    throw err;
  }

  let actorUser = null;
  const candidatePt = String(authContext.previewToken || authContext.cookieToken || "").trim();
  const parsedPt = candidatePt ? verifyPreviewToken(candidatePt, job.jobId) : null;

  if (parsedPt && parsedPt.userId) {
    actorUser = await User.findById(parsedPt.userId).select("_id role accountStatus").lean();
    if (actorUser && parsedPt.role && String(actorUser.role) !== String(parsedPt.role)) {
      actorUser = null;
    }
  } else if (authContext.bearerToken) {
    try {
      const decoded = jwt.verify(authContext.bearerToken, String(process.env.JWT_SECRET || "").trim());
      if (decoded?.id) {
        actorUser = await User.findById(decoded.id).select("_id role accountStatus").lean();
      }
    } catch (_) {}
  }

  if (!actorUser || actorUser.accountStatus === "suspended" || actorUser.accountStatus === "deleted") {
    const err = new Error("Unauthorized preview access. Please relaunch preview from HackHub Workspace.");
    err.statusCode = 401;
    throw err;
  }
  if (actorUser.role === "student") {
    await verifyStudentExecutionAccess(job.hackathon, job.team, actorUser._id);
  } else if (["judge", "organizer", "admin"].includes(actorUser.role)) {
    await verifyJudgeExecutionAccess(job.hackathon, job.team, actorUser._id, actorUser.role, job.round || null);
  } else {
    const err = new Error("Forbidden: preview access is restricted to authorized team members, judges, and organizers.");
    err.statusCode = 403;
    throw err;
  }

  const resolvedWorker = resolveAssignedWorkerForJob(job, { allowEnvFallback: true });
  const workerSecret = (process.env.EXECUTION_WORKER_SECRET || "").trim();
  if (!resolvedWorker.ok) {
    const err = new Error(
      actorUser.role === "student"
        ? "Assigned execution sandbox is temporarily unavailable."
        : (resolvedWorker.reason || "Execution worker unavailable.")
    );
    err.statusCode = 503;
    throw err;
  }
  const workerUrl = resolvedWorker.workerUrl;

  const forwardPath = String(reqDetails.forwardPath || "/").startsWith("/")
    ? String(reqDetails.forwardPath || "/")
    : `/${String(reqDetails.forwardPath || "")}`;

  const forwardHeaders = {};
  for (const [hk, hv] of Object.entries(reqDetails.headers || {})) {
    const kl = String(hk || "").toLowerCase();
    if (!kl || ["host", "cookie", "authorization", "content-length", "transfer-encoding", "connection", "accept-encoding", "origin", "referer"].includes(kl)) continue;
    forwardHeaders[kl] = hv;
  }
  forwardHeaders["accept-encoding"] = "identity";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 14000);
  let workerResp;
  try {
    const res = await fetch(`${workerUrl}/preview/${encodeURIComponent(job.jobId)}/request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(workerSecret ? { "X-Execution-Secret": workerSecret } : {}),
      },
      body: JSON.stringify({
        method: reqDetails.method || "GET",
        forwardPath,
        headers: forwardHeaders,
        bodyBase64: reqDetails.bodyBase64 || "",
      }),
      signal: ctrl.signal,
    });
    const parseError = () => {
      const gwErr = new Error(
        res.status === 530
          ? "Execution worker preview tunnel unavailable (HTTP 530)."
          : `Execution worker preview returned non-JSON response (HTTP ${res.status}).`
      );
      gwErr.statusCode = [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status) ? 503 : 502;
      return gwErr;
    };
    if (typeof res.text === "function") {
      const rawText = await res.text();
      try {
        workerResp = rawText ? JSON.parse(rawText) : {};
      } catch (_) {
        throw parseError();
      }
    } else if (typeof res.json === "function") {
      try {
        workerResp = await res.json();
      } catch (_) {
        throw parseError();
      }
    } else {
      workerResp = {};
    }
  } finally {
    clearTimeout(timer);
  }

  let bodyBufRaw = workerResp?.bodyBase64
    ? Buffer.from(String(workerResp.bodyBase64), "base64")
    : Buffer.alloc(0);

  if (
    (workerResp?.statusCode === 404 || workerResp?.statusCode === 410) &&
    /Live preview session (?:has expired|TTL expired)/i.test(bodyBufRaw.toString("utf8"))
  ) {
    await ExecutionJob.updateOne(
      { _id: job._id },
      { $set: { "previewSession.active": false, "runtimeResult.previewAvailable": false } }
    ).catch(() => {});
  }

  const encodedJob = encodeURIComponent(job.jobId);
  const rawBaseHref = String(reqDetails.baseHref || "").trim();
  const baseHref =
    rawBaseHref && /^\/api\/(?:judge|submissions)\/executions\/[^/]+\/preview\/$/i.test(rawBaseHref)
      ? rawBaseHref
      : `/api/judge/executions/${encodedJob}/preview/`;
  const headersOut = {};
  for (const [k, v] of Object.entries(workerResp?.headers || {})) {
    headersOut[String(k).toLowerCase()] = v;
  }
  const respEnc = String(headersOut["content-encoding"] || "").toLowerCase();
  if (respEnc && bodyBufRaw.length > 0) {
    try {
      if (respEnc === "gzip") bodyBufRaw = zlib.gunzipSync(bodyBufRaw, { maxOutputLength: 8 * 1024 * 1024 });
      else if (respEnc === "deflate") bodyBufRaw = zlib.inflateSync(bodyBufRaw, { maxOutputLength: 8 * 1024 * 1024 });
      else if (respEnc === "br") bodyBufRaw = zlib.brotliDecompressSync(bodyBufRaw, { maxOutputLength: 8 * 1024 * 1024 });
      delete headersOut["content-encoding"];
    } catch (_) {}
  } else {
    delete headersOut["content-encoding"];
  }
  let bodyBuf = bodyBufRaw;

  const ptSuffix = parsedPt && candidatePt ? `?pt=${encodeURIComponent(candidatePt)}` : "";
  const ct = String(headersOut["content-type"] || "").toLowerCase();
  if (ct.includes("text/html") && bodyBuf.length > 0) {
    let html = bodyBuf.toString("utf8");
    // Rewrite root-absolute src/href/action references inside HTML cleanly into the authenticated preview proxy path
    html = html.replace(
      /\b(href|src|action|poster)=(["'])\/(?!\/|api\/(?:judge|submissions)\/executions\/)([^"'?#]*)(\?[^"']*)?\2/gi,
      (_m, attr, qChar, rel, qs) => {
        const cleanQs = qs ? (ptSuffix ? `${qs}&pt=${encodeURIComponent(candidatePt)}` : qs) : ptSuffix;
        return `${attr}=${qChar}${baseHref}${rel}${cleanQs}${qChar}`;
      }
    );
    // Also attach ?pt= on relative ./ asset URLs so opaque sandboxed iframes (where cookies are omitted) load assets cleanly
    if (ptSuffix) {
      html = html.replace(
        /\b(href|src|action|poster)=(["'])\.\/([^"'?#]+)(\?[^"']*)?\2/gi,
        (_m, attr, qChar, rel, qs) => {
          const cleanQs = qs ? `${qs}&pt=${encodeURIComponent(candidatePt)}` : ptSuffix;
          return `${attr}=${qChar}${baseHref}${rel}${cleanQs}${qChar}`;
        }
      );
    }
    const baseTag = `<base href="${baseHref}">`;
    const ptJson = JSON.stringify(ptSuffix ? candidatePt : "").replace(/</g, "\\u003c");
    const baseHrefJson = JSON.stringify(baseHref).replace(/</g, "\\u003c");
    const runtimeBridgeScript = `<script data-hackhub-preview-bridge="true">(function(){try{var baseHref=${baseHrefJson};var pt=${ptJson};var baseOrigin="";try{baseOrigin=new URL(document.baseURI).origin;}catch(_){}function makeMemStorage(){var s=Object.create(null);return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,String(k))?s[String(k)]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s=Object.create(null);},key:function(i){return Object.keys(s)[i]||null;},get length(){return Object.keys(s).length;}};}try{var _ls=window.localStorage;_ls.setItem("__hh_chk","1");_ls.removeItem("__hh_chk");}catch(_){try{Object.defineProperty(window,"localStorage",{value:makeMemStorage(),configurable:true});}catch(_e){}try{Object.defineProperty(window,"sessionStorage",{value:makeMemStorage(),configurable:true});}catch(_e2){}}if(window.history){var op=window.history.pushState,orr=window.history.replaceState;if(typeof op==="function")window.history.pushState=function(){try{return op.apply(window.history,arguments);}catch(_){}};if(typeof orr==="function")window.history.replaceState=function(){try{return orr.apply(window.history,arguments);}catch(_){}};}function rewriteUrl(raw){try{var s=String(raw||"");if(!s)return s;if(s.indexOf(baseHref)===0||(baseOrigin&&s.indexOf(baseOrigin+baseHref)===0)){var ex=new URL(s,baseOrigin||"http://localhost");if(pt&&!ex.searchParams.has("pt"))ex.searchParams.set("pt",pt);return baseOrigin?ex.href:(ex.pathname+ex.search+ex.hash);}if(s.charAt(0)==="/"&&s.charAt(1)!=="/"){var nu=new URL(baseHref+s.slice(1),baseOrigin||"http://localhost");if(pt)nu.searchParams.set("pt",pt);return baseOrigin?nu.href:(nu.pathname+nu.search+nu.hash);}if(/^https?:\\/\\/(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0)(?::\\d+)?\\//i.test(s)){var lu=new URL(s);var rel=lu.pathname.replace(/^\\//,"")+lu.search;var mapped=new URL(baseHref+rel,baseOrigin||"http://localhost");if(pt)mapped.searchParams.set("pt",pt);return baseOrigin?mapped.href:(mapped.pathname+mapped.search+mapped.hash);}if(!/^(?:https?:|data:|blob:|mailto:|javascript:|#)/i.test(s)){var ru=new URL(s.replace(/^\\.\\//,""),(baseOrigin||"http://localhost")+baseHref);if(pt&&!ru.searchParams.has("pt"))ru.searchParams.set("pt",pt);return baseOrigin?ru.href:(ru.pathname+ru.search+ru.hash);}}catch(_){}return raw;}var origFetch=window.fetch;if(typeof origFetch==="function"){window.fetch=function(input,init){if(typeof input==="string"){return origFetch.call(this,rewriteUrl(input),init);}if(input&&typeof Request!=="undefined"&&input instanceof Request){var nextU=rewriteUrl(input.url);if(nextU!==input.url){return origFetch.call(this,new Request(nextU,input),init);}}return origFetch.call(this,input,init);};}if(typeof XMLHttpRequest!=="undefined"&&XMLHttpRequest.prototype){var origOpen=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var args=Array.prototype.slice.call(arguments);args[1]=rewriteUrl(u);return origOpen.apply(this,args);};}}catch(_){}})();</script>`;

    if (!/<base\b/i.test(html)) {
      if (/<head\b[^>]*>/i.test(html)) {
        html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${baseTag}\n${runtimeBridgeScript}`);
      } else {
        html = `${baseTag}\n${runtimeBridgeScript}\n${html}`;
      }
    } else if (!html.includes("data-hackhub-preview-bridge")) {
      if (/<head\b[^>]*>/i.test(html)) {
        html = html.replace(/<\/base>|<base\b[^>]*>/i, (m) => `${m}\n${runtimeBridgeScript}`);
      } else {
        html = `${runtimeBridgeScript}\n${html}`;
      }
    }
    bodyBuf = Buffer.from(html, "utf8");
  } else if (ptSuffix && (ct.includes("javascript") || ct.includes("ecmascript")) && bodyBuf.length > 0) {
    let js = bodyBuf.toString("utf8");
    // Propagate ?pt= onto static & dynamic relative ES module chunk imports inside opaque sandboxed iframes
    js = js
      .replace(
        /(\bfrom\s*["']|import\s*\(\s*["']|\bimport\s*["'])(\.\.?\/[^"'?\n]+\.(?:m?js|css))(["'])/g,
        (_m, pre, rel, qEnd) => `${pre}${rel}${ptSuffix}${qEnd}`
      )
      .replace(
        /(\bfrom\s*["']|import\s*\(\s*["']|\bimport\s*["'])\/(?!\/|api\/(?:judge|submissions)\/executions\/)([^"'?\n]+\.(?:m?js|css))(["'])/g,
        (_m, pre, rel, qEnd) => `${pre}${baseHref}${rel}${ptSuffix}${qEnd}`
      );
    bodyBuf = Buffer.from(js, "utf8");
  } else if (ptSuffix && ct.includes("text/css") && bodyBuf.length > 0) {
    let css = bodyBuf.toString("utf8");
    css = css.replace(
      /url\(\s*(['"]?)\/(?!\/|api\/(?:judge|submissions)\/executions\/)([^)'"?#]+)(\?[^)'"]*)?\1\s*\)/gi,
      (_m, q, rel, qs) => `url(${q}${baseHref}${rel}${qs ? `${qs}&pt=${encodeURIComponent(candidatePt)}` : ptSuffix}${q})`
    );
    bodyBuf = Buffer.from(css, "utf8");
  }

  return {
    jobId: job.jobId,
    statusCode: workerResp?.statusCode || 200,
    headers: headersOut,
    body: bodyBuf,
    verifiedPreviewToken: parsedPt ? candidatePt : "",
    frameAncestors: getAllowedPreviewFrameAncestors(),
  };
}

/**
 * Checks reachability, Docker isolation readiness, and capacity of the remote execution worker.
 * Never exposes worker secrets or sensitive URL credentials.
 */
async function getExecutionWorkerHealthStatus(options = {}) {
  const workerUrl = normalizeServiceUrl(process.env.EXECUTION_WORKER_URL || "");
  if (!workerUrl) {
    return {
      ok: false,
      configured: false,
      reachable: false,
      isolated: false,
      canExecuteUntrustedCode: false,
      mode: "unconfigured",
      url: "",
      latencyMs: 0,
      errorCode: "ENVIRONMENT_UNAVAILABLE",
      error: "EXECUTION_WORKER_URL is not configured.",
    };
  }

  let safeOrigin = "";
  try {
    safeOrigin = new URL(workerUrl).origin;
  } catch (_) {
    safeOrigin = workerUrl;
  }

  const timeoutMs = Math.min(15000, Math.max(1000, Number(options.timeoutMs) || 5000));
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(`${workerUrl}/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - t0;

    let data = null;
    try {
      data = await res.json();
    } catch (_) {}

    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        reachable: false,
        isolated: false,
        canExecuteUntrustedCode: false,
        mode: "unreachable",
        httpStatus: res.status,
        url: safeOrigin,
        latencyMs,
        errorCode: "ENVIRONMENT_UNAVAILABLE",
        error:
          res.status === 530
            ? "Execution worker Cloudflare tunnel returned HTTP 530 (stale or unreachable)."
            : `Execution worker health check returned HTTP ${res.status}.`,
      };
    }

    const iso = data?.isolation && typeof data.isolation === "object" ? data.isolation : {};
    const isolated = Boolean(iso.isolated);
    const canExecute = Boolean(iso.canExecuteUntrustedCode);

    return {
      ok: canExecute,
      configured: true,
      reachable: true,
      isolated,
      canExecuteUntrustedCode: canExecute,
      mode: String(iso.mode || "unknown"),
      version: String(data?.version || ""),
      url: safeOrigin,
      latencyMs,
      capacity: {
        runningJobs: Number(data?.runningJobs || 0),
        maxConcurrentJobs: Number(data?.maxConcurrentJobs || 0),
        activePreviews: Number(data?.activePreviews || 0),
        reservedContainerMemoryMb: Number(data?.reservedContainerMemoryMb || 0),
        maxContainerMemoryMb: Number(data?.maxContainerMemoryMb || 0),
      },
      errorCode: canExecute ? "" : "ENVIRONMENT_UNAVAILABLE",
      error: canExecute ? "" : String(data?.status || "Execution worker lacks verified container isolation."),
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      configured: true,
      reachable: false,
      isolated: false,
      canExecuteUntrustedCode: false,
      mode: "unreachable",
      url: safeOrigin,
      latencyMs: Date.now() - t0,
      errorCode: "ENVIRONMENT_UNAVAILABLE",
      error: err?.name === "AbortError" ? `Execution worker health check timed out after ${timeoutMs}ms.` : String(err?.message || "Execution worker unreachable."),
    };
  }
}

async function listWorkerPoolsStatus() {
  const registrySummary = workerRegistry.getPoolAvailabilitySummary();
  const workers = workerRegistry.listWorkers({ includeStale: true, includeInternal: false });
  if (workers.length === 0 && normalizeServiceUrl(process.env.EXECUTION_WORKER_URL || "")) {
    const defaultHealth = await getExecutionWorkerHealthStatus();
    return {
      ...registrySummary,
      defaultWorkerHealth: defaultHealth,
      workers: defaultHealth.reachable
        ? [
            {
              workerId: "default_configured_worker",
              poolType: String(process.env.WORKER_POOL_TYPE || "standard").toLowerCase(),
              healthy: defaultHealth.ok,
              isolated: defaultHealth.isolated,
              canExecuteUntrustedCode: defaultHealth.canExecuteUntrustedCode,
              isolationMode: defaultHealth.mode,
              capacity: defaultHealth.capacity || null,
            },
          ]
        : [],
    };
  }
  return {
    ...registrySummary,
    workers,
  };
}

module.exports = {
  validateAssignedWorkerUrl,
  resolveAssignedWorkerForJob,
  resolvePreDispatchProjectProfile,
  verifyJudgeExecutionAccess,
  verifyStudentExecutionAccess,
  startExecution,
  startInternalExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  listSubmissionExecutions,
  handleProgressUpdate,
  handleJobCompletion,
  issuePreviewSession,
  stopPreviewSessionForJob,
  proxyPreviewRequest,
  getExecutionWorkerHealthStatus,
  registerExecutionWorker: workerRegistry.registerWorker,
  recordExecutionWorkerHeartbeat: workerRegistry.recordWorkerHeartbeat,
  listWorkerPoolsStatus,
  signPreviewToken,
  verifyPreviewToken,
  KNOWN_PROFILE_EXECUTION_TIMEOUTS_MS,
  validateWorkerExecutionTimeoutMs,
  resolveExecutionWaitTimeoutMs,
  pollWorkerUntilComplete,
  reapStaleExecutionJobs,
};
