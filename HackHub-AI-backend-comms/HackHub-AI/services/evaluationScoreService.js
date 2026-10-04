// =============================================
//      HackHub AI — Evaluation Score Service
// =============================================
// Handles the multi-judge scoring workflow (spec Parts
// K, L, P):
//   - A judge submits/updates their independent
//     per-criterion scores + per-test-case results for
//     one team in one round (Part K, L)
//   - The organizer views the aggregate across all
//     judges for a team - average + variance detection
//     (Part L: "If variance is above a configurable
//     threshold: High Variance - Organizer Review
//     Recommended. Do NOT automatically penalize.")
//   - Scoring is only accepted within the round's
//     configured evaluation window, computed
//     server-side (Part P), same pattern as
//     utils/registrationTiming.js
// =============================================

const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const EvaluationScore = require("../models/EvaluationScore");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// assertJudgeCanScore - the round must be active,
// within its scheduled window (if configured), and this
// judge must be assigned to it (either explicitly via
// round.assignedJudges, or implicitly if that array is
// empty - meaning "any hackathon-assigned judge").
// ---------------------------------------------
const assertJudgeCanScore = (round, judgeId, now = new Date()) => {
  const isAssigned =
    round.assignedJudges.length === 0 || round.assignedJudges.some((j) => j.toString() === judgeId.toString());
  if (!isAssigned) {
    throw fail("You are not assigned to evaluate this round.", 403);
  }

  if (round.status !== "active") {
    throw fail(`This round is "${round.status}" - evaluation is only open while a round is active.`, 400);
  }

  if (round.startAt && now < new Date(round.startAt)) {
    throw fail(
      `Evaluation for this round hasn't started yet. It opens at ${new Date(round.startAt).toLocaleString()}.`,
      400
    );
  }
  if (round.deadline && now > new Date(round.deadline)) {
    throw fail("The evaluation deadline for this round has passed.", 400);
  }
};

// ---------------------------------------------
// validateAgainstRoundConfig - every criterionId/
// testCaseId submitted must actually belong to this
// round, and every score must be within [0, maxScore].
// This is what stops a malicious client from submitting
// an inflated score for a criterion that doesn't exist,
// or one exceeding its configured maximum.
// ---------------------------------------------
const validateAgainstRoundConfig = (round, criterionScores, testCaseResults) => {
  const criteriaById = new Map(round.evaluationCriteria.map((c) => [c._id.toString(), c]));
  const testCasesById = new Map(round.testCases.map((t) => [t._id.toString(), t]));

  for (const cs of criterionScores || []) {
    const criterion = criteriaById.get(String(cs.criterionId));
    if (!criterion) throw fail(`Criterion ${cs.criterionId} does not belong to this round.`, 400);
    if (cs.score < 0 || cs.score > criterion.maxScore) {
      throw fail(`Score for "${criterion.name}" must be between 0 and ${criterion.maxScore}.`, 400);
    }
  }

  // Every mandatory criterion must be scored - an
  // incomplete submission can't be marked "submitted".
  const scoredIds = new Set((criterionScores || []).map((cs) => String(cs.criterionId)));
  const missingMandatory = round.evaluationCriteria.filter((c) => c.mandatory && !scoredIds.has(c._id.toString()));
  if (missingMandatory.length > 0) {
    throw fail(`Missing required score(s) for: ${missingMandatory.map((c) => c.name).join(", ")}`, 400);
  }

  for (const tr of testCaseResults || []) {
    if (!testCasesById.has(String(tr.testCaseId))) {
      throw fail(`Test case ${tr.testCaseId} does not belong to this round.`, 400);
    }
  }
};

// ---------------------------------------------
// submitScore - create or update this judge's
// independent evaluation of one team in one round.
// ---------------------------------------------
const submitScore = async (hackathonId, roundId, teamId, judgeId, payload) => {
  const round = await ReviewRound.findById(roundId);
  if (!round || round.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Review round not found for this hackathon", 404);
  }

  const team = await Team.findById(teamId);
  if (!team || team.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Team not found for this hackathon", 404);
  }

  const { criterionScores = [], testCaseResults = [], overallComment = "", status = "draft" } = payload;

  if (status === "submitted") {
    // Draft saves can be partial - only a final submit
    // needs to be complete and pass the timing/assignment
    // gate. This lets a judge save partial progress any
    // time without being blocked by the round's window.
    assertJudgeCanScore(round, judgeId);
    validateAgainstRoundConfig(round, criterionScores, testCaseResults);
  }

  const update = {
    hackathon: hackathonId,
    reviewRound: roundId,
    team: teamId,
    judge: judgeId,
    criterionScores,
    testCaseResults,
    overallComment,
    status,
    submittedAt: status === "submitted" ? new Date() : null,
  };

  const evaluation = await EvaluationScore.findOneAndUpdate(
    { reviewRound: roundId, team: teamId, judge: judgeId },
    update,
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  return evaluation;
};

// ---------------------------------------------
// getJudgeScore - a judge's own (possibly draft) score
// for one team, so the frontend can resume editing.
// ---------------------------------------------
const getJudgeScore = async (roundId, teamId, judgeId) => {
  return EvaluationScore.findOne({ reviewRound: roundId, team: teamId, judge: judgeId });
};

// ---------------------------------------------
// getTeamAggregate - the multi-judge average + variance
// for one team in one round (spec Part L).
// ---------------------------------------------
const getTeamAggregate = async (roundId, teamId) => {
  const round = await ReviewRound.findById(roundId);
  if (!round) throw fail("Review round not found", 404);

  const scores = await EvaluationScore.find({ reviewRound: roundId, team: teamId, status: "submitted" }).populate(
    "judge",
    "name email"
  );

  if (scores.length === 0) {
    return { team: teamId, judgeCount: 0, averageScore: null, variance: null, highVariance: false, perJudge: [] };
  }

  const totals = scores.map((s) => s.totalScore);
  const averageScore = totals.reduce((a, b) => a + b, 0) / totals.length;
  const variance =
    totals.length > 1 ? totals.reduce((sum, t) => sum + (t - averageScore) ** 2, 0) / totals.length : 0;
  const stdDev = Math.sqrt(variance);

  return {
    team: teamId,
    judgeCount: scores.length,
    averageScore: Math.round(averageScore * 100) / 100,
    variance: Math.round(stdDev * 100) / 100,
    highVariance: stdDev > round.varianceThreshold,
    perJudge: scores.map((s) => ({
      judge: s.judge,
      totalScore: s.totalScore,
      criterionScores: s.criterionScores,
      overallComment: s.overallComment,
    })),
  };
};

// ---------------------------------------------
// getRoundAggregates - every team's aggregate for a
// round, for the organizer's evaluation dashboard.
// ---------------------------------------------
const getRoundAggregates = async (hackathonId, roundId) => {
  const round = await ReviewRound.findById(roundId);
  if (!round || round.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Review round not found for this hackathon", 404);
  }

  const teams = await Team.find({ hackathon: hackathonId, status: "active" });
  const aggregates = await Promise.all(teams.map((t) => getTeamAggregate(roundId, t._id)));

  return teams.map((t, i) => ({
    team: { _id: t._id, teamName: t.teamName, teamNumber: t.teamNumber },
    ...aggregates[i],
  }));
};

module.exports = { submitScore, getJudgeScore, getTeamAggregate, getRoundAggregates, assertJudgeCanScore };
