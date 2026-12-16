// =============================================
//      HackHub AI — AI Team Matching Service
// =============================================
// Evaluates compatibility and complementary skills for solo/eligible
// participants in a hackathon (including individually-registered
// participants with 1-member unfinalized solo teams), generates
// Priority 1 (complementary) & Priority 2 (fallback) candidate proposals,
// and applies organizer-approved proposals transactionally.
// =============================================

const crypto = require("crypto");
const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Payment = require("../models/Payment");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const { runInTransaction } = require("../utils/transactionHelper");

const {
  normalizeParticipant,
  evaluateTeamComposition,
  formOptimalTeams,
} = require("./matchingEngine");

const POPULATE_STUDENT_FIELDS =
  "name email skills secondarySkills technologyPreferences knownTechnologies customTechnologies domainInterests preferredDomain preferredDomains customDomains interests experienceLevel technicalProficiency preferredRole collaborationPreferences";

// Per-hackathon in-process mutex to serialize concurrent apply requests
const activeApplyLocks = new Map();

async function withHackathonApplyLock(hackathonId, fn) {
  const key = String(hackathonId);
  const previous = activeApplyLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  activeApplyLocks.set(key, chained);

  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (activeApplyLocks.get(key) === chained) {
      activeApplyLocks.delete(key);
    }
  }
}

function canQueryModel(model, method = "find") {
  if (!model || typeof model[method] !== "function") return false;
  if (mongoose.connection && mongoose.connection.readyState === 1) return true;
  return model[method] !== mongoose.Model[method];
}

function getUniqueTeamMemberIds(team) {
  return [
    ...new Set(
      (team?.members || [])
        .map((m) => (m && m._id ? m._id.toString() : m ? m.toString() : ""))
        .filter(Boolean)
    ),
  ];
}

function isTeamLockedFromAiMatching(team) {
  if (!team) return false;
  return Boolean(
    team.isFinalized === true ||
      team.finalizedAt ||
      team.status === "finalized" ||
      ["eliminated", "disqualified", "winner"].includes(team.status)
  );
}

function isSoloPlaceholderTeam(team, registration) {
  if (!team) return false;
  const mode = registration?.teamFormationMode || null;
  if (mode === "individual" || !mode) return true;
  if (team.isSoloTeam === true || team.formationMode === "ai") return true;
  if (/\((solo|individual)\)$/i.test(String(team.teamName || "").trim())) return true;
  return false;
}

/**
 * Resolves the authoritative eligible participant pool for AI matching.
 * Includes:
 *   1. Registered individual participants with no Team document (team: null).
 *   2. Registered individual participants who currently have an unfinalized 1-member solo team.
 *   3. Unfinalized 1-member self-created teams without submissions when permitted by organizer.
 * Strictly excludes finalized teams, active submissions, withdrawn registrations,
 * other hackathons, and multi-member teams (>= 2 members).
 */
async function resolveMatchingPool(hackathonId, options = {}) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const includeSingleMemberCreatedTeams = Boolean(options.includeSingleMemberCreatedTeams);
  const excludedIds = new Set((options.excludedMemberIds || []).map((id) => String(id)));

  const isHackathonLocked = Boolean(
    hackathon.isRosterFinalized || ["results", "completed"].includes(hackathon.lifecycleStage)
  );

  const [existingTeams, registeredRegs, teamSubmissions] = await Promise.all([
    Team.find({ hackathon: hackathonId }).select(
      "teamNumber teamName members leader createdBy formationMode formedByAI isSoloTeam isFinalized finalizedAt status isPaid payment inviteCode inviteCodeStatus invitations membershipHistory assignedProblem"
    ),
    Registration.find({
      hackathon: hackathonId,
      status: "registered",
    }).populate("student", POPULATE_STUDENT_FIELDS),
    canQueryModel(Submission, "find")
      ? Submission.find({ hackathon: hackathonId }).select("team").lean()
      : Promise.resolve([]),
  ]);

  const teamIdsWithSubmission = new Set(
    (teamSubmissions || []).map((s) => (s?.team ? s.team.toString() : "")).filter(Boolean)
  );

  const teamById = new Map();
  const memberTeamsMap = new Map();

  let finalizedTeamsCount = 0;
  let multiMemberTeamsCount = 0;
  let soloTeamsCount = 0;

  for (const team of existingTeams || []) {
    const tId = team._id.toString();
    teamById.set(tId, team);
    const uniqueMembers = getUniqueTeamMemberIds(team);

    if (isTeamLockedFromAiMatching(team)) {
      finalizedTeamsCount += 1;
    }
    if (uniqueMembers.length >= 2) {
      multiMemberTeamsCount += 1;
    } else if (uniqueMembers.length === 1) {
      soloTeamsCount += 1;
    }

    for (const mId of uniqueMembers) {
      if (!memberTeamsMap.has(mId)) {
        memberTeamsMap.set(mId, []);
      }
      memberTeamsMap.get(mId).push(team);
    }
  }

  const eligibleCandidates = [];
  const explicitlyExcluded = [];
  const ineligibleReasons = [];
  const optionalSingleMemberCustomTeams = [];

  let unassignedCount = 0;
  let soloTeamEligibleCount = 0;
  let customSingleMemberEligibleCount = 0;

  for (const reg of registeredRegs || []) {
    if (!reg.student) continue;
    const studentId = reg.student._id ? reg.student._id.toString() : String(reg.student);

    if (isHackathonLocked) {
      ineligibleReasons.push({
        studentId,
        name: reg.student.name || "Participant",
        reason: "Hackathon roster is finalized or hackathon is completed.",
      });
      continue;
    }

    let memberTeams = memberTeamsMap.get(studentId) || [];
    if (memberTeams.length === 0 && reg.team) {
      const refTeamId = reg.team._id ? reg.team._id.toString() : reg.team.toString();
      const referencedTeam = teamById.get(refTeamId);
      if (referencedTeam && getUniqueTeamMemberIds(referencedTeam).includes(studentId)) {
        memberTeams = [referencedTeam];
      }
    }

    let eligibilityMeta = null;

    if (memberTeams.length === 0) {
      eligibilityMeta = {
        sourceType: "unassigned",
        currentTeamId: null,
        currentTeamName: null,
        soloTeamDoc: null,
      };
      unassignedCount += 1;
    } else if (memberTeams.length === 1) {
      const team = memberTeams[0];
      const uniqueMembers = getUniqueTeamMemberIds(team);

      if (isTeamLockedFromAiMatching(team)) {
        ineligibleReasons.push({
          studentId,
          name: reg.student.name || "Participant",
          reason: `Team "${team.teamName}" is already finalized/locked.`,
        });
        continue;
      }

      if (uniqueMembers.length >= 2) {
        ineligibleReasons.push({
          studentId,
          name: reg.student.name || "Participant",
          reason: `Already a member of established multi-member team "${team.teamName}".`,
        });
        continue;
      }

      if (teamIdsWithSubmission.has(team._id.toString())) {
        ineligibleReasons.push({
          studentId,
          name: reg.student.name || "Participant",
          reason: `Solo team "${team.teamName}" already has a project submission.`,
        });
        continue;
      }

      const autoOrIndividualSolo = isSoloPlaceholderTeam(team, reg);
      if (autoOrIndividualSolo) {
        eligibilityMeta = {
          sourceType: "solo_team",
          currentTeamId: team._id.toString(),
          currentTeamName: team.teamName,
          soloTeamDoc: team,
        };
        soloTeamEligibleCount += 1;
      } else if (includeSingleMemberCreatedTeams) {
        eligibilityMeta = {
          sourceType: "single_member_custom_team",
          currentTeamId: team._id.toString(),
          currentTeamName: team.teamName,
          soloTeamDoc: team,
        };
        customSingleMemberEligibleCount += 1;
      } else {
        optionalSingleMemberCustomTeams.push({
          _id: studentId,
          studentId,
          name: reg.student.name || "Participant",
          email: reg.student.email || "",
          teamId: team._id.toString(),
          teamName: team.teamName,
        });
        ineligibleReasons.push({
          studentId,
          name: reg.student.name || "Participant",
          reason: `In self-created 1-member team "${team.teamName}" (enable organizer permission option to include).`,
        });
        continue;
      }
    } else {
      ineligibleReasons.push({
        studentId,
        name: reg.student.name || "Participant",
        reason: "Participant appears in multiple team rosters; resolve duplicate membership before AI matching.",
      });
      continue;
    }

    if (excludedIds.has(studentId)) {
      explicitlyExcluded.push({
        _id: studentId,
        studentId,
        name: reg.student.name || "Participant",
        email: reg.student.email || "",
        preferredDomain: reg.preferredDomain || reg.student.preferredDomain || "",
        skills: reg.skills?.length ? reg.skills : reg.student.skills || [],
        experienceLevel: reg.experienceLevel || reg.student.experienceLevel || "beginner",
        sourceType: eligibilityMeta.sourceType,
        currentTeamId: eligibilityMeta.currentTeamId,
        currentTeamName: eligibilityMeta.currentTeamName,
        reason: "Excluded by organizer from the current matching run.",
      });
      continue;
    }

    const normalized = normalizeParticipant(reg, reg.student);
    eligibleCandidates.push({
      ...normalized,
      ...eligibilityMeta,
    });
  }

  return {
    hackathon,
    isHackathonLocked,
    existingTeams: existingTeams || [],
    registeredCount: (registeredRegs || []).filter((r) => Boolean(r.student)).length,
    multiMemberTeamsCount,
    finalizedTeamsCount,
    soloTeamsCount,
    eligibleCandidates,
    explicitlyExcluded,
    optionalSingleMemberCustomTeams,
    ineligibleReasons,
    eligibleBreakdown: {
      unassignedCount,
      soloTeamEligibleCount,
      customSingleMemberEligibleCount,
      optionalCustomPendingPermissionCount: optionalSingleMemberCustomTeams.length,
    },
    teamIdsWithSubmission,
  };
}

/**
 * Generate AI-assisted team formation proposals
 *
 * @param {string} hackathonId
 * @param {Object} [options={}] - { excludedMemberIds, includeSingleMemberCreatedTeams, actorId }
 * @returns {Promise<Object>}
 */
async function generateAiTeamProposals(hackathonId, options = {}) {
  const poolData = await resolveMatchingPool(hackathonId, options);
  const {
    hackathon,
    isHackathonLocked,
    registeredCount,
    multiMemberTeamsCount,
    finalizedTeamsCount,
    eligibleCandidates,
    explicitlyExcluded,
    optionalSingleMemberCustomTeams,
    eligibleBreakdown,
  } = poolData;

  const minTeamSize = Math.max(1, hackathon.minTeamSize || 2);
  const maxTeamSize = Math.max(minTeamSize, hackathon.maxTeamSize || 4);
  const effectiveMinTeamSize = maxTeamSize >= 2 ? Math.max(2, minTeamSize) : 1;

  if (isHackathonLocked) {
    return {
      success: true,
      totalParticipants: registeredCount,
      existingMultiMemberTeamsCount: multiMemberTeamsCount,
      finalizedTeamsCount,
      totalUnassigned: 0,
      eligibleSoloCount: 0,
      eligibleBreakdown,
      optionalSingleMemberCustomTeams,
      proposedTeamsCount: 0,
      matchedParticipantsCount: 0,
      remainingSoloCount: 0,
      unmatchedCount: 0,
      minTeamSize,
      maxTeamSize,
      effectiveMinTeamSize,
      matchingStrategy: "none",
      proposals: [],
      unmatched: [],
      summary: {
        totalParticipants: registeredCount,
        existingMultiMemberTeamsCount: multiMemberTeamsCount,
        finalizedTeamsCount,
        totalEligible: 0,
        proposedTeams: 0,
        matchedParticipantsCount: 0,
        unmatchedCount: 0,
        excludedCount: 0,
        matchingStrategy: "none",
      },
      message: "Team roster is finalized or hackathon is completed. AI team matching is locked.",
    };
  }

  // If zero or too few candidates to form even one multi-member team
  if (eligibleCandidates.length < effectiveMinTeamSize || maxTeamSize === 1) {
    const soloReason =
      maxTeamSize === 1
        ? "Hackathon maximum team size is 1 (individual mode only)."
        : eligibleCandidates.length === 1
        ? "Only 1 eligible solo participant is available and no compatible partner or open team capacity exists, so they remain a solo team."
        : `At least ${effectiveMinTeamSize} eligible solo participants are required to form an AI team (currently ${eligibleCandidates.length} available).`;

    const unmatched = [
      ...eligibleCandidates.map((c) => ({
        _id: c.userId,
        studentId: c.userId,
        name: c.name,
        email: c.email,
        preferredDomain: c.preferredDomain,
        skills: c.skills,
        experienceLevel: c.experienceLevel,
        role: c.primaryRole,
        sourceType: c.sourceType,
        currentTeamId: c.currentTeamId,
        currentTeamName: c.currentTeamName,
        reason: soloReason,
      })),
      ...explicitlyExcluded,
    ];

    const responseMessage =
      eligibleCandidates.length === 0
        ? "No eligible solo participants are currently available for AI team matching."
        : soloReason;

    return {
      success: true,
      totalParticipants: registeredCount,
      existingMultiMemberTeamsCount: multiMemberTeamsCount,
      finalizedTeamsCount,
      totalUnassigned: eligibleCandidates.length + explicitlyExcluded.length,
      eligibleSoloCount: eligibleCandidates.length,
      eligibleBreakdown,
      optionalSingleMemberCustomTeams,
      proposedTeamsCount: 0,
      matchedParticipantsCount: 0,
      remainingSoloCount: unmatched.length,
      unmatchedCount: unmatched.length,
      minTeamSize,
      maxTeamSize,
      effectiveMinTeamSize,
      matchingStrategy: "none",
      proposals: [],
      unmatched,
      summary: {
        totalParticipants: registeredCount,
        existingMultiMemberTeamsCount: multiMemberTeamsCount,
        finalizedTeamsCount,
        totalEligible: eligibleCandidates.length,
        proposedTeams: 0,
        matchedParticipantsCount: 0,
        unmatchedCount: unmatched.length,
        excludedCount: explicitlyExcluded.length,
        matchingStrategy: "none",
      },
      message: responseMessage,
    };
  }

  // Run Two-Phase Constrained Grouping Engine (Priority 1: Complementary -> Priority 2: Fallback)
  const result = formOptimalTeams(eligibleCandidates, {
    minTeamSize,
    maxTeamSize,
    existingTeamCount: multiMemberTeamsCount,
  });

  const allUnmatched = [...result.unmatched, ...explicitlyExcluded];
  const matchedParticipantsCount = result.proposals.reduce((sum, p) => sum + (p.members?.length || 0), 0);

  if (options.actorId && canQueryModel(AuditLog, "create")) {
    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: options.actorId,
        action: "AI_PROPOSALS_GENERATED",
        details: {
          eligibleCount: eligibleCandidates.length,
          proposedTeamsCount: result.proposals.length,
          matchedParticipantsCount,
          unmatchedCount: allUnmatched.length,
          matchingStrategy: result.summary?.matchingStrategy || "none",
        },
        timestamp: new Date(),
      });
    } catch (_) {}
  }

  return {
    success: true,
    totalParticipants: registeredCount,
    existingMultiMemberTeamsCount: multiMemberTeamsCount,
    finalizedTeamsCount,
    totalUnassigned: eligibleCandidates.length + explicitlyExcluded.length,
    eligibleSoloCount: eligibleCandidates.length,
    eligibleBreakdown,
    optionalSingleMemberCustomTeams,
    proposedTeamsCount: result.proposals.length,
    matchedParticipantsCount,
    remainingSoloCount: allUnmatched.length,
    unmatchedCount: allUnmatched.length,
    minTeamSize,
    maxTeamSize,
    effectiveMinTeamSize,
    matchingStrategy: result.summary?.matchingStrategy || "none",
    proposals: result.proposals,
    unmatched: allUnmatched,
    summary: {
      ...result.summary,
      totalParticipants: registeredCount,
      existingMultiMemberTeamsCount: multiMemberTeamsCount,
      finalizedTeamsCount,
      totalEligible: eligibleCandidates.length,
      matchedParticipantsCount,
      unmatchedCount: allUnmatched.length,
      excludedCount: explicitlyExcluded.length,
    },
  };
}

/**
 * Live recalculate a proposed team's composition and score when an organizer edits it
 *
 * @param {string} hackathonId
 * @param {Array<string>} memberIds
 * @param {string} [teamName]
 * @returns {Promise<Object>}
 */
async function recalculateProposedTeam(hackathonId, memberIds, teamName = "") {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const minTeamSize = Math.max(1, hackathon.minTeamSize || 2);
  const maxTeamSize = Math.max(minTeamSize, hackathon.maxTeamSize || 4);

  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    const err = new Error("No member IDs provided for recalculation.");
    err.statusCode = 400;
    throw err;
  }

  const registrations = await Registration.find({
    hackathon: hackathonId,
    student: { $in: memberIds },
  }).populate("student", POPULATE_STUDENT_FIELDS);

  const normalizedMembers = registrations.map((r) => normalizeParticipant(r, r.student));
  const evaluation = evaluateTeamComposition(normalizedMembers, minTeamSize, maxTeamSize);

  return {
    success: true,
    matchScore: evaluation.overallScore,
    compatibilityScore: evaluation.overallScore,
    matchingStrategy: evaluation.matchingStrategy,
    strategyLabel: evaluation.strategyLabel,
    teamName: teamName || evaluation.proposedTeamName,
    proposedTeamName: teamName || evaluation.proposedTeamName,
    dominantDomain: evaluation.dominantDomain,
    size: normalizedMembers.length,
    isSizeValid: evaluation.isSizeValid,
    members: normalizedMembers.map((m) => ({
      _id: m.userId,
      studentId: m.userId,
      name: m.name,
      email: m.email,
      preferredDomain: m.preferredDomain,
      isInferredDomain: m.isInferredDomain,
      skills: m.skills,
      experienceLevel: m.experienceLevel,
      role: m.primaryRole,
      primaryRole: m.primaryRole,
      contribution: m.contribution,
    })),
    rationale: evaluation.rationale,
    matchRationale: evaluation.rationale,
    sharedDomainExplanation: evaluation.sharedDomainExplanation,
    complementarySkillsExplanation: evaluation.complementarySkillsExplanation,
    memberSummaries: evaluation.memberSummaries,
    coveredPillars: evaluation.coveredPillars,
    coveredPillarLabels: evaluation.coveredPillarLabels,
    missingCoverage: evaluation.missingCoverage,
    warnings: evaluation.warnings,
    complementarySkills: [...new Set(normalizedMembers.flatMap((m) => m.skills || []))],
  };
}

/**
 * Apply accepted proposals transactionally, reusing existing solo team records
 * where applicable and safely consolidating redundant 1-member solo teams with
 * full audit trail and duplicate-membership guards.
 *
 * @param {string} hackathonId
 * @param {Array} acceptedProposals - [{ teamName, memberIds, members }]
 * @param {string} actorId - organizer user ID
 * @param {Object} [options={}]
 */
async function applyAcceptedProposals(hackathonId, acceptedProposals, actorId, options = {}) {
  return withHackathonApplyLock(hackathonId, async () => {
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      const err = new Error("Hackathon not found");
      err.statusCode = 404;
      throw err;
    }

    if (hackathon.isRosterFinalized || ["results", "completed"].includes(hackathon.lifecycleStage)) {
      const err = new Error("Roster is finalized or hackathon is completed. New teams cannot be created.");
      err.statusCode = 400;
      throw err;
    }

    if (!Array.isArray(acceptedProposals) || acceptedProposals.length === 0) {
      const err = new Error("No accepted proposals provided to apply.");
      err.statusCode = 400;
      throw err;
    }

    const minTeamSize = Math.max(1, hackathon.minTeamSize || 2);
    const maxTeamSize = Math.max(minTeamSize, hackathon.maxTeamSize || 4);
    const includeSingleMemberCreatedTeams = Boolean(options.includeSingleMemberCreatedTeams);

    // Anti-duplication check: no member repeated inside batch
    const batchMemberIds = new Set();
    const parsedProposals = [];

    for (const proposal of acceptedProposals) {
      const rawIds =
        Array.isArray(proposal.members) && proposal.members.length > 0
          ? proposal.members.map((m) =>
              m && typeof m === "object" && (m._id || m.studentId) ? m._id || m.studentId : m
            )
          : Array.isArray(proposal.memberIds)
          ? proposal.memberIds
          : [];

      const memberIds = [
        ...new Set(rawIds.map((id) => (id ? id.toString() : "")).filter(Boolean)),
      ];

      if (memberIds.length < minTeamSize || memberIds.length > maxTeamSize) {
        const title = proposal.teamName || proposal.proposedTeamName || "Proposed Team";
        const err = new Error(
          `Proposed team "${title}" has ${memberIds.length} members. Configured range is ${minTeamSize} to ${maxTeamSize}.`
        );
        err.statusCode = 400;
        throw err;
      }

      for (const mId of memberIds) {
        if (batchMemberIds.has(mId)) {
          const err = new Error(
            `Participant ${mId} appears in more than one proposed team in this approval batch. A participant can only join one team.`
          );
          err.statusCode = 400;
          throw err;
        }
        batchMemberIds.add(mId);
      }

      parsedProposals.push({
        memberIds,
        teamTitle: proposal.teamName || proposal.proposedTeamName || "AI Formed Team",
        teamDescription:
          proposal.rationale || proposal.matchRationale || "Formed via AI-Assisted Skill Matching",
      });
    }

    const memberIdsArray = Array.from(batchMemberIds);

    // Validate all participants are actively registered in THIS hackathon
    const regsForMembers = await Registration.find({
      hackathon: hackathonId,
      student: { $in: memberIdsArray },
      status: "registered",
    });

    const regByStudentId = new Map();
    for (const r of regsForMembers || []) {
      const sid = r.student?._id ? r.student._id.toString() : r.student?.toString();
      if (sid) regByStudentId.set(sid, r);
    }

    for (const mId of memberIdsArray) {
      if (!regByStudentId.has(mId)) {
        const err = new Error(
          `Participant ${mId} does not have an active "registered" status for this hackathon.`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    // Inspect existing teams holding any of these participants
    const [existingConflicts, allHackathonTeams, teamSubmissions] = await Promise.all([
      Team.find({
        hackathon: hackathonId,
        members: { $in: memberIdsArray },
      }),
      Team.find({ hackathon: hackathonId }).select("teamNumber"),
      canQueryModel(Submission, "find")
        ? Submission.find({ hackathon: hackathonId }).select("team").lean()
        : Promise.resolve([]),
    ]);

    const teamIdsWithSubmission = new Set(
      (teamSubmissions || []).map((s) => (s?.team ? s.team.toString() : "")).filter(Boolean)
    );

    const eligibleSoloTeamByMemberId = new Map();

    for (const ct of existingConflicts || []) {
      const uniqueMembers = getUniqueTeamMemberIds(ct);

      if (isTeamLockedFromAiMatching(ct)) {
        const err = new Error(
          `Cannot apply proposal: team "${ct.teamName}" is already finalized or locked.`
        );
        err.statusCode = 400;
        throw err;
      }

      if (uniqueMembers.length >= 2) {
        const err = new Error(
          `One or more selected participants already belong to established multi-member team "${ct.teamName}" in this hackathon.`
        );
        err.statusCode = 400;
        throw err;
      }

      if (uniqueMembers.length === 1) {
        const soleMemberId = uniqueMembers[0];
        if (!batchMemberIds.has(soleMemberId)) continue;

        if (teamIdsWithSubmission.has(ct._id.toString())) {
          const err = new Error(
            `Solo team "${ct.teamName}" already has an active submission and cannot be automatically consolidated.`
          );
          err.statusCode = 400;
          throw err;
        }

        const soleReg = regByStudentId.get(soleMemberId);
        const autoOrIndividual = isSoloPlaceholderTeam(ct, soleReg);
        if (!autoOrIndividual && !includeSingleMemberCreatedTeams) {
          const err = new Error(
            `Participant already belongs to self-created team "${ct.teamName}". Enable organizer single-member team reorganization to consolidate it.`
          );
          err.statusCode = 400;
          throw err;
        }

        eligibleSoloTeamByMemberId.set(soleMemberId, ct);
      }
    }

    let maxTeamNumber = (allHackathonTeams || []).reduce(
      (max, t) => Math.max(max, Number(t.teamNumber) || 0),
      0
    );

    const createdTeams = [];
    const consolidatedRecords = [];
    const notificationJobs = [];

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};

      for (const parsed of parsedProposals) {
        const { memberIds, teamTitle, teamDescription } = parsed;

        // Server-side random selection of Team Leader among eligible team members
        const randomIndex = crypto.randomInt(0, memberIds.length);
        const selectedLeaderId = memberIds[randomIndex];

        // Deduplicate source solo teams represented in this proposal
        const soloTeamMap = new Map();
        for (const mId of memberIds) {
          const st = eligibleSoloTeamByMemberId.get(mId);
          if (st) {
            soloTeamMap.set(st._id.toString(), st);
          }
        }
        const sourceSoloTeams = Array.from(soloTeamMap.values());

        // Prefer reusing the selected leader's solo team if available, preserving its teamNumber/ID
        const leaderSoloTeam = eligibleSoloTeamByMemberId.get(selectedLeaderId) || null;
        const reuseTeam = leaderSoloTeam || sourceSoloTeams[0] || null;
        const retiredSoloTeams = reuseTeam
          ? sourceSoloTeams.filter((t) => t._id.toString() !== reuseTeam._id.toString())
          : [];

        const mergedPaid = Boolean(
          sourceSoloTeams.some((t) => t.isPaid) ||
            memberIds.some((mId) => Boolean(regByStudentId.get(mId)?.payment))
        );
        const inheritedPayment =
          sourceSoloTeams.find((t) => t.payment)?.payment ||
          memberIds.map((mId) => regByStudentId.get(mId)?.payment).find(Boolean) ||
          null;

        const now = new Date();
        let finalTeam;

        if (reuseTeam) {
          // Reuse existing unfinalized solo team document safely
          const existingValidCode =
            reuseTeam.inviteCode && /^\d{6}$/.test(String(reuseTeam.inviteCode).trim())
              ? String(reuseTeam.inviteCode).trim()
              : null;
          const inviteCode = existingValidCode || (await generateUniqueInviteCode(hackathonId));

          const existingHistory = Array.isArray(reuseTeam.membershipHistory)
            ? reuseTeam.membershipHistory
            : [];
          const newHistoryEntries = memberIds.map((mId) => {
            const priorTeam = eligibleSoloTeamByMemberId.get(mId);
            const reason = priorTeam
              ? `Consolidated into AI-formed team from solo team "${priorTeam.teamName}"`
              : "Added via approved AI-Assisted Team Formation proposal";
            return {
              action: "add",
              actor: actorId,
              affectedMember: mId,
              timestamp: now,
              reason,
            };
          });

          reuseTeam.teamName = teamTitle;
          reuseTeam.description = teamDescription;
          reuseTeam.members = memberIds;
          reuseTeam.leader = selectedLeaderId;
          reuseTeam.createdBy = null;
          reuseTeam.formationMode = "ai";
          reuseTeam.formedByAI = true;
          reuseTeam.isSoloTeam = memberIds.length === 1;
          reuseTeam.isNamePending = true;
          reuseTeam.namingStatus = "pending";
          reuseTeam.status = "forming";
          reuseTeam.isFinalized = false;
          reuseTeam.finalizedAt = null;
          reuseTeam.isPaid = mergedPaid;
          if (!reuseTeam.payment && inheritedPayment) {
            reuseTeam.payment = inheritedPayment;
          }
          reuseTeam.inviteCode = inviteCode;
          reuseTeam.inviteCodeStatus = "active";
          if (!reuseTeam.inviteCodeCreatedAt) {
            reuseTeam.inviteCodeCreatedAt = now;
          }
          reuseTeam.membershipHistory = [...existingHistory, ...newHistoryEntries];

          await reuseTeam.save(opts);
          finalTeam = reuseTeam;

          // Migrate payment refs & audit + remove retired solo placeholder records atomically
          for (const retired of retiredSoloTeams) {
            if (canQueryModel(Payment, "updateMany")) {
              await Payment.updateMany(
                { hackathon: hackathonId, team: retired._id },
                { $set: { team: finalTeam._id } },
                opts
              );
            }

            if (canQueryModel(AuditLog, "create")) {
              await AuditLog.create(
                [
                  {
                    hackathon: hackathonId,
                    actor: actorId,
                    action: "AI_TEAM_SOLO_CONSOLIDATED",
                    details: {
                      previousTeamId: retired._id,
                      previousTeamName: retired.teamName,
                      previousTeamNumber: retired.teamNumber,
                      previousInviteCode: retired.inviteCode,
                      consolidatedIntoTeamId: finalTeam._id,
                      consolidatedIntoTeamName: finalTeam.teamName,
                      affectedMemberIds: getUniqueTeamMemberIds(retired),
                    },
                    timestamp: now,
                  },
                ],
                opts
              );
            }

            await Team.deleteOne({ _id: retired._id }, opts);
            consolidatedRecords.push({
              previousTeamId: retired._id.toString(),
              previousTeamName: retired.teamName,
              consolidatedIntoTeamId: finalTeam._id.toString(),
            });
          }
        } else {
          // Brand new AI team for unassigned (team: null) participants
          maxTeamNumber += 1;
          const inviteCode = await generateUniqueInviteCode(hackathonId);

          const createdDocs = await Team.create(
            [
              {
                hackathon: hackathonId,
                teamNumber: maxTeamNumber,
                teamName: teamTitle,
                description: teamDescription,
                members: memberIds,
                leader: selectedLeaderId,
                formationMode: "ai",
                formedByAI: true,
                isSoloTeam: memberIds.length === 1,
                isNamePending: true,
                namingStatus: "pending",
                status: "forming",
                isPaid: mergedPaid,
                payment: inheritedPayment,
                inviteCode,
                inviteCodeStatus: "active",
                inviteCodeCreatedAt: now,
                membershipHistory: memberIds.map((mId) => ({
                  action: "add",
                  actor: actorId,
                  affectedMember: mId,
                  timestamp: now,
                  reason: "Added via approved AI-Assisted Team Formation proposal",
                })),
              },
            ],
            opts
          );
          finalTeam = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
        }

        // Update Registrations atomically for all members
        for (const mId of memberIds) {
          const existingReg = regByStudentId.get(mId);
          const nextStep =
            existingReg?.status === "registered"
              ? "done"
              : hackathon.registrationFee > 0
              ? "payment"
              : "confirmation";

          await Registration.findOneAndUpdate(
            { student: mId, hackathon: hackathonId },
            {
              $set: {
                team: finalTeam._id,
                teamFormationMode: "individual",
                currentStep: nextStep,
                ...(inheritedPayment && !existingReg?.payment ? { payment: inheritedPayment } : {}),
              },
            },
            { ...opts, upsert: true, new: true }
          );
        }

        notificationJobs.push({ finalTeam, memberIds, selectedLeaderId, teamTitle });
        createdTeams.push(finalTeam);
      }
    });

    // Dispatch notifications & summary audit log outside critical lock section
    const populatedTeams = [];
    for (const job of notificationJobs) {
      const { finalTeam, memberIds, selectedLeaderId, teamTitle } = job;
      if (canQueryModel(Notification, "create")) {
        try {
          await Notification.create({
            recipient: selectedLeaderId,
            hackathon: hackathonId,
            type: "team_formed",
            title: "You have been selected as Team Leader!",
            body: `You have been selected as the Team Leader for team "${teamTitle}". Choose a name for your team to complete your team setup.`,
            actionUrl: `/student/hackathons/${hackathonId}/team`,
          });
        } catch (_) {}

        for (const mId of memberIds) {
          if (mId.toString() !== selectedLeaderId.toString()) {
            try {
              await Notification.create({
                recipient: mId,
                hackathon: hackathonId,
                type: "team_formed",
                title: "Your HackHub Team has been Formed!",
                body: `You have been matched into an AI-formed team with ${memberIds.length - 1} other participant(s). Your Team Leader will choose your team name.`,
                actionUrl: `/student/hackathons/${hackathonId}/team`,
              });
            } catch (_) {}
          }
        }
      }

      const populated = await Team.findById(finalTeam._id)
        .populate("leader", "name email skills")
        .populate("members", "name email skills preferredDomain experienceLevel");
      populatedTeams.push(populated || finalTeam);
    }

    if (canQueryModel(AuditLog, "create")) {
      try {
        await AuditLog.create({
        hackathon: hackathonId,
        actor: actorId,
        action: "AI_TEAM_FORMED",
        details: {
          appliedCount: populatedTeams.length,
          consolidatedSoloCount: consolidatedRecords.length,
          teams: populatedTeams.map((t) => ({
            teamId: t._id,
            teamName: t.teamName,
            leaderId: t.leader?._id || t.leader,
            leaderName: t.leader?.name || "Participant",
            namingStatus: t.namingStatus || "pending",
            memberCount: (t.members || []).length,
          })),
        },
        timestamp: new Date(),
      });
      } catch (_) {}
    }

    return {
      success: true,
      message: `Successfully formed ${populatedTeams.length} AI team(s) with assigned Team Leaders${
        consolidatedRecords.length > 0
          ? ` (consolidated ${consolidatedRecords.length} solo team record(s))`
          : ""
      }.`,
      consolidatedSoloCount: consolidatedRecords.length,
      consolidatedRecords,
      teams: populatedTeams,
    };
  });
}

module.exports = {
  resolveMatchingPool,
  generateAiTeamProposals,
  recalculateProposedTeam,
  applyAcceptedProposals,
};
