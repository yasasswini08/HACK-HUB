// =============================================
//      HackHub AI — Submission Service
// =============================================
// This service contains ALL business logic for
// project submissions.
//
// Follows the same layered pattern as:
//   services/teamFormationService.js
//
// The controller (submissionController.js) is
// kept thin — it validates HTTP input, checks
// ownership, calls this service, and returns
// the response.
//
// Exported functions:
//   1. createOrUpdateDraft(hackathonId, studentId, data)
//      → Create a draft if none exists.
//      → Update the existing draft if it does.
//      → Increment version on every save.
//
//   2. submitProject(hackathonId, studentId)
//      → Lock in the final submission.
//      → Set status = "submitted", submittedAt = now.
//      → Increment version.
//
//   3. getSubmission(hackathonId, studentId)
//      → Find and return the team's submission.
//
// Validation Gates (shared across all functions):
//   GATE 1: Hackathon exists
//   GATE 2: teamsFormed === true
//   GATE 3: hackathon.status === "ongoing"
//   GATE 4: submissionStatus === "open"    (skipped for getSubmission)
//   GATE 5: Per-round submissionStatus === "open" (skipped for getSubmission)
//   GATE 6: Student belongs to a team
// =============================================

const crypto = require("crypto");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const User = require("../models/User");
const ReviewRound = require("../models/ReviewRound");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const { uploadExtractionLimiter } = require("../utils/asyncConcurrencyLimiter");
const {
  validatePresentationUpload,
  validateSupportingUpload,
  sanitizeInternalFileMeta,
  storeSubmissionFile,
  readSubmissionFileBuffer,
  getSubmissionFileStream,
  deleteStoredFileIfExists,
  storePresentationPreviewAssets,
  readPresentationPreviewManifest,
  readPresentationPreviewAssetBuffer,
  getPresentationPreviewAssetStream,
  deletePresentationPreviewAssets,
  MIME_BY_TYPE,
} = require("../utils/submissionFileStorage");
const { processPresentationDocument } = require("../utils/documentProcessor");
const {
  PREVIEW_RENDERER_VERSION,
  generatePresentationPreviewAssets,
} = require("../utils/presentationPreviewRenderer");
const githubService = require("./githubService");
const githubOAuthService = require("./githubOAuthService");
const {
  PERMISSION_SCOPES,
  normalizePermissionScope,
  buildSubmissionHashInput,
  computeSubmissionContentHash,
  resolveActorPermission,
  logSubmissionAudit,
  invalidateActiveApprovalsOnEdit,
} = require("./submissionAuthorizationService");

function assertNoPlaintextSecretsInEnvDocs(envDocs = "", fieldLabel = "Environment documentation") {
  if (!envDocs || typeof envDocs !== "string") return;
  const secretLeakRe =
    /(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|rzp_(?:live|test)_[A-Za-z0-9]{10,}|-----BEGIN\s+[A-Z0-9\s]*PRIVATE\s+KEY-----|mongodb(?:\+srv)?:\/\/[^:\s/]+:[^@\s/]+@|postgres(?:ql)?:\/\/[^:\s/]+:[^@\s/]+@|mysql:\/\/[^:\s/]+:[^@\s/]+@|redis:\/\/[^:\s/]*:[^@\s/]+@|Bearer\s+[A-Za-z0-9._-]{20,}|(?:[A-Z0-9_]*(?:SECRET|PASSWORD|PRIVATE_KEY|ACCESS_TOKEN|API_KEY|AUTH_TOKEN))\s*[:=]\s*["']?(?!your_|example|placeholder|changeme|<)[A-Za-z0-9/+._-]{12,}["']?)/i;
  if (secretLeakRe.test(envDocs)) {
    const err = new Error(
      `${fieldLabel} must describe variable names only (for example PORT, MONGO_URI) and must NOT contain live secrets, API keys, private keys, database credentials, or tokens.`
    );
    err.statusCode = 400;
    throw err;
  }
}

async function assertNoRunningRound2EvaluationLock(hackathonId, teamId, roundNum, submissionId = null) {
  if (roundNum <= 1) return;
  const ExecutionJob = require("../models/ExecutionJob");
  const EvaluationBatch = require("../models/EvaluationBatch");
  const activeStatuses = [
    "QUEUED", "PREPARING", "CLONING_SOURCE", "VALIDATING_SOURCE", "DETECTING_RUNTIME",
    "INSTALLING_DEPENDENCIES", "BUILDING", "RUNNING_TESTS", "STARTING_APPLICATION",
    "CAPTURING_EVIDENCE", "ANALYZING_RESULTS",
  ];
  const [activeExec, activeBatch] = await Promise.all([
    ExecutionJob.findOne({
      hackathon: hackathonId,
      team: teamId,
      roundNumber: roundNum,
      ...(submissionId ? { submission: submissionId } : {}),
      status: { $in: activeStatuses },
    }).lean(),
    EvaluationBatch.findOne({
      hackathon: hackathonId,
      roundNumber: roundNum,
      status: { $in: ["queued", "running"] },
    }).lean(),
  ]);
  if (activeExec || activeBatch) {
    const err = new Error(
      `Round ${roundNum} submission is temporarily locked while automated sandbox execution/AI evaluation is running.`
    );
    err.statusCode = 409;
    throw err;
  }
}

async function verifyRound2GithubPayload({ hackathonId, team, studentId, githubLink, branch = "", commitSha = "", demoLink = "", envDocs = "" }) {
  assertNoPlaintextSecretsInEnvDocs(envDocs);

  if (demoLink && String(demoLink).trim()) {
    try {
      const parsedDemo = new URL(String(demoLink).trim());
      if (parsedDemo.protocol !== "http:" && parsedDemo.protocol !== "https:") {
        const err = new Error("Demo URL must use http:// or https:// protocol.");
        err.statusCode = 400;
        throw err;
      }
    } catch (e) {
      const err = new Error(e.statusCode ? e.message : "Invalid Live Demo URL format.");
      err.statusCode = 400;
      throw err;
    }
  }

  const parsed = githubService.parseGithubUrl(githubLink);
  if (!parsed) {
    const err = new Error(
      "Invalid GitHub repository URL. Provide a valid repository link (e.g., https://github.com/owner/repo)."
    );
    err.statusCode = 400;
    throw err;
  }

  // Resolve current active verified team members' numeric GitHub IDs & OAuth tokens
  let hydratedTeam = team;
  if (
    team &&
    (
      !team.leader?.githubId && !team.leader?.githubUserId && !team.leader?.githubUsername ||
      (Array.isArray(team.members) && team.members.length > 0 && typeof team.members[0] === "string")
    )
  ) {
    hydratedTeam = await Team.findById(team._id)
      .populate("leader members", "githubId githubUserId githubUsername githubVerified")
      .lean()
      .catch(() => team);
  }
  const teamGithubUsernames = [];
  const teamMemberGithubIds = [];
  const addTeamMemberIdentity = (u) => {
    if (!u || typeof u !== "object") return;
    const numericId = String(u.githubId || u.githubUserId || "").trim();
    if (u.githubVerified !== false && /^\d+$/.test(numericId)) {
      teamMemberGithubIds.push(numericId);
    }
    if (u.githubUsername) teamGithubUsernames.push(u.githubUsername);
  };
  addTeamMemberIdentity(hydratedTeam?.leader);
  for (const m of hydratedTeam?.members || []) {
    addTeamMemberIdentity(m?.user || m);
  }

  const actorIdStr = studentId ? String(studentId) : "";
  const uniqueMemberIds = Array.from(new Set(teamMemberGithubIds));
  const uniqueUsernames = Array.from(new Set(teamGithubUsernames));
  const correlationId = `sub_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  try {
    // Strictly resolve ONLY the submitting actor's own GitHub OAuth token
    // (never fall back silently to another teammate's token or unauthenticated quota).
    const actorAuth = await githubOAuthService.resolveActorGithubToken(studentId, {
      correlationId,
      verifyRemoteIdentity: true,
    });

    const analysis = await githubService.analyzeRepository(parsed.canonicalUrl, {
      authToken: actorAuth.token,
      branch: branch || parsed.branchFromUrl || "",
      commitSha: commitSha || parsed.commitFromUrl || "",
      teamMemberGithubIds: uniqueMemberIds,
      teamGithubUsernames: uniqueUsernames,
      allowServerFallback: false,
      allowPublicServerToken: false,
      mode: "verify",
      correlationId,
      actorUserId: actorIdStr,
    });

    if (!analysis?.ownershipVerified) {
      const ownerErr = new Error(
        analysis?.ownershipNote ||
          "Repository ownership verification failed: repository owner's GitHub ID does not match any current verified team member."
      );
      ownerErr.statusCode = 403;
      ownerErr.errorCode = "GITHUB_OWNERSHIP_MISMATCH";
      throw ownerErr;
    }

    return {
      canonicalUrl: analysis.canonicalUrl,
      owner: analysis.owner,
      repoOwnerId: analysis.repoOwnerId || "",
      repoOwnerType: analysis.repoOwnerType || "",
      repo: analysis.repo,
      branch: analysis.resolvedBranch || branch || analysis.defaultBranch || "main",
      commitSha: analysis.commitSha || commitSha || "",
      visibility: analysis.visibility || "public",
      verified: true,
      verifiedAt: new Date(),
      verificationNote: analysis.ownershipNote || "Verified against GitHub API",
      accessMethod: analysis.accessMethod || "public",
      ownershipVerified: Boolean(analysis.ownershipVerified),
      detectedProjectFiles: analysis.detectedProjectFiles || [],
      inspectionPlan: analysis.inspectionPlan || null,
    };
  } catch (err) {
    // Reject hard errors (invalid URL, auth, permission, 404 nonexistent, commit not found, rate limit)
    if (
      err.statusCode === 400 ||
      err.statusCode === 401 ||
      err.statusCode === 403 ||
      err.statusCode === 404 ||
      err.statusCode === 429
    ) {
      throw err;
    }
    // Optional explicit offline bypass ONLY in non-production/non-staging when explicitly opted in
    if (!require("../config/env").isHardenedEnv() && process.env.ALLOW_OFFLINE_REPO_SUBMIT === "true") {
      return {
        canonicalUrl: parsed.canonicalUrl,
        owner: parsed.owner,
        repo: parsed.repo,
        branch: branch || parsed.branchFromUrl || "main",
        commitSha: commitSha || parsed.commitFromUrl || "",
        visibility: "unknown",
        verified: false,
        verifiedAt: null,
        verificationNote: `Offline verification fallback (${err.message})`,
        accessMethod: "unverified",
        ownershipVerified: false,
        detectedProjectFiles: [],
      };
    }
    throw err;
  }
}

// =============================================
// HELPER: formatWindowTime & evaluateSubmissionAvailability
// =============================================
const formatWindowTime = (d, tz) => {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (isNaN(dateObj.getTime())) return String(d);
  const targetTz = tz || "UTC";
  try {
    const primary = dateObj.toLocaleString("en-US", {
      timeZone: targetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
      timeZoneName: "short",
    });

    if (targetTz === "UTC") {
      const istFormatted = dateObj.toLocaleString("en-US", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      });
      return `${primary} (${istFormatted} IST)`;
    }

    return primary;
  } catch (_) {}
  return dateObj.toLocaleString();
};

const evaluateSubmissionAvailability = (targetRound, hackathon, now = new Date()) => {
  const current = now instanceof Date ? now : new Date(now);
  const currentTime = current.getTime();

  if (!targetRound) {
    return {
      isOpen: false,
      statusCode: 404,
      roundState: "draft",
      reason: "ROUND_NOT_FOUND",
      message: "Review round not found for this hackathon.",
    };
  }

  // Round lifecycle: must be active (or explicitly scheduled for future opening display)
  if (targetRound.status !== "active") {
    const startMs = targetRound.startAt ? new Date(targetRound.startAt).getTime() : null;
    if (targetRound.autoOpenOnSchedule && startMs && currentTime < startMs) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "scheduled",
        reason: "WINDOW_NOT_OPEN",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are scheduled and will open on ${formatWindowTime(targetRound.startAt, tz)}.`,
        opensAt: targetRound.startAt,
      };
    }
    return {
      isOpen: false,
      statusCode: 400,
      roundState: targetRound.status === "completed" ? "closed" : "draft",
      reason: "ROUND_NOT_ACTIVE",
      message: `Round ${targetRound.roundNumber} ("${targetRound.title}") is not active. Submissions are only accepted when the round is active.`,
    };
  }

  // Round start time gate: cannot submit before submission window opens
  if (targetRound.startAt) {
    const startTime = new Date(targetRound.startAt).getTime();
    if (currentTime < startTime) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "scheduled",
        reason: "WINDOW_NOT_OPEN",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") have not opened yet. Window opens on ${formatWindowTime(targetRound.startAt, tz)}.`,
        opensAt: targetRound.startAt,
      };
    }
  }

  // Round deadline enforcement
  const deadline = targetRound.deadline || targetRound.endAt;
  if (deadline) {
    const deadlineTime = new Date(deadline).getTime();
    if (currentTime > deadlineTime) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "closed",
        reason: "DEADLINE_PASSED",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") closed on ${formatWindowTime(deadline, tz)}. The deadline has passed.`,
        closedAt: deadline,
      };
    }
  }

  // Submission window: must be open
  if (targetRound.submissionStatus !== "open") {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "ROUND_SUBMISSIONS_CLOSED",
      message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are currently closed. Wait for the Organizer to open submissions.`,
    };
  }

  // Global hackathon submission gate
  if (hackathon && hackathon.submissionStatus !== "open") {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "PORTAL_CLOSED",
      message: "The submission portal is currently closed. Wait for the Organizer to open submissions.",
    };
  }

  // Global hackathon status gate
  if (hackathon && !["open", "ongoing", "reviewing"].includes(hackathon.status)) {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "HACKATHON_NOT_OPEN",
      message: `Submissions are only accepted when hackathon status is "open", "ongoing", or "reviewing". Current status: "${hackathon.status}".`,
    };
  }

  return {
    isOpen: true,
    statusCode: 200,
    roundState: "open",
    reason: "OPEN",
    message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are open.`,
  };
};



// =============================================
// HELPER: runGates(hackathonId, studentId, options)
// =============================================
// Runs the validation gates shared by
// createOrUpdateDraft and submitProject.
//
// Returns: { hackathon, registration, team }
// Throws:  Error with .statusCode attached
//
// Options:
//   checkSubmissionWindow (default: true)
//   → When false, skips GATE 4 and GATE 5.
//   → Used by getSubmission so a team can still
const runGates = async (hackathonId, studentId, options = {}) => {
  const { checkSubmissionWindow = true, roundId = null, roundNumber = null } = options;

  // ------------------------------------------
  // GATE 1: Hackathon must exist
  // ------------------------------------------
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // ------------------------------------------
  // GATE 1b: Student GitHub Verification check
  // ------------------------------------------
  const User = require("../models/User");
  const student = await User.findById(studentId);
  if (!student) {
    const err = new Error("Student account not found");
    err.statusCode = 404;
    throw err;
  }
  if (student.role === "student" && !student.githubVerified && !student.githubId) {
    const err = new Error(
      "GitHub account verification is required before submitting. Please connect and verify your GitHub account in Settings."
    );
    err.statusCode = 403;
    throw err;
  }

  // ------------------------------------------
  // GATE 2: Teams must be formed or round active
  // (Read-only callers passing checkSubmissionWindow:false must NEVER mutate Hackathon!)
  // ------------------------------------------
  if (!hackathon.teamsFormed) {
    if (
      hackathon.status === "ongoing" ||
      hackathon.status === "reviewing" ||
      hackathon.submissionStatus === "open" ||
      (!hackathon.minTeamSize || hackathon.minTeamSize <= 1)
    ) {
      if (checkSubmissionWindow) {
        hackathon.teamsFormed = true;
        await hackathon.save();
      }
    } else if (checkSubmissionWindow) {
      const err = new Error(
        "Submissions are not yet open. Teams have not been formed for this hackathon."
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 3: Hackathon status check
  // ------------------------------------------
  if (checkSubmissionWindow) {
    if (!["open", "ongoing", "reviewing"].includes(hackathon.status)) {
      const err = new Error(
        `Submissions are only accepted when hackathon status is "open", "ongoing", or "reviewing". ` +
        `Current status: "${hackathon.status}".`
      );
      err.statusCode = 400;
      throw err;
    }
    if (hackathon.status === "open") {
      hackathon.status = "ongoing";
      await hackathon.save();
    }
  }

  // ------------------------------------------
  // Resolve Target Round
  // ------------------------------------------
  const ReviewRound = require("../models/ReviewRound");
  let targetRound = null;

  if (roundId) {
    targetRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  } else if (roundNumber) {
    targetRound = await ReviewRound.findOne({ roundNumber, hackathon: hackathonId });
  } else if (hackathon.currentReviewRound) {
    targetRound = await ReviewRound.findById(hackathon.currentReviewRound);
  } else {
    // Look for active round with open submissions, or the first active round, or round 1
    targetRound = await ReviewRound.findOne({ hackathon: hackathonId, status: "active", submissionStatus: "open" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId, status: "active" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 });
  }

  if (checkSubmissionWindow) {
    try {
      const { reconcileRoundWindowState } = require("./reviewRoundService");
      if (targetRound && typeof reconcileRoundWindowState === "function") {
        await reconcileRoundWindowState(targetRound, hackathon, new Date());
      }
    } catch (_) {}
    const availability = evaluateSubmissionAvailability(targetRound, hackathon, new Date());
    if (!availability.isOpen) {
      if (availability.reason === "DEADLINE_PASSED" && targetRound?._id) {
        try {
          const { autoCloseExpiredSubmissionWindow } = require("./roundTimerService");
          autoCloseExpiredSubmissionWindow(targetRound._id).catch(() => {});
        } catch (_) {}
      }
      const err = new Error(availability.message);
      err.statusCode = availability.statusCode || 400;
      err.reason = availability.reason;
      err.errorCode =
        availability.reason === "DEADLINE_PASSED"
          ? "SUBMISSION_DEADLINE_PASSED"
          : availability.reason === "ROUND_NOT_FOUND"
          ? "ROUND_NOT_FOUND"
          : "ROUND_NOT_OPEN";
      if (availability.opensAt) err.opensAt = availability.opensAt;
      if (availability.closedAt) err.closedAt = availability.closedAt;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 6: Student must belong to a registered team
  // ------------------------------------------
  const registration = await Registration.findOne({
    student: studentId,
    hackathon: hackathonId,
    status: "registered",
  }).populate("team");

  if (!registration) {
    const err = new Error("You are not registered for this hackathon.");
    err.statusCode = 403;
    throw err;
  }

  if (!registration.team) {
    if (!hackathon.minTeamSize || hackathon.minTeamSize <= 1) {
      const student = await User.findById(studentId);
      const teamCount = await Team.countDocuments({ hackathon: hackathonId });
      const autoInviteCode = await generateUniqueInviteCode(hackathonId);
      const autoTeam = await Team.create({
        hackathon: hackathonId,
        teamNumber: teamCount + 1,
        teamName: `${student?.name || "Student"} (Solo)`,
        members: [studentId],
        formationMode: "manual",
        formedByAI: false,
        isSoloTeam: true,
        createdBy: studentId,
        leader: studentId,
        status: "active",
        currentQualifiedRound: 1,
        inviteCode: autoInviteCode,
        inviteCodeStatus: "active",
        inviteCodeCreatedAt: new Date(),
      });
      registration.team = autoTeam;
      await Registration.findByIdAndUpdate(registration._id, { team: autoTeam._id });
    } else {
      const err = new Error(
        "You have not been assigned to a team yet. Team formation may still be in progress."
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 7: Student must be a member of their team
  // ------------------------------------------
  const team = await Team.findById(registration.team?._id || registration.team);

  if (!team || team.status === "deleted") {
    const err = new Error(
      "Your assigned team could not be found. Please contact the Organizer."
    );
    err.statusCode = 404;
    throw err;
  }

  const isMember =
    (team.members || []).some((m) => resolveTeamMemberId(m) === String(studentId)) ||
    resolveTeamMemberId(team.leader) === String(studentId) ||
    resolveTeamMemberId(team.createdBy) === String(studentId);

  if (!isMember) {
    const err = new Error(
      "You are not listed as a member of your assigned team. Please contact the Organizer."
    );
    err.statusCode = 403;
    throw err;
  }

  // ------------------------------------------
  // GATE 7b: Team Leader & Scoped Delegation Permissions
  // ------------------------------------------
  const resolvedRoundNum = targetRound ? targetRound.roundNumber : Number(roundNumber || 1);
  const actorPermission = await resolveActorPermission(
    hackathonId,
    team,
    studentId,
    resolvedRoundNum
  );

  if (options.requireLeader === true && !actorPermission.isLeader) {
    const err = new Error(
      `Only the authorized Team Leader (${actorPermission.leaderName}) can perform this action.`
    );
    err.statusCode = 403;
    throw err;
  }

  if (options.requireWriteAccess !== false && options.requireLeader !== false && !actorPermission.canEditDraft) {
    const err = new Error(
      `Only your Team Leader (${actorPermission.leaderName}) or an authorized delegated member can prepare or modify this round submission.`
    );
    err.statusCode = 403;
    err.errorCode =
      actorPermission.delegationStatus === "revoked"
        ? "DELEGATED_ACCESS_REVOKED"
        : "DELEGATED_ACCESS_NOT_FOUND";
    throw err;
  }

  // ------------------------------------------
  // GATE 8: Qualification Eligibility for target round (write actions only; reads allowed for historical Round 1 access!)
  // ------------------------------------------
  if (targetRound && checkSubmissionWindow) {
    const qualifiedRound = team.currentQualifiedRound || 1;

    // Check if team was eliminated or disqualified
    if (team.status === "eliminated" || team.status === "disqualified") {
      const err = new Error(
        `Your team (${team.status}) is not eligible to submit to Round ${targetRound.roundNumber}.`
      );
      err.statusCode = 403;
      throw err;
    }

    // Check round number against team's qualified round
    if (targetRound.roundNumber > qualifiedRound) {
      const err = new Error(
        `Your team is not qualified for Round ${targetRound.roundNumber} ("${targetRound.title}"). ` +
        `You must qualify in Round ${targetRound.roundNumber - 1} first.`
      );
      err.statusCode = 403;
      throw err;
    }

    if (targetRound.roundNumber > 1) {
      const prevRoundNum = targetRound.roundNumber - 1;
      const prevStanding = (team.roundStatus || []).find(
        (rs) => Number(rs.roundNumber) === prevRoundNum
      );
      if (
        prevStanding &&
        ["not_qualified", "eliminated", "not_advanced", "rejected", "disqualified", "pending", "on_hold"].includes(prevStanding.status)
      ) {
        const err = new Error(
          `Your team did not qualify in Round ${prevRoundNum} and cannot access Round ${targetRound.roundNumber} submissions.`
        );
        err.statusCode = 403;
        throw err;
      }

      const prevRoundDoc = await ReviewRound.findOne({
        hackathon: hackathonId,
        roundNumber: prevRoundNum,
      }).select("resultsPublished isPublished").lean().catch(() => null);

      if (
        prevRoundDoc &&
        (prevRoundDoc.resultsPublished || prevRoundDoc.isPublished) &&
        (!prevStanding || prevStanding.status !== "qualified")
      ) {
        const err = new Error(
          `Only teams explicitly qualified in published Round ${prevRoundNum} results can access Round ${targetRound.roundNumber}.`
        );
        err.statusCode = 403;
        throw err;
      }
    }
  }

  // All gates passed — return what the caller needs
  return { hackathon, registration, team, targetRound, actorPermission };
};


// Helper: infer normalized file type extension safely from metadata
function inferFileTypeFromMeta(fileMeta = {}) {
  const explicit = String(fileMeta?.fileType || "").toLowerCase().trim();
  if (explicit) return explicit;
  const name = String(fileMeta?.storedName || fileMeta?.originalName || "").toLowerCase().trim();
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx >= 0 && dotIdx < name.length - 1) {
    return name.slice(dotIdx + 1);
  }
  const mime = String(fileMeta?.mimeType || "").toLowerCase();
  if (mime.includes("presentationml")) return "pptx";
  if (mime.includes("ms-powerpoint")) return "ppt";
  if (mime.includes("pdf")) return "pdf";
  return "";
}

function buildPreviewSummaryMetadata(manifest) {
  if (!manifest) return null;
  return {
    status: manifest.status || "failed",
    format: manifest.format || "unknown",
    renderer: manifest.renderer || "none",
    rendererVersion: manifest.rendererVersion || PREVIEW_RENDERER_VERSION,
    slideCount: Number(manifest.slideCount || 0),
    width: Number(manifest.width || 960),
    height: Number(manifest.height || 540),
    documentVersion: Number(manifest.documentVersion || 1),
    warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
    errorMessage: manifest.errorMessage || "",
    generatedAt: manifest.generatedAt || new Date().toISOString(),
  };
}

function resolvePreviewStorageOpts(fileMeta, manifest = null) {
  const hasTigrisKey = Boolean(
    fileMeta?.storageKey || fileMeta?.previewStoragePrefix || manifest?.previewStoragePrefix
  );
  const provider =
    fileMeta?.storageProvider === "tigris" || fileMeta?.storageProvider === "local"
      ? fileMeta.storageProvider
      : hasTigrisKey
      ? "tigris"
      : "local";
  return {
    storageProvider: provider,
    storageBucket: fileMeta?.storageBucket || undefined,
    previewStoragePrefix:
      fileMeta?.previewStoragePrefix || manifest?.previewStoragePrefix || undefined,
  };
}

// Helper: generate & persist separate preview assets without altering the original file
async function generateAndPersistPreviewForFile({ hackathonId, teamId, fileMeta, buffer }) {
  const fileType = inferFileTypeFromMeta(fileMeta);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));
  if (!["pptx", "ppt", "pdf"].includes(fileType)) {
    return null;
  }

  try {
    const rendered = await generatePresentationPreviewAssets(fileType, buffer);
    const format =
      rendered.status === "ready"
        ? rendered.renderer === "native_pdf" || rendered.renderer === "libreoffice_pdf"
          ? "pdf"
          : "svg_slides"
        : fileType;

    const manifest = {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || MIME_BY_TYPE[fileType] || "application/octet-stream",
      sizeBytes: Number(fileMeta.sizeBytes || (Buffer.isBuffer(buffer) ? buffer.length : 0)),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: rendered.status,
      format,
      renderer: rendered.renderer || "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: Number(rendered.slideCount || 0),
      width: Number(rendered.width || 960),
      height: Number(rendered.height || 540),
      slides: (rendered.slides || []).map((s) => ({
        slideNumber: s.slideNumber,
        assetName: s.assetName || `slide-${s.slideNumber}.svg`,
        title: s.title || "",
        hasNotes: Boolean(s.hasNotes),
      })),
      warnings: rendered.warnings || [],
      errorMessage: rendered.errorMessage || "",
      generatedAt: new Date().toISOString(),
    };

    const slideAssets = (rendered.slides || []).map((s) => ({
      assetName: s.assetName || `slide-${s.slideNumber}.svg`,
      buffer: s.buffer,
      svg: s.svg,
    }));

    const previewStorageOpts = resolvePreviewStorageOpts(fileMeta);
    const storedManifest = await storePresentationPreviewAssets(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      {
        manifest,
        slideAssets,
        pdfBuffer: rendered.pdfBuffer || null,
      },
      previewStorageOpts
    );

    return storedManifest || manifest;
  } catch (err) {
    const failedManifest = {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || "",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "failed",
      format: fileType,
      renderer: "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      warnings: [],
      errorMessage: err?.message || "Failed to generate presentation preview.",
      generatedAt: new Date().toISOString(),
    };
    try {
      const previewStorageOpts = resolvePreviewStorageOpts(fileMeta);
      const storedFailed = await storePresentationPreviewAssets(
        hackathonId,
        teamId,
        fileMeta.fileId,
        docVersion,
        {
          manifest: failedManifest,
          slideAssets: [],
        },
        previewStorageOpts
      );
      return storedFailed || failedManifest;
    } catch (_ignore) {
      // Do not fail upload or request on preview persistence errors
    }
    return failedManifest;
  }
}

// Helper: safe file deletion when no historical version or active approval references it
async function cleanupUnreferencedStoredFile(hackathonId, teamId, storedNameOrMeta, oldFileMeta = null) {
  const meta = oldFileMeta || (storedNameOrMeta && typeof storedNameOrMeta === "object" ? storedNameOrMeta : null);
  const storedName =
    typeof storedNameOrMeta === "string" ? storedNameOrMeta : String(meta?.storedName || "");
  const storageKey = String(meta?.storageKey || "");
  if (!storedName && !storageKey) return;

  const submissionClauses = [];
  if (storedName) {
    submissionClauses.push(
      { "presentationFile.storedName": storedName },
      { "supportingDocuments.storedName": storedName },
      { "roundSubmissions.presentationFile.storedName": storedName },
      { "roundSubmissions.supportingDocuments.storedName": storedName }
    );
  }
  if (storageKey) {
    submissionClauses.push(
      { "presentationFile.storageKey": storageKey },
      { "supportingDocuments.storageKey": storageKey },
      { "roundSubmissions.presentationFile.storageKey": storageKey },
      { "roundSubmissions.supportingDocuments.storageKey": storageKey }
    );
  }

  const usedInSubmission = await Submission.exists({
    hackathon: hackathonId,
    team: teamId,
    $or: submissionClauses,
  });
  if (usedInSubmission) return;

  const refClauses = [];
  if (storedName) {
    refClauses.push(
      { "presentationFile.storedName": storedName },
      { "supportingDocuments.storedName": storedName }
    );
  }
  if (storageKey) {
    refClauses.push(
      { "presentationFile.storageKey": storageKey },
      { "supportingDocuments.storageKey": storageKey }
    );
  }

  const usedInVersion = await SubmissionVersion.exists({
    hackathon: hackathonId,
    team: teamId,
    $or: refClauses,
  });
  if (usedInVersion) return;

  const approvalClauses = [];
  if (storedName) {
    approvalClauses.push(
      { "snapshot.presentationFile.storedName": storedName },
      { "snapshot.supportingDocuments.storedName": storedName }
    );
  }
  if (storageKey) {
    approvalClauses.push(
      { "snapshot.presentationFile.storageKey": storageKey },
      { "snapshot.supportingDocuments.storageKey": storageKey }
    );
  }

  const usedInApproval = await SubmissionApprovalRequest.exists({
    hackathon: hackathonId,
    team: teamId,
    status: { $in: ["awaiting_approval", "approved", "submitted"] },
    $or: approvalClauses,
  });
  if (usedInApproval) return;

  await deleteStoredFileIfExists(hackathonId, teamId, meta || storedName);
  if (meta?.fileId) {
    await deletePresentationPreviewAssets(
      hackathonId,
      teamId,
      meta.fileId,
      meta.documentVersion || 1,
      {
        storageProvider: meta.storageProvider || undefined,
        storageBucket: meta.storageBucket || undefined,
        previewStoragePrefix: meta.previewStoragePrefix || undefined,
      }
    );
  }
}

// Helper: assert submission is writable (not immutable, not evaluated, and respects resubmissionPolicy)
function assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound) {
  if (prevEntry && prevEntry.isImmutable) {
    const err = new Error(
      `Round ${roundNum} submission is finalized and immutable. Modifications are not permitted.`
    );
    err.statusCode = 400;
    throw err;
  }
  const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
  const isEvaluatedOnTeam =
    teamRound &&
    ["qualified", "not_qualified", "evaluated", "disqualified"].includes(
      teamRound.status || teamRound.qualificationStatus
    );
  const isEvaluatedOnSubmission =
    prevEntry &&
    prevEntry.status === "submitted" &&
    ["qualified", "not_qualified"].includes(prevEntry.qualificationStatus);

  if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
    const err = new Error(
      `Round ${roundNum} has already been finalized and evaluated. Changes are not permitted.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (prevEntry && prevEntry.status === "submitted") {
    const policy = targetRound?.resubmissionPolicy || { allowResubmission: true, maxAttempts: 3 };
    if (policy.allowResubmission === false) {
      const err = new Error(
        `Submission for Round ${roundNum} is locked and resubmissions are disabled.`
      );
      err.statusCode = 400;
      throw err;
    }
    const attempts = prevEntry.submissionAttemptCount || 1;
    const maxAttempts = Number(policy.maxAttempts || 3);
    if (attempts >= maxAttempts) {
      const err = new Error(
        `Maximum submission attempts (${maxAttempts}) reached for Round ${roundNum}.`
      );
      err.statusCode = 400;
      throw err;
    }
  }
}

// Helper: normalize optional external references list
function normalizeExternalReferences(refs) {
  if (!Array.isArray(refs)) return [];
  return refs
    .map((r) => ({
      label: typeof r?.label === "string" ? r.label.trim().slice(0, 100) : "",
      url: typeof r?.url === "string" ? r.url.trim().slice(0, 500) : "",
      category: typeof r?.category === "string" ? r.category.trim().slice(0, 60) : "reference",
    }))
    .filter((r) => r.url || r.label);
}


// =============================================
// 1. createOrUpdateDraft
// =============================================
const createOrUpdateDraft = async (hackathonId, studentId, data = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const {
    title,
    projectTitle,
    description,
    additionalExplanation,
    githubLink,
    branch,
    commitSha,
    setupInstructions,
    envDocs,
    demoLink,
    presentationLink,
    videoLink,
    attachments,
    problemStatementText,
    proposedSolution,
    coreInnovation,
    expectedImpact,
    pitchDeckUrl,
    ideaDocumentUrl,
    architectureDocumentUrl,
    implementationApproach,
    techStack,
    modelDetails,
    externalReferences,
  } = data;

  const existingSubmission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(data?.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;
  await assertNoRunningRound2EvaluationLock(hackathonId, team._id, roundNum, existingSubmission?._id);
  const maxTitleLength = hackathon.submissionConfig?.maxTitleLength || 120;

  const norm = (v) => (typeof v === "string" ? v.trim() : "");
  const normStack = (v) => {
    if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [];
  };

  const incomingTitle = title !== undefined ? title : projectTitle;
  const incomingDesc = description !== undefined ? description : additionalExplanation;

  let resolvedDescription = norm(incomingDesc);
  const pText = norm(problemStatementText);
  const pSol = norm(proposedSolution);
  const pInnov = norm(coreInnovation);
  const pImpact = norm(expectedImpact);
  if (!resolvedDescription && roundNum !== 1 && (pSol || pText)) {
    const parts = [];
    if (pText) parts.push(`Problem Statement: ${pText}`);
    if (pSol) parts.push(`Proposed Solution: ${pSol}`);
    if (pInnov) parts.push(`Core Innovation & Expected Impact: ${pInnov}`);
    resolvedDescription = parts.join("\n\n");
  }

  const resolvedPitchDeck = norm(pitchDeckUrl) || norm(presentationLink);
  const resolvedPresentation = norm(presentationLink) || norm(pitchDeckUrl);

  // ------------------------------------------
  // CREATE: No submission exists yet
  // ------------------------------------------
  if (!existingSubmission) {
    const resolvedTitle = norm(incomingTitle);
    if (!resolvedTitle) {
      const err = new Error("Project title is required to create a draft.");
      err.statusCode = 400;
      throw err;
    }
    if (resolvedTitle.length > maxTitleLength) {
      const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
      err.statusCode = 400;
      throw err;
    }

    const extRefs = normalizeExternalReferences(externalReferences);
    const contentHash = computeSubmissionContentHash(
      buildSubmissionHashInput({
        title: resolvedTitle,
        description: resolvedDescription,
        externalReferences: extRefs,
        pitchDeckUrl: resolvedPitchDeck,
        presentationLink: resolvedPresentation,
        githubLink: norm(githubLink),
        branch: norm(branch),
        commitSha: norm(commitSha),
        setupInstructions: norm(setupInstructions),
        envDocs: norm(envDocs),
        demoLink: norm(demoLink),
        videoLink: norm(videoLink),
        problemStatementText: pText,
        proposedSolution: pSol,
        coreInnovation: pInnov,
        expectedImpact: pImpact,
        ideaDocumentUrl: norm(ideaDocumentUrl),
        architectureDocumentUrl: norm(architectureDocumentUrl),
        implementationApproach: norm(implementationApproach),
        techStack: normStack(techStack),
        modelDetails: norm(modelDetails),
        attachments: attachments || [],
      })
    );

    assertNoPlaintextSecretsInEnvDocs(norm(envDocs));
    assertNoPlaintextSecretsInEnvDocs(norm(setupInstructions), "Setup instructions");
    const roundEntry = {
      round: roundObjId,
      roundNumber: roundNum,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: norm(githubLink),
      branch: norm(branch),
      commitSha: norm(commitSha),
      setupInstructions: norm(setupInstructions),
      envDocs: norm(envDocs),
      demoLink: norm(demoLink),
      presentationLink: resolvedPresentation,
      videoLink: norm(videoLink),
      problemStatementText: pText,
      proposedSolution: pSol,
      coreInnovation: pInnov,
      expectedImpact: pImpact,
      pitchDeckUrl: resolvedPitchDeck,
      ideaDocumentUrl: norm(ideaDocumentUrl),
      architectureDocumentUrl: norm(architectureDocumentUrl),
      implementationApproach: norm(implementationApproach),
      techStack: normStack(techStack),
      modelDetails: norm(modelDetails),
      attachments: attachments || [],
      externalReferences: extRefs,
      presentationFile: null,
      supportingDocuments: [],
      status: "draft",
      approvalStatus: "draft",
      qualificationStatus: "pending",
      submissionAttemptCount: 0,
      contentHash,
      version: 1,
      submittedBy: studentId,
      submittedAt: null,
    };

    const submission = await Submission.create({
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      roundNumber: roundNum,
      submittedBy: studentId,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: norm(githubLink),
      demoLink: norm(demoLink),
      presentationLink: resolvedPresentation,
      videoLink: norm(videoLink),
      problemStatementText: pText,
      proposedSolution: pSol,
      coreInnovation: pInnov,
      expectedImpact: pImpact,
      pitchDeckUrl: resolvedPitchDeck,
      ideaDocumentUrl: norm(ideaDocumentUrl),
      architectureDocumentUrl: norm(architectureDocumentUrl),
      implementationApproach: norm(implementationApproach),
      techStack: normStack(techStack),
      modelDetails: norm(modelDetails),
      attachments: attachments || [],
      externalReferences: extRefs,
      contentHash,
      status: "draft",
      approvalStatus: "draft",
      version: 1,
      roundSubmissions: [roundEntry],
    });

    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      userId: studentId,
      userRoleAtTime: actorPermission.effectiveRole,
      action: "DRAFT_CREATED",
      submissionVersion: 1,
      metadata: { title: resolvedTitle },
    });

    return {
      action: "created",
      submission,
    };
  }

  // ------------------------------------------
  // UPDATE: Submission already exists
  // ------------------------------------------
  const roundSubmissions = existingSubmission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex(
    (rs) => rs.roundNumber === roundNum
  );
  const prevRound = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;

  assertRoundEditableForDraft(team, prevRound, roundNum, targetRound);

  const resolvedTitle =
    incomingTitle !== undefined
      ? norm(incomingTitle)
      : prevRound
      ? prevRound.title
      : existingSubmission.title;

  if (!resolvedTitle) {
    const err = new Error("Project title cannot be empty.");
    err.statusCode = 400;
    throw err;
  }
  if (resolvedTitle.length > maxTitleLength) {
    const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
    err.statusCode = 400;
    throw err;
  }

  const nextDesc =
    incomingDesc !== undefined || (roundNum !== 1 && (pSol || pText))
      ? resolvedDescription
      : prevRound
      ? prevRound.description
      : existingSubmission.description;

  const nextExtRefs =
    externalReferences !== undefined
      ? normalizeExternalReferences(externalReferences)
      : prevRound?.externalReferences || existingSubmission.externalReferences || [];

  const nextPresFile = prevRound?.presentationFile?.fileId
    ? prevRound.presentationFile
    : existingSubmission.presentationFile || null;

  const nextSupportingDocs =
    prevRound?.supportingDocuments?.length
      ? prevRound.supportingDocuments
      : existingSubmission.supportingDocuments || [];

  const nextVersion = prevRound ? (prevRound.version || 1) + 1 : (existingSubmission.version || 1) + 1;

  const nextGithubLink =
    githubLink !== undefined
      ? norm(githubLink)
      : prevRound
      ? prevRound.githubLink
      : (roundNum === 1 ? existingSubmission.githubLink : "");
  const nextBranch =
    branch !== undefined
      ? norm(branch)
      : prevRound?.branch || "";
  const nextCommitSha =
    commitSha !== undefined
      ? norm(commitSha)
      : prevRound?.commitSha || "";
  const repoFieldsChanged =
    nextGithubLink !== String(prevRound?.githubLink || "") ||
    nextBranch !== String(prevRound?.branch || "") ||
    nextCommitSha !== String(prevRound?.commitSha || "");

  const updatedRoundEntry = {
    round: roundObjId,
    roundNumber: roundNum,
    title: resolvedTitle,
    description: nextDesc,
    githubLink: nextGithubLink,
    branch: nextBranch,
    commitSha: nextCommitSha,
    setupInstructions:
      setupInstructions !== undefined
        ? norm(setupInstructions)
        : prevRound?.setupInstructions || "",
    envDocs:
      envDocs !== undefined
        ? norm(envDocs)
        : prevRound?.envDocs || "",
    // Clear stale verification whenever repo URL, branch, or commit changes in draft!
    repoOwner: repoFieldsChanged ? "" : (prevRound?.repoOwner || ""),
    repoOwnerId: repoFieldsChanged ? "" : (prevRound?.repoOwnerId || ""),
    repoOwnerType: repoFieldsChanged ? "" : (prevRound?.repoOwnerType || ""),
    repoName: repoFieldsChanged ? "" : (prevRound?.repoName || ""),
    repoVisibility: repoFieldsChanged ? "" : (prevRound?.repoVisibility || ""),
    repoVerified: repoFieldsChanged ? false : Boolean(prevRound?.repoVerified),
    repoVerifiedAt: repoFieldsChanged ? null : (prevRound?.repoVerifiedAt || null),
    repoVerificationNote: repoFieldsChanged ? "Repository details edited — re-verification required before submission." : (prevRound?.repoVerificationNote || ""),
    repoAccessMethod: repoFieldsChanged ? "" : (prevRound?.repoAccessMethod || ""),
    ownershipVerified: repoFieldsChanged ? false : Boolean(prevRound?.ownershipVerified),
    detectedProjectFiles: repoFieldsChanged ? [] : (prevRound?.detectedProjectFiles || []),
    repoInspection: repoFieldsChanged ? null : (prevRound?.repoInspection || null),
    demoLink:
      demoLink !== undefined
        ? norm(demoLink)
        : prevRound
        ? prevRound.demoLink
        : (roundNum === 1 ? existingSubmission.demoLink : ""),
    presentationLink:
      presentationLink !== undefined || pitchDeckUrl !== undefined
        ? resolvedPresentation
        : prevRound
        ? prevRound.presentationLink
        : existingSubmission.presentationLink,
    videoLink:
      videoLink !== undefined
        ? norm(videoLink)
        : prevRound
        ? prevRound.videoLink
        : existingSubmission.videoLink,
    problemStatementText:
      problemStatementText !== undefined
        ? pText
        : prevRound?.problemStatementText || existingSubmission.problemStatementText || "",
    proposedSolution:
      proposedSolution !== undefined
        ? pSol
        : prevRound?.proposedSolution || existingSubmission.proposedSolution || "",
    coreInnovation:
      coreInnovation !== undefined
        ? pInnov
        : prevRound?.coreInnovation || existingSubmission.coreInnovation || "",
    expectedImpact:
      expectedImpact !== undefined
        ? pImpact
        : prevRound?.expectedImpact || existingSubmission.expectedImpact || "",
    pitchDeckUrl:
      pitchDeckUrl !== undefined || presentationLink !== undefined
        ? resolvedPitchDeck
        : prevRound?.pitchDeckUrl || existingSubmission.pitchDeckUrl || "",
    ideaDocumentUrl:
      ideaDocumentUrl !== undefined
        ? norm(ideaDocumentUrl)
        : prevRound?.ideaDocumentUrl || existingSubmission.ideaDocumentUrl || "",
    architectureDocumentUrl:
      architectureDocumentUrl !== undefined
        ? norm(architectureDocumentUrl)
        : prevRound?.architectureDocumentUrl || existingSubmission.architectureDocumentUrl || "",
    implementationApproach:
      implementationApproach !== undefined
        ? norm(implementationApproach)
        : prevRound?.implementationApproach || existingSubmission.implementationApproach || "",
    techStack:
      techStack !== undefined
        ? normStack(techStack)
        : prevRound?.techStack || existingSubmission.techStack || [],
    modelDetails:
      modelDetails !== undefined
        ? norm(modelDetails)
        : prevRound?.modelDetails || existingSubmission.modelDetails || "",
    attachments:
      attachments !== undefined
        ? attachments
        : prevRound
        ? prevRound.attachments
        : existingSubmission.attachments,
    presentationFile: nextPresFile,
    supportingDocuments: nextSupportingDocs,
    externalReferences: nextExtRefs,
    submissionAttemptCount: prevRound?.submissionAttemptCount || 0,
    status: "draft",
    approvalStatus: prevRound?.approvalStatus || existingSubmission.approvalStatus || "draft",
    qualificationStatus: prevRound ? prevRound.qualificationStatus : "pending",
    version: nextVersion,
    submittedBy: studentId,
    submittedAt: null,
  };

  assertNoPlaintextSecretsInEnvDocs(updatedRoundEntry.envDocs);
  assertNoPlaintextSecretsInEnvDocs(updatedRoundEntry.setupInstructions, "Setup instructions");
  if (prevRound?.isImmutable) {
    updatedRoundEntry.isImmutable = true;
  }
  const newContentHash = computeSubmissionContentHash(
    buildSubmissionHashInput(updatedRoundEntry, existingSubmission)
  );
  const oldContentHash = prevRound
    ? computeSubmissionContentHash(buildSubmissionHashInput(prevRound, existingSubmission))
    : existingSubmission.contentHash || "";
  const contentChanged = !prevRound || newContentHash !== oldContentHash;

  if (!contentChanged) {
    return {
      action: "unchanged",
      submission: existingSubmission,
    };
  }

  updatedRoundEntry.approvalStatus = "draft";
  updatedRoundEntry.contentHash = newContentHash;

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx] = updatedRoundEntry;
  } else {
    roundSubmissions.push(updatedRoundEntry);
  }

  const hasExistingRound1 =
    (existingSubmission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
    (Number(existingSubmission.roundNumber || 1) === 1 &&
      Boolean(existingSubmission.presentationFile?.fileId || existingSubmission.submittedAt || existingSubmission.title));
  const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

  const updates = shouldPreserveTopLevel
    ? { roundSubmissions }
    : {
        round: roundObjId,
        roundNumber: roundNum,
        submittedBy: studentId,
        status: "draft",
        approvalStatus: "draft",
        contentHash: newContentHash,
        roundSubmissions,
        title: updatedRoundEntry.title,
        description: updatedRoundEntry.description,
      };
  if (!shouldPreserveTopLevel) {
    if (githubLink !== undefined) updates.githubLink = updatedRoundEntry.githubLink;
    if (demoLink !== undefined) updates.demoLink = updatedRoundEntry.demoLink;
    if (presentationLink !== undefined || pitchDeckUrl !== undefined) {
      updates.presentationLink = updatedRoundEntry.presentationLink;
      updates.pitchDeckUrl = updatedRoundEntry.pitchDeckUrl;
    }
    if (videoLink !== undefined) updates.videoLink = updatedRoundEntry.videoLink;
    if (problemStatementText !== undefined) updates.problemStatementText = updatedRoundEntry.problemStatementText;
    if (proposedSolution !== undefined) updates.proposedSolution = updatedRoundEntry.proposedSolution;
    if (coreInnovation !== undefined) updates.coreInnovation = updatedRoundEntry.coreInnovation;
    if (expectedImpact !== undefined) updates.expectedImpact = updatedRoundEntry.expectedImpact;
    if (ideaDocumentUrl !== undefined) updates.ideaDocumentUrl = updatedRoundEntry.ideaDocumentUrl;
    if (architectureDocumentUrl !== undefined) updates.architectureDocumentUrl = updatedRoundEntry.architectureDocumentUrl;
    if (implementationApproach !== undefined) updates.implementationApproach = updatedRoundEntry.implementationApproach;
    if (techStack !== undefined) updates.techStack = updatedRoundEntry.techStack;
    if (modelDetails !== undefined) updates.modelDetails = updatedRoundEntry.modelDetails;
    if (attachments !== undefined) updates.attachments = attachments;
    if (externalReferences !== undefined) updates.externalReferences = nextExtRefs;
  }

  const updatedSubmission = await Submission.findByIdAndUpdate(
    existingSubmission._id,
    {
      $set: updates,
      $inc: { version: 1 },
    },
    { new: true, runValidators: true }
  );

  if (contentChanged) {
    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: existingSubmission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: updatedSubmission.version,
      reason: "Project details were modified after approval request.",
    });
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "PROJECT_DETAILS_UPDATED",
    submissionVersion: updatedSubmission.version,
    metadata: { title: resolvedTitle, contentChanged },
  });

  return {
    action: "updated",
    submission: updatedSubmission,
  };
};


// =============================================
// 1b. Presentation File Upload / Replace / Remove
// =============================================
const uploadPresentationFile = async (hackathonId, studentId, file, options = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;

  const validation = validatePresentationUpload(file, hackathon.submissionConfig || {});
  if (!validation.valid) {
    const err = new Error(validation.message);
    err.statusCode = validation.statusCode || 400;
    throw err;
  }

  let submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  const roundSubmissions = submission?.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  // Extract slide/page text & metadata (never rejects valid file if extraction/OCR fails)
  const extraction = await uploadExtractionLimiter.run(() =>
    processPresentationDocument(validation.fileType, file.buffer)
  );
  const stored = await storeSubmissionFile(
    hackathonId,
    team._id,
    validation.fileType,
    file.buffer,
    "presentations"
  );
  const { fileId, storedName } = stored;

  const nextRoundVersionForFile = !submission
    ? 1
    : prevEntry
    ? (prevEntry.version || 1) + 1
    : (submission.version || 1) + 1;

  const fileRecord = {
    fileId,
    originalName: validation.originalName,
    storedName,
    storageProvider: stored.storageProvider,
    storageBucket: stored.storageBucket || "",
    storageRegion: stored.storageRegion || "",
    storageKey: stored.storageKey || "",
    etag: stored.etag || "",
    previewStoragePrefix: "",
    storageStatus: stored.storageStatus || "stored",
    mimeType: validation.mimeType,
    fileType: validation.fileType,
    sizeBytes: validation.sizeBytes,
    sha256: validation.sha256,
    uploadedBy: studentId,
    uploadedAt: new Date(),
    documentVersion: nextRoundVersionForFile,
    extraction,
    preview: null,
  };

  // Generate separate inline preview asset (SVG slide stack / PDF) without blocking or altering original file
  const previewManifest = await generateAndPersistPreviewForFile({
    hackathonId,
    teamId: team._id,
    fileMeta: fileRecord,
    buffer: file.buffer,
  });
  if (previewManifest) {
    if (previewManifest.previewStoragePrefix) {
      fileRecord.previewStoragePrefix = previewManifest.previewStoragePrefix;
    }
    fileRecord.preview = buildPreviewSummaryMetadata(previewManifest);
  }

  const oldFileMeta =
    prevEntry?.presentationFile?.storageKey || prevEntry?.presentationFile?.storedName
      ? prevEntry.presentationFile
      : submission?.presentationFile?.storageKey || submission?.presentationFile?.storedName
      ? submission.presentationFile
      : null;
  const oldRefId = oldFileMeta?.storageKey || oldFileMeta?.storedName || "";
  const newRefId = fileRecord.storageKey || storedName;
  const isReplacement = Boolean(oldRefId);

  try {
    if (!submission) {
      const fallbackTitle = (options.title || "").trim() || `${team.teamName} — Idea Presentation`;
      const contentHash = computeSubmissionContentHash({
        title: fallbackTitle,
        description: "",
        presentationFile: fileRecord,
      });
      submission = await Submission.create({
        hackathon: hackathonId,
        team: team._id,
        round: roundObjId,
        roundNumber: roundNum,
        submittedBy: studentId,
        title: fallbackTitle,
        description: "",
        presentationFile: fileRecord,
        contentHash,
        status: "draft",
        approvalStatus: "draft",
        version: 1,
        roundSubmissions: [
          {
            round: roundObjId,
            roundNumber: roundNum,
            title: fallbackTitle,
            description: "",
            presentationFile: fileRecord,
            supportingDocuments: [],
            externalReferences: [],
            status: "draft",
            approvalStatus: "draft",
            qualificationStatus: "pending",
            submissionAttemptCount: 0,
            contentHash,
            version: 1,
            submittedBy: studentId,
          },
        ],
      });
    } else {
      const nextRoundVersion = prevEntry ? (prevEntry.version || 1) + 1 : 1;
      const baseEntry = prevEntry
        ? prevEntry.toObject
          ? prevEntry.toObject()
          : { ...prevEntry }
        : {
            round: roundObjId,
            roundNumber: roundNum,
            title: submission.title,
            description: submission.description,
            supportingDocuments: submission.supportingDocuments || [],
            externalReferences: submission.externalReferences || [],
            qualificationStatus: "pending",
            submissionAttemptCount: 0,
          };
      baseEntry.presentationFile = fileRecord;
      baseEntry.status = "draft";
      baseEntry.approvalStatus = "draft";
      baseEntry.version = nextRoundVersion;
      baseEntry.submittedBy = studentId;
      baseEntry.submittedAt = null;
      baseEntry.contentHash = computeSubmissionContentHash(
        buildSubmissionHashInput(baseEntry, submission)
      );

      if (existingRoundIdx >= 0) {
        roundSubmissions[existingRoundIdx] = baseEntry;
      } else {
        roundSubmissions.push(baseEntry);
      }

      const hasExistingRound1 =
        (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
        (Number(submission.roundNumber || 1) === 1 &&
          Boolean(submission.presentationFile?.fileId || submission.submittedAt || submission.title));
      const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

      submission = await Submission.findByIdAndUpdate(
        submission._id,
        {
          $set: shouldPreserveTopLevel
            ? { roundSubmissions }
            : {
                presentationFile: fileRecord,
                status: "draft",
                approvalStatus: "draft",
                contentHash: baseEntry.contentHash,
                submittedBy: studentId,
                round: roundObjId,
                roundNumber: roundNum,
                roundSubmissions,
              },
          $inc: { version: 1 },
        },
        { new: true }
      );
    }
  } catch (dbErr) {
    // Roll back uploaded object & preview assets so failed DB persistence leaves zero orphans
    await deleteStoredFileIfExists(hackathonId, team._id, fileRecord).catch(() => {});
    await deletePresentationPreviewAssets(hackathonId, team._id, fileRecord.fileId, fileRecord.documentVersion, {
      storageProvider: fileRecord.storageProvider,
      storageBucket: fileRecord.storageBucket || undefined,
      previewStoragePrefix: fileRecord.previewStoragePrefix || undefined,
    }).catch(() => {});
    throw dbErr;
  }

  if (isReplacement) {
    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: submission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: submission.version,
      reason: "Presentation file was uploaded or replaced.",
    });

    if (oldRefId && oldRefId !== newRefId) {
      await cleanupUnreferencedStoredFile(hackathonId, team._id, oldFileMeta, oldFileMeta);
    }
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: isReplacement ? "PRESENTATION_REPLACED" : "PRESENTATION_UPLOADED",
    submissionVersion: submission.version,
    metadata: {
      fileName: fileRecord.originalName,
      fileType: fileRecord.fileType,
      sizeBytes: fileRecord.sizeBytes,
      extractionStatus: extraction.status,
      pageCount: extraction.pageCount,
    },
  });

  return {
    submission,
    presentationFile: fileRecord,
  };
};

const removePresentationFile = async (hackathonId, studentId, options = {}) => {
  const { team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  if (!submission) {
    const err = new Error("Submission draft not found.");
    err.statusCode = 404;
    throw err;
  }

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const oldPresMeta =
    prevEntry?.presentationFile?.storageKey || prevEntry?.presentationFile?.storedName
      ? prevEntry.presentationFile
      : roundNum === 1 && (submission.presentationFile?.storageKey || submission.presentationFile?.storedName)
      ? submission.presentationFile
      : null;
  const oldRefId = oldPresMeta?.storageKey || oldPresMeta?.storedName;
  const oldFileName = oldPresMeta?.originalName || "";

  if (!oldRefId) {
    const err = new Error("No uploaded presentation file to remove.");
    err.statusCode = 404;
    throw err;
  }

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx].presentationFile = null;
    roundSubmissions[existingRoundIdx].status = "draft";
    roundSubmissions[existingRoundIdx].approvalStatus = "draft";
    roundSubmissions[existingRoundIdx].version = (roundSubmissions[existingRoundIdx].version || 1) + 1;
    roundSubmissions[existingRoundIdx].contentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(roundSubmissions[existingRoundIdx], submission)
    );
  }

  const nextHash = existingRoundIdx >= 0
    ? roundSubmissions[existingRoundIdx].contentHash
    : computeSubmissionContentHash(
        buildSubmissionHashInput({ presentationFile: null }, submission, { presentationFile: null })
      );

  const hasExistingRound1 =
    (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
    (Number(submission.roundNumber || 1) === 1 &&
      Boolean(submission.presentationFile?.fileId || submission.submittedAt || submission.title));
  const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

  const updated = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: shouldPreserveTopLevel
        ? { roundSubmissions }
        : {
            presentationFile: null,
            status: "draft",
            approvalStatus: "draft",
            contentHash: nextHash,
            roundSubmissions,
          },
      $inc: { version: 1 },
    },
    { new: true }
  );

  await invalidateActiveApprovalsOnEdit({
    hackathonId,
    teamId: team._id,
    submissionId: submission._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    actorId: studentId,
    actorRole: actorPermission.effectiveRole,
    submissionVersion: updated.version,
    reason: "Mandatory presentation file was removed.",
  });

  await cleanupUnreferencedStoredFile(hackathonId, team._id, oldPresMeta, oldPresMeta);

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "PRESENTATION_REMOVED",
    submissionVersion: updated.version,
    metadata: { fileName: oldFileName },
  });

  return sanitizeSubmissionForClient(updated);
};

const uploadSupportingDocument = async (hackathonId, studentId, file, options = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;
  const maxSupportingFiles = hackathon.submissionConfig?.maxSupportingFiles || 5;

  const validation = validateSupportingUpload(file, hackathon.submissionConfig || {});
  if (!validation.valid) {
    const err = new Error(validation.message);
    err.statusCode = validation.statusCode || 400;
    throw err;
  }

  let submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  const roundSubmissions = submission?.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const existingDocs = prevEntry?.supportingDocuments || submission?.supportingDocuments || [];
  if (existingDocs.length >= maxSupportingFiles) {
    const err = new Error(`Maximum of ${maxSupportingFiles} optional supporting documents allowed.`);
    err.statusCode = 400;
    throw err;
  }

  const allowedCats = [
    "architecture_diagram",
    "technical_design",
    "research_document",
    "supporting_reference",
    "other",
  ];
  const category = allowedCats.includes(options.category) ? options.category : "supporting_reference";

  const stored = await storeSubmissionFile(
    hackathonId,
    team._id,
    validation.fileType,
    file.buffer,
    "supporting"
  );
  const { fileId, storedName } = stored;

  const docVersion = Math.max(
    1,
    Number(!submission ? 1 : prevEntry ? (prevEntry.version || 1) + 1 : (submission.version || 1) + 1)
  );

  const docRecord = {
    fileId,
    originalName: validation.originalName,
    storedName,
    storageProvider: stored.storageProvider,
    storageBucket: stored.storageBucket || "",
    storageRegion: stored.storageRegion || "",
    storageKey: stored.storageKey || "",
    etag: stored.etag || "",
    previewStoragePrefix: "",
    storageStatus: stored.storageStatus || "stored",
    mimeType: validation.mimeType,
    fileType: validation.fileType,
    category,
    sizeBytes: validation.sizeBytes,
    sha256: validation.sha256,
    uploadedBy: studentId,
    uploadedAt: new Date(),
    documentVersion: docVersion,
    preview: null,
  };

  if (["pptx", "ppt", "pdf"].includes(validation.fileType)) {
    const previewManifest = await generateAndPersistPreviewForFile({
      hackathonId,
      teamId: team._id,
      fileMeta: docRecord,
      buffer: file.buffer,
    });
    if (previewManifest) {
      if (previewManifest.previewStoragePrefix) {
        docRecord.previewStoragePrefix = previewManifest.previewStoragePrefix;
      }
      docRecord.preview = buildPreviewSummaryMetadata(previewManifest);
    }
  }

  const hadExistingSubmission = Boolean(submission);
  try {
    if (!submission) {
      const fallbackTitle = (options.title || "").trim() || `${team.teamName} — Idea Draft`;
      const docsList = [docRecord];
      const contentHash = computeSubmissionContentHash({
        title: fallbackTitle,
        supportingDocuments: docsList,
      });
      submission = await Submission.create({
        hackathon: hackathonId,
        team: team._id,
        round: roundObjId,
        roundNumber: roundNum,
        submittedBy: studentId,
        title: fallbackTitle,
        description: "",
        supportingDocuments: docsList,
        contentHash,
        status: "draft",
        approvalStatus: "draft",
        version: 1,
        roundSubmissions: [
          {
            round: roundObjId,
            roundNumber: roundNum,
            title: fallbackTitle,
            description: "",
            supportingDocuments: docsList,
            externalReferences: [],
            status: "draft",
            approvalStatus: "draft",
            qualificationStatus: "pending",
            submissionAttemptCount: 0,
            contentHash,
            version: 1,
            submittedBy: studentId,
          },
        ],
      });
    } else {
      const updatedDocs = [...existingDocs, docRecord];
      const baseEntry = prevEntry
        ? prevEntry.toObject
          ? prevEntry.toObject()
          : { ...prevEntry }
        : {
            round: roundObjId,
            roundNumber: roundNum,
            title: submission.title,
            description: submission.description,
            presentationFile: submission.presentationFile || null,
            externalReferences: submission.externalReferences || [],
            qualificationStatus: "pending",
            submissionAttemptCount: 0,
          };
      baseEntry.supportingDocuments = updatedDocs;
      baseEntry.status = "draft";
      baseEntry.approvalStatus = "draft";
      baseEntry.version = (baseEntry.version || 1) + 1;
      baseEntry.contentHash = computeSubmissionContentHash(
        buildSubmissionHashInput(baseEntry, submission)
      );

      if (existingRoundIdx >= 0) {
        roundSubmissions[existingRoundIdx] = baseEntry;
      } else {
        roundSubmissions.push(baseEntry);
      }

      const hasExistingRound1 =
        (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
        (Number(submission.roundNumber || 1) === 1 &&
          Boolean(submission.presentationFile?.fileId || submission.submittedAt || submission.title));
      const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

      submission = await Submission.findByIdAndUpdate(
        submission._id,
        {
          $set: shouldPreserveTopLevel
            ? { roundSubmissions }
            : {
                supportingDocuments: updatedDocs,
                status: "draft",
                approvalStatus: "draft",
                contentHash: baseEntry.contentHash,
                roundSubmissions,
              },
          $inc: { version: 1 },
        },
        { new: true }
      );
    }
  } catch (dbErr) {
    await deleteStoredFileIfExists(hackathonId, team._id, docRecord).catch(() => {});
    await deletePresentationPreviewAssets(hackathonId, team._id, docRecord.fileId, docRecord.documentVersion, {
      storageProvider: docRecord.storageProvider,
      storageBucket: docRecord.storageBucket || undefined,
      previewStoragePrefix: docRecord.previewStoragePrefix || undefined,
    }).catch(() => {});
    throw dbErr;
  }

  if (hadExistingSubmission) {
    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: submission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: submission.version,
      reason: "Supporting documents were updated.",
    });
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "SUPPORTING_DOCUMENT_ADDED",
    submissionVersion: submission.version,
    metadata: { fileName: docRecord.originalName, category },
  });

  return {
    submission,
    document: docRecord,
  };
};

const removeSupportingDocument = async (hackathonId, studentId, fileId, options = {}) => {
  const { team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  if (!submission) {
    const err = new Error("Submission draft not found.");
    err.statusCode = 404;
    throw err;
  }

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const currentDocs = prevEntry?.supportingDocuments || submission.supportingDocuments || [];
  const targetDoc = currentDocs.find((d) => d.fileId === fileId);
  if (!targetDoc) {
    const err = new Error("Supporting document not found.");
    err.statusCode = 404;
    throw err;
  }

  const updatedDocs = currentDocs.filter((d) => d.fileId !== fileId);
  const baseEntry = prevEntry ? (prevEntry.toObject ? prevEntry.toObject() : { ...prevEntry }) : submission.toObject();
  baseEntry.supportingDocuments = updatedDocs;
  baseEntry.status = "draft";
  baseEntry.approvalStatus = "draft";
  baseEntry.version = (baseEntry.version || 1) + 1;
  baseEntry.contentHash = computeSubmissionContentHash(
    buildSubmissionHashInput(baseEntry, submission)
  );

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx] = baseEntry;
  }

  const hasExistingRound1 =
    (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
    (Number(submission.roundNumber || 1) === 1 &&
      Boolean(submission.presentationFile?.fileId || submission.submittedAt || submission.title));
  const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

  const updated = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: shouldPreserveTopLevel
        ? { roundSubmissions }
        : {
            supportingDocuments: updatedDocs,
            status: "draft",
            approvalStatus: "draft",
            contentHash: baseEntry.contentHash,
            roundSubmissions,
          },
      $inc: { version: 1 },
    },
    { new: true }
  );

  await invalidateActiveApprovalsOnEdit({
    hackathonId,
    teamId: team._id,
    submissionId: submission._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    actorId: studentId,
    actorRole: actorPermission.effectiveRole,
    submissionVersion: updated.version,
    reason: "Supporting document was removed.",
  });

  await cleanupUnreferencedStoredFile(hackathonId, team._id, targetDoc, targetDoc);

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "SUPPORTING_DOCUMENT_REMOVED",
    submissionVersion: updated.version,
    metadata: { fileName: targetDoc.originalName },
  });

  return sanitizeSubmissionForClient(updated);
};

/**
 * Shared locator + role-based authorization returning file metadata without reading/altering original download behavior.
 */
async function findSubmissionFileDoc(hackathonId, fileId) {
  const submission = await Submission.findOne({
    hackathon: hackathonId,
    $or: [
      { "presentationFile.fileId": fileId },
      { "supportingDocuments.fileId": fileId },
      { "roundSubmissions.presentationFile.fileId": fileId },
      { "roundSubmissions.supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (submission) {
    return { teamId: submission.team, doc: submission };
  }

  // Check historical immutable snapshots
  const versionHit = await SubmissionVersion.findOne({
    hackathon: hackathonId,
    $or: [
      { "presentationFile.fileId": fileId },
      { "supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (versionHit) {
    return { teamId: versionHit.team, doc: versionHit };
  }

  // Check approval request snapshots (Team Leader / delegated team member review)
  const approvalHit = await SubmissionApprovalRequest.findOne({
    hackathon: hackathonId,
    $or: [
      { "snapshot.presentationFile.fileId": fileId },
      { "snapshot.supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (approvalHit) {
    return { teamId: approvalHit.team, doc: approvalHit };
  }

  const err = new Error("Requested submission file not found.");
  err.statusCode = 404;
  throw err;
}

const resolveTeamMemberId = (m) => {
  if (!m) return "";
  if (typeof m === "object") {
    return String(m.user?._id || m.user || m._id || m.id || m);
  }
  return String(m);
};

const stripFileStoredName = (fileMeta) => {
  if (!fileMeta || !fileMeta.fileId) return null;
  return sanitizeInternalFileMeta(fileMeta);
};

const stripDocsStoredName = (docs = []) =>
  (Array.isArray(docs) ? docs : [])
    .map((d) => sanitizeInternalFileMeta(d))
    .filter(Boolean);

const sanitizeSubmissionForClient = (submission) => {
  if (!submission) return null;
  const plain = typeof submission.toObject === "function" ? submission.toObject() : submission;
  return {
    ...plain,
    presentationFile: stripFileStoredName(plain.presentationFile),
    supportingDocuments: stripDocsStoredName(plain.supportingDocuments),
    roundSubmissions: (plain.roundSubmissions || []).map((rs) => ({
      ...rs,
      presentationFile: stripFileStoredName(rs.presentationFile),
      supportingDocuments: stripDocsStoredName(rs.supportingDocuments),
    })),
  };
};

const sanitizeSubmissionHistoryForClient = (versions = []) =>
  (Array.isArray(versions) ? versions : []).map((v) => {
    const plain = typeof v.toObject === "function" ? v.toObject() : v;
    const base = {
      ...plain,
      presentationFile: stripFileStoredName(plain.presentationFile),
      supportingDocuments: stripDocsStoredName(plain.supportingDocuments),
    };
    if (!plain.snapshot) return base;
    return {
      ...base,
      snapshot: {
        ...plain.snapshot,
        presentationFile: stripFileStoredName(plain.snapshot.presentationFile),
        supportingDocuments: stripDocsStoredName(plain.snapshot.supportingDocuments),
      },
    };
  });

function resolveFileMetaAndRound(doc, fileId) {
  let fileMeta = null;
  let roundId = doc?.round || null;
  let roundNumber = doc?.roundNumber || 1;

  if (doc?.presentationFile?.fileId === fileId) {
    fileMeta = doc.presentationFile;
  } else if (Array.isArray(doc?.supportingDocuments)) {
    fileMeta = doc.supportingDocuments.find((d) => d.fileId === fileId) || null;
  }
  if (!fileMeta && doc?.snapshot) {
    if (doc.snapshot.presentationFile?.fileId === fileId) {
      fileMeta = doc.snapshot.presentationFile;
    } else if (Array.isArray(doc.snapshot.supportingDocuments)) {
      fileMeta = doc.snapshot.supportingDocuments.find((d) => d.fileId === fileId) || null;
    }
  }
  if (!fileMeta && Array.isArray(doc?.roundSubmissions)) {
    for (const rs of doc.roundSubmissions) {
      if (rs.presentationFile?.fileId === fileId) {
        fileMeta = rs.presentationFile;
        roundId = rs.round || roundId;
        roundNumber = rs.roundNumber || roundNumber;
        break;
      }
      const sup = (rs.supportingDocuments || []).find((d) => d.fileId === fileId);
      if (sup) {
        fileMeta = sup;
        roundId = rs.round || roundId;
        roundNumber = rs.roundNumber || roundNumber;
        break;
      }
    }
  }

  return { fileMeta, roundId, roundNumber };
}

/**
 * Unified team/round read authorization for submission records, history, and preview/download assets.
 * - Students: must belong to team (leader, createdBy, or members — handling both ObjectId refs and subdocuments)
 * - Mentors / Judges: strictly isolated to actively assigned teams via JudgeAssignment for Round 1 mentorship or strict allocations;
 *   unassigned mentors or mentors assigned to other teams are denied (403)
 * - Organizers: must own the hackathon
 * - Admins: unrestricted read
 */
async function authorizeTeamSubmissionRead(hackathonId, teamId, user, options = {}) {
  const userIdStr = String(user?._id || "");
  const role = user?.role || "student";
  const roundId = options.roundId || null;
  const roundNumber = options.roundNumber != null ? Number(options.roundNumber) : null;

  if (role === "admin") {
    return { authorized: true, roleMode: "admin" };
  }

  if (role === "organizer") {
    const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
    if (!hackathon || String(hackathon.organizer) !== userIdStr) {
      const err = new Error("Forbidden: you are not the organizer of this hackathon.");
      err.statusCode = 403;
      throw err;
    }
    return { authorized: true, roleMode: "organizer" };
  }

  if (role === "student") {
    const team = await Team.findById(teamId).select("hackathon status members leader createdBy").lean();
    const isTeamMember =
      team &&
      team.status !== "deleted" &&
      (!team.hackathon || String(team.hackathon) === String(hackathonId)) &&
      ((team.members || []).some((m) => resolveTeamMemberId(m) === userIdStr) ||
        resolveTeamMemberId(team.leader) === userIdStr ||
        resolveTeamMemberId(team.createdBy) === userIdStr);
    if (!isTeamMember) {
      const err = new Error("Forbidden: you do not belong to the team that owns this file.");
      err.statusCode = 403;
      throw err;
    }
    return { authorized: true, roleMode: "student", team };
  }

  if (role === "mentor" || role === "judge") {
    const JudgeAssignment = require("../models/JudgeAssignment");
    const [rawUserAssignments, hackathon, team] = await Promise.all([
      JudgeAssignment.find({ hackathon: hackathonId, judge: userIdStr }).lean(),
      Hackathon.findById(hackathonId).select("assignedJudges organizer").lean(),
      Team.findById(teamId).select("hackathon status currentQualifiedRound").lean(),
    ]);

    if (!team || team.status === "deleted" || (team.hackathon && String(team.hackathon) !== String(hackathonId))) {
      const err = new Error("Team not found for this hackathon.");
      err.statusCode = 404;
      throw err;
    }

    const activeUserAssignments = (Array.isArray(rawUserAssignments) ? rawUserAssignments : []).filter(
      (a) => a && a.assignmentStatus !== "reassigned" && a.status !== "removed"
    );
    const teamAssignments = activeUserAssignments.filter((a) => String(a.team) === String(teamId));

    if (role === "mentor") {
      if (teamAssignments.length === 0) {
        const err = new Error("Forbidden: you are not assigned as a mentor for this team.");
        err.statusCode = 403;
        throw err;
      }
      if (roundId && teamAssignments.some((a) => a.round)) {
        const roundMatched = teamAssignments.some((a) => !a.round || String(a.round) === String(roundId));
        if (!roundMatched) {
          const err = new Error("Forbidden: your mentor assignment does not cover this round.");
          err.statusCode = 403;
          throw err;
        }
      } else if (roundNumber != null && roundNumber > 1 && !teamAssignments.some((a) => !a.round || a.roleMode !== "mentor")) {
        const err = new Error("Forbidden: mentors can only view submissions for their assigned round.");
        err.statusCode = 403;
        throw err;
      } else if (roundId == null && roundNumber == null && teamAssignments.some((a) => a.round)) {
        // Explicit round scoping required when mentor has round-scoped assignments
        const err = new Error("Forbidden: specify the round for mentor-scoped submission access.");
        err.statusCode = 403;
        throw err;
      }
      return { authorized: true, roleMode: "mentor", team, assignments: teamAssignments };
    }

    // role === "judge" (includes Round 1/2 Mentors whose User.role is "judge", Round 2 Judges, Final Jury)
    if (activeUserAssignments.length > 0) {
      if (teamAssignments.length === 0) {
        const err = new Error("Forbidden: you are not assigned to this team in this hackathon.");
        err.statusCode = 403;
        throw err;
      }
      const hasEvaluatorRoleOnTeam = teamAssignments.some(
        (a) => a.roleMode === "judge" || a.roleMode === "jury" || a.roleMode === "evaluator"
      );
      if (!hasEvaluatorRoleOnTeam) {
        // Pure mentor assignment — allow only if explicitly assigned to target round (or unscoped), block cross-round leaks
        if (roundId && teamAssignments.some((a) => a.round)) {
          const roundMatched = teamAssignments.some((a) => !a.round || String(a.round) === String(roundId));
          if (!roundMatched) {
            const err = new Error("Forbidden: your mentor assignment does not cover this round.");
            err.statusCode = 403;
            throw err;
          }
        } else if (roundNumber != null && roundNumber > 1 && !teamAssignments.some((a) => !a.round)) {
          const err = new Error("Forbidden: mentors can only view submissions for their assigned round.");
          err.statusCode = 403;
          throw err;
        } else if (roundId == null && roundNumber == null && teamAssignments.some((a) => a.round)) {
          const err = new Error("Forbidden: specify the target round for mentor-scoped submission access.");
          err.statusCode = 403;
          throw err;
        }
      }
      return {
        authorized: true,
        roleMode: hasEvaluatorRoleOnTeam ? "judge" : teamAssignments[0]?.roleMode || "mentor",
        team,
        assignments: teamAssignments,
      };
    }

    // Zero per-team JudgeAssignment rows exist for this user
    const isHackathonJudge = (hackathon?.assignedJudges || []).some((j) => String(j) === userIdStr);
    if (!isHackathonJudge) {
      const err = new Error("Forbidden: you are not assigned as a judge or mentor for this team.");
      err.statusCode = 403;
      throw err;
    }

    const teamQualifiedRound = Number(team.currentQualifiedRound || 1);
    const rawAllHackAssignments = await JudgeAssignment.find({ hackathon: hackathonId }).lean();
    const activeAll = (Array.isArray(rawAllHackAssignments) ? rawAllHackAssignments : []).filter(
      (a) => a && a.assignmentStatus !== "reassigned" && a.status !== "removed"
    );

    // If the target round explicitly uses strict per-team assignments, deny unassigned users
    if (roundId && activeAll.some((a) => String(a.round) === String(roundId))) {
      const err = new Error("Forbidden: you are not assigned to this team for this round.");
      err.statusCode = 403;
      throw err;
    }

    // Round 1 materials / unadvanced teams are strictly restricted to assigned Round 1 mentors
    if ((roundNumber === 1 || roundNumber == null) && teamQualifiedRound <= 1) {
      const err = new Error("Forbidden: you are not assigned as a mentor for this team.");
      err.statusCode = 403;
      throw err;
    }

    return { authorized: true, roleMode: "judge", team };
  }

  const err = new Error("Unauthorized access to submission file.");
  err.statusCode = 403;
  throw err;
}

async function authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user) {
  const { fileMeta, roundId, roundNumber } = resolveFileMetaAndRound(doc, fileId);
  await authorizeTeamSubmissionRead(hackathonId, teamId, user, { roundId, roundNumber });

  if (!fileMeta?.storedName && !fileMeta?.storageKey) {
    const err = new Error("File metadata is missing.");
    err.statusCode = 404;
    throw err;
  }

  return { fileMeta, teamId };
}

/**
 * Authorized file download/preview verifying ownership:
 * - Student: must belong to the owning team
 * - Judge: must be assigned to the hackathon
 * - Organizer: must own the hackathon (or admin)
 */
const getAuthorizedSubmissionFile = async (hackathonId, fileId, user) => {
  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  return await authorizeAndReadFoundFile(hackathonId, teamId, doc, fileId, user);
};

const getAuthorizedSubmissionFileStream = async (hackathonId, fileId, user) => {
  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);

  const streamData = await getSubmissionFileStream(hackathonId, teamId, fileMeta);
  if (!streamData) {
    const err = new Error("Stored file content could not be located on the server.");
    err.statusCode = 404;
    throw err;
  }

  return {
    fileId: fileMeta.fileId,
    sha256: fileMeta.sha256 || "",
    stream: streamData.stream,
    originalName: fileMeta.originalName || fileMeta.storedName || "submission-file",
    mimeType: fileMeta.mimeType || streamData.contentType || "application/octet-stream",
    sizeBytes: Number(streamData.contentLength || fileMeta.sizeBytes || 0) || null,
  };
};

async function authorizeAndReadFoundFile(hackathonId, teamId, doc, fileId, user) {
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);

  const buffer = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
  if (!buffer) {
    const err = new Error("Stored file content could not be located on the server.");
    err.statusCode = 404;
    throw err;
  }

  return {
    fileId: fileMeta.fileId,
    sha256: fileMeta.sha256 || "",
    buffer,
    originalName: fileMeta.originalName || fileMeta.storedName,
    mimeType: fileMeta.mimeType || "application/octet-stream",
    sizeBytes: buffer.length,
  };
}

/**
 * Ensure preview manifest exists for an authorized presentation/document file.
 * Lazily renders from the authentic original uploaded file if preview assets are missing or from an older renderer version.
 */
async function ensurePreviewManifestReady({ hackathonId, teamId, fileMeta }) {
  const fileType = inferFileTypeFromMeta(fileMeta);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));

  if (["png", "jpg", "jpeg", "webp", "gif"].includes(fileType)) {
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || MIME_BY_TYPE[fileType] || "image/png",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "ready",
      format: "image",
      renderer: "native_image",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 1,
      width: 960,
      height: 540,
      slides: [{ slideNumber: 1, assetName: "original", title: fileMeta.originalName || "Image", hasNotes: false }],
      warnings: [],
      errorMessage: "",
      generatedAt: fileMeta.uploadedAt || null,
    };
  }

  if (!["pptx", "ppt", "pdf"].includes(fileType)) {
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType: fileType || "unknown",
      mimeType: fileMeta.mimeType || "application/octet-stream",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "unsupported_format",
      format: fileType || "unknown",
      renderer: "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      warnings: [],
      errorMessage: `Inline preview is not supported for .${fileType || "unknown"} files. Use Download Original below.`,
      generatedAt: new Date().toISOString(),
    };
  }

  if (fileType === "pdf") {
    const streamCheck = await getSubmissionFileStream(hackathonId, teamId, fileMeta);
    if (!streamCheck) {
      const err = new Error("Stored file content could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    if (streamCheck.stream && typeof streamCheck.stream.destroy === "function") {
      streamCheck.stream.destroy();
    }
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType: "pdf",
      mimeType: fileMeta.mimeType || "application/pdf",
      sizeBytes: Number(fileMeta.sizeBytes || streamCheck.contentLength || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "ready",
      format: "pdf",
      renderer: "native_pdf",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 1,
      width: 960,
      height: 720,
      slides: [],
      warnings: [],
      errorMessage: "",
      generatedAt: fileMeta.uploadedAt || new Date().toISOString(),
    };
  }

  const previewStorageOpts = resolvePreviewStorageOpts(fileMeta);

  let manifest = await readPresentationPreviewManifest(
    hackathonId,
    teamId,
    fileMeta.fileId,
    docVersion,
    previewStorageOpts
  );

  let cacheValid =
    Boolean(manifest) &&
    manifest.sha256 === (fileMeta.sha256 || "") &&
    manifest.rendererVersion === PREVIEW_RENDERER_VERSION;

  if (cacheValid && manifest.status === "ready" && manifest.format === "svg_slides" && manifest.slideCount > 0) {
    const firstSlideBuf = await readPresentationPreviewAssetBuffer(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      "slide-1.svg",
      previewStorageOpts
    );
    if (!firstSlideBuf) {
      cacheValid = false;
    }
  }

  if (cacheValid) {
    return manifest;
  }

  // Generate lazily from the authentic original uploaded file buffer
  const originalBuffer = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
  if (!originalBuffer) {
    const err = new Error("Stored file content could not be located on the server.");
    err.statusCode = 404;
    throw err;
  }

  manifest = await generateAndPersistPreviewForFile({
    hackathonId,
    teamId,
    fileMeta,
    buffer: originalBuffer,
  });

  return manifest;
}

/**
 * Authorized inline presentation preview manifest endpoint service.
 * Never alters original uploaded file or Download Original contract, and never exposes storedName or extracted text.
 */
const getSubmissionFilePreviewManifest = async (hackathonId, fileId, user) => {
  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);
  const manifest = await ensurePreviewManifestReady({ hackathonId, teamId, fileMeta });

  let uploadedByName = fileMeta.uploadedByName || "";
  if (!uploadedByName && fileMeta.uploadedBy) {
    const uploader = await User.findById(fileMeta.uploadedBy).select("name email").lean();
    if (uploader) {
      uploadedByName = uploader.name || uploader.email || "";
    }
  }

  return {
    fileId: fileMeta.fileId,
    originalName: fileMeta.originalName || "presentation",
    fileType: manifest.fileType || inferFileTypeFromMeta(fileMeta),
    mimeType: fileMeta.mimeType || manifest.mimeType || "application/octet-stream",
    sizeBytes: Number(fileMeta.sizeBytes || manifest.sizeBytes || 0),
    documentVersion: Math.max(1, Number(fileMeta.documentVersion || manifest.documentVersion || 1)),
    uploadedBy: fileMeta.uploadedBy || null,
    uploadedByName: uploadedByName || "Team Member",
    uploadedAt: fileMeta.uploadedAt || null,
    status: manifest.status,
    format: manifest.format,
    renderer: manifest.renderer,
    rendererVersion: manifest.rendererVersion,
    slideCount: Number(manifest.slideCount || 0),
    width: Number(manifest.width || 960),
    height: Number(manifest.height || 540),
    slides: (manifest.slides || []).map((s) => ({
      slideNumber: s.slideNumber,
      title: s.title || "",
      hasNotes: Boolean(s.hasNotes),
    })),
    warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
    errorMessage: manifest.errorMessage || "",
    generatedAt: manifest.generatedAt || null,
  };
};

/**
 * Authorized rendered slide asset reader (SVG slide image or PDF/image preview asset).
 */
const getSubmissionFilePreviewSlide = async (hackathonId, fileId, slideNumberParam, user) => {
  const slideStr = String(slideNumberParam || "").trim();
  const slideNum = Number.parseInt(slideStr, 10);
  if (!Number.isInteger(slideNum) || slideNum < 1 || String(slideNum) !== slideStr) {
    const err = new Error("Invalid slide number requested.");
    err.statusCode = 400;
    throw err;
  }

  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));
  let manifest = await ensurePreviewManifestReady({ hackathonId, teamId, fileMeta });

  if (manifest.status !== "ready") {
    const err = new Error(
      manifest.errorMessage || "Inline slide preview is unavailable for this presentation."
    );
    err.statusCode = 400;
    throw err;
  }

  const previewStorageOpts = resolvePreviewStorageOpts(fileMeta, manifest);

  if (manifest.format === "image") {
    if (slideNum !== 1) {
      const err = new Error("Requested preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    const imgBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
    if (!imgBuf) {
      const err = new Error("Stored image content could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      buffer: imgBuf,
      mimeType: fileMeta.mimeType || "image/png",
      fileName: fileMeta.originalName || "image",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (manifest.format === "pdf") {
    if (slideNum !== 1) {
      const err = new Error("Requested PDF preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    if (manifest.renderer === "libreoffice_pdf") {
      let pdfBuf = await readPresentationPreviewAssetBuffer(
        hackathonId,
        teamId,
        fileMeta.fileId,
        docVersion,
        "preview.pdf",
        previewStorageOpts
      );
      if (!pdfBuf) {
        const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
        if (!origBuf) {
          const err = new Error("Stored file content could not be located on the server.");
          err.statusCode = 404;
          throw err;
        }
        manifest = await generateAndPersistPreviewForFile({
          hackathonId,
          teamId,
          fileMeta,
          buffer: origBuf,
        });
        pdfBuf = await readPresentationPreviewAssetBuffer(
          hackathonId,
          teamId,
          fileMeta.fileId,
          docVersion,
          "preview.pdf",
          previewStorageOpts
        );
      }
      if (!pdfBuf) {
        const err = new Error("Converted PDF preview could not be located.");
        err.statusCode = 404;
        throw err;
      }
      return {
        buffer: pdfBuf,
        mimeType: "application/pdf",
        fileName: `${(fileMeta.originalName || "presentation").replace(/\.[^/.]+$/, "")}.pdf`,
        sha256: fileMeta.sha256 || "",
      };
    }

    const nativePdfBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
    if (!nativePdfBuf) {
      const err = new Error("Stored PDF file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      buffer: nativePdfBuf,
      mimeType: "application/pdf",
      fileName: fileMeta.originalName || "presentation.pdf",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (slideNum > Number(manifest.slideCount || 0)) {
    const err = new Error(`Slide ${slideNum} does not exist (total slides: ${manifest.slideCount}).`);
    err.statusCode = 404;
    throw err;
  }

  const assetName = `slide-${slideNum}.svg`;
  let svgBuffer = await readPresentationPreviewAssetBuffer(
    hackathonId,
    teamId,
    fileMeta.fileId,
    docVersion,
    assetName,
    previewStorageOpts
  );

  if (!svgBuffer) {
    const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
    if (!origBuf) {
      const err = new Error("Stored presentation file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    await generateAndPersistPreviewForFile({
      hackathonId,
      teamId,
      fileMeta,
      buffer: origBuf,
    });
    svgBuffer = await readPresentationPreviewAssetBuffer(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      assetName,
      previewStorageOpts
    );
  }

  if (!svgBuffer) {
    const err = new Error("Rendered slide asset could not be located.");
    err.statusCode = 404;
    throw err;
  }

  return {
    buffer: svgBuffer,
    mimeType: "image/svg+xml; charset=utf-8",
    fileName: assetName,
    sha256: fileMeta.sha256 || "",
  };
};

const getSubmissionFilePreviewSlideStream = async (hackathonId, fileId, slideNumberParam, user) => {
  const slideStr = String(slideNumberParam || "").trim();
  const slideNum = Number.parseInt(slideStr, 10);
  if (!Number.isInteger(slideNum) || slideNum < 1 || String(slideNum) !== slideStr) {
    const err = new Error("Invalid slide number requested.");
    err.statusCode = 400;
    throw err;
  }

  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));
  let manifest = await ensurePreviewManifestReady({ hackathonId, teamId, fileMeta });

  if (manifest.status !== "ready") {
    const err = new Error(
      manifest.errorMessage || "Inline slide preview is unavailable for this presentation."
    );
    err.statusCode = 400;
    throw err;
  }

  const previewStorageOpts = resolvePreviewStorageOpts(fileMeta, manifest);

  if (manifest.format === "image") {
    if (slideNum !== 1) {
      const err = new Error("Requested preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    const streamData = await getSubmissionFileStream(hackathonId, teamId, fileMeta);
    if (!streamData) {
      const err = new Error("Stored image content could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      stream: streamData.stream,
      sizeBytes: Number(streamData.contentLength || fileMeta.sizeBytes || 0) || null,
      mimeType: fileMeta.mimeType || "image/png",
      fileName: fileMeta.originalName || "image",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (manifest.format === "pdf") {
    if (slideNum !== 1) {
      const err = new Error("Requested PDF preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    if (manifest.renderer === "libreoffice_pdf") {
      let streamData = await getPresentationPreviewAssetStream(
        hackathonId,
        teamId,
        fileMeta.fileId,
        docVersion,
        "preview.pdf",
        previewStorageOpts
      );
      if (!streamData) {
        const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
        if (!origBuf) {
          const err = new Error("Stored file content could not be located on the server.");
          err.statusCode = 404;
          throw err;
        }
        await generateAndPersistPreviewForFile({ hackathonId, teamId, fileMeta, buffer: origBuf });
        streamData = await getPresentationPreviewAssetStream(
          hackathonId,
          teamId,
          fileMeta.fileId,
          docVersion,
          "preview.pdf",
          previewStorageOpts
        );
      }
      if (!streamData) {
        const err = new Error("Converted PDF preview could not be located.");
        err.statusCode = 404;
        throw err;
      }
      return {
        stream: streamData.stream,
        sizeBytes: Number(streamData.contentLength || 0) || null,
        mimeType: "application/pdf",
        fileName: `${(fileMeta.originalName || "presentation").replace(/\.[^/.]+$/, "")}.pdf`,
        sha256: fileMeta.sha256 || "",
      };
    }

    const nativePdfStream = await getSubmissionFileStream(hackathonId, teamId, fileMeta);
    if (!nativePdfStream) {
      const err = new Error("Stored PDF file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      stream: nativePdfStream.stream,
      sizeBytes: Number(nativePdfStream.contentLength || fileMeta.sizeBytes || 0) || null,
      mimeType: "application/pdf",
      fileName: fileMeta.originalName || "presentation.pdf",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (slideNum > Number(manifest.slideCount || 0)) {
    const err = new Error(`Slide ${slideNum} does not exist (total slides: ${manifest.slideCount}).`);
    err.statusCode = 404;
    throw err;
  }

  const assetName = `slide-${slideNum}.svg`;
  let svgStream = await getPresentationPreviewAssetStream(
    hackathonId,
    teamId,
    fileMeta.fileId,
    docVersion,
    assetName,
    previewStorageOpts
  );
  if (!svgStream) {
    const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta);
    if (!origBuf) {
      const err = new Error("Stored presentation file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    await generateAndPersistPreviewForFile({ hackathonId, teamId, fileMeta, buffer: origBuf });
    svgStream = await getPresentationPreviewAssetStream(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      assetName,
      previewStorageOpts
    );
  }
  if (!svgStream) {
    const err = new Error("Rendered slide asset could not be located.");
    err.statusCode = 404;
    throw err;
  }
  return {
    stream: svgStream.stream,
    sizeBytes: Number(svgStream.contentLength || 0) || null,
    mimeType: "image/svg+xml; charset=utf-8",
    fileName: assetName,
    sha256: fileMeta.sha256 || "",
  };
};


// =============================================
// 2. submitProject
// =============================================
const submitProject = async (hackathonId, studentId, data = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const existingSub = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  if (!existingSub) {
    const err = new Error(
      "No draft found. Please complete Step 1 & Step 2 before submitting."
    );
    err.statusCode = 404;
    throw err;
  }

  // Atomic lock prevents race conditions / duplicate concurrent submissions
  const lockedSub = await Submission.findOneAndUpdate(
    { _id: existingSub._id, submissionLock: { $ne: true } },
    { $set: { submissionLock: true } },
    { new: true }
  );

  if (!lockedSub) {
    const err = new Error("A submission request is already in progress. Please wait.");
    err.statusCode = 409;
    err.errorCode = "SUBMISSION_IN_PROGRESS";
    throw err;
  }

  try {
    const submission = lockedSub;
    const roundNum = targetRound ? targetRound.roundNumber : Number(data?.roundNumber || 1);
    const roundObjId = targetRound ? targetRound._id : null;
    const maxTitleLength = hackathon.submissionConfig?.maxTitleLength || 120;

    const roundSubmissions = submission.roundSubmissions || [];
    const existingRoundIdx = roundSubmissions.findIndex(
      (rs) => rs.roundNumber === roundNum
    );
    const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;

    // Evaluation lock check
    const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
    const isEvaluatedOnTeam =
      teamRound &&
      ["qualified", "not_qualified", "evaluated", "disqualified"].includes(
        teamRound.status || teamRound.qualificationStatus
      );
    const isEvaluatedOnSubmission =
      prevEntry &&
      prevEntry.status === "submitted" &&
      ["qualified", "not_qualified"].includes(prevEntry.qualificationStatus);

    if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
      const err = new Error(
        `Round ${roundNum} has already been evaluated and finalized. Resubmissions are not permitted.`
      );
      err.statusCode = 400;
      throw err;
    }

    const resolvedTitle =
      (data?.title && data.title.trim()) ||
      (prevEntry?.title && prevEntry.title.trim()) ||
      (submission.title && submission.title.trim()) ||
      "";
    if (!resolvedTitle) {
      const err = new Error("Project title is required before submitting.");
      err.statusCode = 400;
      throw err;
    }
    if (resolvedTitle.length > maxTitleLength) {
      const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
      err.statusCode = 400;
      throw err;
    }

    const resolvedDescription =
      data?.description !== undefined
        ? String(data.description || "").trim()
        : prevEntry?.description ?? submission.description ?? "";

    const activePresFile = prevEntry?.presentationFile?.fileId
      ? prevEntry.presentationFile
      : submission.presentationFile;
    const activeSupportingDocs =
      prevEntry?.supportingDocuments?.length
        ? prevEntry.supportingDocuments
        : submission.supportingDocuments || [];
    const activeExtRefs =
      data?.externalReferences !== undefined
        ? normalizeExternalReferences(data.externalReferences)
        : prevEntry?.externalReferences || submission.externalReferences || [];

    await assertNoRunningRound2EvaluationLock(hackathonId, team._id, roundNum, submission._id);

    const resolvedGithubRaw =
      data?.githubLink !== undefined
        ? String(data.githubLink || "").trim()
        : (prevEntry?.githubLink || (roundNum === 1 ? submission.githubLink : "") || "").trim();
    const resolvedDemoRaw =
      data?.demoLink !== undefined
        ? String(data.demoLink || "").trim()
        : (prevEntry?.demoLink || (roundNum === 1 ? submission.demoLink : "") || "").trim();
    const resolvedBranchInput =
      data?.branch !== undefined ? String(data.branch || "").trim() : (prevEntry?.branch || "").trim();
    const resolvedCommitInput =
      data?.commitSha !== undefined ? String(data.commitSha || "").trim() : (prevEntry?.commitSha || "").trim();
    const resolvedSetupInstructions =
      data?.setupInstructions !== undefined
        ? String(data.setupInstructions || "").trim()
        : (prevEntry?.setupInstructions || "").trim();
    const resolvedEnvDocs =
      data?.envDocs !== undefined
        ? String(data.envDocs || "").trim()
        : (prevEntry?.envDocs || "").trim();

    let verifiedRepoMeta = null;

    // ------------------------------------------
    // ROUND-AWARE VALIDATION
    // ------------------------------------------
    if (roundNum === 1) {
      if (!activePresFile || !activePresFile.fileId) {
        const err = new Error(
          "An uploaded Idea Presentation (PPT, PPTX, or PDF) is mandatory for Round 1 submission. External URLs alone are not accepted."
        );
        err.statusCode = 400;
        throw err;
      }
    } else {
      // Round 2+ GitHub repository submission validation
      const reqs = targetRound?.submissionRequirements || { github: true };
      const requireGithub = reqs.github !== false;

      if (requireGithub && !resolvedGithubRaw) {
        const err = new Error(
          `A valid GitHub repository URL is mandatory for Round ${roundNum} ("${targetRound?.title || "Submission"}").`
        );
        err.statusCode = 400;
        throw err;
      }

      if (resolvedGithubRaw) {
        verifiedRepoMeta = await verifyRound2GithubPayload({
          hackathonId,
          team,
          studentId,
          githubLink: resolvedGithubRaw,
          branch: resolvedBranchInput,
          commitSha: resolvedCommitInput,
          demoLink: resolvedDemoRaw,
          envDocs: resolvedEnvDocs,
        });
      }

      if (targetRound && targetRound.submissionRequirements) {
        if (
          reqs.presentation &&
          !activePresFile?.fileId &&
          !prevEntry?.presentationLink &&
          !submission.presentationLink &&
          !data?.presentationLink &&
          !submission.pitchDeckUrl
        ) {
          const err = new Error(
            `Presentation is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
        if (
          reqs.video &&
          !prevEntry?.videoLink &&
          !submission.videoLink &&
          !data?.videoLink &&
          !resolvedDemoRaw
        ) {
          const err = new Error(
            `Demo video or live presentation is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
        if (reqs.demo && !resolvedDemoRaw) {
          const err = new Error(
            `Live demo URL is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
      }
    }

    // Compare delegated approval hash against the submitted draft inputs (before GitHub API expands short SHA / default branch).
    const resolvedBranchForHash = resolvedBranchInput || prevEntry?.branch || "";
    const resolvedCommitForHash = resolvedCommitInput || prevEntry?.commitSha || "";
    const resolvedBranchFinal = verifiedRepoMeta ? verifiedRepoMeta.branch : resolvedBranchInput;
    const resolvedCommitFinal = verifiedRepoMeta ? verifiedRepoMeta.commitSha : resolvedCommitInput;

    const currentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(prevEntry, submission, {
        title: resolvedTitle,
        description: resolvedDescription,
        presentationFile: activePresFile,
        supportingDocuments: activeSupportingDocs,
        externalReferences: activeExtRefs,
        pitchDeckUrl: data?.pitchDeckUrl !== undefined ? data.pitchDeckUrl : undefined,
        presentationLink: data?.presentationLink !== undefined ? data.presentationLink : undefined,
        githubLink: data?.githubLink !== undefined ? data.githubLink : undefined,
        demoLink: data?.demoLink !== undefined ? data.demoLink : undefined,
        videoLink: data?.videoLink !== undefined ? data.videoLink : undefined,
        ideaDocumentUrl: data?.ideaDocumentUrl !== undefined ? data.ideaDocumentUrl : undefined,
        architectureDocumentUrl:
          data?.architectureDocumentUrl !== undefined ? data.architectureDocumentUrl : undefined,
        implementationApproach:
          data?.implementationApproach !== undefined ? data.implementationApproach : undefined,
        techStack: data?.techStack !== undefined ? data.techStack : undefined,
        branch: resolvedBranchForHash,
        commitSha: resolvedCommitForHash,
        setupInstructions: resolvedSetupInstructions,
        envDocs: resolvedEnvDocs,
      })
    );

    // Enforce submission immutability once locked (deadline passed, evaluating, or completed)
    if (prevEntry && prevEntry.isImmutable) {
      const err = new Error(
        `Round ${roundNum} submission is immutable and locked because the submission deadline has passed or evaluation has started.`
      );
      err.statusCode = 403;
      err.errorCode = "SUBMISSION_ALREADY_FINALIZED";
      throw err;
    }

    // Prevent accidental duplicate submissions and enforce resubmissionPolicy
    const isResubmission = Boolean(prevEntry && prevEntry.submissionAttemptCount > 0);
    if (prevEntry && prevEntry.status === "submitted") {
      if (prevEntry.contentHash === currentHash) {
        const err = new Error(
          `This exact version has already been submitted (${prevEntry.referenceId || "recorded"}).`
        );
        err.statusCode = 409;
        err.errorCode = "SUBMISSION_ALREADY_FINALIZED";
        throw err;
      }
      const policy = targetRound?.resubmissionPolicy || { allowResubmission: true, maxAttempts: 3 };
      if (policy.allowResubmission === false) {
        const err = new Error(`Resubmissions are disabled for Round ${roundNum}.`);
        err.statusCode = 400;
        err.errorCode = "SUBMISSION_ALREADY_FINALIZED";
        throw err;
      }
      const maxAttempts = Number(policy.maxAttempts || 3);
      if ((prevEntry.submissionAttemptCount || 1) >= maxAttempts) {
        const err = new Error(`Maximum submission attempts (${maxAttempts}) reached for Round ${roundNum}.`);
        err.statusCode = 400;
        err.errorCode = "SUBMISSION_ALREADY_FINALIZED";
        throw err;
      }
    }

    // Enforce Team Leader OR Delegated Member WITH SUBMIT_ROUND scope & exact approved version
    let approvedById = actorPermission.isLeader ? studentId : null;
    let usedApprovalDoc = null;
    if (!actorPermission.isLeader) {
      if (!actorPermission.isDelegated) {
        const err = new Error(
          `Only your Team Leader (${actorPermission.leaderName}) can submit directly.`
        );
        err.statusCode = 403;
        err.errorCode =
          actorPermission.delegationStatus === "revoked"
            ? "DELEGATED_ACCESS_REVOKED"
            : "DELEGATED_ACCESS_NOT_FOUND";
        throw err;
      }

      const delegationCheck = await SubmissionDelegation.findOne({
        hackathon: hackathonId,
        team: team._id,
        roundNumber: roundNum,
        member: studentId,
      }).lean();

      if (!delegationCheck || delegationCheck.status !== "granted") {
        const isRevoked = delegationCheck?.status === "revoked";
        const err = new Error(
          isRevoked
            ? "Your delegated submission access has been revoked by your Team Leader."
            : "Your delegated submission access is no longer active."
        );
        err.statusCode = 403;
        err.errorCode = isRevoked ? "DELEGATED_ACCESS_REVOKED" : "DELEGATED_ACCESS_NOT_FOUND";
        throw err;
      }

      const resolvedScope = normalizePermissionScope(
        delegationCheck.permissionScope,
        PERMISSION_SCOPES.SUBMIT_ROUND
      );
      if (resolvedScope !== PERMISSION_SCOPES.SUBMIT_ROUND) {
        const err = new Error(
          `Your delegated access only allows preparing drafts and uploading files (DRAFT_AND_UPLOAD). Team Leader SUBMIT_ROUND permission is required to finalize Round ${roundNum}.`
        );
        err.statusCode = 403;
        err.errorCode = "ROUND_SUBMISSION_PERMISSION_REQUIRED";
        throw err;
      }

      const currentRoundVersion = Number(prevEntry?.version || submission.version || 1);
      const latestApprovalDoc = await SubmissionApprovalRequest.findOne({
        hackathon: hackathonId,
        team: team._id,
        roundNumber: roundNum,
        requestedBy: studentId,
      }).sort({ createdAt: -1 });

      if (!latestApprovalDoc) {
        const err = new Error(
          "Team Leader approval is required before submitting a delegated submission. Please request Team Leader approval first."
        );
        err.statusCode = 403;
        err.errorCode = "SUBMISSION_APPROVAL_REQUIRED";
        throw err;
      }

      if (latestApprovalDoc.status === "invalidated") {
        const err = new Error(
          `Approval Status: INVALIDATED. ${
            latestApprovalDoc.invalidationReason ||
            "Your approved submission was modified and requires fresh Team Leader approval."
          }`
        );
        err.statusCode = 403;
        err.errorCode = "APPROVAL_VERSION_MISMATCH";
        throw err;
      }

      if (latestApprovalDoc.status === "rejected") {
        const err = new Error(
          `Team Leader rejected the approval request${
            latestApprovalDoc.rejectionReason ? `: ${latestApprovalDoc.rejectionReason}` : "."
          } Please update your submission and request approval again.`
        );
        err.statusCode = 403;
        err.errorCode = "SUBMISSION_APPROVAL_REJECTED";
        throw err;
      }

      if (latestApprovalDoc.status === "awaiting_approval") {
        const err = new Error(
          `Your approval request for v${latestApprovalDoc.submissionVersion} is pending Team Leader review.`
        );
        err.statusCode = 403;
        err.errorCode = "SUBMISSION_APPROVAL_PENDING";
        throw err;
      }

      if (latestApprovalDoc.status === "revoked") {
        const err = new Error("Your delegated submission approval has been revoked.");
        err.statusCode = 403;
        err.errorCode = "DELEGATED_ACCESS_REVOKED";
        throw err;
      }

      if (latestApprovalDoc.status !== "approved") {
        const err = new Error(
          "Team Leader approval is required before submitting a delegated submission. Please request Team Leader approval first."
        );
        err.statusCode = 403;
        err.errorCode = "SUBMISSION_APPROVAL_REQUIRED";
        throw err;
      }

      const approvalDoc = latestApprovalDoc;

      if (String(approvalDoc.submission) !== String(submission._id)) {
        const err = new Error("Approval record does not match the active team submission.");
        err.statusCode = 403;
        err.errorCode = "APPROVAL_VERSION_MISMATCH";
        throw err;
      }

      if (
        actorPermission.leaderId &&
        String(approvalDoc.reviewedBy || "") !== String(actorPermission.leaderId)
      ) {
        approvalDoc.status = "invalidated";
        approvalDoc.invalidationReason = "Team Leader changed after approval was granted.";
        await approvalDoc.save();
        const err = new Error(
          "Approval Status: INVALIDATED. Team Leader changed since approval was granted. Please request fresh approval."
        );
        err.statusCode = 403;
        err.errorCode = "APPROVAL_VERSION_MISMATCH";
        throw err;
      }

      if (
        Number(approvalDoc.submissionVersion) !== currentRoundVersion ||
        approvalDoc.contentHash !== currentHash
      ) {
        approvalDoc.status = "invalidated";
        approvalDoc.invalidationReason =
          "Submission content or version changed since Team Leader approval.";
        await approvalDoc.save();
        try {
          const subDoc = await Submission.findById(submission._id);
          if (subDoc) {
            const preserveTopLevel =
              roundNum >= 2 && Number(subDoc.roundNumber || 1) === 1;
            if (!preserveTopLevel) {
              subDoc.approvalStatus = "invalidated";
            }
            const rIdx = (subDoc.roundSubmissions || []).findIndex(
              (rs) => Number(rs.roundNumber) === roundNum
            );
            if (rIdx >= 0) subDoc.roundSubmissions[rIdx].approvalStatus = "invalidated";
            await subDoc.save();
          }
        } catch (_) {}
        const err = new Error(
          "Approval Status: INVALIDATED. Your approved submission was modified and requires fresh Team Leader approval."
        );
        err.statusCode = 403;
        err.errorCode = "APPROVAL_VERSION_MISMATCH";
        throw err;
      }

      approvedById = approvalDoc.reviewedBy;
      usedApprovalDoc = approvalDoc;
    }

    const resolvedGithub = verifiedRepoMeta ? verifiedRepoMeta.canonicalUrl : resolvedGithubRaw;
    const resolvedDemo = resolvedDemoRaw;
    const resolvedPresentation =
      (data?.presentationLink || data?.pitchDeckUrl) !== undefined
        ? (data.presentationLink || data.pitchDeckUrl).trim()
        : (prevEntry?.presentationLink || submission.presentationLink || "");
    const resolvedVideo = data?.videoLink !== undefined ? data.videoLink.trim() : (prevEntry?.videoLink || submission.videoLink || "");
    const resolvedProblemText =
      data?.problemStatementText !== undefined
        ? data.problemStatementText.trim()
        : (prevEntry?.problemStatementText || submission.problemStatementText || "");
    const resolvedProposedSolution =
      data?.proposedSolution !== undefined
        ? data.proposedSolution.trim()
        : (prevEntry?.proposedSolution || submission.proposedSolution || "");
    const resolvedCoreInnovation =
      data?.coreInnovation !== undefined
        ? data.coreInnovation.trim()
        : (prevEntry?.coreInnovation || submission.coreInnovation || "");
    const resolvedExpectedImpact =
      data?.expectedImpact !== undefined
        ? data.expectedImpact.trim()
        : (prevEntry?.expectedImpact || submission.expectedImpact || "");

    const now = new Date();
    const nextRoundVersion = existingRoundIdx >= 0 ? (prevEntry.version || 1) + 1 : 1;
    const nextAttemptCount = (prevEntry?.submissionAttemptCount || 0) + 1;
    const referenceId = `HH-R${roundNum}-T${team.teamNumber || "0"}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}-V${nextRoundVersion}`;

    const submittedRoundEntry = {
      round: roundObjId,
      roundNumber: roundNum,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: resolvedGithub,
      branch: resolvedBranchFinal,
      commitSha: resolvedCommitFinal,
      repoOwner: verifiedRepoMeta ? verifiedRepoMeta.owner : (prevEntry?.repoOwner || ""),
      repoOwnerId: verifiedRepoMeta ? (verifiedRepoMeta.repoOwnerId || "") : (prevEntry?.repoOwnerId || ""),
      repoOwnerType: verifiedRepoMeta ? (verifiedRepoMeta.repoOwnerType || "") : (prevEntry?.repoOwnerType || ""),
      repoName: verifiedRepoMeta ? verifiedRepoMeta.repo : (prevEntry?.repoName || ""),
      repoVisibility: verifiedRepoMeta ? verifiedRepoMeta.visibility : (prevEntry?.repoVisibility || ""),
      repoVerified: verifiedRepoMeta ? verifiedRepoMeta.verified : Boolean(prevEntry?.repoVerified),
      repoVerifiedAt: verifiedRepoMeta ? verifiedRepoMeta.verifiedAt : (prevEntry?.repoVerifiedAt || null),
      repoVerificationNote: verifiedRepoMeta ? verifiedRepoMeta.verificationNote : (prevEntry?.repoVerificationNote || ""),
      repoAccessMethod: verifiedRepoMeta ? verifiedRepoMeta.accessMethod : (prevEntry?.repoAccessMethod || ""),
      ownershipVerified: verifiedRepoMeta ? verifiedRepoMeta.ownershipVerified : Boolean(prevEntry?.ownershipVerified),
      detectedProjectFiles: verifiedRepoMeta ? verifiedRepoMeta.detectedProjectFiles : (prevEntry?.detectedProjectFiles || []),
      repoInspection: verifiedRepoMeta ? (verifiedRepoMeta.inspectionPlan || null) : (prevEntry?.repoInspection || null),
      setupInstructions: resolvedSetupInstructions,
      envDocs: resolvedEnvDocs,
      isImmutable: Boolean(
        targetRound?.submissionStatus === "closed" ||
          (targetRound?.endAt && Date.now() >= new Date(targetRound.endAt).getTime()) ||
          targetRound?.lifecycleState === "evaluating" ||
          targetRound?.lifecycleState === "completed"
      ),
      demoLink: resolvedDemo,
      presentationLink: resolvedPresentation,
      videoLink: resolvedVideo,
      problemStatementText: resolvedProblemText,
      proposedSolution: resolvedProposedSolution,
      coreInnovation: resolvedCoreInnovation,
      expectedImpact: resolvedExpectedImpact,
      pitchDeckUrl: data?.pitchDeckUrl ? data.pitchDeckUrl.trim() : (submission.pitchDeckUrl || resolvedPresentation),
      ideaDocumentUrl: data?.ideaDocumentUrl ? data.ideaDocumentUrl.trim() : (submission.ideaDocumentUrl || ""),
      architectureDocumentUrl: data?.architectureDocumentUrl ? data.architectureDocumentUrl.trim() : (submission.architectureDocumentUrl || ""),
      implementationApproach: data?.implementationApproach ? data.implementationApproach.trim() : (submission.implementationApproach || ""),
      techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map((s) => s.trim())) : (submission.techStack || []),
      modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
      attachments: data?.attachments || submission.attachments || [],
      presentationFile: activePresFile || null,
      supportingDocuments: activeSupportingDocs,
      externalReferences: activeExtRefs,
      referenceId,
      contentHash: currentHash,
      submissionAttemptCount: nextAttemptCount,
      status: "submitted",
      approvalStatus: "submitted",
      qualificationStatus: "pending",
      version: nextRoundVersion,
      submittedBy: studentId,
      submittedAt: now,
    };

    if (existingRoundIdx >= 0) {
      roundSubmissions[existingRoundIdx] = submittedRoundEntry;
    } else {
      roundSubmissions.push(submittedRoundEntry);
    }

    const versionCount = await SubmissionVersion.countDocuments({ submission: submission._id });
    await SubmissionVersion.create({
      submission: submission._id,
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      versionNumber: versionCount + 1,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: resolvedGithub,
      demoLink: resolvedDemo,
      presentationLink: resolvedPresentation,
      videoLink: resolvedVideo,
      problemStatementText: resolvedProblemText,
      proposedSolution: resolvedProposedSolution,
      coreInnovation: resolvedCoreInnovation,
      expectedImpact: resolvedExpectedImpact,
      pitchDeckUrl: data?.pitchDeckUrl ? data.pitchDeckUrl.trim() : (submission.pitchDeckUrl || resolvedPresentation),
      ideaDocumentUrl: data?.ideaDocumentUrl ? data.ideaDocumentUrl.trim() : (submission.ideaDocumentUrl || ""),
      architectureDocumentUrl: data?.architectureDocumentUrl ? data.architectureDocumentUrl.trim() : (submission.architectureDocumentUrl || ""),
      implementationApproach: data?.implementationApproach ? data.implementationApproach.trim() : (submission.implementationApproach || ""),
      techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map((s) => s.trim())) : (submission.techStack || []),
      modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
      attachments: data?.attachments || submission.attachments || [],
      presentationFile: activePresFile || null,
      supportingDocuments: activeSupportingDocs,
      externalReferences: activeExtRefs,
      referenceId,
      contentHash: currentHash,
      approvedBy: approvedById,
      commitSha: resolvedCommitFinal,
      branch: resolvedBranchFinal,
      repoOwner: verifiedRepoMeta ? verifiedRepoMeta.owner : (prevEntry?.repoOwner || ""),
      repoOwnerId: verifiedRepoMeta ? (verifiedRepoMeta.repoOwnerId || "") : (prevEntry?.repoOwnerId || ""),
      repoOwnerType: verifiedRepoMeta ? (verifiedRepoMeta.repoOwnerType || "") : (prevEntry?.repoOwnerType || ""),
      repoName: verifiedRepoMeta ? verifiedRepoMeta.repo : (prevEntry?.repoName || ""),
      repoVisibility: verifiedRepoMeta ? verifiedRepoMeta.visibility : (prevEntry?.repoVisibility || ""),
      repoVerified: verifiedRepoMeta ? true : Boolean(prevEntry?.repoVerified),
      repoAccessMethod: verifiedRepoMeta ? (verifiedRepoMeta.accessMethod || "unverified") : (prevEntry?.repoAccessMethod || "unverified"),
      ownershipVerified: verifiedRepoMeta ? Boolean(verifiedRepoMeta.ownershipVerified) : Boolean(prevEntry?.ownershipVerified),
      detectedProjectFiles: verifiedRepoMeta ? (verifiedRepoMeta.detectedProjectFiles || []) : (prevEntry?.detectedProjectFiles || []),
      repoInspection: verifiedRepoMeta ? (verifiedRepoMeta.inspectionPlan || null) : (prevEntry?.repoInspection || null),
      setupInstructions: resolvedSetupInstructions,
      submissionRole: actorPermission.isLeader ? "leader" : "delegated_member",
      submittedBy: studentId,
      submittedAt: now,
    });

    // Preserve Round 1 top-level Submission fields when submitting Round 2+ so Round 1 data, previews & reports remain intact!
    const hasExistingRound1 =
      (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1) ||
      (Number(submission.roundNumber || 1) === 1 &&
        Boolean(submission.presentationFile?.fileId || submission.submittedAt || submission.title));
    const shouldPreserveTopLevel = roundNum >= 2 && hasExistingRound1;

    const topLevelSet = shouldPreserveTopLevel
      ? {
          roundSubmissions,
          submissionLock: false,
        }
      : {
          title: resolvedTitle,
          description: resolvedDescription,
          githubLink: resolvedGithub,
          demoLink: resolvedDemo,
          presentationLink: resolvedPresentation,
          videoLink: resolvedVideo,
          problemStatementText: resolvedProblemText,
          proposedSolution: resolvedProposedSolution,
          coreInnovation: resolvedCoreInnovation,
          expectedImpact: resolvedExpectedImpact,
          presentationFile: activePresFile || null,
          supportingDocuments: activeSupportingDocs,
          externalReferences: activeExtRefs,
          referenceId,
          contentHash: currentHash,
          status: "submitted",
          approvalStatus: "submitted",
          round: roundObjId,
          roundNumber: roundNum,
          submittedAt: now,
          submittedBy: studentId,
          roundSubmissions,
          submissionLock: false,
        };

    const submittedSubmission = await Submission.findByIdAndUpdate(
      submission._id,
      {
        $set: topLevelSet,
        $inc: { version: 1 },
      },
      { new: true }
    )
      .populate("team", "teamName teamNumber members")
      .populate("submittedBy", "name email");

    if (usedApprovalDoc) {
      usedApprovalDoc.status = "submitted";
      usedApprovalDoc.submittedAt = now;
      usedApprovalDoc.submittedBy = studentId;
      usedApprovalDoc.referenceId = referenceId;
      await usedApprovalDoc.save();
    } else if (actorPermission.isLeader) {
      await SubmissionApprovalRequest.updateMany(
        {
          hackathon: hackathonId,
          team: team._id,
          roundNumber: roundNum,
          status: { $in: ["awaiting_approval", "approved"] },
        },
        {
          $set: {
            status: "submitted",
            submittedAt: now,
            submittedBy: studentId,
            referenceId,
          },
        }
      );
    }

    team.roundStatus = team.roundStatus || [];
    const teamRoundIdx = team.roundStatus.findIndex((rs) => rs.roundNumber === roundNum);
    if (teamRoundIdx >= 0) {
      team.roundStatus[teamRoundIdx].status = "pending";
    } else {
      team.roundStatus.push({
        roundNumber: roundNum,
        status: "pending",
        score: 0,
        feedback: "",
      });
    }
    await team.save();

    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      userId: studentId,
      userRoleAtTime: actorPermission.effectiveRole,
      action: isResubmission ? "RESUBMISSION" : "FINAL_SUBMISSION",
      submissionVersion: submittedSubmission.version,
      metadata: {
        referenceId,
        fileName: activePresFile?.originalName || "",
        attemptNumber: nextAttemptCount,
        submittedBy: studentId,
        approvedBy: approvedById || actorPermission.leaderId || null,
        approvalRequestId: usedApprovalDoc?._id || null,
      },
    });

    // Deduplicated notifications
    try {
      const { notify } = require("./notificationService");
      const User = require("../models/User");
      const actorUser = await User.findById(studentId).select("name").lean();
      const actorName = actorUser?.name || (actorPermission.isLeader ? "Team Leader" : "Delegated Member");
      const notified = new Set();

      if (!actorPermission.isLeader) {
        // Notify Team Leader when delegated member submits + confirm to delegated member
        if (actorPermission.leaderId && !notified.has(actorPermission.leaderId)) {
          notified.add(actorPermission.leaderId);
          await notify({
            recipient: actorPermission.leaderId,
            hackathon: hackathonId,
            type: "submission_completed",
            title: `${targetRound?.title || `Round ${roundNum}`} Submitted by Delegated Member`,
            body: `${actorName} completed the approved submission "${submittedSubmission.title}" (Ref: ${referenceId}).`,
            actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
          });
        }
        notified.add(String(studentId));
        await notify({
          recipient: studentId,
          hackathon: hackathonId,
          type: "submission_completed",
          title: `${targetRound?.title || `Round ${roundNum}`} Submission Confirmed`,
          body: `Your approved submission "${submittedSubmission.title}" has been recorded (Ref: ${referenceId}).`,
          actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
        });
      }

      for (const memberId of team.members) {
        const mIdStr = memberId?._id ? memberId._id.toString() : memberId?.toString();
        if (mIdStr && mIdStr !== String(studentId) && !notified.has(mIdStr)) {
          notified.add(mIdStr);
          await notify({
            recipient: mIdStr,
            hackathon: hackathonId,
            type: "submission_received",
            title: `${targetRound?.title || `Round ${roundNum}`} Submitted!`,
            body: `${actorName} submitted "${submittedSubmission.title}" for ${targetRound?.title || `Round ${roundNum}`} (Ref: ${referenceId}).`,
            actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
          });
        }
      }
    } catch (nErr) {
      console.warn("[submissionService] Notify teammate note:", nErr.message);
    }

    return submittedSubmission;
  } finally {
    try {
      await Submission.findByIdAndUpdate(existingSub._id, {
        $set: { submissionLock: false },
      });
    } catch (_) {}
  }
};


// =============================================
// 3. getSubmission
// =============================================
const getSubmission = async (hackathonId, studentId) => {
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: false,
    requireLeader: false,
    requireWriteAccess: false,
  });

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  })
    .populate("team", "teamName teamNumber members")
    .populate("submittedBy", "name email")
    .lean();

  if (!submission) return null;

  return sanitizeSubmissionForClient(submission);
};

// =============================================
// 4. getSubmissionHistory
// =============================================
const getSubmissionHistory = async (hackathonId, teamId) => {
  const history = await SubmissionVersion.find({
    hackathon: hackathonId,
    team: teamId,
  })
    .sort({ versionNumber: -1 })
    .populate("submittedBy", "name email")
    .populate("approvedBy", "name email");

  return sanitizeSubmissionHistoryForClient(history);
};

const SUBMISSION_LIST_PROJECTION =
  "-presentationFile.extraction.extractedText -presentationFile.extraction.slides -roundSubmissions.presentationFile.extraction.extractedText -roundSubmissions.presentationFile.extraction.slides";

const buildSubmissionListQuery = (hackathonId) => {
  let query = Submission.find({ hackathon: hackathonId })
    .select(SUBMISSION_LIST_PROJECTION)
    .populate("team", "teamName teamNumber status currentQualifiedRound")
    .populate("submittedBy", "name email");
  if (typeof query.lean === "function") {
    query = query.lean();
  }
  return query;
};

const getHackathonSubmissionsForUser = async (hackathonId, user) => {
  const role = user?.role || "student";
  const userIdStr = String(user?._id || "");

  if (role === "admin") {
    const list = await buildSubmissionListQuery(hackathonId);
    return list.map(sanitizeSubmissionForClient);
  }

  const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  if (role === "organizer") {
    if (String(hackathon.organizer) !== userIdStr) {
      const err = new Error("Forbidden: not the organizer of this hackathon.");
      err.statusCode = 403;
      throw err;
    }
    const list = await buildSubmissionListQuery(hackathonId);
    return list.map(sanitizeSubmissionForClient);
  }

  if (role === "mentor" || role === "judge") {
    const JudgeAssignment = require("../models/JudgeAssignment");
    const rawAssignments = await JudgeAssignment.find({ hackathon: hackathonId, judge: userIdStr }).lean();
    const activeAssignments = (Array.isArray(rawAssignments) ? rawAssignments : []).filter(
      (a) => a && a.status !== "removed" && a.assignmentStatus !== "reassigned"
    );

    if (role === "mentor" || activeAssignments.length > 0) {
      const assignedTeamIds = new Set(activeAssignments.map((a) => String(a.team)));
      const list = await buildSubmissionListQuery(hackathonId);
      return list
        .filter((s) => assignedTeamIds.has(String(s.team?._id || s.team)))
        .map(sanitizeSubmissionForClient);
    }

    const isHackathonJudge = (hackathon.assignedJudges || []).some((j) => String(j) === userIdStr);
    if (!isHackathonJudge) {
      const err = new Error("Forbidden: not assigned to evaluate this hackathon.");
      err.statusCode = 403;
      throw err;
    }
    const list = await buildSubmissionListQuery(hackathonId);
    return list
      .filter((s) => Number(s.team?.currentQualifiedRound || 1) >= 2)
      .map(sanitizeSubmissionForClient);
  }

  const err = new Error("Forbidden: unauthorized access to hackathon submissions.");
  err.statusCode = 403;
  throw err;
};

module.exports = {
  createOrUpdateDraft,
  uploadPresentationFile,
  removePresentationFile,
  uploadSupportingDocument,
  removeSupportingDocument,
  getAuthorizedSubmissionFile,
  getAuthorizedSubmissionFileStream,
  getSubmissionFilePreviewManifest,
  getSubmissionFilePreviewSlide,
  getSubmissionFilePreviewSlideStream,
  cleanupUnreferencedStoredFile,
  resolvePreviewStorageOpts,
  authorizeTeamSubmissionRead,
  sanitizeSubmissionForClient,
  sanitizeSubmissionHistoryForClient,
  getHackathonSubmissionsForUser,
  submitProject,
  getSubmission,
  getSubmissionHistory,
  runGates,
  evaluateSubmissionAvailability,
  formatWindowTime,
};


