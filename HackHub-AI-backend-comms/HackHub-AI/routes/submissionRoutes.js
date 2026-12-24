// =============================================
//      HackHub AI — Submission Routes
// =============================================
// This file maps all submission-related URL
// endpoints to the correct controller functions
// with appropriate middleware applied.
//
// Mounted in server.js under: /api/submissions
//
// Full URLs:
//   PUT  /api/submissions/draft/:hackathonId   → Student saves/updates draft
//   POST /api/submissions/submit/:hackathonId  → Student officially submits
//   GET  /api/submissions/my/:hackathonId      → Student views their submission
//
// All routes are Student-only.
// Business logic and all 7 validation gates live
// in services/submissionService.js.
//
// Middleware order on every route:
//   protect → authorize("student") → controller
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  saveDraft,
  submitProject,
  getMySubmission,
  getTeamSubmission,
  getHackathonSubmissions,
  getSubmissionHistory,
  uploadPresentation,
  removePresentation,
  uploadSupportingDoc,
  removeSupportingDoc,
  downloadSubmissionFile,
  getSubmissionFilePreview,
  getSubmissionFilePreviewSlide,
  getAccessRoster,
  grantAccess,
  revokeAccess,
  getApprovalRequests,
  requestApproval,
  approveApprovalRequest,
  rejectApprovalRequest,
  getAuditTrail,
} = require("../controllers/submissionController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const { parseMultipartUpload, MAX_PRESENTATION_MULTIPART_BYTES } = require("../middleware/uploadMiddleware");
const { executionRateLimit } = require("../middleware/rateLimitMiddleware");
const {
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  cancelExecution,
  retryExecution,
  listSubmissionExecutions,
  getExecutionPreviewSession,
  stopExecutionPreview,
  proxyExecutionPreview,
} = require("../controllers/executionController");
const MAX_SUPPORTING_MULTIPART_BYTES = 51 * 1024 * 1024; // 50 MB schema cap + 1 MB framing (PDF/PPT/PPTX capped at 20 MB in validator)


// =============================================
// ROUTE ORDERING — NO CONFLICTS
// =============================================
// All three routes have different static prefixes
// (/draft/, /submit/, /my/) followed by the same
// dynamic :hackathonId segment.
//
// Because the static prefixes are all distinct,
// Express will never confuse one route for another
// regardless of the order they are defined.
//
// Comparison to previous modules:
//   /registrations/my vs /:hackathonId → ordering critical
//   /submissions/draft vs /submit vs /my → no conflict
//   (all three have unique static prefixes before :hackathonId)
// =============================================


// =============================================
// PUT /api/submissions/draft/:hackathonId
// =============================================
// Student saves or updates their team's project draft.
//
// Behavior:
//   First call  → Creates a new draft (version = 1)
//   Subsequent  → Updates existing draft (version++)
//
// Partial update supported:
//   Only fields present in the request body are updated.
//   Missing fields are NOT overwritten with empty values.
//
// Uses PUT (not POST) because the intent is:
//   "Create-or-replace this team's draft for this hackathon"
//   — a PUT is idempotent in intent (same endpoint, create or update).
//
// Returns: success, action ("created"/"updated"), version, status, submission
//
// NOTE: Only team members can call this route.
//       Membership is verified in submissionService.runGates() (GATE 7).
//
// FUTURE: When a team leader feature is added, restrict
//         draft editing to the team leader only:
//         if (team.leader.toString() !== req.user._id.toString()) → 403
router.put(
  "/draft/:hackathonId",
  protect,
  authorize("student"),
  saveDraft
);


// =============================================
// POST /api/submissions/submit/:hackathonId
// =============================================
// Student officially submits their team's project.
//
// Behavior:
//   - Transitions submission from "draft" → "submitted"
//   - Records submittedAt timestamp
//   - Increments version one final time
//   - Submission becomes IMMUTABLE after this call
//
// No request body is needed or accepted.
// The team must have already created a draft via
// PUT /draft/:hackathonId with a title and description.
//
// Returns: success, status ("submitted"), version, submittedAt
//
// NOTE: Any team member can submit in the current version.
//
// FUTURE: Restrict to team leader only:
//         if (team.leader.toString() !== req.user._id.toString()) → 403
router.post(
  "/submit/:hackathonId",
  protect,
  authorize("student"),
  submitProject
);

// REST aliases
router.put(
  "/:hackathonId/draft",
  protect,
  authorize("student"),
  saveDraft
);

router.post(
  "/:hackathonId/submit",
  protect,
  authorize("student"),
  submitProject
);


// =============================================
// GET /api/submissions/my/:hackathonId
// =============================================
// Student views their team's current submission.
//
// Behavior:
//   If no draft exists yet:
//     → 200 with { submission: null, message: "not created yet" }
//   If draft or submission exists:
//     → 200 with full submission document
//
// Returns null with a friendly message instead of 404
// because "no submission yet" is normal and expected
// before a team starts working.
//
// GATE 4 and GATE 5 are SKIPPED for this route:
//   - Teams can always VIEW their submission, even after
//     the portal closes or the deadline passes.
//   - Only create/update operations are blocked after closing.
router.get(
  "/my/:hackathonId",
  protect,
  authorize("student"),
  getMySubmission
);

// Presentation & Supporting Document Upload / Removal
router.post(
  "/presentation/:hackathonId",
  protect,
  authorize("student"),
  parseMultipartUpload(MAX_PRESENTATION_MULTIPART_BYTES),
  uploadPresentation
);

router.delete(
  "/presentation/:hackathonId",
  protect,
  authorize("student"),
  removePresentation
);

router.post(
  "/supporting/:hackathonId",
  protect,
  authorize("student"),
  parseMultipartUpload(MAX_SUPPORTING_MULTIPART_BYTES),
  uploadSupportingDoc
);

router.delete(
  "/supporting/:hackathonId/:fileId",
  protect,
  authorize("student"),
  removeSupportingDoc
);

// Delegated Access & Team Leader Approval Workflows
router.get(
  "/:hackathonId/access",
  protect,
  authorize("student"),
  getAccessRoster
);

router.post(
  "/:hackathonId/access/grant",
  protect,
  authorize("student"),
  grantAccess
);

router.post(
  "/:hackathonId/access/revoke",
  protect,
  authorize("student"),
  revokeAccess
);

router.get(
  "/:hackathonId/approvals",
  protect,
  authorize("student"),
  getApprovalRequests
);

router.post(
  "/:hackathonId/approvals/request",
  protect,
  authorize("student"),
  requestApproval
);

router.post(
  "/:hackathonId/approvals/:requestId/approve",
  protect,
  authorize("student"),
  approveApprovalRequest
);

router.post(
  "/:hackathonId/approvals/:requestId/reject",
  protect,
  authorize("student"),
  rejectApprovalRequest
);

// Authorized file preview / download (Student owner team, Organizer, Assigned Judge, Admin)
router.get(
  "/:hackathonId/files/:fileId",
  protect,
  downloadSubmissionFile
);

// Authorized inline presentation preview manifest & rendered slide assets
router.get(
  "/:hackathonId/files/:fileId/preview",
  protect,
  getSubmissionFilePreview
);

router.get(
  "/:hackathonId/files/:fileId/preview/slides/:slideNumber",
  protect,
  getSubmissionFilePreviewSlide
);

// Own-team Student Round 2 sandbox execution & isolated live preview routes (placed above /:hackathonId)
router.post("/executions/start/:submissionId", protect, authorize("student"), executionRateLimit, startExecution);
router.get("/executions/submission/:submissionId", protect, authorize("student"), listSubmissionExecutions);
router.get("/executions/:executionId", protect, authorize("student"), getExecutionStatus);
router.get("/executions/:executionId/logs", protect, authorize("student"), getExecutionLogs);
router.post("/executions/:executionId/cancel", protect, authorize("student"), cancelExecution);
router.post("/executions/:executionId/retry", protect, authorize("student"), executionRateLimit, retryExecution);
router.post("/executions/:executionId/preview/session", protect, authorize("student"), getExecutionPreviewSession);
router.post("/executions/:executionId/preview/stop", protect, authorize("student"), stopExecutionPreview);
router.all("/executions/:executionId/preview", proxyExecutionPreview);
router.all("/executions/:executionId/preview/*", proxyExecutionPreview);

// Submission audit log
router.get(
  "/:hackathonId/audit/:teamId",
  protect,
  getAuditTrail
);

// GET /api/submissions/:hackathonId/team/:teamId
router.get(
  "/:hackathonId/team/:teamId",
  protect,
  getTeamSubmission
);

// GET /api/submissions/:hackathonId/history/:teamId
router.get(
  "/:hackathonId/history/:teamId",
  protect,
  getSubmissionHistory
);

// GET /api/submissions/:hackathonId
router.get(
  "/:hackathonId",
  protect,
  authorize("organizer", "judge", "mentor", "admin"),
  getHackathonSubmissions
);

// Export the router
module.exports = router;
