// =============================================
//      HackHub AI — Team Routes
// =============================================
// This file maps all team-related URL endpoints
// to the correct controller functions with the
// appropriate middleware applied.
//
// Mounted in server.js under: /api/teams
//
// Full URLs:
//   POST /api/teams/form/:hackathonId  → Organizer triggers formation
//   GET  /api/teams/:hackathonId       → Organizer or Judge views all teams
//   GET  /api/teams/my/:hackathonId    → Student views their own team
//
// Middleware order on every route:
//   protect → authorize(...) → controller
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  formTeams,
  getHackathonTeams,
  getMyTeam,
  finalizeTeam,
  finalizeTeams,
  changeTeamLeader,
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
} = require("../controllers/teamController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// ROUTE ORDERING — READ BEFORE EDITING
// =============================================
// All three routes use dynamic :hackathonId
// parameters, but they have different static
// prefixes (/form/ and /my/) that prevent any
// Express matching conflicts.
//
// Express matches routes by full path, so:
//   /form/:hackathonId → only matches paths starting with /form/
//   /my/:hackathonId   → only matches paths starting with /my/
//   /:hackathonId      → matches everything else
//
// Since the prefixes are different, there is NO
// conflict regardless of definition order.
// However, we define specific prefixed routes
// first as a best-practice convention.
// =============================================


// =============================================
// POST /api/teams/form/:hackathonId
// =============================================
// Organizer triggers AI team formation for a hackathon.
//
// The controller:
//   1. Verifies the Organizer owns the hackathon
//   2. Checks the teamsFormed flag (fast O(1) guard)
//   3. Delegates to teamFormationService.formTeams()
//
// The service handles all algorithm logic:
//   - Registration closed check
//   - Status === "ongoing" check
//   - Score, sort, snake-draft, persist teams
router.post(
  "/form/:hackathonId",
  protect,
  authorize("organizer"),
  formTeams
);


// =============================================
// GET /api/teams/my/:hackathonId
// =============================================
// Student views the team they were assigned to
// for a specific hackathon.
//
// Returns null with a friendly message if teams
// have not been formed yet.
//
// IMPORTANT: /my/:hackathonId must be defined
// BEFORE /:hackathonId to prevent Express from
// treating "my" as a hackathonId value.
// (This is the same ordering rule as /registrations/my.)
router.get(
  "/my/:hackathonId",
  protect,
  authorize("student"),
  getMyTeam
);


// =============================================
// GET /api/teams/:hackathonId
// =============================================
// Organizer or assigned Judge views all teams
// for a hackathon.
//
// Access logic (inside controller):
//   Organizer → must OWN the hackathon
//   Judge     → must be in hackathon.assignedJudges
//
// authorize("organizer", "judge") passes the role
// check at the middleware level. The controller
// then performs the finer-grained ownership or
// assignment check specific to each role.
//
// Defined AFTER /my/:hackathonId to prevent conflict.
router.get(
  "/:hackathonId",
  protect,
  authorize("organizer", "judge"),
  getHackathonTeams
);


// =============================================
// POST /api/teams/:hackathonId/finalize
// =============================================
// Organizer bulk-finalizes teams for a hackathon.
router.post(
  "/:hackathonId/finalize",
  protect,
  authorize("organizer", "admin"),
  finalizeTeams
);


// =============================================
// PATCH /api/teams/:hackathonId/:teamId/finalize
// =============================================
// Organizer finalizes an individual team.
router.patch(
  "/:hackathonId/:teamId/finalize",
  protect,
  authorize("organizer", "admin"),
  finalizeTeam
);


// =============================================
// PATCH /api/teams/:hackathonId/:teamId/leader
// =============================================
// Transfer team leadership.
// Allowed: Current Team Leader, Organizer (owner), Admin
router.patch(
  "/:hackathonId/:teamId/leader",
  protect,
  authorize("student", "organizer", "admin"),
  changeTeamLeader
);


// =============================================
// POST /api/teams/:hackathonId/:teamId/members
// =============================================
// Add member before finalization.
// Allowed: Team Leader, Organizer (owner), Admin
router.post(
  "/:hackathonId/:teamId/members",
  protect,
  authorize("student", "organizer", "admin"),
  addTeamMember
);


// =============================================
// DELETE /api/teams/:hackathonId/:teamId/members/:memberId
// =============================================
// Remove member before finalization.
// Allowed: Team Leader, Organizer (owner), Admin
router.delete(
  "/:hackathonId/:teamId/members/:memberId",
  protect,
  authorize("student", "organizer", "admin"),
  removeTeamMember
);


// =============================================
// PUT /api/teams/:hackathonId/:teamId/members/replace
// =============================================
// Replace member before finalization.
// Allowed: Team Leader, Organizer (owner), Admin
router.put(
  "/:hackathonId/:teamId/members/replace",
  protect,
  authorize("student", "organizer", "admin"),
  replaceTeamMember
);


// Export the router
module.exports = router;

