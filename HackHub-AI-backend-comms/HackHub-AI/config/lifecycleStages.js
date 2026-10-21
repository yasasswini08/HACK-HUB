// ========================================================================
//   HackHub AI — Canonical Hackathon Stage Definitions & Transitions
// ========================================================================
// Source of truth for lifecycle stages across frontend, backend,
// database models, automated schedulers, and audit history.
//
// Canonical stage sequence:
// 1. draft (Created)
// 2. registration_open
// 3. registration_closed
// 4. team_finalization
// 5. problem_allocation
// 6. hackathon_active
// 7. evaluation
// 8. results
// 9. completed
// ========================================================================

const CANONICAL_STAGE_ORDER = [
  "draft",
  "registration_open",
  "registration_closed",
  "team_finalization",
  "problem_allocation",
  "hackathon_active",
  "evaluation",
  "results",
  "completed",
];

const CANONICAL_STAGE_DEFINITIONS = [
  {
    id: "draft",
    displayLabel: "Created",
    order: 1,
    allowedNextStages: ["registration_open"],
    allowedPreviousStages: [],
    prerequisites: "Initial hackathon settings and rules configured by organizer",
    scheduleConstraint: "Prior to registrationStartAt",
    autoTransition: false,
    requiresConfirmation: false,
    description: "Hackathon created and configured",
  },
  {
    id: "registration_open",
    displayLabel: "Registration Open",
    order: 2,
    allowedNextStages: ["registration_closed"],
    allowedPreviousStages: [],
    prerequisites: "Registration window begins",
    scheduleConstraint: "Current time >= registrationStartAt and < registrationDeadline",
    autoTransition: true,
    requiresConfirmation: false,
    description: "Students can register individually or with teams",
  },
  {
    id: "registration_closed",
    displayLabel: "Registration Closed",
    order: 3,
    allowedNextStages: ["team_finalization"],
    allowedPreviousStages: [],
    prerequisites: "Registration deadline elapsed or closed early by organizer",
    scheduleConstraint: "Current time >= registrationDeadline",
    autoTransition: true,
    requiresConfirmation: false,
    description: "Registration window ended; no new registrations allowed",
  },
  {
    id: "team_finalization",
    displayLabel: "Team Finalization",
    order: 4,
    allowedNextStages: ["problem_allocation"],
    allowedPreviousStages: ["registration_closed"], // undo with reason
    prerequisites: "Participants have registered; teams are formed and reviewed",
    scheduleConstraint: "Between registrationDeadline and hackathonStart",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Organizer reviews, locks, and finalizes participating teams",
  },
  {
    id: "problem_allocation",
    displayLabel: "Problem Allocation",
    order: 5,
    allowedNextStages: ["hackathon_active"],
    allowedPreviousStages: ["team_finalization"], // undo with reason
    prerequisites: "Teams finalized; problem statements available and assigned",
    scheduleConstraint: "Prior to or at hackathonStart",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Problem statements allocated and confirmed for all finalized teams",
  },
  {
    id: "hackathon_active",
    displayLabel: "Hackathon Active",
    order: 6,
    allowedNextStages: ["evaluation"],
    allowedPreviousStages: [],
    prerequisites: "Problem allocation confirmed; hacking and building live",
    scheduleConstraint: "Between hackathonStart and hackathonEnd",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Event is live; teams actively develop project deliverables",
  },
  {
    id: "evaluation",
    displayLabel: "Evaluation",
    order: 7,
    allowedNextStages: ["results"],
    allowedPreviousStages: ["hackathon_active"], // undo: reopen grace period
    prerequisites: "Submission window closed; review rounds configured with judges",
    scheduleConstraint: "hackathonEnd reached",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Judges and AI agents evaluate and score submitted projects",
  },
  {
    id: "results",
    displayLabel: "Results",
    order: 8,
    allowedNextStages: ["completed"],
    allowedPreviousStages: ["evaluation"], // undo: re-review scores
    prerequisites: "All review rounds evaluated; leaderboard and winner rankings verified",
    scheduleConstraint: "Following evaluation completion",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Final rankings and winners announced",
  },
  {
    id: "completed",
    displayLabel: "Completed",
    order: 9,
    allowedNextStages: [],
    allowedPreviousStages: [],
    prerequisites: "Hackathon archived; certificates published",
    scheduleConstraint: "Terminal stage",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Hackathon fully concluded",
  },
];

// Mapping for quick lookup
const STAGE_DEFINITION_MAP = new Map(
  CANONICAL_STAGE_DEFINITIONS.map((s) => [s.id, s])
);

/**
 * Returns allowed next stages for a hackathon based on authoritative server state.
 *
 * @param {object} hackathon - Hackathon document
 * @returns {string[]} Array of allowed next stage IDs
 */
function getAllowedNextStages(hackathon) {
  const currentStage = hackathon?.lifecycleStage || "draft";
  const def = STAGE_DEFINITION_MAP.get(currentStage);
  if (!def) return [];

  const allowed = [...def.allowedNextStages];

  // Allow safe backward transition if specified in definition
  if (def.allowedPreviousStages && def.allowedPreviousStages.length > 0) {
    allowed.push(...def.allowedPreviousStages);
  }

  // Flexibility: If problem allocation is already confirmed during team finalization,
  // allow direct advancement to hackathon_active
  if (currentStage === "team_finalization" && hackathon.problemAllocationStatus === "confirmed") {
    if (!allowed.includes("hackathon_active")) {
      allowed.unshift("hackathon_active");
    }
  }

  return [...new Set(allowed)];
}

/**
 * Resolves the primary canonical forward next stage for a current stage.
 *
 * @param {string} currentStage - Current lifecycle stage ID
 * @param {object} [hackathon] - Optional hackathon document for context
 * @returns {string|null} The next canonical stage ID or null if completed
 */
function getCanonicalNextStage(currentStage, hackathon) {
  // If problem allocation already confirmed during team finalization, direct next can be hackathon_active
  if (currentStage === "team_finalization" && hackathon?.problemAllocationStatus === "confirmed") {
    return "hackathon_active";
  }

  const idx = CANONICAL_STAGE_ORDER.indexOf(currentStage);
  if (idx < 0 || idx >= CANONICAL_STAGE_ORDER.length - 1) {
    return null;
  }
  return CANONICAL_STAGE_ORDER[idx + 1];
}

module.exports = {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  STAGE_DEFINITION_MAP,
  getAllowedNextStages,
  getCanonicalNextStage,
};
