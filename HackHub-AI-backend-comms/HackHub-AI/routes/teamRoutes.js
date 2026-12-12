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
  unfinalizeTeam,
  changeTeamLeader,
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
  validateMemberAccount,
  validateCode,
  inviteTeammateByEmail,
  updateTeamName,
  joinTeamByCode,
  regenerateInviteCode,
  revokeInviteCode,
  getFinalizationStatus,
  generateAiProposals,
  recalculateAiProposal,
  applyAiProposals,
  finalizeRoster,
  reassignTeamMember,
  deleteEmptyTeam,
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
// GET /api/teams/:hackathonId/finalization-status
// =============================================
// Organizer, Judge, or Admin views team finalization overview (Requirement 4A)
router.get(
  "/:hackathonId/finalization-status",
  protect,
  authorize("organizer", "judge", "admin"),
  getFinalizationStatus
);

// =============================================
// POST /api/teams/:hackathonId/validate-member
// =============================================
// Validate a teammate email before adding (Requirement 1)
router.post(
  "/:hackathonId/validate-member",
  protect,
  authorize("student", "organizer", "admin"),
  validateMemberAccount
);

// =============================================
// POST /api/teams/:hackathonId/invite
// =============================================
// Student Team Leader invites teammate via email (Dual Invitation System)
router.post(
  "/:hackathonId/invite",
  protect,
  authorize("student", "organizer", "admin"),
  inviteTeammateByEmail
);

// =============================================
// POST /api/teams/:hackathonId/:teamId/invite
// =============================================
// Student Team Leader invites teammate to explicit teamId via email
router.post(
  "/:hackathonId/:teamId/invite",
  protect,
  authorize("student", "organizer", "admin"),
  inviteTeammateByEmail
);

// =============================================
// PATCH /api/teams/:hackathonId/:teamId/name
// =============================================
// Update team name before finalization
router.patch(
  "/:hackathonId/:teamId/name",
  protect,
  authorize("student", "organizer", "admin"),
  updateTeamName
);

// =============================================
// POST /api/teams/:hackathonId/validate-code
// =============================================
// Student validates 6-digit invite code before joining (Requirement 6)
router.post(
  "/:hackathonId/validate-code",
  protect,
  authorize("student"),
  validateCode
);

// =============================================
// POST /api/teams/:hackathonId/join-by-code
// =============================================
// Student joins a team using a 6-digit numeric invite code (Requirement 6B)
router.post(
  "/:hackathonId/join-by-code",
  protect,
  authorize("student"),
  joinTeamByCode
);

// =============================================
// POST /api/teams/:hackathonId/ai-proposals/generate
// =============================================
// Organizer generates AI team proposals from unassigned solo students (Requirement 4B)
router.post(
  "/:hackathonId/ai-proposals/generate",
  protect,
  authorize("organizer", "admin"),
  generateAiProposals
);

// =============================================
// POST /api/teams/:hackathonId/ai-proposals/recalculate
// =============================================
// Live recalculates compatibility score and explanations for edited proposal
router.post(
  "/:hackathonId/ai-proposals/recalculate",
  protect,
  authorize("organizer", "admin"),
  recalculateAiProposal
);

// =============================================
// POST /api/teams/:hackathonId/ai-proposals/apply
// =============================================
// Organizer applies accepted AI team proposals (Requirement 4B)
router.post(
  "/:hackathonId/ai-proposals/apply",
  protect,
  authorize("organizer", "admin"),
  applyAiProposals
);

// =============================================
// POST /api/teams/:hackathonId/finalize-roster
// =============================================
// Organizer finalizes entire team roster and locks membership (Requirement 4)
router.post(
  "/:hackathonId/finalize-roster",
  protect,
  authorize("organizer", "admin"),
  finalizeRoster
);

// =============================================
// POST /api/teams/:hackathonId/reassign-member
// =============================================
// Organizer reassigns participant from one team to another prior to finalization
router.post(
  "/:hackathonId/reassign-member",
  protect,
  authorize("organizer", "admin"),
  reassignTeamMember
);

// =============================================
// DELETE /api/teams/:hackathonId/:teamId/empty
// =============================================
// Organizer deletes an empty team (0 members) prior to finalization
router.delete(
  "/:hackathonId/:teamId/empty",
  protect,
  authorize("organizer", "admin"),
  deleteEmptyTeam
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
// PATCH /api/teams/:hackathonId/:teamId/unfinalize
// =============================================
// Organizer reopens / unfinalizes an individual team.
router.patch(
  "/:hackathonId/:teamId/unfinalize",
  protect,
  authorize("organizer", "admin"),
  unfinalizeTeam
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


// =============================================
// POST /api/teams/:hackathonId/:teamId/invite-code/regenerate
// =============================================
// Team Leader or Organizer regenerates 6-digit invite code (Requirement 6C)
router.post(
  "/:hackathonId/:teamId/invite-code/regenerate",
  protect,
  authorize("student", "organizer", "admin"),
  regenerateInviteCode
);

// =============================================
// POST /api/teams/:hackathonId/:teamId/invite-code/revoke
// =============================================
// Team Leader or Organizer revokes 6-digit invite code (Requirement 6C)
router.post(
  "/:hackathonId/:teamId/invite-code/revoke",
  protect,
  authorize("student", "organizer", "admin"),
  revokeInviteCode
);

// Export the router
module.exports = router;

