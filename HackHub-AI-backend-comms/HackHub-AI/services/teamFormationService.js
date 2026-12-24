// =============================================
//      HackHub AI — Team Formation Service
// =============================================
// Delegates to the unified AI matching engine
// (`aiTeamMatchingService` + `matchingEngine`) so
// both `POST /api/teams/form/:hackathonId` and the
// interactive organizer proposal workflow share one
// authoritative, idempotent, size-validated path.
//
// Rules enforced:
//   - Existing multi-member & finalized teams are
//     preserved untouched without duplication.
//   - Every eligible solo registration (`team: null`
//     or unfinalized 1-member solo placeholder) is
//     included regardless of `teamFormationMode`.
//   - When minTeamSize === 1, unmatched unassigned
//     participants become real 1-member Team docs.
//   - When minTeamSize > 1, unmatched participants
//     remain pending/unassigned (`team: null`).
//   - Re-running formation is idempotent: zero
//     duplicate teams or duplicate memberships.
// =============================================

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const { computeRegistrationStatus } = require("../utils/registrationTiming");
const {
  resolveMatchingPool,
  applyAcceptedProposals,
} = require("./aiTeamMatchingService");
const { formOptimalTeams } = require("./matchingEngine");

/**
 * Strict lifecycle guard for organizer Team Formation & Finalisation actions.
 * Enforces that Team Formation & Finalisation only executes during the
 * "team_finalization" stage after registration has closed.
 */
function assertTeamFormationStageActive(hackathon, { allowPostCompletionOverride = false } = {}) {
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const stage = hackathon.lifecycleStage || "draft";
  const liveRegStatus = computeRegistrationStatus(hackathon, new Date());

  if (["draft", "registration_open", "registration_closed"].includes(stage)) {
    const err = new Error(
      stage === "registration_closed"
        ? 'Registration is closed, but Team Formation & Finalisation has not been activated yet. Transition to "team_finalization" first.'
        : 'Team Formation & Finalisation actions are locked until registration closes and the "team_finalization" stage becomes active.'
    );
    err.statusCode = 409;
    err.code = "TEAM_FORMATION_STAGE_NOT_ACTIVE";
    err.errorCode = "TEAM_FORMATION_STAGE_NOT_ACTIVE";
    throw err;
  }

  if (stage === "team_finalization") {
    const hasConfiguredOpenReg =
      liveRegStatus === "scheduled" ||
      (liveRegStatus === "open" && (Boolean(hackathon.registrationDeadline) || hackathon.status === "open"));
    if (hasConfiguredOpenReg && hackathon.registrationOverride !== "closed_early") {
      const err = new Error(
        "Registration is still open. Close registration before performing Team Formation & Finalisation actions."
      );
      err.statusCode = 409;
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      err.errorCode = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    return;
  }

  if (allowPostCompletionOverride && ["hackathon_active", "problem_allocation", "evaluation"].includes(stage)) {
    return;
  }

  const err = new Error(
    `Team Formation & Finalisation actions are locked because the hackathon is already in "${stage}" stage.`
  );
  err.statusCode = 409;
  err.code = "TEAM_FORMATION_STAGE_NOT_ACTIVE";
  err.errorCode = "TEAM_FORMATION_STAGE_NOT_ACTIVE";
  throw err;
}

// =============================================
// MAIN EXPORT: formTeams(hackathonId, options)
// =============================================
const formTeams = async (hackathonId, options = {}) => {
  // STEP 1: Load the hackathon
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // STEP 2 & 3: Strict lifecycle stage + closed-registration enforcement
  assertTeamFormationStageActive(hackathon);

  // STEP 4: Resolve authoritative pool across all registered participants
  const poolData = await resolveMatchingPool(hackathonId, {
    includeSingleMemberCreatedTeams: Boolean(options.includeSingleMemberCreatedTeams),
  });
  const existingTeams = poolData.existingTeams || [];
  const existingTeamsCount = existingTeams.length;
  const maxExistingTeamNumber = existingTeams.reduce(
    (max, t) => Math.max(max, Number(t.teamNumber) || 0),
    0
  );

  const minTeamSize = Math.max(1, Number(hackathon.minTeamSize) || 2);
  const maxTeamSize = Math.max(minTeamSize, Number(hackathon.maxTeamSize) || 4);

  // Deduplicate eligible candidates defensively by userId
  const seenCandidateIds = new Set();
  const eligibleCandidates = [];
  for (const c of poolData.eligibleCandidates || []) {
    const uid = String(c.userId || c._id || "");
    if (!uid || seenCandidateIds.has(uid)) continue;
    seenCandidateIds.add(uid);
    eligibleCandidates.push(c);
  }

  const unassignedCandidates = eligibleCandidates.filter(
    (c) => (c.sourceType || "unassigned") === "unassigned"
  );

  // STEP 5: Idempotent fast exit when no unassigned solo participants remain
  // and no multi-member consolidation of unfinalized solo placeholders is needed.
  const canConsolidateSoloPlaceholders = eligibleCandidates.length >= 2 && maxTeamSize >= 2;
  if (eligibleCandidates.length === 0 || (unassignedCandidates.length === 0 && !canConsolidateSoloPlaceholders)) {
    await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });
    return {
      totalStudents: 0,
      totalTeams: 0,
      existingTeamsCount,
      totalTeamsOverall: existingTeamsCount,
      totalParticipants: poolData.registeredCount,
      averageTeamSize: 0,
      pendingParticipants: [],
      unmatchedCount: 0,
      teamsCreated: [],
      alreadyFormed: existingTeamsCount > 0,
      message:
        existingTeamsCount > 0
          ? `All eligible participants are already assigned across ${existingTeamsCount} existing team(s). No duplicate teams were created.`
          : "No individually-registered students were waiting for AI team formation.",
    };
  }

  // STEP 6: Run the unified AI matching engine (Priority 1 -> Priority 2 -> Solo when minTeamSize=1)
  const matchingResult = formOptimalTeams(eligibleCandidates, {
    minTeamSize,
    maxTeamSize,
    existingTeamCount: maxExistingTeamNumber,
  });

  const proposals = matchingResult.proposals || [];
  const unmatched = matchingResult.unmatched || [];

  // When nothing can be formed (e.g., minTeamSize > 1 and only 1 solo participant exists),
  // preserve existing teams and retain unmatched participants as pending/unassigned.
  if (proposals.length === 0) {
    return {
      totalStudents: 0,
      totalTeams: 0,
      existingTeamsCount,
      totalTeamsOverall: existingTeamsCount,
      totalParticipants: poolData.registeredCount,
      averageTeamSize: 0,
      pendingParticipants: unmatched,
      unmatchedCount: unmatched.length,
      teamsCreated: [],
      alreadyFormed: false,
      message:
        unmatched.length > 0
          ? `Retained ${unmatched.length} unmatched participant(s) as pending under team size rules (${minTeamSize}-${maxTeamSize}).`
          : "No new teams were created.",
    };
  }

  // STEP 7: Persist proposals atomically via the single authoritative apply path
  const actorId = options.actorId || hackathon.organizer;
  const applyRes = await applyAcceptedProposals(hackathonId, proposals, actorId, {
    includeSingleMemberCreatedTeams: Boolean(options.includeSingleMemberCreatedTeams),
    defaultStatus: "active",
  });

  await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });

  const appliedTeams = applyRes.teams || [];
  const totalTeamsOverall = await Team.countDocuments({ hackathon: hackathonId });
  const totalStudents = appliedTeams.reduce(
    (sum, team) => sum + ((team.members || []).length || 0),
    0
  );
  const averageTeamSize =
    appliedTeams.length > 0
      ? parseFloat((totalStudents / appliedTeams.length).toFixed(1))
      : 0;

  const teamsCreated = appliedTeams.map((team) => ({
    teamNumber: team.teamNumber,
    teamName: team.teamName,
    teamId: team._id,
    memberCount: (team.members || []).length,
    isSoloTeam: Boolean(team.isSoloTeam || (team.members || []).length === 1),
    leaderId: team.leader?._id || team.leader || null,
    members: (team.members || []).map((m) => ({
      _id: m._id || m,
      name: m.name || "Participant",
      experienceLevel: m.experienceLevel || "beginner",
      skills: m.skills || [],
    })),
  }));

  return {
    totalStudents,
    totalTeams: appliedTeams.length,
    existingTeamsCount,
    totalTeamsOverall,
    totalParticipants: poolData.registeredCount,
    averageTeamSize,
    pendingParticipants: unmatched,
    unmatchedCount: unmatched.length,
    consolidatedSoloCount: applyRes.consolidatedSoloCount || 0,
    teamsCreated,
    alreadyFormed: false,
    message:
      unmatched.length > 0
        ? `Team formation complete. ${appliedTeams.length} team(s) formed for ${totalStudents} participant(s); ${unmatched.length} participant(s) remain pending.`
        : `Team formation complete. ${appliedTeams.length} team(s) formed for ${totalStudents} participant(s). Total teams: ${totalTeamsOverall}.`,
  };
};

module.exports = { formTeams, assertTeamFormationStageActive };
