// =============================================
//      HackHub AI — Execution Controller
// =============================================
const executionService = require("../services/executionService");

/**
 * POST /api/judge/submissions/:submissionId/executions
 * Initiates an isolated execution job for a submission.
 */
const ALLOWED_START_EXECUTION_FIELDS = new Set(["roundNumber", "idempotencyKey"]);

const startExecution = async (req, res, next) => {
  try {
    const { submissionId } = req.params;
    const rawBody = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const disallowedFields = Object.keys(rawBody).filter((key) => !ALLOWED_START_EXECUTION_FIELDS.has(key));
    if (disallowedFields.length > 0) {
      return res.status(400).json({
        success: false,
        errorCode: "DISALLOWED_EXECUTION_FIELDS",
        message: `Execution requests cannot override server-derived fields: ${disallowedFields.join(", ")}.`,
      });
    }

    const sanitizedOptions = {};
    if (rawBody.roundNumber !== undefined && rawBody.roundNumber !== null && rawBody.roundNumber !== "") {
      const parsedRound = Number(rawBody.roundNumber);
      if (!Number.isInteger(parsedRound) || parsedRound < 1 || parsedRound > 20) {
        return res.status(400).json({
          success: false,
          message: "roundNumber must be a positive integer.",
        });
      }
      sanitizedOptions.roundNumber = parsedRound;
    }
    if (rawBody.idempotencyKey !== undefined && rawBody.idempotencyKey !== null && rawBody.idempotencyKey !== "") {
      if (typeof rawBody.idempotencyKey !== "string" || rawBody.idempotencyKey.trim().length > 128) {
        return res.status(400).json({
          success: false,
          message: "idempotencyKey must be a string up to 128 characters.",
        });
      }
      sanitizedOptions.idempotencyKey = rawBody.idempotencyKey.trim();
    }

    const execution = await executionService.startExecution(
      submissionId,
      req.user,
      sanitizedOptions
    );

    res.status(202).json({
      success: true,
      message: "Execution job accepted and queued for isolated remote processing.",
      jobId: execution.jobId,
      status: execution.status,
      execution,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/executions/:executionId
 * Returns the current status and progress of an execution job.
 */
const getExecutionStatus = async (req, res, next) => {
  try {
    const { executionId } = req.params;
    const job = await executionService.getExecutionStatus(executionId, req.user);
    res.json({
      success: true,
      execution: job,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/executions/:executionId/logs
 * Returns paginated logs for an execution job.
 */
const getExecutionLogs = async (req, res, next) => {
  try {
    const { executionId } = req.params;
    const { cursor, limit } = req.query;
    const logsData = await executionService.getExecutionLogs(executionId, req.user, { cursor, limit });
    res.json({
      success: true,
      ...logsData,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/executions/:executionId/report
 * Returns the full verified execution report with evidence and advisory AI evaluation.
 */
const getExecutionReport = async (req, res, next) => {
  try {
    const { executionId } = req.params;
    const report = await executionService.getExecutionReport(executionId, req.user);
    res.json({
      success: true,
      report,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/judge/executions/:executionId/cancel
 * Cancels an active execution job.
 */
const cancelExecution = async (req, res, next) => {
  try {
    const { executionId } = req.params;
    const job = await executionService.cancelExecution(executionId, req.user);
    res.json({
      success: true,
      message: "Execution job cancelled successfully.",
      job,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/judge/executions/:executionId/retry
 * Creates a fresh retry attempt linked to the previous job.
 */
const retryExecution = async (req, res, next) => {
  try {
    const { executionId } = req.params;
    const prevJob = await executionService.getExecutionStatus(executionId, req.user);

    const submissionIdStr = String(prevJob.submission?._id || prevJob.submission || "");
    const newJob = await executionService.startInternalExecution(
      submissionIdStr,
      req.user,
      {
        previousJobId: prevJob._id,
        roundNumber: prevJob.roundNumber,
        interactive: true,
        triggerSource:
          req.user?.role === "student"
            ? "student_retry"
            : req.user?.role === "organizer"
              ? "organizer_retry"
              : "judge",
      }
    );

    res.status(202).json({
      success: true,
      message: `Execution retry attempt #${newJob.attemptNumber} queued.`,
      jobId: newJob.jobId,
      status: newJob.status,
      execution: newJob,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/submissions/:submissionId/executions
 * Lists execution history for a submission.
 */
const listSubmissionExecutions = async (req, res, next) => {
  try {
    const { submissionId } = req.params;
    const history = await executionService.listSubmissionExecutions(submissionId, req.user);
    res.json({
      success: true,
      executions: history,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Internal Webhook: POST /api/internal/executions/progress
 */
const handleInternalProgress = async (req, res, next) => {
  try {
    const { jobId, event } = req.body;
    if (jobId && event) {
      await executionService.handleProgressUpdate(jobId, event);
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

/**
 * Internal Webhook: POST /api/internal/executions/complete
 */
const handleInternalComplete = async (req, res, next) => {
  try {
    const { jobId, report } = req.body;
    if (jobId && report) {
      await executionService.handleJobCompletion(jobId, report);
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

function extractCookiesMap(cookieHeader = "") {
  const out = {};
  for (const part of String(cookieHeader || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

const getExecutionPreviewSession = async (req, res, next) => {
  try {
    const data = await executionService.issuePreviewSession(req.params.executionId, req.user);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const stopExecutionPreview = async (req, res, next) => {
  try {
    const data = await executionService.stopPreviewSessionForJob(req.params.executionId, req.user);
    res.json(data);
  } catch (err) {
    next(err);
  }
};

const proxyExecutionPreview = async (req, res, next) => {
  try {
    const executionId = req.params.executionId;
    const subPathRaw = req.params[0] ? `/${req.params[0]}` : "/";
    const reqUrlObj = new URL(req.originalUrl, "http://localhost");
    reqUrlObj.searchParams.delete("pt");
    const forwardQuery = reqUrlObj.searchParams.toString();
    const forwardPath = `${subPathRaw}${forwardQuery ? `?${forwardQuery}` : ""}`;

    const mountPrefix = String(req.baseUrl || "").startsWith("/api/submissions")
      ? "/api/submissions"
      : "/api/judge";
    const encodedExecParam = encodeURIComponent(executionId);
    const baseHref = `${mountPrefix}/executions/${encodedExecParam}/preview/`;

    const authHeader = String(req.headers.authorization || "");
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const cookies = extractCookiesMap(req.headers.cookie || "");
    const cookieKey = `hh_ep_${String(executionId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const previewToken = String(req.query?.pt || "");
    const bodyBase64 =
      req.rawBody && Buffer.isBuffer(req.rawBody) && req.rawBody.length > 0
        ? req.rawBody.toString("base64")
        : req.body && Buffer.isBuffer(req.body)
          ? req.body.toString("base64")
          : typeof req.body === "string" && req.body.length > 0
            ? Buffer.from(req.body, "utf8").toString("base64")
            : req.body && typeof req.body === "object" && Object.keys(req.body).length > 0
              ? Buffer.from(JSON.stringify(req.body), "utf8").toString("base64")
              : "";

    const result = await executionService.proxyPreviewRequest(
      executionId,
      {
        previewToken,
        cookieToken: cookies[cookieKey] || "",
        bearerToken,
      },
      {
        method: req.method,
        forwardPath,
        baseHref,
        headers: req.headers,
        bodyBase64,
      }
    );

    res.removeHeader("X-Frame-Options");
    res.setHeader(
      "Content-Security-Policy",
      `frame-ancestors ${(result.frameAncestors || ["'self'"]).join(" ")}`
    );
    if (result.verifiedPreviewToken) {
      const encodedId = encodeURIComponent(result.jobId);
      const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
      res.cookie(cookieKey, result.verifiedPreviewToken, {
        httpOnly: true,
        sameSite: isHttps ? "none" : "lax",
        secure: isHttps,
        maxAge: 180000,
        path: `${mountPrefix}/executions/${encodedId}/preview`,
      });
    }
    for (const [hk, hv] of Object.entries(result.headers || {})) {
      const kl = hk.toLowerCase();
      if (["content-security-policy", "x-frame-options", "set-cookie", "content-length", "transfer-encoding", "content-encoding"].includes(kl)) continue;
      res.setHeader(hk, hv);
    }
    res.status(result.statusCode || 200).send(result.body);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/executions/worker/health
 * Returns non-sensitive execution worker connectivity, isolation mode, and capacity status.
 */
const getWorkerHealth = async (req, res, next) => {
  try {
    const worker = await executionService.getExecutionWorkerHealthStatus();
    res.status(200).json({ success: true, worker });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/judge/executions/pools
 * Returns available execution worker pools, verified capabilities, and slot headroom.
 */
const getWorkerPools = async (req, res, next) => {
  try {
    const summary = await executionService.listWorkerPoolsStatus();
    res.status(200).json({ success: true, ...summary });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/internal/executions/workers/register
 */
const handleWorkerRegister = async (req, res, next) => {
  try {
    const worker = executionService.registerExecutionWorker(req.body || {});
    res.status(200).json({ success: true, worker });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    next(err);
  }
};

/**
 * POST /api/internal/executions/workers/heartbeat
 */
const handleWorkerHeartbeat = async (req, res, next) => {
  try {
    const worker = executionService.recordExecutionWorkerHeartbeat(req.body || {});
    res.status(200).json({ success: true, worker });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    next(err);
  }
};

module.exports = {
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  retryExecution,
  listSubmissionExecutions,
  handleInternalProgress,
  handleInternalComplete,
  getExecutionPreviewSession,
  stopExecutionPreview,
  proxyExecutionPreview,
  getWorkerHealth,
  getWorkerPools,
  handleWorkerRegister,
  handleWorkerHeartbeat,
};
