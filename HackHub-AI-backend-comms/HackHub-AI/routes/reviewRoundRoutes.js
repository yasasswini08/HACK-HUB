// =============================================
//      HackHub AI — Review Round Routes
// =============================================
// This file maps all review round endpoints to
// their controller functions with appropriate
// middleware applied.
//
// Mounted in server.js under: /api/review-rounds
//
// Full URLs:
//   GET   /api/review-rounds/:hackathonId/current        Judge only
//   POST  /api/review-rounds/:hackathonId                Judge only
//   GET   /api/review-rounds/:hackathonId                Judge only
//   PATCH /api/review-rounds/:hackathonId/:roundId/activate  Judge only
//   PATCH /api/review-rounds/:hackathonId/:roundId/complete  Judge only
//
// All routes are Judge-only.
// The service additionally verifies the Judge is
// assigned to the specific hackathon (not just any judge).
//
// Middleware order on every route:
//   protect → authorize("judge") → controller
//   Step 1     Step 2               Step 3
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  createReviewRound,
  activateReviewRound,
  completeReviewRound,
  getReviewRounds,
  getCurrentReviewRound,
  updateRoundSubmissionStatus,
  startRound,
  pauseRound,
  resumeRound,
  stopRound,
  getRoundTimer,
  autoAssignJudges,
  getRoundAllocations,
  getMyRoleContext,
  getJudgeCalibration,
  getRoundRankings,
  explainWhyNotFinalist,
  recordAdvancementDecision,
  finalizeQualification,
  updateRoundSchedule,
  startRoundEvaluation,
  unlockNextRound,
  getHackathonLifecycleTimeline,
  publishRoundResults,
  analyzeProblemCriteria,
  approveRoundCriteria,
  updateRoundDeliveryMode,
  resetRoundToUpcoming,
} = require("../controllers/reviewRoundController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// ROUTE ORDERING — CONFLICT PREVENTION
// =============================================
// Express matches routes top-to-bottom by definition
// order, not by specificity.
//
// Key conflict: /:hackathonId/current vs /:hackathonId
//
// If GET /:hackathonId is defined first, Express
// would match "current" as the value of :hackathonId
// and route the request to getReviewRounds instead
// of getCurrentReviewRound.
//
// Solution: Define GET /:hackathonId/current FIRST.
// Once Express matches it, it stops — the generic
// /:hackathonId route is never reached for this request.
//
// Order used here (safest for this route set):
//   1. GET  /:hackathonId/current    ← static suffix first
//   2. POST /:hackathonId            ← create round
//   3. GET  /:hackathonId            ← list all rounds
//   4. PATCH /:hackathonId/:roundId/activate
//   5. PATCH /:hackathonId/:roundId/complete
//   6. PATCH /:hackathonId/:roundId/submission-status
// =============================================


// =============================================
// GET /api/review-rounds/:hackathonId/current
// =============================================
// Judge retrieves the currently active round.
//
// Uses hackathon.currentReviewRound for O(1) lookup.
// Returns 200 + { reviewRound: null } if no round
// is active (not a 404 — absence of active round
// is a normal state between rounds).
//
// MUST be defined before GET /:hackathonId to prevent
// "current" being treated as a hackathonId value.
router.get(
  "/:hackathonId/current",
  protect,
  getCurrentReviewRound
);

router.get(
  "/:hackathonId/timeline",
  protect,
  getHackathonLifecycleTimeline
);

router.get(
  "/:hackathonId/my-role-context",
  protect,
  authorize("judge", "organizer", "admin"),
  getMyRoleContext
);

router.get(
  "/:hackathonId/:roundId/allocations",
  protect,
  authorize("organizer", "admin"),
  getRoundAllocations
);


// =============================================
// POST /api/review-rounds/:hackathonId
// =============================================
// Organizer creates a new review round.
router.post(
  "/:hackathonId",
  protect,
  authorize("organizer", "admin"),
  createReviewRound
);


// =============================================
// GET /api/review-rounds/:hackathonId
// =============================================
// Retrieves all review rounds for a hackathon.
router.get(
  "/:hackathonId",
  protect,
  getReviewRounds
);


// =============================================
// PATCH /api/review-rounds/:hackathonId/:roundId/activate
// =============================================
// Judge activates a pending review round.
//
// Pre-conditions (enforced in service via canActivateNextRound):
//   - hackathon.status === "reviewing"
//   - hackathon.currentReviewRound === null  (one-round invariant)
//   - reviewRound.status === "pending"
//
// Side effects (transactional):
//   - ReviewRound.status → "active"
//   - ReviewRound.activatedAt = now
//   - Hackathon.currentReviewRound = reviewRound._id
//
// After activation, the AI evaluation engine can be
// triggered for this round (Module 8).
router.patch(
  "/:hackathonId/:roundId/activate",
  protect,
  authorize("organizer"),
  activateReviewRound
);
router.post(
  "/:hackathonId/:roundId/activate",
  protect,
  authorize("organizer"),
  activateReviewRound
);

// =============================================
// PATCH/POST /api/review-rounds/:hackathonId/:roundId/reset
// =============================================
// Safe recovery path: Organizer resets an active round back to upcoming.
router.patch(
  "/:hackathonId/:roundId/reset",
  protect,
  authorize("organizer"),
  resetRoundToUpcoming
);
router.post(
  "/:hackathonId/:roundId/reset",
  protect,
  authorize("organizer"),
  resetRoundToUpcoming
);


// =============================================
// PATCH /api/review-rounds/:hackathonId/:roundId/complete
// =============================================
// Judge marks a review round as completed.
//
// Pre-conditions (enforced in service via canCompleteRound):
//   - reviewRound.status === "active"
//   [FUTURE: all AI reports generated]
//   [FUTURE: all judge decisions submitted]
//
// Side effects (transactional):
//   - ReviewRound.status → "completed"
//   - ReviewRound.completedAt = now
//   - Hackathon.currentReviewRound = null  (cleared for next round)
//
// After completion, the Judge can activate the next
// pending round, or move the hackathon to "completed"
// if all rounds are done.
router.patch(
  "/:hackathonId/:roundId/complete",
  protect,
  authorize("organizer"),
  completeReviewRound
);


// =============================================
// PATCH /api/review-rounds/:hackathonId/:roundId/submission-status
// =============================================
// Organizer opens or closes submissions for a
// specific review round.
//
// Body: { status: "open" | "closed" }
//
// Pre-conditions:
//   - Caller must be the hackathon organizer
//   - Round must belong to the hackathon
//   - When opening: round status must be "active"
//
// Side effects:
//   - ReviewRound.submissionStatus → "open"/"closed"
//   - Hackathon.submissionStatus → synced to same value
//   - When opening: Hackathon.currentReviewRound set
router.patch(
  "/:hackathonId/:roundId/submission-status",
  protect,
  authorize("organizer"),
  updateRoundSubmissionStatus
);

router.patch(
  "/:hackathonId/:roundId/schedule",
  protect,
  authorize("organizer"),
  updateRoundSchedule
);

router.put(
  "/:hackathonId/:roundId/schedule",
  protect,
  authorize("organizer"),
  updateRoundSchedule
);

router.patch(
  "/:hackathonId/:roundId/start-evaluation",
  protect,
  authorize("organizer"),
  startRoundEvaluation
);

router.post(
  "/:hackathonId/:roundId/start-evaluation",
  protect,
  authorize("organizer"),
  startRoundEvaluation
);

router.post(
  "/:hackathonId/:roundId/unlock-next",
  protect,
  authorize("organizer"),
  unlockNextRound
);
router.patch(
  "/:hackathonId/:roundId/unlock-next",
  protect,
  authorize("organizer"),
  unlockNextRound
);

// =============================================
// PATCH/PUT /api/review-rounds/:hackathonId/:roundId/mode
// =============================================
// Organizer configures round delivery mode (Online or Offline).
router.patch(
  "/:hackathonId/:roundId/mode",
  protect,
  authorize("organizer"),
  updateRoundDeliveryMode
);
router.put(
  "/:hackathonId/:roundId/mode",
  protect,
  authorize("organizer"),
  updateRoundDeliveryMode
);
router.put(
  "/:hackathonId/rounds/:roundId/mode",
  protect,
  authorize("organizer"),
  updateRoundDeliveryMode
);

// =============================================
// Round Engine State Transitions & Timer
// =============================================
router.patch("/:hackathonId/:roundId/start", protect, authorize("organizer"), startRound);
router.patch("/:hackathonId/:roundId/pause", protect, authorize("organizer"), pauseRound);
router.patch("/:hackathonId/:roundId/resume", protect, authorize("organizer"), resumeRound);
router.patch("/:hackathonId/:roundId/stop", protect, authorize("organizer"), stopRound);
router.get("/:hackathonId/:roundId/timer", protect, getRoundTimer);

// =============================================
// Balanced Judge Assignments & Calibration
// =============================================
router.post("/:hackathonId/:roundId/auto-assign-judges", protect, authorize("organizer"), autoAssignJudges);
router.get("/:hackathonId/:roundId/calibration", protect, authorize("organizer"), getJudgeCalibration);

// =============================================
// Rankings, Finalists, Advancement & Results
// =============================================
router.get("/:hackathonId/:roundId/rankings", protect, authorize("organizer", "judge"), getRoundRankings);
router.post("/:hackathonId/:roundId/why-not-finalist", protect, authorize("organizer"), explainWhyNotFinalist);
router.post("/:hackathonId/:roundId/advance-decision", protect, authorize("organizer"), recordAdvancementDecision);
router.post("/:hackathonId/:roundId/qualify", protect, authorize("organizer"), finalizeQualification);
router.post("/:hackathonId/:roundId/publish-results", protect, authorize("organizer"), publishRoundResults);
// =============================================
// Problem Statement Analysis & Dynamic Criteria Approval
// =============================================
router.post("/:hackathonId/:roundId/analyze-problem", protect, authorize("organizer"), analyzeProblemCriteria);
router.post("/:hackathonId/:roundId/approve-criteria", protect, authorize("organizer"), approveRoundCriteria);

// Export the router
module.exports = router;

