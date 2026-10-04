// =============================================
//      HackHub AI — Judgment Routes
// =============================================
// This file maps all judgment endpoints to their
// controller functions with appropriate middleware.
//
// Mounted in server.js under: /api/judgments
//
// Full URLs:
//   GET   /api/judgments/:hackathonId                          Judge only
//   GET   /api/judgments/:hackathonId/team/:teamId             Judge only
//   POST  /api/judgments/:hackathonId                          Judge only
//   PUT   /api/judgments/:hackathonId/:judgmentId              Judge only
//   PATCH /api/judgments/:hackathonId/:judgmentId/finalize     Judge only
//
// All routes are Judge-only.
// The service additionally verifies the Judge is
// assigned to the specific hackathon.
//
// Middleware order on every route:
//   protect → authorize("judge") → controller
//   Step 1     Step 2               Step 3
//
// Future extensibility note:
//   An admin "reopen" route can be added here later:
//   PATCH /:hackathonId/:judgmentId/reopen
//   with authorize("organizer") instead of "judge"
//   without modifying any other layer.
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  createDraftJudgment,
  updateDraftJudgment,
  finalizeJudgment,
  getJudgment,
  getJudgmentsForRound,
} = require("../controllers/judgmentController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// ROUTE ORDERING — CONFLICT PREVENTION
// =============================================
// Express matches routes top-to-bottom by definition
// order, not by specificity.
//
// Potential conflict within GET /:hackathonId/*:
//   GET /:hackathonId                → getJudgmentsForRound
//   GET /:hackathonId/team/:teamId   → getJudgment
//
// Request: GET /api/judgments/abc123/team/xyz789
//   If GET /:hackathonId is defined first:
//     Express matches /:hackathonId = "abc123"
//     "/team/xyz789" is not consumed → could 404 ❌
//   With /:hackathonId/team/:teamId defined first:
//     Full path matches correctly ✅
//
// Potential conflict within PATCH:
//   PATCH /:hackathonId/:judgmentId           (doesn't exist — no plain PATCH)
//   PATCH /:hackathonId/:judgmentId/finalize  → finalizeJudgment
//   No conflict because there is no plain PATCH route.
//
// Final order (static/specific paths first):
//   1. GET  /:hackathonId/team/:teamId        ← specific
//   2. GET  /:hackathonId                     ← generic (after the above)
//   3. POST /:hackathonId                     ← different method, no conflict
//   4. PUT  /:hackathonId/:judgmentId         ← different method, no conflict
//   5. PATCH /:hackathonId/:judgmentId/finalize ← different method + extra segment
// =============================================


// =============================================
// GET /api/judgments/:hackathonId/team/:teamId
// =============================================
// Judge retrieves the judgment for a specific team
// in the currently active review round.
//
// Returns 200 + { judgment: null } with a friendly
// message if no judgment has been created yet
// (pre-judgment is a valid state — not a 404).
//
// Populated in response:
//   team       → teamName, teamNumber, members
//   submission → title, status, submittedAt
//   aiReport   → totalScore, recommendation, criterionScores
//   decidedBy  → name, email
//
// MUST be defined before GET /:hackathonId to prevent
// Express matching "team" as the value of a dynamic
// segment in /:hackathonId.
router.get(
  "/:hackathonId/team/:teamId",
  protect,
  authorize("judge"),
  getJudgment
);


// =============================================
// GET /api/judgments/:hackathonId
// =============================================
// Judge retrieves ALL judgments for the currently
// active review round in this hackathon.
//
// Returns both "draft" and "finalized" judgments
// so the judge can track their progress:
//
//   response.summary = {
//     total:      12,   → all active teams
//     finalized:  9,    → decisions locked
//     draft:      3,    → still in progress
//     overridden: 2     → judge disagreed with AI
//   }
//
// Sorted: finalized first, then draft.
// Within each group, alphabetical by team name.
router.get(
  "/:hackathonId",
  protect,
  authorize("judge"),
  getJudgmentsForRound
);


// =============================================
// POST /api/judgments/:hackathonId
// =============================================
// Judge creates a new DRAFT judgment for a team.
//
// Required body fields:
//   teamId    → which team to judge
//   decision  → "advance" | "hold" | "eliminate"
//
// Optional body fields:
//   notes             → public evaluation comments
//   internalComments  → private staff-only notes
//   decisionConfidence → "high" | "medium" | "low"
//   overrideReason    → explanation if overriding AI
//                       (enforced at finalization, not here)
//
// Service behavior:
//   - Snapshots aiRecommendationAtDecision from current
//     AIReport (if any) at creation time
//   - Does NOT derive overridden yet (deferred to finalization)
//   - Blocks if a judgment already exists for this team+round
//
// Returns 201 with the created draft judgment.
router.post(
  "/:hackathonId",
  protect,
  authorize("judge"),
  createDraftJudgment
);


// =============================================
// PUT /api/judgments/:hackathonId/:judgmentId
// =============================================
// Judge updates a DRAFT judgment before finalizing.
//
// Updatable fields (service whitelist):
//   decision, notes, internalComments,
//   decisionConfidence, overrideReason
//
// Protected (ignored even if sent in body):
//   team, reviewRound, hackathon, submission,
//   aiReport, aiRecommendationAtDecision,
//   status, decidedBy, finalizedAt, overridden
//
// Returns 403 if the judgment is already finalized.
// Finalized judgments are immutable via this endpoint.
router.put(
  "/:hackathonId/:judgmentId",
  protect,
  authorize("judge"),
  updateDraftJudgment
);


// =============================================
// PATCH /api/judgments/:hackathonId/:judgmentId/finalize
// =============================================
// Judge permanently locks a draft judgment.
//
// Side effects (all transactional):
//   - Derives overridden from decision vs
//     aiRecommendationAtDecision
//   - Sets status → "finalized"
//   - Sets decidedBy = req.user._id
//   - Sets finalizedAt = now
//
// Pre-conditions enforced in service:
//   - Judgment must be in "draft" status
//   - judgment.decision must be present
//   - overrideReason required if overriding AI
//
// After finalization:
//   - Judgment is immutable via normal API
//   - Results module reads only finalized judgments
//   - Admin reopen required to modify (future Module 11)
//
// Returns 403 if already finalized.
// Returns 400 if decision is missing.
// Returns 400 if overriding AI without overrideReason.
router.patch(
  "/:hackathonId/:judgmentId/finalize",
  protect,
  authorize("judge"),
  finalizeJudgment
);


// Export the router
module.exports = router;
