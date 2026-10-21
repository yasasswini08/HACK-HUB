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
// 5. hackathon_active
// 6. problem_allocation
// 7. evaluation
// 8. results
// 9. completed
// ========================================================================

const CANONICAL_STAGE_ORDER = [
  "draft",
  "registration_open",
  "registration_closed",
  "team_finalization",
  "hackathon_active",
  "problem_allocation",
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
    allowedNextStages: ["hackathon_active"],
    allowedPreviousStages: ["registration_closed"], // undo with reason
    prerequisites: "Participants have registered; teams are formed and reviewed",
    scheduleConstraint: "Between registrationDeadline and hackathonStart",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Organizer reviews, locks, and finalizes participating teams",
  },
  {
    id: "hackathon_active",
    displayLabel: "Hackathon Active",
    order: 5,
    allowedNextStages: ["problem_allocation"],
    allowedPreviousStages: ["team_finalization"], // undo with reason
    prerequisites: "Teams finalized; hackathon event is live and underway",
    scheduleConstraint: "Between hackathonStart and hackathonEnd",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Event is live; teams view details, prepare, and actively build",
  },
  {
    id: "problem_allocation",
    displayLabel: "Problem Allocation",
    order: 6,
    allowedNextStages: ["evaluation", "round_1"],
    allowedPreviousStages: ["hackathon_active"], // undo with reason
    prerequisites: "Teams finalized; problem statements available and assigned to all participating teams",
    scheduleConstraint: "During live event prior to round evaluation",
    autoTransition: false,
    requiresConfirmation: true,
    description: "Problem statements allocated and confirmed for all finalized teams",
  },
  {
    id: "evaluation",
    displayLabel: "Round 1",
    order: 7,
    allowedNextStages: ["results"],
    allowedPreviousStages: ["problem_allocation"], // undo to problem allocation
    prerequisites: "Problem statements allocated to all participating teams; review rounds configured with judges",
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

function normalizeStageName(stage) {
  if (!stage) return "draft";
  const s = String(stage).toLowerCase().trim();
  if (s === "created") return "draft";
  if (s.startsWith("round_")) return "evaluation";
  return s;
}

/**
 * Returns allowed next stages for a hackathon based on authoritative server state.
 *
 * @param {object} hackathon - Hackathon document
 * @returns {string[]} Array of allowed next stage IDs
 */
function getAllowedNextStages(hackathon) {
  const rawStage = hackathon?.lifecycleStage || "draft";
  const currentStage = normalizeStageName(rawStage);
  const def = STAGE_DEFINITION_MAP.get(currentStage);
  if (!def) return [];

  const allowed = [...def.allowedNextStages];

  // Allow safe backward transition if specified in definition
  if (def.allowedPreviousStages && def.allowedPreviousStages.length > 0) {
    allowed.push(...def.allowedPreviousStages);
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
  const normalized = normalizeStageName(currentStage);
  const idx = CANONICAL_STAGE_ORDER.indexOf(normalized);
  if (idx < 0 || idx >= CANONICAL_STAGE_ORDER.length - 1) {
    return null;
  }
  return CANONICAL_STAGE_ORDER[idx + 1];
}

module.exports = {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  STAGE_DEFINITION_MAP,
  normalizeStageName,
  getAllowedNextStages,
  getCanonicalNextStage,
};
