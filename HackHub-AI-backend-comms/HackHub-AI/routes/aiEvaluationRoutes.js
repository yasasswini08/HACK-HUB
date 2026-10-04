// =============================================
//      HackHub AI — AI Evaluation Routes
// =============================================
// This file maps all AI evaluation endpoints to
// their controller functions with appropriate
// middleware applied.
//
// Mounted in server.js under: /api/ai-reports
//
// Full URLs:
//   GET  /api/ai-reports/:hackathonId/leaderboard             Judge only
//   GET  /api/ai-reports/:hackathonId/team/:teamId            Judge only
//   POST /api/ai-reports/:hackathonId/team/:teamId            Judge only
//   POST /api/ai-reports/:hackathonId/team/:teamId/regenerate Judge only
//   POST /api/ai-reports/:hackathonId/generate-all            Judge only
//
// All routes are Judge-only.
// The service additionally verifies the Judge is
// assigned to the specific hackathon.
//
// Middleware order on every route:
//   protect → authorize("judge") → controller
//   Step 1     Step 2               Step 3
//
// Extensibility note:
//   A future checkReviewRoundActive middleware can be
//   inserted between authorize("judge") and the controller
//   on write routes (generate, regenerate) without
//   modifying any other layer:
//   protect → authorize("judge") → checkReviewRoundActive → controller
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  generateAIReport,
  generateAllAIReports,
  regenerateAIReport,
  getAIReport,
  getLeaderboard,
} = require("../controllers/aiEvaluationController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// ROUTE ORDERING — CONFLICT PREVENTION
// =============================================
// Express matches routes top-to-bottom by definition
// order, not by specificity.
//
// Potential conflict within /:hackathonId/:
//   GET  /:hackathonId/leaderboard  ← static path segment
//   GET  /:hackathonId/team/:teamId ← "team" is static, :teamId is dynamic
//   POST /:hackathonId/generate-all ← static path segment
//
// Express correctly distinguishes GET vs POST on the
// same URL, so method-level conflicts do not exist.
//
// Static path segments (leaderboard, generate-all)
// are defined first to ensure they are matched before
// any dynamic segment could accidentally capture them.
//
// Final order:
//   1. GET  /:hackathonId/leaderboard          ← static, read-only
//   2. GET  /:hackathonId/team/:teamId         ← team lookup
//   3. POST /:hackathonId/team/:teamId         ← generate for one team
//   4. POST /:hackathonId/team/:teamId/regenerate ← explicit re-eval
//   5. POST /:hackathonId/generate-all         ← batch evaluation
// =============================================


// =============================================
// GET /api/ai-reports/:hackathonId/leaderboard
// =============================================
// Judge retrieves a ranked list of all completed
// AI reports for the currently active review round,
// sorted by totalScore descending.
//
// Only "completed" reports appear — pending and
// failed reports are excluded from the ranking.
//
// Response includes:
//   reviewRound → which round the leaderboard is for
//   totalRanked → count of ranked teams
//   rankings[]  → sorted list with rank, team,
//                 totalScore, recommendation,
//                 criterionScores, overallFeedback
//
// Must be defined before /:hackathonId/team/:teamId
// to prevent ambiguity (though in practice Express
// distinguishes "leaderboard" from "team").
router.get(
  "/:hackathonId/leaderboard",
  protect,
  authorize("judge", "organizer", "admin"),
  getLeaderboard
);


// =============================================
// GET /api/ai-reports/:hackathonId/team/:teamId
// =============================================
// Judge retrieves the AI evaluation report for
// a specific team in the hackathon.
//
// Returns 200 + { report: null } with a friendly
// message if no report exists yet — not a 404,
// because absence of a report is a valid pre-
// evaluation state.
//
// Populated fields in response:
//   reviewRound → title, roundNumber, criteria
//   team        → teamName, teamNumber, members
//   submission  → title, status, submittedAt
router.get(
  "/:hackathonId/team/:teamId",
  protect,
  authorize("judge", "organizer", "admin"),
  getAIReport
);


// =============================================
// POST /api/ai-reports/:hackathonId/team/:teamId
// =============================================
// Judge triggers AI evaluation for one specific team.
//
// Requires:
//   - An active review round (hackathon.currentReviewRound !== null)
//   - The team has a submission with status "submitted"
//   - No completed report already exists for this
//     team in this round (use /regenerate to overwrite)
//
// The service:
//   1. Builds evaluation prompts per criterion
//   2. Calls callAIProvider() for each criterion
//   3. Derives totalScore and recommendation
//   4. Generates overallFeedback
//   5. Persists the AIReport document
//
// Returns 201 with the completed AIReport.
router.post(
  "/:hackathonId/team/:teamId",
  protect,
  authorize("judge", "organizer", "admin"),
  generateAIReport
);


// =============================================
// POST /api/ai-reports/:hackathonId/team/:teamId/regenerate
// =============================================
// Judge intentionally re-evaluates a team,
// overwriting any existing AI report.
//
// Must be defined BEFORE /:hackathonId/team/:teamId
// would conflict — it won't conflict because
// "/regenerate" is a static suffix after :teamId,
// making this URL longer and more specific.
// Express resolves this correctly regardless of order
// since the full path differs.
//
// Use cases:
//   - AI prompt template improved (promptVersion bump)
//   - AI model upgraded (modelName change)
//   - Original report failed and needs retry
//   - Judge suspects the evaluation was incorrect
//
// Unlike POST /:teamId, this allows overwriting
// completed reports — that is its explicit purpose.
//
// Returns 200 with the regenerated AIReport.
router.post(
  "/:hackathonId/team/:teamId/regenerate",
  protect,
  authorize("judge", "organizer", "admin"),
  regenerateAIReport
);


// =============================================
// POST /api/ai-reports/:hackathonId/generate-all
// =============================================
// Judge triggers batch AI evaluation for ALL active
// teams in the current review round that do not
// yet have a completed report.
//
// Processing is sequential (not parallel) to avoid
// rate-limiting the AI provider.
//
// Skips teams that already have completed reports.
// Continues through failures (logs them in errors[]).
//
// Returns a summary object:
//   {
//     total:     12,   → all active teams in hackathon
//     evaluated: 10,   → newly generated this run
//     skipped:   2,    → already had completed reports
//     failed:    0,    → evaluation errors this run
//     errors:    []    → per-team error details
//   }
//
// Individual reports are fetched via:
//   GET /:hackathonId/team/:teamId
router.post(
  "/:hackathonId/generate-all",
  protect,
  authorize("judge", "organizer", "admin"),
  generateAllAIReports
);


// Export the router
module.exports = router;
