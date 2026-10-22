// =============================================
//      HackHub AI — Results Routes
// =============================================
// This file maps all results endpoints to their
// controller functions with appropriate middleware.
//
// Mounted in server.js under: /api/results
//
// Full URLs:
//   GET  /api/results/my/:hackathonId                  Student only
//   POST /api/results/:hackathonId/publish             Organizer only
//   GET  /api/results/:hackathonId                     Organizer + Judge
//   GET  /api/results/:hackathonId/history             Organizer only
//   GET  /api/results/:hackathonId/team/:teamId        Organizer + Judge
//
// Middleware order:
//   protect → authorize(role) → controller
//   Step 1     Step 2            Step 3
//
// IMPORTANT: /my/:hackathonId is mounted FIRST
// to prevent Express matching "my" as the value
// of :hackathonId in the generic /:hackathonId route.
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  publishResults,
  getLatestResults,
  getResultHistory,
  getTeamResult,
  getMyResult,
  getRoundOverview,
  setTeamDecision,
  publishRoundResults,
  getStudentRoundResults,
} = require("../controllers/resultsController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// ROUTE ORDERING — CONFLICT PREVENTION
// =============================================
// Express matches routes top-to-bottom by definition
// order, not by specificity.
//
// Critical conflict: /my/:hackathonId vs /:hackathonId
// ─────────────────────────────────────────────────────
// Request: GET /api/results/my/abc123
//
//   If /:hackathonId is defined first:
//     Express matches /:hackathonId = "my"   ← WRONG ❌
//     handler = getLatestResults (returns results for hackathon "my")
//
//   If /my/:hackathonId is defined first:
//     Express matches the full prefix "/my"  ← CORRECT ✅
//     handler = getMyResult
//
// Static path segments are always matched before dynamic ones
// IF they are defined first. "my" is a static prefix here.
//
// Secondary conflict: /:hackathonId/history vs /:hackathonId/team/:teamId
// ────────────────────────────────────────────────────────────────────────
// Both share the /:hackathonId prefix.
// "history" and "team" are static — Express distinguishes them
// correctly regardless of order.
//
// No method-level conflicts exist because:
//   POST /:hackathonId/publish  → different method from all GETs
//   GET  /:hackathonId          → different path from all specific GETs
//
// Final safe order:
//   1. GET  /my/:hackathonId            ← static prefix "my" — MUST be first
//   2. POST /:hackathonId/publish       ← static suffix, different method
//   3. GET  /:hackathonId/history       ← static suffix
//   4. GET  /:hackathonId/team/:teamId  ← static then dynamic
//   5. GET  /:hackathonId               ← most generic — MUST be last
// =============================================


// =============================================
// GET /api/results/my/:hackathonId/rounds
// =============================================
// Student round-by-round results history.
router.get(
  "/my/:hackathonId/rounds",
  protect,
  authorize("student"),
  getStudentRoundResults
);


// =============================================
// GET /api/results/:hackathonId/student-results
// =============================================
// Accessible to student (or organizer/judge viewing student status).
router.get(
  "/:hackathonId/student-results",
  protect,
  authorize("student", "organizer", "judge"),
  getStudentRoundResults
);


// =============================================
// GET /api/results/my/:hackathonId
// =============================================
// Student-only endpoint. Returns the authenticated
// student's own team result without exposing teamId.
//
// The server resolves:
//   req.user → approved Registration → Team → leaderboard entry
//
// Security model:
//   ✅ Student cannot view other teams' results
//      by guessing or modifying a teamId in the URL
//   ✅ Frontend never needs to store or send any teamId
//   ✅ Registration status verified server-side
//
// Returns 200 + { entry: null } if:
//   - No results published yet
//   - Student is not yet on a team
// Returns 403 if student is not an approved participant.
//
// MUST be defined before GET /:hackathonId — otherwise
// Express would match "my" as the hackathonId value.
router.get(
  "/my/:hackathonId",
  protect,
  authorize("student"),
  getMyResult
);


// =============================================
// GET /api/results/:hackathonId/round/:roundId
// =============================================
// Comprehensive overview of candidates, scores,
// evaluations, and results for a specific round.
router.get(
  "/:hackathonId/round/:roundId",
  protect,
  authorize("organizer", "judge"),
  getRoundOverview
);


// =============================================
// POST /api/results/:hackathonId/round/:roundId/decision
// =============================================
// Organizer sets explicit advance, eliminate, disqualify, or hold decision.
router.post(
  "/:hackathonId/round/:roundId/decision",
  protect,
  authorize("organizer"),
  setTeamDecision
);


// =============================================
// POST /api/results/:hackathonId/round/:roundId/publish
// =============================================
// Organizer publishes results for a specific round.
router.post(
  "/:hackathonId/round/:roundId/publish",
  protect,
  authorize("organizer"),
  publishRoundResults
);


// =============================================
// POST /api/results/:hackathonId/publish
// =============================================
// Organizer triggers the full publish pipeline:
//   1. Verify organizer owns hackathon
//   2. Verify review round exists
//   3. Verify ALL judgments are finalized
//   4. Compute leaderboard (competition ranking)
//   5. Compute statistics block
//   6. Archive previous version (isLatest → false)
//   7. Save new published RoundResult (isLatest: true)
//
// Transaction-based: archive + create are atomic.
//
// Returns 201 with the new RoundResult and version number.
// Returns 400 if any team still has a draft judgment.
// Returns 400 if there are no active teams to publish for.
// Returns 403 if caller is not the organizer.
router.post(
  "/:hackathonId/publish",
  protect,
  authorize("organizer"),
  publishResults
);


// =============================================
// GET /api/results/:hackathonId/history
// =============================================
// Organizer retrieves the full version history for
// the current round (all published + archived versions).
//
// Returns lightweight metadata per version — not the
// full leaderboard — so the list remains small even with
// many re-publishes:
//   { version, isLatest, status, statistics, publishedAt }
//
// Use case: "When was each version published, and by whom?"
// Full leaderboard is available via GET /:hackathonId (latest).
//
// Must be defined before GET /:hackathonId to prevent
// "history" being matched as a :hackathonId value.
// (In practice both have the same /:hackathonId prefix, so
// "history" as a static second segment is never ambiguous.)
router.get(
  "/:hackathonId/history",
  protect,
  authorize("organizer"),
  getResultHistory
);


// =============================================
// GET /api/results/:hackathonId/team/:teamId
// =============================================
// Organizer or Judge retrieves any specific team's
// leaderboard entry by ID.
//
// Unlike /my/:hackathonId, this route requires the
// caller to know the teamId. It is restricted to
// organizer + judge because:
//   - Judges need to look up results for any team
//   - Organizers need to look up results for any team
//   - Students should use /my/:hackathonId instead
//
// Returns 200 + { entry: null } if no results published yet
// or the team has no entry in the leaderboard.
router.get(
  "/:hackathonId/team/:teamId",
  protect,
  authorize("organizer", "judge"),
  getTeamResult
);


// =============================================
// GET /api/results/:hackathonId
// =============================================
// Organizer or Judge retrieves the full published
// leaderboard (isLatest: true, status: "published").
//
// Returns all teams ranked by totalScore with the
// complete statistics block:
//   {
//     result: {
//       version,
//       publishedAt,
//       leaderboard: [...],   ← all teams, ranked
//       statistics: {
//         totalTeams, advanced, onHold, eliminated,
//         aiOverrideCount, avgScore, advanceRate, ...
//       }
//     }
//   }
//
// Returns 200 + { result: null } if no results published yet.
//
// MUST be the last GET route — it is the most generic
// pattern (/:hackathonId) and would swallow all GET
// requests under /api/results/ if defined first.
router.get(
  "/:hackathonId",
  protect,
  authorize("organizer", "judge"),
  getLatestResults
);


// Export the router
module.exports = router;
