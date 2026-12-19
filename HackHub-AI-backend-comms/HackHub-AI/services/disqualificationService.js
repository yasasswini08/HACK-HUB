// =============================================
//      HackHub AI — Disqualification Service
// =============================================
// Implements Section 8:
// - Evidence-backed disqualification reporting
// - Distinguishes AI suspicion from official human decisions
// - Never deletes teams or submissions; updates team status
// - Provides structured reports with exact reason, rule, and evidence
// - Supports participant appeals and audit trails
// =============================================

const Disqualification = require("../models/Disqualification");
const Team = require("../models/Team");
const Hackathon = require("../models/Hackathon");
const JudgeAssignment = require("../models/JudgeAssignment");
const User = require("../models/User");

const Submission = require("../models/Submission");
const ReviewRound = require("../models/ReviewRound");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const assertHackathonActorAccess = async (hackathonId, userOrId, { allowJudge = false } = {}) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  let user = userOrId;
  if (!user) throw fail("Authentication required", 401);
  if (typeof userOrId === "string" || !userOrId.role) {
    const uid = userOrId?._id || userOrId;
    user = await User.findById(uid).select("_id role").lean();
  }
  if (!user) throw fail("User not found", 401);

  if (user.role === "admin") return hackathon;
  const uid = String(user._id);
  if (user.role === "organizer" && hackathon.organizer && String(hackathon.organizer) === uid) {
    return hackathon;
  }

  if (allowJudge && user.role === "judge") {
    const isHackJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (isHackJudge) return hackathon;
    const assigned = await JudgeAssignment.findOne({
      hackathon: hackathonId,
      judge: uid,
      assignmentStatus: { $ne: "reassigned" },
      roleMode: { $in: ["judge", "jury", "evaluator"] },
    }).lean();
    if (assigned) return hackathon;
  }

  throw fail("Not authorized to access disqualification records for this hackathon.", 403);
};

const validateMeaningfulReason = (reason) => {
  if (!reason || typeof reason !== "string") {
    throw fail("Disqualification requires an explicit, meaningful explanation.", 400);
  }
  const trimmed = reason.trim();
  const lower = trimmed.toLowerCase();
  const bannedVague = [
    "bad submission",
    "ai rejected",
    "low score",
    "not good",
    "disqualified",
    "rejected",
    "cheat",
    "plagiarism",
    "bad",
    "poor",
    "unfit",
    "failed",
  ];
  if (trimmed.length < 15 || bannedVague.includes(lower)) {
    throw fail(
      "Disqualification requires a meaningful explanation (minimum 15 characters) specifying the actual rule violation and evidence. Vague reasons like 'low score' or 'bad submission' are prohibited.",
      400
    );
  }
  return trimmed;
};

// ---------------------------------------------
// flagSuspicion — automated or manual suspicion flag
// ---------------------------------------------
const flagSuspicion = async ({
  teamId,
  hackathonId,
  roundId = null,
  ruleId = "RULE_INTEGRITY_01",
  ruleDescription = "Submission code similarity or deliverable integrity violation",
  exactReason,
  evidence = [],
  aiFindings = null,
  flaggedBy = null,
  flaggedByRole = "system",
}) => {
  const team = await Team.findById(teamId);
  if (!team) throw fail("Team not found", 404);
  if (hackathonId && String(team.hackathon) !== String(hackathonId)) {
    throw fail("Team does not belong to the specified hackathon", 400);
  }
  const resolvedHackathonId = hackathonId || team.hackathon;

  let resolvedReason = exactReason;
  if (flaggedByRole !== "system") {
    await assertHackathonActorAccess(resolvedHackathonId, flaggedBy, { allowJudge: true });
    resolvedReason = validateMeaningfulReason(exactReason);
  } else if (!resolvedReason || typeof resolvedReason !== "string") {
    resolvedReason = "Automated integrity violation detected";
  }

  const disq = await Disqualification.create({
    team: teamId,
    teamName: team.teamName,
    hackathon: resolvedHackathonId,
    reviewRound: roundId,
    status: "suspected",
    ruleId,
    ruleDescription,
    exactReason: resolvedReason,
    evidence,
    aiFindings: aiFindings || { isAiFlagged: false },
    decidedBy: flaggedBy,
    decidedByRole: flaggedByRole,
    decisionTimestamp: new Date(),
    auditHistory: [
      {
        action: "flagged_suspicion",
        performedBy: flaggedBy,
        performedByRole: flaggedByRole,
        timestamp: new Date(),
        notes: `Flagged as suspected: ${exactReason}`,
      },
    ],
  });

  return disq;
};

// ---------------------------------------------
// confirmDisqualification — organizer confirms disqualification
// ---------------------------------------------
const confirmDisqualification = async (user, disqualificationId, reasonNotes = "") => {
  const disq = await Disqualification.findById(disqualificationId);
  if (!disq) throw fail("Disqualification record not found", 404);

  const hackathon = await Hackathon.findById(disq.hackathon);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOwner = user.role === "organizer" && hackathon.organizer.toString() === user._id.toString();
  if (!isOwner && user.role !== "admin") {
    throw fail("Not authorized. Only the authorized hackathon organizer can finalize disqualifications.", 403);
  }

  // Validate explanation if supplied, or ensure existing reason was meaningful
  const finalNotes = reasonNotes ? validateMeaningfulReason(reasonNotes) : disq.exactReason;

  disq.status = "confirmed";
  disq.decidedBy = user._id;
  disq.decidedByRole = "organizer";
  disq.decisionTimestamp = new Date();
  disq.auditHistory.push({
    action: "confirmed_disqualification",
    performedBy: user._id,
    performedByRole: "organizer",
    timestamp: new Date(),
    notes: finalNotes || "Official disqualification confirmed by organizer",
  });

  await disq.save();

  // Update team status and round status
  const team = await Team.findById(disq.team);
  if (team) {
    team.status = "disqualified";
    if (disq.reviewRound) {
      const round = await ReviewRound.findById(disq.reviewRound);
      const roundNum = round ? round.roundNumber : 1;
      const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
      const statusObj = {
        roundNumber: roundNum,
        status: "disqualified",
        decisionReason: finalNotes,
        qualifiedAt: null,
      };
      if (existingIdx >= 0) {
        team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
      } else {
        team.roundStatus.push(statusObj);
      }
    }
    await team.save();
  }

  await Submission.findOneAndUpdate(
    { hackathon: disq.hackathon, team: disq.team },
    {
      $set: {
        status: "disqualified",
        organizerDecision: "disqualify",
        eliminationReason: finalNotes,
      },
    }
  );

  return disq;
};

// ---------------------------------------------
// createOrganizerDisqualification — organizer directly disqualifies
// ---------------------------------------------
const createOrganizerDisqualification = async ({
  hackathonId,
  roundId = null,
  organizerUser,
  teamId,
  ruleId = "RULE_INTEGRITY_01",
  ruleDescription = "Eligibility or code integrity violation",
  exactReason,
  evidence = [],
  notes = "",
}) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOwner = organizerUser.role === "organizer" && hackathon.organizer.toString() === organizerUser._id.toString();
  if (!isOwner && organizerUser.role !== "admin") {
    throw fail("Not authorized. Only the authorized hackathon organizer can finalize disqualifications.", 403);
  }

  const validReason = validateMeaningfulReason(exactReason);

  const team = await Team.findById(teamId);
  if (!team) throw fail("Team not found", 404);
  if (String(team.hackathon) !== String(hackathonId)) {
    throw fail("Team does not belong to this hackathon", 400);
  }

  const formattedEvidence = (Array.isArray(evidence) ? evidence : [evidence]).filter(Boolean).map((ev) => {
    if (typeof ev === "string") {
      return { evidenceType: "other", description: ev, detectedAt: new Date() };
    }
    return {
      evidenceType: ev.evidenceType || "other",
      description: ev.description || JSON.stringify(ev),
      sourceUrl: ev.sourceUrl || "",
      metrics: ev.metrics || {},
      detectedAt: ev.detectedAt || new Date(),
    };
  });

  const disq = await Disqualification.create({
    team: teamId,
    teamName: team.teamName,
    hackathon: hackathonId,
    reviewRound: roundId,
    status: "confirmed",
    ruleId: ruleId || "RULE_INTEGRITY_01",
    ruleDescription: ruleDescription || "Eligibility or code integrity violation",
    exactReason: validReason,
    evidence: formattedEvidence,
    decidedBy: organizerUser._id,
    decidedByRole: "organizer",
    decisionTimestamp: new Date(),
    auditHistory: [
      {
        action: "confirmed_disqualification",
        performedBy: organizerUser._id,
        performedByRole: "organizer",
        timestamp: new Date(),
        notes: notes || `Direct organizer disqualification: ${validReason}`,
      },
    ],
  });

  // Update team status and roundStatus
  team.status = "disqualified";
  if (roundId) {
    const round = await ReviewRound.findById(roundId);
    const roundNum = round ? round.roundNumber : 1;
    const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
    const statusObj = {
      roundNumber: roundNum,
      status: "disqualified",
      decisionReason: validReason,
      qualifiedAt: null,
    };
    if (existingIdx >= 0) {
      team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
    } else {
      team.roundStatus.push(statusObj);
    }
  }
  await team.save();

  // Update submission
  await Submission.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        status: "disqualified",
        organizerDecision: "disqualify",
        eliminationReason: validReason,
      },
    }
  );

  return disq;
};

// ---------------------------------------------
// overrideDisqualification — reviewer dismisses the suspicion
// ---------------------------------------------
const overrideDisqualification = async (user, disqualificationId, explanation = "") => {
  const disq = await Disqualification.findById(disqualificationId);
  if (!disq) throw fail("Disqualification record not found", 404);

  const hackathon = await Hackathon.findById(disq.hackathon);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOwner = user.role === "organizer" && hackathon.organizer.toString() === user._id.toString();
  if (!isOwner && user.role !== "admin") {
    throw fail("Not authorized to override disqualification", 403);
  }

  disq.status = "overridden";
  disq.auditHistory.push({
    action: "overridden",
    performedBy: user._id,
    performedByRole: "organizer",
    timestamp: new Date(),
    notes: explanation || "Suspicion reviewed and dismissed by organizer",
  });

  await disq.save();

  // If team was marked disqualified, restore them to active
  const team = await Team.findById(disq.team);
  if (team && team.status === "disqualified") {
    team.status = "active";
    await team.save();
  }

  return disq;
};

// ---------------------------------------------
// submitAppeal — student team member submits an appeal
// ---------------------------------------------
const submitAppeal = async (user, disqualificationId, statement) => {
  if (!statement || !statement.trim()) {
    throw fail("Appeal statement is required", 400);
  }

  const disq = await Disqualification.findById(disqualificationId);
  if (!disq) throw fail("Disqualification record not found", 404);

  // Verify user belongs to this team
  const team = await Team.findById(disq.team);
  if (!team) throw fail("Team not found", 404);

  const isMember =
    (team.leader && team.leader.toString() === user._id.toString()) ||
    (team.members && team.members.some((m) => m.toString() === user._id.toString()));

  if (!isMember && user.role !== "admin") {
    throw fail("Only members of the disqualified team can submit an appeal", 403);
  }

  disq.appeal.status = "submitted";
  disq.appeal.statement = statement.trim();
  disq.appeal.submittedAt = new Date();
  disq.status = "appealed";

  disq.auditHistory.push({
    action: "appeal_submitted",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    notes: `Appeal submitted: ${statement.trim().slice(0, 100)}...`,
  });

  await disq.save();
  return disq;
};

// ---------------------------------------------
// resolveAppeal — organizer accepts or rejects appeal
// ---------------------------------------------
const resolveAppeal = async (user, disqualificationId, { approved, notes = "" }) => {
  const disq = await Disqualification.findById(disqualificationId);
  if (!disq) throw fail("Disqualification record not found", 404);

  const hackathon = await Hackathon.findById(disq.hackathon);
  if (!hackathon) throw fail("Hackathon not found", 404);

  if (hackathon.organizer.toString() !== user._id.toString() && user.role !== "admin") {
    throw fail("Only the hackathon organizer can resolve appeals", 403);
  }

  disq.appeal.status = approved ? "accepted" : "rejected";
  disq.appeal.reviewedBy = user._id;
  disq.appeal.reviewedAt = new Date();
  disq.appeal.reviewNotes = notes;

  if (approved) {
    disq.status = "revoked";
    await Team.findByIdAndUpdate(disq.team, { status: "active" });
  } else {
    disq.status = "confirmed";
  }

  disq.auditHistory.push({
    action: approved ? "appeal_accepted" : "appeal_rejected",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    notes: `Appeal ${approved ? "accepted" : "rejected"}. Notes: ${notes}`,
  });

  await disq.save();
  return disq;
};

// ---------------------------------------------
// getDisqualificationReport — transparent report
// ---------------------------------------------
const getDisqualificationReport = async (teamId, hackathonId = null, user = null) => {
  const team = await Team.findById(teamId).select("hackathon leader members").lean();
  if (!team) throw fail("Team not found", 404);
  if (hackathonId && String(team.hackathon) !== String(hackathonId)) {
    throw fail("Team does not belong to this hackathon", 404);
  }

  if (user) {
    const uid = String(user._id || user);
    const isTeamMember =
      String(team.leader || "") === uid ||
      (team.members || []).some((m) => String(m) === uid);
    if (!isTeamMember) {
      await assertHackathonActorAccess(team.hackathon, user, { allowJudge: true });
    }
  }

  const query = { team: teamId };
  if (hackathonId) query.hackathon = hackathonId;

  const records = await Disqualification.find(query)
    .populate("decidedBy", "name email role")
    .populate("reviewRound", "name roundNumber")
    .sort({ createdAt: -1 });

  return records;
};

// ---------------------------------------------
// listForHackathon — list for organizer dashboard
// ---------------------------------------------
const listForHackathon = async (hackathonId, user = null) => {
  if (user) {
    await assertHackathonActorAccess(hackathonId, user, { allowJudge: true });
  }
  return Disqualification.find({ hackathon: hackathonId })
    .populate("team", "teamName teamNumber members")
    .populate("decidedBy", "name email role")
    .populate("reviewRound", "name roundNumber")
    .sort({ createdAt: -1 });
};

module.exports = {
  flagSuspicion,
  confirmDisqualification,
  createOrganizerDisqualification,
  validateMeaningfulReason,
  overrideDisqualification,
  submitAppeal,
  resolveAppeal,
  getDisqualificationReport,
  listForHackathon,
};
