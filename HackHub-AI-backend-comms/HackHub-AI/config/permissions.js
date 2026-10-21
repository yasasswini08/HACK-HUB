// =============================================
//      HackHub AI — Role Permission Matrix
// =============================================
// This file is the SINGLE SOURCE OF TRUTH for what
// each role is allowed to do across the platform.
//
// It exists because HackHub AI's roles now have many
// fine-grained capabilities (see spec: "ROLE-BASED
// PLATFORM"). Sprinkling role checks throughout
// controllers makes them hard to audit and easy to
// get wrong (e.g. accidentally letting a Judge edit
// an Organizer's qualification rule).
//
// Usage:
//   const { can } = require("../middleware/roleMiddleware");
//   router.patch("/:id/qualification-rule", protect, can("qualification:configure"), handler);
//
// This does NOT replace ownership/assignment checks
// (e.g. "is this Judge actually assigned to this
// hackathon?") — those still happen in controllers/
// services because they require a database lookup.
// This module only answers the ROLE-level question:
// "Is this action even possible for this role?"
// =============================================

// ---------------------------------------------
// Canonical action list, grouped by domain.
// Every permission string follows "domain:action".
// ---------------------------------------------
const PERMISSIONS = {
  admin: [
    // Admin inherits full platform oversight. Rather than
    // listing every action, admin is treated as a wildcard
    // in `can()` below — but we still enumerate the
    // admin-specific actions for documentation purposes.
    "admin:manageUsers",
    "admin:manageOrganizers",
    "admin:manageJudges",
    "admin:viewAnalytics",
    "admin:systemSettings",
  ],

  organizer: [
    // Hackathon lifecycle
    "hackathon:create",
    "hackathon:update",
    "hackathon:delete",
    "hackathon:transitionLifecycle",
    "hackathon:configureFee",
    "hackathon:configureTeamSize",

    // Registrations
    "registration:manage",
    "registration:viewAll",

    // Teams
    "team:manage",
    "team:triggerAIFormation",

    // Problem bank + allocation
    "problem:create",
    "problem:edit",
    "problem:delete",
    "problem:enableDisable",
    "problem:associateHackathon",
    "problem:viewLibrary",
    "allocation:configureStrategy",
    "allocation:preview",
    "allocation:confirm",

    // Evaluation configuration — organizer-only, judges must not touch
    "evaluation:createRound",
    "evaluation:configureCriteria",
    "evaluation:configureWeights",
    "evaluation:configureScoringScale",
    "evaluation:configureTestCases",
    "evaluation:assignJudges",
    "qualification:configure",
    "qualification:finalize",

    // Results & communication
    "results:publish",
    "communication:messageTeams",
    "communication:messageJudges",
    "communication:broadcastAnnouncement",

    // Analytics
    "analytics:view",
  ],

  judge: [
    "hackathon:viewAssigned",
    "team:viewAssigned",
    "problem:viewAssigned",
    "problem:viewLibrary",
    "problem:create", // organizer authorizes assigned judges to contribute problems
    "problem:edit",
    "problem:delete",
    "problem:enableDisable",
    "problem:associateHackathon",
    "evaluation:participate",
    "evaluation:reviewApproach",
    "evaluation:reviewPrototype",
    "evaluation:executeTestCases",
    "evaluation:score",
    "evaluation:saveDraft",
    "evaluation:submitFinal",
    "communication:messageOrganizer",
    "communication:messageAssignedTeam", // only where organizer permits
  ],

  student: [
    "hackathon:discover",
    "registration:create",
    "registration:chooseTeamMode",
    "team:createManual",
    "team:addMembers",
    "team:enterAIFormation",
    "payment:pay",
    "payment:submitReference",
    "submission:viewAssignedProblem",
    "submission:submitApproach",
    "submission:submitPrototype",
    "timer:view",
    "communication:messageOrganizer",
    "notification:receive",
    "qualification:viewOwnStatus",
    "feedback:viewOwn",
    "results:viewOwn",
  ],
};

// ---------------------------------------------
// Actions that are explicitly FORBIDDEN for a role
// even if they might overlap with a broader granted
// permission. Forbids take precedence over grants.
//
// This is where hard product rules like
// "Judges must NOT modify organizer qualification
// rules" and "AI must never break or modify manually
// created teams" are encoded at the authorization layer.
// ---------------------------------------------
const FORBIDDEN = {
  judge: ["qualification:configure", "qualification:finalize", "evaluation:createRound"],
  student: ["evaluation:score", "qualification:configure", "problem:viewLibrary"],
};

// ---------------------------------------------
// hasPermission(role, action)
// ---------------------------------------------
const hasPermission = (role, action) => {
  if (!role || !action) return false;

  // Admin is a superset — can do everything EXCEPT
  // anything explicitly forbidden for "admin" (none today,
  // but the mechanism is here for future policy changes).
  if (role === "admin") {
    return !(FORBIDDEN.admin || []).includes(action);
  }

  if ((FORBIDDEN[role] || []).includes(action)) {
    return false;
  }

  return (PERMISSIONS[role] || []).includes(action);
};

module.exports = { PERMISSIONS, FORBIDDEN, hasPermission };
