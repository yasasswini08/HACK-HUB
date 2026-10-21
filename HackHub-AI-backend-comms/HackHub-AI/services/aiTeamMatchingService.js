// =============================================
//      HackHub AI — AI Team Matching Service
// =============================================
// Evaluates compatibility and complementary skills for solo/unassigned
// participants in a hackathon, and generates candidate team proposals
// for organizer review.
//
// Key Principles (Requirement 4B):
//   1. Uses real, legitimate participant data (skills, tech stack,
//      project interests, experience level, domain preferences).
//   2. Never fabricates skills or compatibility scores.
//   3. Prioritizes complementary skills (e.g. Frontend + Backend + AI/ML).
//   4. Respects minTeamSize and maxTeamSize configured by organizer.
//   5. Leaves incompatible participants unassigned with transparent reasons.
//   6. Proposes teams without silently persisting or finalizing.
//   7. Organizers review, accept/reject, and explicitly apply proposals.
// =============================================

const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");

/**
 * Classify a skill into architectural skill domains
 */
function categorizeSkill(skill) {
  const s = String(skill || "").toLowerCase().trim();
  if (/react|vue|angular|svelte|html|css|tailwind|next|frontend|ui|ux|figma|client/i.test(s)) {
    return "frontend";
  }
  if (/node|express|python|django|fastapi|java|spring|go|golang|ruby|sql|postgres|mongo|database|backend|api|rest|graphql/i.test(s)) {
    return "backend";
  }
  if (/ai|machine learning|deep learning|ml|pytorch|tensorflow|nlp|cv|llm|vision|pandas|data|scikit/i.test(s)) {
    return "aiml";
  }
  if (/docker|kubernetes|aws|cloud|gcp|azure|ci\/cd|devops|linux/i.test(s)) {
    return "cloud_devops";
  }
  if (/mobile|android|ios|swift|flutter|react native|kotlin/i.test(s)) {
    return "mobile";
  }
  return "general";
}

/**
 * Analyzes participant profiles and identifies primary strengths and role contributions
 */
function analyzeParticipantProfile(reg) {
  const student = reg.student || {};
  const skills = [
    ...(Array.isArray(reg.skills) && reg.skills.length ? reg.skills : student.skills || []),
    ...(Array.isArray(reg.technologyPreferences) && reg.technologyPreferences.length ? reg.technologyPreferences : student.technologyPreferences || []),
  ];
  const uniqueSkills = [...new Set(skills.map((s) => String(s).trim()).filter(Boolean))];
  
  const domains = [
    ...(Array.isArray(reg.domainInterests) ? reg.domainInterests : []),
    reg.preferredDomain || "",
  ].filter(Boolean);

  const skillCategories = uniqueSkills.map(categorizeSkill);
  const counts = { frontend: 0, backend: 0, aiml: 0, cloud_devops: 0, mobile: 0, general: 0 };
  skillCategories.forEach((cat) => { counts[cat] = (counts[cat] || 0) + 1; });

  let primaryRole = "Full-Stack Developer";
  let contribution = "General full-stack engineering and product implementation";

  if (counts.aiml > 0 && counts.aiml >= counts.frontend && counts.aiml >= counts.backend) {
    primaryRole = "AI / ML Engineer";
    contribution = "Algorithm design, model training, and AI pipeline integration";
  } else if (counts.frontend > 0 && counts.frontend >= counts.backend) {
    primaryRole = "Frontend & UI Developer";
    contribution = "User experience, responsive UI design, and client-side application logic";
  } else if (counts.backend > 0) {
    primaryRole = "Backend & Database Architect";
    contribution = "API development, database architecture, and server performance";
  } else if (counts.mobile > 0) {
    primaryRole = "Mobile App Developer";
    contribution = "Mobile client architecture and cross-platform native UX";
  }

  return {
    registrationId: reg._id,
    user: student,
    userId: student._id ? student._id.toString() : String(student),
    name: student.name || "Student",
    email: student.email || "",
    experienceLevel: reg.experienceLevel || student.experienceLevel || "beginner",
    skills: uniqueSkills,
    domains,
    primaryRole,
    contribution,
    skillCategories: counts,
  };
}

/**
 * Generate AI-assisted team formation proposals
 *
 * @param {string} hackathonId
 * @returns {Promise<{ proposals: Array, unmatched: Array, summary: Object }>}
 */
async function generateAiTeamProposals(hackathonId) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // 1. Gather all existing team members in this hackathon to ensure exclusion
  const existingTeams = await Team.find({ hackathon: hackathonId }).select("members teamName");
  const assignedMemberIds = new Set(
    existingTeams.flatMap((t) => (t.members || []).map((m) => m.toString()))
  );

  // 2. Query eligible unassigned participants (status: registered, team: null)
  const unassignedRegistrations = await Registration.find({
    hackathon: hackathonId,
    status: "registered",
    team: null,
  }).populate("student", "name email skills technologyPreferences domainInterests preferredDomain experienceLevel");

  // Filter out any participants that are already in a team
  const eligibleCandidates = unassignedRegistrations
    .filter((reg) => reg.student && !assignedMemberIds.has(reg.student._id ? reg.student._id.toString() : String(reg.student)))
    .map(analyzeParticipantProfile);

  const minTeamSize = hackathon.minTeamSize || 2;
  const maxTeamSize = hackathon.maxTeamSize || 4;

  if (eligibleCandidates.length < minTeamSize) {
    return {
      success: true,
      totalUnassigned: eligibleCandidates.length,
      proposals: [],
      unmatched: eligibleCandidates.map((c) => ({
        _id: c.userId,
        name: c.name,
        email: c.email,
        skills: c.skills,
        experienceLevel: c.experienceLevel,
        reason: `Not enough unassigned participants to meet minimum team size of ${minTeamSize} (only ${eligibleCandidates.length} eligible).`,
      })),
      message: `Need at least ${minTeamSize} unassigned participants to propose a team. Currently only ${eligibleCandidates.length} eligible student(s) waiting.`,
    };
  }

  // Target team size preference: prefer 3, or minTeamSize if min >= 3, capped at maxTeamSize
  const targetSize = Math.max(minTeamSize, Math.min(3, maxTeamSize));
  const pool = [...eligibleCandidates];
  const proposals = [];
  const unmatched = [];

  let proposalIndex = 1;

  // 3. Form teams prioritizing complementary skills
  while (pool.length >= minTeamSize) {
    // Pick anchor student (preferably someone with strong frontend, backend, or AI)
    const anchor = pool.shift();
    const candidateTeam = [anchor];

    // Find complementary teammates
    while (candidateTeam.length < targetSize && pool.length > 0) {
      // Find candidate that brings the most missing skill categories
      const coveredCategories = new Set(
        candidateTeam.flatMap((m) =>
          Object.keys(m.skillCategories).filter((cat) => m.skillCategories[cat] > 0)
        )
      );

      let bestScore = -1;
      let bestIndex = -1;

      for (let i = 0; i < pool.length; i++) {
        const candidate = pool[i];
        let score = 0;

        // Score based on new distinct skill categories added
        for (const cat of Object.keys(candidate.skillCategories)) {
          if (candidate.skillCategories[cat] > 0 && !coveredCategories.has(cat)) {
            score += 3;
          }
        }

        // Shared domain interests
        const sharedDomains = candidate.domains.filter((d) =>
          candidateTeam.some((m) => m.domains.includes(d))
        );
        score += sharedDomains.length * 2;

        // Experience diversity (balance advanced/intermediate with beginners)
        const expLevels = candidateTeam.map((m) => m.experienceLevel);
        if (candidate.experienceLevel !== "beginner" && expLevels.every((l) => l === "beginner")) {
          score += 2;
        }

        if (score > bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }

      if (bestIndex !== -1) {
        candidateTeam.push(pool.splice(bestIndex, 1)[0]);
      } else {
        candidateTeam.push(pool.shift());
      }
    }

    // Verify team meets minTeamSize
    if (candidateTeam.length >= minTeamSize) {
      const allSkills = [...new Set(candidateTeam.flatMap((m) => m.skills))];
      const allDomains = [...new Set(candidateTeam.flatMap((m) => m.domains))];
      
      // Build authentic rationale
      const rolesSummary = candidateTeam.map((m) => `${m.name} (${m.primaryRole})`).join(", ");
      const rationaleParts = candidateTeam.map((m) => `${m.name} contributes ${m.contribution.toLowerCase()}`);
      const rationale = `Balanced synergy: ${rolesSummary}. Together, ${rationaleParts.join("; ")}. Combined stack: ${allSkills.slice(0, 8).join(", ") || "Full-stack development"}.`;

      proposals.push({
        proposalId: `prop_${Date.now()}_${proposalIndex}`,
        teamNumberSuggestion: existingTeams.length + proposalIndex,
        teamName: `AI Team ${existingTeams.length + proposalIndex} (${candidateTeam.map((m) => m.name.split(" ")[0]).join(" & ")})`,
        proposedTeamName: `AI Team ${existingTeams.length + proposalIndex} (${candidateTeam.map((m) => m.name.split(" ")[0]).join(" & ")})`,
        memberIds: candidateTeam.map((m) => m.userId),
        members: candidateTeam.map((m) => ({
          _id: m.userId,
          name: m.name,
          email: m.email,
          skills: m.skills,
          experienceLevel: m.experienceLevel,
          role: m.primaryRole,
          contribution: m.contribution,
        })),
        rationale,
        matchRationale: rationale,
        complementarySkills: allSkills,
        domainInterests: allDomains,
        averageTeamExperience: candidateTeam.some((m) => m.experienceLevel === "advanced")
          ? "Advanced"
          : candidateTeam.some((m) => m.experienceLevel === "intermediate")
          ? "Intermediate"
          : "Beginner",
      });
      proposalIndex++;
    } else {
      // Return back to unmatched
      unmatched.push(...candidateTeam);
    }
  }

  // Any remaining students who couldn't form a complete team of minTeamSize
  for (const rem of pool) {
    unmatched.push({
      _id: rem.userId,
      name: rem.name,
      email: rem.email,
      skills: rem.skills,
      experienceLevel: rem.experienceLevel,
      reason: `Could not form a complete team meeting minimum size of ${minTeamSize} with remaining solo participants.`,
    });
  }

  return {
    success: true,
    totalUnassigned: eligibleCandidates.length,
    proposedTeamsCount: proposals.length,
    unmatchedCount: unmatched.length,
    proposals,
    unmatched,
  };
}

/**
 * Apply accepted proposals to create actual Team and Registration records
 *
 * @param {string} hackathonId
 * @param {Array} acceptedProposals - [{ teamName, memberIds }]
 * @param {string} actorId - organizer user ID
 */
async function applyAcceptedProposals(hackathonId, acceptedProposals, actorId) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  if (!Array.isArray(acceptedProposals) || acceptedProposals.length === 0) {
    const err = new Error("No accepted proposals provided to apply.");
    err.statusCode = 400;
    throw err;
  }

  const minTeamSize = hackathon.minTeamSize || 2;
  const maxTeamSize = hackathon.maxTeamSize || 4;
  const createdTeams = [];

  for (const proposal of acceptedProposals) {
    const rawIds = Array.isArray(proposal.memberIds)
      ? proposal.memberIds
      : Array.isArray(proposal.members)
      ? proposal.members.map((m) => (m && typeof m === "object" && m._id ? m._id : m))
      : [];
    const memberIds = rawIds.map((id) => (id ? id.toString() : "")).filter(Boolean);
    const teamTitle = proposal.teamName || proposal.proposedTeamName || "AI Formed Team";
    const teamDescription = proposal.rationale || proposal.matchRationale || "Formed via AI-Assisted Skill Matching";

    if (memberIds.length < minTeamSize || memberIds.length > maxTeamSize) {
      const err = new Error(
        `Proposed team "${teamTitle}" has ${memberIds.length} members. Configured range is ${minTeamSize} to ${maxTeamSize}.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Verify none of these members are already on another team in this hackathon
    const conflict = await Team.findOne({
      hackathon: hackathonId,
      members: { $in: memberIds },
    });
    if (conflict) {
      const err = new Error(
        `Cannot create team "${teamTitle}": one or more members already belong to team "${conflict.teamName}" in this hackathon.`
      );
      err.statusCode = 400;
      throw err;
    }

    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    const teamNumber = teamCount + 1;
    const inviteCode = await generateUniqueInviteCode(hackathonId);

    const team = await Team.create({
      hackathon: hackathonId,
      teamNumber,
      teamName: teamTitle,
      description: teamDescription,
      members: memberIds,
      leader: memberIds[0],
      formationMode: "ai",
      formedByAI: true,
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

    createdTeams.push(team);
  }

  // Audit log
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      actor: actorId,
      action: "AI_TEAM_FORMED",
      details: {
        appliedCount: createdTeams.length,
        teamIds: createdTeams.map((t) => t._id),
      },
      timestamp: new Date(),
    });
  } catch (_) {}

  return {
    success: true,
    message: `Successfully applied ${createdTeams.length} AI team proposal(s).`,
    teams: createdTeams,
  };
}

module.exports = {
  generateAiTeamProposals,
  applyAcceptedProposals,
};
