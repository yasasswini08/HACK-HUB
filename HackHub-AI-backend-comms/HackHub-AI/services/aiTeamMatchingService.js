// =============================================
//      HackHub AI — AI Team Matching Service
// =============================================
// Evaluates compatibility and complementary skills for solo/unassigned
// participants in a hackathon, and generates candidate team proposals
// for organizer review.
//
// Key Principles (Requirements 1-16):
//   1. Uses real, legitimate participant data (skills, tech stack,
//      project interests, experience level, domain preferences).
//   2. Never fabricates skills, preferences, or compatibility scores.
//   3. Prioritizes preferred domain and complementary skills.
//   4. Respects minTeamSize and maxTeamSize configured by hackathon.
//   5. Leaves incompatible participants unassigned with transparent reasons.
//   6. Proposes teams without silently persisting or finalizing.
//   7. Organizers review, edit, accept/reject, and explicitly apply proposals.
//   8. Automatically selects exactly one eligible participant as Team Leader
//      via server-side random selection.
//   9. Designates the selected Team Leader responsible for providing team name.
// =============================================

const crypto = require("crypto");
const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");

const {
  normalizeParticipant,
  evaluateTeamComposition,
  formOptimalTeams,
} = require("./matchingEngine");

/**
 * Generate AI-assisted team formation proposals
 *
 * @param {string} hackathonId
 * @param {Object} [options={}] - { excludedMemberIds }
 * @returns {Promise<{ proposals: Array, unmatched: Array, summary: Object }>}
 */
async function generateAiTeamProposals(hackathonId, options = {}) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const minTeamSize = Math.max(1, hackathon.minTeamSize || 2);
  const maxTeamSize = Math.max(minTeamSize, hackathon.maxTeamSize || 4);

  // 1. Gather all existing team members in this hackathon to ensure strict exclusion
  const existingTeams = await Team.find({ hackathon: hackathonId }).select("members teamName");
  const assignedMemberIds = new Set(
    existingTeams.flatMap((t) => (t.members || []).map((m) => (m ? m.toString() : ""))).filter(Boolean)
  );

  // 2. Query eligible unassigned participants (status: registered, team: null)
  const unassignedRegistrations = await Registration.find({
    hackathon: hackathonId,
    status: "registered",
    team: null,
  }).populate("student", "name email skills technologyPreferences domainInterests preferredDomain experienceLevel");

  const excludedIds = new Set((options.excludedMemberIds || []).map((id) => String(id)));
  const explicitlyExcluded = [];

  // Filter out any participants that are already in a team or missing student ref
  const eligibleCandidates = [];

  for (const reg of unassignedRegistrations) {
    if (!reg.student) continue;
    const studentId = reg.student._id ? reg.student._id.toString() : String(reg.student);

    if (assignedMemberIds.has(studentId)) {
      continue;
    }

    if (excludedIds.has(studentId)) {
      explicitlyExcluded.push({
        _id: studentId,
        studentId,
        name: reg.student.name || "Participant",
        email: reg.student.email || "",
        preferredDomain: reg.preferredDomain || reg.student.preferredDomain || "",
        skills: reg.skills || reg.student.skills || [],
        experienceLevel: reg.experienceLevel || reg.student.experienceLevel || "beginner",
        reason: "Excluded by organizer from the current matching run.",
      });
      continue;
    }

    const normalized = normalizeParticipant(reg, reg.student);
    eligibleCandidates.push(normalized);
  }

  // If eligible candidates pool is smaller than minTeamSize
  if (eligibleCandidates.length < minTeamSize) {
    const unmatched = [
      ...eligibleCandidates.map((c) => ({
        _id: c.userId,
        studentId: c.userId,
        name: c.name,
        email: c.email,
        preferredDomain: c.preferredDomain,
        skills: c.skills,
        experienceLevel: c.experienceLevel,
        reason: `Not enough eligible solo participants to meet minimum team size of ${minTeamSize} (only ${eligibleCandidates.length} available).`,
      })),
      ...explicitlyExcluded,
    ];

    return {
      success: true,
      totalUnassigned: eligibleCandidates.length + explicitlyExcluded.length,
      proposedTeamsCount: 0,
      unmatchedCount: unmatched.length,
      minTeamSize,
      maxTeamSize,
      proposals: [],
      unmatched,
      message: `At least ${minTeamSize} solo unassigned participants are required to form an AI team (${eligibleCandidates.length} eligible).`,
    };
  }

  // 3. Run Constrained Grouping Engine
  const result = formOptimalTeams(eligibleCandidates, {
    minTeamSize,
    maxTeamSize,
    existingTeamCount: existingTeams.length,
  });

  const allUnmatched = [...result.unmatched, ...explicitlyExcluded];

  return {
    success: true,
    totalUnassigned: eligibleCandidates.length + explicitlyExcluded.length,
    proposedTeamsCount: result.proposals.length,
    unmatchedCount: allUnmatched.length,
    minTeamSize,
    maxTeamSize,
    proposals: result.proposals,
    unmatched: allUnmatched,
    summary: {
      ...result.summary,
      totalEligible: eligibleCandidates.length,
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

  const minTeamSize = hackathon.minTeamSize || 2;
  const maxTeamSize = hackathon.maxTeamSize || 4;

  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    const err = new Error("No member IDs provided for recalculation.");
    err.statusCode = 400;
    throw err;
  }

  const registrations = await Registration.find({
    hackathon: hackathonId,
    student: { $in: memberIds },
  }).populate("student", "name email skills technologyPreferences domainInterests preferredDomain experienceLevel");

  const normalizedMembers = registrations.map((r) => normalizeParticipant(r, r.student));

  const evaluation = evaluateTeamComposition(normalizedMembers, minTeamSize, maxTeamSize);

  return {
    success: true,
    matchScore: evaluation.overallScore,
    compatibilityScore: evaluation.overallScore,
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
      skills: m.skills,
      experienceLevel: m.experienceLevel,
      role: m.primaryRole,
      primaryRole: m.primaryRole,
      contribution: m.contribution,
    })),
    rationale: evaluation.rationale,
    sharedDomainExplanation: evaluation.sharedDomainExplanation,
    complementarySkillsExplanation: evaluation.complementarySkillsExplanation,
    coveredPillars: evaluation.coveredPillars,
    missingCoverage: evaluation.missingCoverage,
    warnings: evaluation.warnings,
  };
}

/**
 * Apply accepted proposals to create actual Team and Registration records
 * with AUTOMATIC RANDOM TEAM LEADER ASSIGNMENT (Requirement 16)
 *
 * @param {string} hackathonId
 * @param {Array} acceptedProposals - [{ teamName, memberIds, members }]
 * @param {string} actorId - organizer user ID
 */
async function applyAcceptedProposals(hackathonId, acceptedProposals, actorId) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  if (hackathon.isRosterFinalized || hackathon.lifecycleStage === "completed") {
    const err = new Error("Roster is finalized or hackathon is completed. New teams cannot be created.");
    err.statusCode = 400;
    throw err;
  }

  if (!Array.isArray(acceptedProposals) || acceptedProposals.length === 0) {
    const err = new Error("No accepted proposals provided to apply.");
    err.statusCode = 400;
    throw err;
  }

  const minTeamSize = hackathon.minTeamSize || 2;
  const maxTeamSize = hackathon.maxTeamSize || 4;

  // Anti-duplication check: ensure no member appears in more than one proposal in this batch
  const batchMemberIds = new Set();
  for (const proposal of acceptedProposals) {
    const rawIds = Array.isArray(proposal.memberIds)
      ? proposal.memberIds
      : Array.isArray(proposal.members)
      ? proposal.members.map((m) => (m && typeof m === "object" && (m._id || m.studentId) ? m._id || m.studentId : m))
      : [];

    const memberIds = rawIds.map((id) => (id ? id.toString() : "")).filter(Boolean);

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
  }

  // Pre-validate that none of these members already belong to an existing team in the database
  const existingConflicts = await Team.find({
    hackathon: hackathonId,
    members: { $in: Array.from(batchMemberIds) },
  }).select("teamName members");

  if (existingConflicts.length > 0) {
    const conflictTeam = existingConflicts[0];
    const err = new Error(
      `One or more selected participants already belong to existing team "${conflictTeam.teamName}" in this hackathon.`
    );
    err.statusCode = 400;
    throw err;
  }

  const createdTeams = [];

  for (const proposal of acceptedProposals) {
    const rawIds = Array.isArray(proposal.memberIds)
      ? proposal.memberIds
      : Array.isArray(proposal.members)
      ? proposal.members.map((m) => (m && typeof m === "object" && (m._id || m.studentId) ? m._id || m.studentId : m))
      : [];

    const memberIds = rawIds.map((id) => (id ? id.toString() : "")).filter(Boolean);
    const teamTitle = proposal.teamName || proposal.proposedTeamName || "AI Formed Team";
    const teamDescription = proposal.rationale || proposal.matchRationale || "Formed via AI-Assisted Skill Matching";

    // ========================================================
    // REQUIREMENT 16: AUTOMATIC RANDOM TEAM LEADER ASSIGNMENT
    // ========================================================
    // 1. Collect eligible members of the newly formed team
    // 2. Randomly select exactly one member from that team's roster
    //    using server-side crypto.randomInt (not members[0], not alphabetical)
    const randomIndex = crypto.randomInt(0, memberIds.length);
    const selectedLeaderId = memberIds[randomIndex];

    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    const teamNumber = teamCount + 1;
    const inviteCode = await generateUniqueInviteCode(hackathonId);

    // Create Team document
    const team = await Team.create({
      hackathon: hackathonId,
      teamNumber,
      teamName: teamTitle,
      description: teamDescription,
      members: memberIds,
      leader: selectedLeaderId, // Persistent leader assignment
      formationMode: "ai",
      formedByAI: true,
      isNamePending: true,      // Leader must name the team
      namingStatus: "pending",   // Naming status is Pending
      status: "forming",
      inviteCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
      membershipHistory: memberIds.map((mId) => ({
        action: "add",
        actor: actorId,
        affectedMember: mId,
        timestamp: new Date(),
        reason: "Added via approved AI-Assisted Team Formation proposal",
      })),
    });

    // Update Registrations for all members
    for (const mId of memberIds) {
      await Registration.findOneAndUpdate(
        { student: mId, hackathon: hackathonId },
        {
          $set: {
            team: team._id,
            teamFormationMode: "individual",
            currentStep: hackathon.registrationFee > 0 ? "payment" : "confirmation",
          },
        },
        { upsert: true, new: true }
      );
    }

    // In-App Notification to Selected Team Leader (Requirement 16)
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

    // In-App Notification to Teammates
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

    // Fetch populated team with leader and member details for immediate UI response
    const populatedTeam = await Team.findById(team._id)
      .populate("leader", "name email skills")
      .populate("members", "name email skills preferredDomain experienceLevel");

    createdTeams.push(populatedTeam || team);
  }

  // Audit log
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      actor: actorId,
      action: "AI_TEAM_FORMED",
      details: {
        appliedCount: createdTeams.length,
        teams: createdTeams.map((t) => ({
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

  return {
    success: true,
    message: `Successfully created ${createdTeams.length} AI team(s) with assigned Team Leaders.`,
    teams: createdTeams,
  };
}

module.exports = {
  generateAiTeamProposals,
  recalculateProposedTeam,
  applyAcceptedProposals,
};
