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
const ExecutionJob = require("../models/ExecutionJob");
const Submission = require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const JudgeAssignment = require("../models/JudgeAssignment");
const Team = require("../models/Team");
const githubOAuthService = require("./githubOAuthService");
const { hasMentorOrCOIConflict } = require("./roundRoleService");
const pythonAiClient = require("./pythonAiClient");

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

/**
 * Verifies that the user is an authorized judge or organizer for this hackathon and team.
 */
async function verifyJudgeExecutionAccess(hackathonId, teamId, userId, userRole) {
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
      const err = new Error("Forbidden: conflict of interest (assigned Round 1 mentor cannot evaluate this team's execution).");
      err.statusCode = 403;
      throw err;
    }
  }

  // Verify judge assignment
  const isAssigned = (hackathon.assignedJudges || []).some(
    (jId) => jId.toString() === userId.toString()
  );

  if (!isAssigned) {
    // Check specific JudgeAssignment record
    const specificAssignment = await JudgeAssignment.findOne({
      hackathon: hackathonId,
      judge: userId,
      ...(teamId ? { team: teamId } : {}),
    });

    if (!specificAssignment) {
      const err = new Error("Not authorized. You are not an assigned judge for this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  }

  return { hackathon, authorizedRole: "judge" };
}

async function reapStaleExecutionJobs(submissionId, roundNumber = null) {
  if (typeof ExecutionJob.updateMany !== "function") return;
  const cutoff = new Date(Date.now() - 10 * 60 * 1000);
  try {
    await ExecutionJob.updateMany(
      {
        submission: submissionId,
        ...(roundNumber != null ? { roundNumber } : {}),
        status: { $in: ACTIVE_STATUSES },
        updatedAt: { $lt: cutoff },
      },
      {
        $set: {
          status: "TIMED_OUT",
          progressStage: "TIMED_OUT",
          failureReason: "Execution timed out waiting for worker response.",
          completedAt: new Date(),
        },
      }
    );
  } catch (_) {}
}

/**
 * Initiates an isolated code execution job for a submission.
 */
async function startExecution(submissionId, requestingUser, options = {}) {
  const userId = requestingUser._id;
  const userRole = requestingUser.role;

  const submission = await Submission.findById(submissionId).populate("team", "_id teamName teamNumber leader members");
  if (!submission) {
    const err = new Error("Submission not found");
    err.statusCode = 404;
    throw err;
  }

  const hackathonId = submission.hackathon;
  const teamId = submission.team._id || submission.team;

  await verifyJudgeExecutionAccess(hackathonId, teamId, userId, userRole);

  const roundNumber = Number(options.roundNumber || submission.roundNumber || 2);
  await reapStaleExecutionJobs(submissionId, roundNumber);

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

  if (options.idempotencyKey) {
    const existingByIdem = await ExecutionJob.findOne({ idempotencyKey: options.idempotencyKey });
    if (existingByIdem) return existingByIdem;
  }

  let reviewRound = await ReviewRound.findOne({
    hackathon: hackathonId,
    roundNumber,
  });

  if (!reviewRound) {
    reviewRound = await ReviewRound.findOne({ hackathon: hackathonId, status: "active" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  }

  // Extract round-specific GitHub source delivery information (never fabricate demoLink as GitHub repo!)
  const roundSub = (submission.roundSubmissions || []).find((r) => Number(r.roundNumber) === roundNumber);
  const sourceUrl = String(
    options.sourceUrl ||
      roundSub?.githubLink ||
      (roundNumber === 1 || !submission.roundSubmissions?.length ? submission.githubLink : "") ||
      ""
  ).trim();
  const sourceBranch = String(options.branch || roundSub?.branch || "").trim();
  const targetCommitSha = String(options.commitSha || roundSub?.commitSha || "").trim();
  const sourceType = "github";

  if (!sourceUrl && (!options.files || options.files.length === 0)) {
    const err = new Error("This submission does not contain a GitHub repository URL or downloadable source files to execute.");
    err.statusCode = 400;
    throw err;
  }

  const prevAttemptsCount = await ExecutionJob.countDocuments({ submission: submissionId, roundNumber });
  const jobId = `exec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const executionJob = await ExecutionJob.create({
    jobId,
    hackathon: hackathonId,
    round: reviewRound ? reviewRound._id : submission.round,
    roundNumber,
    submission: submissionId,
    team: teamId,
    judge: userRole === "judge" ? userId : null,
    triggerSource: options.triggerSource || (userRole === "organizer" ? "organizer_batch" : "judge"),
    evaluationBatch: options.evaluationBatchId || null,
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    sourceType,
    sourceUrl,
    sourceBranch,
    targetCommitSha,
    sourceRevision: targetCommitSha || "",
    status: "QUEUED",
    progressStage: "QUEUED",
    progressPercent: 5,
    attemptNumber: prevAttemptsCount + 1,
    previousJob: options.previousJobId || null,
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

  const teamDoc = await Team.findById(teamId).select("leader members").lean().catch(() => submission.team);
  const ephemeralAuthToken = await githubOAuthService.resolveTeamGithubToken({
    team: teamDoc,
  }).catch(() => "");

  const dispatchMeta = {
    projectTitle: roundSub?.title || submission.title,
    projectDescription: roundSub?.description || submission.description,
    techStack: roundSub?.techStack || submission.techStack || [],
    files: options.files || [],
    branch: sourceBranch,
    targetCommitSha,
    ephemeralAuthToken,
  };

  if (options.waitForCompletion) {
    await dispatchJobToWorker(executionJob, dispatchMeta, { skipRemote: options.preferLocalRunner });
    return await ExecutionJob.findOne({ jobId });
  }

  // Asynchronously dispatch job to execution worker
  dispatchJobToWorker(executionJob, dispatchMeta).catch((err) => {
    console.error(`[ExecutionService] Failed to dispatch job ${jobId}:`, err);
  });

  return executionJob;
}

/**
 * Dispatches the job to the execution worker or local runner.
 */
async function dispatchJobToWorker(job, metadata = {}, dispatchOpts = {}) {
  const workerUrl = (process.env.EXECUTION_WORKER_URL || "http://127.0.0.1:5050").replace(/\/+$/, "");
  const workerSecret = process.env.EXECUTION_WORKER_SECRET || "";
  const backendPort = process.env.PORT || 5000;
  const backendCallbackUrl = process.env.BACKEND_INTERNAL_URL || `http://127.0.0.1:${backendPort}/api/internal/executions`;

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
    callbackUrl: backendCallbackUrl,
  };

  if (!dispatchOpts.skipRemote) {
    try {
      const res = await fetch(`${workerUrl}/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(workerSecret ? { "X-Execution-Secret": workerSecret } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        await ExecutionJob.updateOne(
          { jobId: job.jobId },
          {
            status: "PREPARING",
            progressStage: "PREPARING",
            progressPercent: 10,
            $push: {
              logs: {
                timestamp: new Date(),
                stage: "PREPARING",
                level: "info",
                message: "Job dispatched to isolated execution worker.",
              },
            },
          }
        );
        return;
      }
    } catch (netErr) {
      console.warn(`[ExecutionService] Remote worker at ${workerUrl} unavailable (${netErr.message}). Falling back to local worker runner if available.`);
    }
  }

  // Fallback: If external worker service is not running locally, execute via sibling worker runner (../../../execution-worker)
  try {
    const { executeSandboxJob } = require("../../../execution-worker/services/sandboxRunner");
    await ExecutionJob.updateOne(
      { jobId: job.jobId },
      {
        status: "PREPARING",
        progressStage: "PREPARING",
        progressPercent: 10,
      }
    );

    const report = await executeSandboxJob(payload, async (event) => {
      if (event.type === "stage") {
        await ExecutionJob.updateOne(
          { jobId: job.jobId },
          { status: event.stage, progressStage: event.stage, progressPercent: event.percent }
        );
      } else if (event.type === "log") {
        await ExecutionJob.updateOne(
          { jobId: job.jobId },
          { $push: { logs: event.log }, $inc: { logCount: 1 } }
        );
      }
    });

    await handleJobCompletion(job.jobId, report);
  } catch (localErr) {
    await ExecutionJob.updateOne(
      { jobId: job.jobId },
      {
        status: "FAILED",
        progressStage: "FAILED",
        failureReason: `Execution infrastructure unavailable: ${localErr.message}`,
        completedAt: new Date(),
        $push: {
          logs: {
            timestamp: new Date(),
            stage: "FAILED",
            level: "error",
            message: `Execution infrastructure error: ${localErr.message}. Ensure EXECUTION_WORKER_URL is configured.`,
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
  const existing = await ExecutionJob.findOne({ jobId }).select("status").lean();
  if (!existing || TERMINAL_STATUSES.includes(existing.status)) return;

  if (event.type === "stage") {
    await ExecutionJob.updateOne(
      { jobId },
      { status: event.stage, progressStage: event.stage, progressPercent: event.percent }
    );
  } else if (event.type === "log") {
    await ExecutionJob.updateOne(
      { jobId },
      { $push: { logs: event.log }, $inc: { logCount: 1 } }
    );
  }
}

/**
 * Handles terminal completion of a sandbox job (idempotent for already completed jobs).
 * Gathers evidence and calls Python AI Evaluation Engine for advisory analysis.
 */
async function handleJobCompletion(jobId, report) {
  const job = await ExecutionJob.findOne({ jobId }).populate("submission");
  if (!job) return;
  if (TERMINAL_STATUSES.includes(job.status) && job.completedAt) return job;

  const finalStatus = report.status || "COMPLETED";

  // Update real build, test, runtime, git provenance, and Stage A repository intelligence
  job.status = finalStatus;
  job.progressStage = finalStatus;
  job.progressPercent = 100;
  job.sourceRevision = report.sourceRevision || job.sourceRevision;
  if (report.gitProvenance) job.gitProvenance = report.gitProvenance;
  if (report.installResult) job.installResult = report.installResult;
  if (report.smokeTestResult) job.smokeTestResult = report.smokeTestResult;
  if (report.repoIntelligence) job.repoIntelligence = report.repoIntelligence;
  job.detectedRuntime = report.detectedRuntime || job.detectedRuntime;
  job.buildResult = report.buildResult || job.buildResult;
  job.testResult = report.testResult || job.testResult;
  job.runtimeResult = report.runtimeResult || job.runtimeResult;
  job.evidence = report.evidence || job.evidence;
  job.failureReason = report.failureReason || "";
  job.durationMs = report.durationMs || (Date.now() - (job.startedAt ? job.startedAt.getTime() : Date.now()));
  job.completedAt = new Date();
  if (Array.isArray(report.logs) && report.logs.length > 0 && (!job.logs || job.logs.length <= 2)) {
    job.logs = [...(job.logs || []), ...report.logs.slice(-150)];
    job.logCount = job.logs.length;
  }

  // Call Python AI Evaluation Engine for advisory evidence-backed evaluation
  try {
    const submission = job.submission || await Submission.findById(job.submission);
    const hackathon = await Hackathon.findById(job.hackathon);

    const aiReq = {
      hackathon_id: job.hackathon.toString(),
      round_id: job.round ? job.round.toString() : "",
      round_number: job.roundNumber,
      team_id: job.team.toString(),
      submission_id: job.submission ? (job.submission._id || job.submission).toString() : "",
      project_title: submission ? submission.title : "Hackathon Project",
      project_description: submission ? submission.description : "",
      problem_statement: hackathon ? { title: hackathon.title, description: hackathon.description } : {},
      tech_stack: submission ? submission.techStack || [] : [],
      github_link: job.sourceUrl,
      execution_evidence: {
        runtimeAdapter: job.detectedRuntime.runtimeAdapter,
        language: job.detectedRuntime.language,
        framework: job.detectedRuntime.framework,
        packageManager: job.detectedRuntime.packageManager,
        buildResult: job.buildResult,
        testResult: job.testResult,
        runtimeResult: job.runtimeResult,
        screenshotsCount: (job.evidence.screenshots || []).length,
        limitations: job.evidence.limitations || [],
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
}

/**
 * Retrieves execution job status by ID.
 */
async function getExecutionStatus(jobIdOrId, requestingUser) {
  const job = await ExecutionJob.findOne({
    $or: [{ jobId: jobIdOrId }, { _id: (jobIdOrId && jobIdOrId.length === 24) ? jobIdOrId : null }],
  })
    .populate("team", "_id teamName teamNumber")
    .populate("judge", "_id name email");

  if (!job) {
    const err = new Error("Execution job not found");
    err.statusCode = 404;
    throw err;
  }

  await verifyJudgeExecutionAccess(job.hackathon, job.team._id || job.team, requestingUser._id, requestingUser.role);

  return job;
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
    sourceRevision: job.sourceRevision,
    detectedRuntime: job.detectedRuntime,
    buildResult: job.buildResult,
    testResult: job.testResult,
    runtimeResult: job.runtimeResult,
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
  const job = await getExecutionStatus(jobIdOrId, requestingUser);

  if (!ACTIVE_STATUSES.includes(job.status)) {
    const err = new Error(`Job cannot be cancelled in terminal status '${job.status}'.`);
    err.statusCode = 400;
    throw err;
  }

  // Request worker cancellation
  const workerUrl = (process.env.EXECUTION_WORKER_URL || "http://127.0.0.1:5050").replace(/\/+$/, "");
  const workerSecret = process.env.EXECUTION_WORKER_SECRET || "";

  try {
    await fetch(`${workerUrl}/cancel/${job.jobId}`, {
      method: "POST",
      headers: {
        ...(workerSecret ? { "X-Execution-Secret": workerSecret } : {}),
      },
    });
  } catch (e) {}

  job.status = "CANCELLED";
  job.progressStage = "CANCELLED";
  job.cancellationRequested = true;
  job.completedAt = new Date();
  job.logs.push({
    timestamp: new Date(),
    stage: "CANCELLED",
    level: "warn",
    message: `Job cancelled by judge ${requestingUser.name || requestingUser._id}.`,
  });

  await job.save();
  return job;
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

  await verifyJudgeExecutionAccess(submission.hackathon, submission.team, requestingUser._id, requestingUser.role);

  const executions = await ExecutionJob.find({ submission: submissionId })
    .sort({ createdAt: -1 })
    .select("jobId attemptNumber status progressStage progressPercent detectedRuntime buildResult.status testResult.status runtimeResult.status durationMs startedAt completedAt createdAt");

  return executions;
}

module.exports = {
  verifyJudgeExecutionAccess,
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  listSubmissionExecutions,
  handleProgressUpdate,
  handleJobCompletion,
};
