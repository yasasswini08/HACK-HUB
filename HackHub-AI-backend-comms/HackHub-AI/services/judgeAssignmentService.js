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

/**
 * Automatically creates balanced assignments of teams across judges.
 * Supports configurable judgesPerTeam (default: 1).
 */
async function autoAssignJudgesBalanced(hackathonId, roundId, organizerId, judgesPerTeam = 1) {
  if (typeof organizerId === "number") {
    judgesPerTeam = organizerId;
    organizerId = null;
  }
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  const hackathon = await Hackathon.findById(hackathonId).populate("assignedJudges", "_id name email");
  if (!organizerId && hackathon) {
    organizerId = hackathon.organizer;
  }
  if (!hackathon || !hackathon.assignedJudges || hackathon.assignedJudges.length === 0) {
    const err = new Error("No judges are assigned to this hackathon.");
    err.statusCode = 400;
    throw err;
  }

  // Active teams in this hackathon
  const teams = await Team.find({ hackathon: hackathonId, status: { $ne: "eliminated" } }).select("_id teamName teamNumber");
  if (teams.length === 0) {
    const err = new Error("No eligible teams found to assign.");
    err.statusCode = 400;
    throw err;
  }

  const judges = hackathon.assignedJudges;
  const numJudges = judges.length;
  const assignmentsToCreate = [];

  // Remove existing pending/uncompleted assignments for this round to prevent duplicates
  await JudgeAssignment.deleteMany({ round: roundId, assignmentStatus: "assigned" });

  // Round-robin balanced distribution
  let judgePointer = 0;
  for (const team of teams) {
    for (let j = 0; j < Math.min(judgesPerTeam, numJudges); j++) {
      const assignedJudge = judges[(judgePointer + j) % numJudges];
      assignmentsToCreate.push({
        hackathon: hackathonId,
        round: roundId,
        judge: assignedJudge._id,
        team: team._id,
        assignmentStatus: "assigned",
        assignedBy: organizerId,
        assignedAt: new Date(),
      });
    }
    judgePointer = (judgePointer + judgesPerTeam) % numJudges;
  }

  const created = await JudgeAssignment.insertMany(assignmentsToCreate);

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "JUDGE_ASSIGNED",
    details: {
      totalAssignments: created.length,
      teamsCount: teams.length,
      judgesCount: numJudges,
      judgesPerTeam,
    },
  });

  return {
    success: true,
    totalAssignments: created.length,
    teamsAssigned: teams.length,
    judgesCount: numJudges,
    assignments: created,
  };
}

/**
 * Detects scoring calibration variance across multiple judges for the same team.
 */
async function detectJudgeCalibrationVariance(hackathonId, roundId, varianceThreshold = 15) {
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
  detectJudgeCalibrationVariance,
  getJudgeCalibration: detectJudgeCalibrationVariance,
};
