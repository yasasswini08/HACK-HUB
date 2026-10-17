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

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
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

  const disq = await Disqualification.create({
    team: teamId,
    teamName: team.teamName,
    hackathon: hackathonId,
    reviewRound: roundId,
    status: "suspected",
    ruleId,
    ruleDescription,
    exactReason,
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
// confirmDisqualification — human organizer/judge confirms
// ---------------------------------------------
const confirmDisqualification = async (user, disqualificationId, reasonNotes = "") => {
  const disq = await Disqualification.findById(disqualificationId);
  if (!disq) throw fail("Disqualification record not found", 404);

  const hackathon = await Hackathon.findById(disq.hackathon);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOwner = user.role === "organizer" && hackathon.organizer.toString() === user._id.toString();
  const isAssignedJudge =
    user.role === "judge" && hackathon.assignedJudges.some((j) => j.toString() === user._id.toString());

  if (!isOwner && !isAssignedJudge) {
    throw fail("Not authorized to confirm disqualification for this hackathon", 403);
  }

  disq.status = "confirmed";
  disq.decidedBy = user._id;
  disq.decidedByRole = user.role;
  disq.decisionTimestamp = new Date();
  disq.auditHistory.push({
    action: "confirmed_disqualification",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    notes: reasonNotes || "Official disqualification confirmed by reviewer",
  });

  await disq.save();

  // Update team status to 'disqualified' — preserves team record and submissions
  await Team.findByIdAndUpdate(disq.team, { status: "disqualified" });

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
  const isAssignedJudge =
    user.role === "judge" && hackathon.assignedJudges.some((j) => j.toString() === user._id.toString());

  if (!isOwner && !isAssignedJudge) {
    throw fail("Not authorized to override disqualification", 403);
  }

  disq.status = "overridden";
  disq.auditHistory.push({
    action: "overridden",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    notes: explanation || "Suspicion reviewed and dismissed by human evaluator",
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
const getDisqualificationReport = async (teamId, hackathonId = null) => {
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
const listForHackathon = async (hackathonId) => {
  return Disqualification.find({ hackathon: hackathonId })
    .populate("team", "teamName teamNumber members")
    .populate("decidedBy", "name email role")
    .populate("reviewRound", "name roundNumber")
    .sort({ createdAt: -1 });
};

module.exports = {
  flagSuspicion,
  confirmDisqualification,
  overrideDisqualification,
  submitAppeal,
  resolveAppeal,
  getDisqualificationReport,
  listForHackathon,
};
