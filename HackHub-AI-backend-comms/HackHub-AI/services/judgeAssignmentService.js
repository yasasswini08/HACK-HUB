// =============================================
//      HackHub AI — Judge Assignment & Calibration Service
// =============================================
// Handles balanced distribution of teams across judges,
// persistent assignments, and judge variance calibration detection.
// =============================================

const JudgeAssignment = require("../models/JudgeAssignment");
const Team = require("../models/Team");
const User = require("../models/User");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const EvaluationScore = require("../models/EvaluationScore");
const AuditLog = require("../models/AuditLog");
const { resolveRoundRoleType } = require("./roundRoleService");

/**
 * Automatically creates balanced, COI-safe assignments of eligible teams across judges/jury.
 * Supports `{ judgesPerTeam, preview, enforceCOI, roleMode }`:
 *   - Round 1: blocked (AI evaluates; use Round 1 Mentor allocation instead).
 *   - Round 2: defaults roleMode="judge", judgesPerTeam=1 (or configured).
 *   - Final Round: defaults roleMode="jury", prefers 3 independent evaluators per finalist when available.
 */
async function autoAssignJudgesBalanced(hackathonId, roundId, organizerId, options = 1) {
  let opts = {};
  if (typeof organizerId === "number") {
    opts = { judgesPerTeam: organizerId };
    organizerId = null;
  } else if (typeof options === "number") {
    opts = { judgesPerTeam: options };
  } else if (options && typeof options === "object") {
    opts = options;
  }

  const allRounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  const round = allRounds.find((r) => String(r._id) === String(roundId));
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  const policy = resolveRoundRoleType(round, allRounds);
  if (policy.isRound1MentorOnly) {
    const err = new Error(
      "Round 1 uses AI evaluation exclusively and mentors for non-scoring guidance. Use Round 1 Mentorship allocation instead of judge scoring allocation."
    );
    err.statusCode = 400;
    throw err;
  }

  const roleMode = opts.roleMode || (policy.isFinalJury ? "jury" : "judge");
  const requestedPerTeam = Number(opts.judgesPerTeam || policy.preferredEvaluatorsPerTeam || 1);
  const preview = Boolean(opts.preview);
  const enforceCOI = opts.enforceCOI !== false;

  const hackathon = await Hackathon.findById(hackathonId).populate("assignedJudges", "_id name email expertise");
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }
  if (organizerId && String(hackathon.organizer) !== String(organizerId)) {
    const actor = await User.findById(organizerId).select("role").lean();
    if (!actor || actor.role !== "admin") {
      const err = new Error("Not authorized: only the hackathon organizer can manage judge assignments.");
      err.statusCode = 403;
      throw err;
    }
  }
  if (!organizerId) {
    organizerId = hackathon.organizer;
  }
  if (!hackathon.assignedJudges || hackathon.assignedJudges.length === 0) {
    const err = new Error("No judges are assigned to this hackathon.");
    err.statusCode = 400;
    throw err;
  }

  // Only eligible active teams qualified for this roundNumber
  const roundNum = Number(round.roundNumber || 2);
  const teams = await Team.find({
    hackathon: hackathonId,
    status: { $nin: ["eliminated", "disqualified", "deleted"] },
    currentQualifiedRound: { $gte: roundNum },
  }).select("_id teamName teamNumber currentQualifiedRound");

  if (teams.length === 0) {
    const err = new Error(`No qualified active teams found eligible for Round ${roundNum}.`);
    err.statusCode = 400;
    throw err;
  }

  // Conflict-of-interest lookup: judges who mentored a team in Round 1 cannot judge that team later
  const coiByJudge = new Map();
  if (enforceCOI) {
    const mentorDocs = await JudgeAssignment.find({
      hackathon: hackathonId,
      roleMode: "mentor",
    }).select("judge team conflictOfInterestTeams").lean();

    for (const md of mentorDocs) {
      const jid = String(md.judge?._id || md.judge);
      if (!coiByJudge.has(jid)) coiByJudge.set(jid, new Set());
      if (md.team) coiByJudge.get(jid).add(String(md.team?._id || md.team));
      for (const ct of md.conflictOfInterestTeams || []) {
        coiByJudge.get(jid).add(String(ct?._id || ct));
      }
    }
  }

  const judges = Array.isArray(opts.judgeIds) && opts.judgeIds.length > 0
    ? hackathon.assignedJudges.filter((j) => opts.judgeIds.map(String).includes(String(j._id)))
    : hackathon.assignedJudges;

  const numJudges = judges.length;
  if (numJudges === 0) {
    const err = new Error("No eligible evaluators selected.");
    err.statusCode = 400;
    throw err;
  }

  const workloadCount = new Map(judges.map((j) => [String(j._id), 0]));
  const proposals = [];
  const conflictSkips = [];

  for (const team of teams) {
    const tid = String(team._id);
    const eligibleForTeam = judges
      .filter((j) => !enforceCOI || !coiByJudge.get(String(j._id))?.has(tid))
      .sort((a, b) => (workloadCount.get(String(a._id)) || 0) - (workloadCount.get(String(b._id)) || 0));

    if (eligibleForTeam.length < requestedPerTeam && enforceCOI) {
      const blockedJudges = judges
        .filter((j) => coiByJudge.get(String(j._id))?.has(tid))
        .map((j) => j.name || String(j._id));
      if (blockedJudges.length > 0) {
        conflictSkips.push({
          teamId: tid,
          teamName: team.teamName,
          excludedMentors: blockedJudges,
          assignedCount: eligibleForTeam.length,
        });
      }
    }

    const pickCount = Math.min(requestedPerTeam, eligibleForTeam.length);
    for (let k = 0; k < pickCount; k++) {
      const chosen = eligibleForTeam[k];
      const jid = String(chosen._id);
      workloadCount.set(jid, (workloadCount.get(jid) || 0) + 1);
      proposals.push({
        hackathon: hackathonId,
        round: roundId,
        judge: chosen._id,
        judgeId: chosen._id,
        judgeName: chosen.name,
        judgeEmail: chosen.email,
        team: team._id,
        teamId: team._id,
        teamName: team.teamName,
        teamNumber: team.teamNumber,
        assignmentStatus: "assigned",
        roleMode,
        roleLabel: policy.isFinalJury ? "Independent Jury" : "Round Evaluator",
        assignedBy: organizerId,
        assignedAt: new Date(),
      });
    }
  }

  if (preview) {
    return {
      success: true,
      previewOnly: true,
      roleMode,
      roleLabel: policy.roleLabel,
      preferredEvaluatorsPerTeam: requestedPerTeam,
      teamsCount: teams.length,
      judgesCount: numJudges,
      totalAssignments: proposals.length,
      proposals,
      conflictSkips,
    };
  }

  // Remove existing unstarted assignments for this round to prevent duplicates
  await JudgeAssignment.deleteMany({
    round: roundId,
    assignmentStatus: "assigned",
    roleMode: { $in: ["evaluator", "judge", "jury"] },
  });

  const docsToInsert = proposals.map(({ judgeName, judgeEmail, teamName, teamNumber, teamId, judgeId, ...doc }) => doc);
  const created = docsToInsert.length > 0 ? await JudgeAssignment.insertMany(docsToInsert) : [];

  // Notify assigned evaluators/jury
  try {
    const Notification = require("../models/Notification");
    const uniqueJudges = [...new Set(proposals.map((p) => String(p.judge)))];
    if (uniqueJudges.length > 0) {
      await Notification.insertMany(
        uniqueJudges.map((jid) => {
          const teamCountForJudge = proposals.filter((p) => String(p.judge) === jid).length;
          return {
            recipient: jid,
            hackathon: hackathonId,
            type: "judge_assigned",
            title: policy.isFinalJury
              ? `Final Jury Assignment: ${round.title}`
              : `Round ${round.roundNumber} Judging Assignment`,
            body: `You have been assigned ${teamCountForJudge} team(s) as ${policy.roleLabel} for "${round.title}".`,
            actionUrl: `/judge/hackathons/${hackathonId}`,
          };
        })
      );
    }
  } catch (nErr) {
    console.warn(`[judgeAssignmentService] Assignment notification note: ${nErr.message}`);
  }

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "JUDGE_ASSIGNED",
    details: {
      roleMode,
      totalAssignments: created.length,
      teamsCount: teams.length,
      judgesCount: numJudges,
      judgesPerTeam: requestedPerTeam,
      conflictSkipsCount: conflictSkips.length,
    },
  }).catch(() => {});

  return {
    success: true,
    previewOnly: false,
    roleMode,
    roleLabel: policy.roleLabel,
    totalAssignments: created.length,
    teamsAssigned: teams.length,
    judgesCount: numJudges,
    conflictSkips,
    assignments: created,
  };
}

async function assertOrganizerOwnerOrAdmin(hackathonId, actorUser) {
  if (!actorUser) return;
  const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  const uid = String(actorUser._id || actorUser);
  if (actorUser.role === "admin" || (hackathon.organizer && String(hackathon.organizer) === uid)) {
    return;
  }
  const err = new Error("Not authorized: only the hackathon organizer can access this resource.");
  err.statusCode = 403;
  throw err;
}

/**
 * Lists persisted round-specific evaluator/jury/mentor allocations for organizer oversight.
 */
async function getRoundAllocations(hackathonId, roundId, actorUser = null) {
  await assertOrganizerOwnerOrAdmin(hackathonId, actorUser);
  const assignments = await JudgeAssignment.find({ hackathon: hackathonId, round: roundId })
    .populate("judge", "name email expertise")
    .populate("team", "teamName teamNumber currentQualifiedRound")
    .sort({ createdAt: -1 })
    .lean();
  return assignments;
}

/**
 * Detects scoring calibration variance across multiple judges for the same team.
 */
async function detectJudgeCalibrationVariance(hackathonId, roundId, varianceThreshold = 15, actorUser = null) {
  await assertOrganizerOwnerOrAdmin(hackathonId, roundId ? actorUser : actorUser);
  // Aggregate EvaluationScores per team
  const scores = await EvaluationScore.find({ hackathon: hackathonId, reviewRound: roundId })
    .populate("judge", "name email")
    .populate("team", "teamName teamNumber");

  const teamScoresMap = {};
  for (const s of scores) {
    const teamId = String(s.team._id || s.team);
    if (!teamScoresMap[teamId]) {
      teamScoresMap[teamId] = {
        teamId,
        teamName: s.team.teamName || `Team ${s.team.teamNumber || teamId}`,
        scores: [],
        evaluations: [],
      };
    }
    teamScoresMap[teamId].scores.push(s.totalScore);
    teamScoresMap[teamId].evaluations.push({
      judgeId: s.judge._id,
      judgeName: s.judge.name,
      score: s.totalScore,
      comment: s.overallComment,
    });
  }

  const calibrationReports = [];

  for (const teamId in teamScoresMap) {
    const data = teamScoresMap[teamId];
    if (data.scores.length >= 2) {
      const mean = data.scores.reduce((a, b) => a + b, 0) / data.scores.length;
      const variance = data.scores.reduce((sum, sc) => sum + Math.pow(sc - mean, 2), 0) / data.scores.length;
      const stdDev = Math.sqrt(variance);
      const minScore = Math.min(...data.scores);
      const maxScore = Math.max(...data.scores);
      const scoreSpread = maxScore - minScore;

      const hasSignificantVariance = scoreSpread >= varianceThreshold || stdDev >= varianceThreshold * 0.6;

      calibrationReports.push({
        teamId,
        teamName: data.teamName,
        judgeCount: data.scores.length,
        averageScore: Math.round(mean * 10) / 10,
        standardDeviation: Math.round(stdDev * 10) / 10,
        scoreSpread,
        hasSignificantVariance,
        flag: hasSignificantVariance ? "HIGH_SCORING_VARIANCE_ORGANIZER_REVIEW_RECOMMENDED" : "NORMAL",
        evaluations: data.evaluations,
      });
    }
  }

  const flagsCount = calibrationReports.filter((r) => r.hasSignificantVariance).length;
  calibrationReports.flagsCount = flagsCount;
  calibrationReports.reports = calibrationReports;
  return calibrationReports;
}

module.exports = {
  autoAssignJudgesBalanced,
  autoAssignJudges: autoAssignJudgesBalanced,
  getRoundAllocations,
  detectJudgeCalibrationVariance,
  getJudgeCalibration: detectJudgeCalibrationVariance,
};
