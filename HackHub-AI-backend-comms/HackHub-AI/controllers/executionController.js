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
};
