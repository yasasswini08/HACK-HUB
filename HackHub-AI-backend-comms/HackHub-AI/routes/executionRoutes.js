// =============================================
//      HackHub AI — Execution Routes
// =============================================
const express = require("express");
const router = express.Router();
const {
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  retryExecution,
  listSubmissionExecutions,
  getExecutionPreviewSession,
  stopExecutionPreview,
  proxyExecutionPreview,
  getWorkerHealth,
  getWorkerPools,
} = require("../controllers/executionController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const { executionRateLimit } = require("../middleware/rateLimitMiddleware");

// All judge routes require authentication and judge/organizer/admin authorization
const judgeAuth = [protect, authorize("judge", "organizer", "admin")];

// POST /api/judge/submissions/:submissionId/executions — Queue a new execution run
router.post("/submissions/:submissionId/executions", ...judgeAuth, executionRateLimit, startExecution);

// GET /api/judge/submissions/:submissionId/executions — Execution history
router.get("/submissions/:submissionId/executions", ...judgeAuth, listSubmissionExecutions);

// GET /api/judge/executions/worker/health — Remote isolated execution worker health & isolation status
router.get("/executions/worker/health", ...judgeAuth, getWorkerHealth);

// GET /api/judge/executions/pools — Registered execution worker pools and capabilities
router.get("/executions/pools", ...judgeAuth, getWorkerPools);

// GET /api/judge/executions/:executionId — Get execution status and safe summary
router.get("/executions/:executionId", ...judgeAuth, getExecutionStatus);

// GET /api/judge/executions/:executionId/logs — Paginated bounded log viewer
router.get("/executions/:executionId/logs", ...judgeAuth, getExecutionLogs);

// GET /api/judge/executions/:executionId/report — Execution report with evidence and AI analysis
router.get("/executions/:executionId/report", ...judgeAuth, getExecutionReport);

// POST /api/judge/executions/:executionId/cancel — Cancel active job
router.post("/executions/:executionId/cancel", ...judgeAuth, cancelExecution);

// POST /api/judge/executions/:executionId/retry — Retry in fresh sandbox
router.post("/executions/:executionId/retry", ...judgeAuth, executionRateLimit, retryExecution);

// POST /api/judge/executions/:executionId/preview/session — Issue scoped live preview session URL
router.post("/executions/:executionId/preview/session", ...judgeAuth, getExecutionPreviewSession);

// POST /api/judge/executions/:executionId/preview/stop — Terminate live preview session & container
router.post("/executions/:executionId/preview/stop", ...judgeAuth, stopExecutionPreview);

// ALL /api/judge/executions/:executionId/preview* — Authenticated HTTP proxy into running sandbox
router.all("/executions/:executionId/preview", proxyExecutionPreview);
router.all("/executions/:executionId/preview/*", proxyExecutionPreview);

module.exports = router;
