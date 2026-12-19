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
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const EvaluationScore = require("../models/EvaluationScore");
const JudgeAssignment = require("../models/JudgeAssignment");
const AuditLog = require("../models/AuditLog");
const { assertUserCanEvaluateRoundAndTeam } = require("./roundRoleService");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// assertJudgeCanScore - round must be active (not completed/draft),
// evaluation window not expired, and user must satisfy round-role & COI checks.
// ---------------------------------------------
const assertJudgeCanScore = async (round, judgeId, teamId = null, now = new Date()) => {
  if (round.status === "completed") {
    throw fail("This round has already been completed and evaluations are locked.", 400);
  }
  if (round.status !== "active") {
    throw fail(`This round is "${round.status}" - evaluation is only open while a round is active.`, 400);
  }

  // Note: Judges evaluate AFTER submission window opens (or closes into evaluating).
  // Enforce evaluationEndAt when configured rather than blocking once student submission deadline passes.
  if (round.evaluationEndAt && now > new Date(round.evaluationEndAt)) {
    throw fail("The evaluation window for this round has ended.", 400);
  }

  await assertUserCanEvaluateRoundAndTeam({
    hackathonId: round.hackathon,
    round,
    teamId,
    userOrId: { _id: judgeId, role: "judge" },
  });
};

// ---------------------------------------------
// validateAgainstRoundConfig - every criterionId/
// testCaseId submitted must actually belong to this
// round, and every score must be within [0, maxScore].
// This is what stops a malicious client from submitting
// an inflated score for a criterion that doesn't exist,
// or one exceeding its configured maximum.
// ---------------------------------------------
const validateAgainstRoundConfig = (
  round,
  criterionScores,
  testCaseResults,
  { requireMandatory = true } = {}
) => {
  const criteriaById = new Map((round.evaluationCriteria || []).map((c) => [c._id.toString(), c]));
  const testCasesById = new Map((round.testCases || []).map((t) => [t._id.toString(), t]));
  const seenCriterionIds = new Set();

  for (const cs of criterionScores || []) {
    const cid = String(cs.criterionId);
    if (seenCriterionIds.has(cid)) {
      throw fail(`Duplicate score submitted for criterion ${cid}.`, 400);
    }
    seenCriterionIds.add(cid);
    const criterion = criteriaById.get(cid);
    if (!criterion) throw fail(`Criterion ${cs.criterionId} does not belong to this round.`, 400);
    if (typeof cs.score !== "number" || !Number.isFinite(cs.score)) {
      throw fail(`Score for "${criterion.name}" must be a finite number.`, 400);
    }
    if (cs.score < 0 || cs.score > criterion.maxScore) {
      throw fail(`Score for "${criterion.name}" must be between 0 and ${criterion.maxScore}.`, 400);
    }
  }

  // Every mandatory criterion must be scored - an
  // incomplete submission can't be marked "submitted".
  if (requireMandatory) {
    const scoredIds = new Set((criterionScores || []).map((cs) => String(cs.criterionId)));
    const missingMandatory = (round.evaluationCriteria || []).filter(
      (c) => c.mandatory && !scoredIds.has(c._id.toString())
    );
    if (missingMandatory.length > 0) {
      throw fail(`Missing required score(s) for: ${missingMandatory.map((c) => c.name).join(", ")}`, 400);
    }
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

  // Enforce round-role, Round 1 mentor lockout, COI, and team assignment EVEN ON DRAFTS!
  await assertUserCanEvaluateRoundAndTeam({
    hackathonId,
    round,
    teamId,
    userOrId: { _id: judgeId, role: "judge" },
  });

  // Prevent editing after final submission unless reopened by admin/organizer
  const existingScore = await EvaluationScore.findOne({ reviewRound: roundId, team: teamId, judge: judgeId }).lean();
  if (existingScore && existingScore.status === "submitted") {
    throw fail("Evaluation already finalized and locked. You cannot overwrite a finalized evaluation.", 403);
  }

  validateAgainstRoundConfig(round, criterionScores, testCaseResults, {
    requireMandatory: status === "submitted",
  });
  if (status === "submitted") {
    await assertJudgeCanScore(round, judgeId, teamId);
  }

  const computedTotalScore = (criterionScores || []).reduce((sum, c) => sum + (Number(c.score) || 0), 0);

  const update = {
    hackathon: hackathonId,
    reviewRound: roundId,
    team: teamId,
    judge: judgeId,
    criterionScores,
    testCaseResults,
    overallComment,
    totalScore: computedTotalScore,
    status,
    submittedAt: status === "submitted" ? new Date() : null,
  };

  const evaluation = await EvaluationScore.findOneAndUpdate(
    { reviewRound: roundId, team: teamId, judge: judgeId },
    update,
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  // Sync assignment status cleanly without touching any other evaluator's assignment
  await JudgeAssignment.findOneAndUpdate(
    { round: roundId, team: teamId, judge: judgeId },
    {
      $set: {
        assignmentStatus: status === "submitted" ? "completed" : "in_progress",
        completedAt: status === "submitted" ? new Date() : null,
      },
    }
  ).catch(() => {});

  if (status === "submitted") {
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId,
      actor: judgeId,
      action: "EVALUATION_SCORE_SUBMITTED",
      details: { teamId, totalScore: evaluation.totalScore },
    }).catch(() => {});
  }

  return evaluation;
};

// ---------------------------------------------
// getJudgeScore - a judge's own (possibly draft) score
// for one team, strictly isolated from other judges/jury members.
// ---------------------------------------------
const getJudgeScore = async (roundId, teamId, judgeId, hackathonId = null) => {
  const round = await ReviewRound.findById(roundId);
  if (!round || (hackathonId && round.hackathon.toString() !== hackathonId.toString())) {
    throw fail("Review round not found for this hackathon.", 404);
  }
  const team = await Team.findById(teamId);
  if (!team || team.hackathon.toString() !== round.hackathon.toString()) {
    throw fail("Team not found for this hackathon.", 404);
  }
  await assertUserCanEvaluateRoundAndTeam({
    hackathonId: round.hackathon,
    round,
    teamId,
    userOrId: { _id: judgeId, role: "judge" },
  });
  return EvaluationScore.findOne({ reviewRound: roundId, team: teamId, judge: judgeId });
};

// ---------------------------------------------
// getMyRoundScores - returns all drafts/submitted scores created ONLY by calling judge/jury.
// ---------------------------------------------
const getMyRoundScores = async (hackathonId, roundId, judgeId) => {
  const round = await ReviewRound.findById(roundId);
  if (!round || round.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Review round not found for this hackathon.", 404);
  }
  return EvaluationScore.find({ hackathon: hackathonId, reviewRound: roundId, judge: judgeId })
    .populate("team", "teamName teamNumber currentQualifiedRound")
    .lean();
};

// ---------------------------------------------
// getTeamAggregate - the multi-judge average + variance
// for one team in one round (spec Part L).
// ---------------------------------------------
const getTeamAggregate = async (roundId, teamId, options = {}) => {
  const round = await ReviewRound.findById(roundId);
  if (!round) throw fail("Review round not found", 404);
  if (options?.hackathonId && round.hackathon.toString() !== options.hackathonId.toString()) {
    throw fail("Review round not found for this hackathon", 404);
  }
  const team = await Team.findById(teamId);
  if (!team || team.hackathon.toString() !== round.hackathon.toString()) {
    throw fail("Team not found for this hackathon", 404);
  }

  if (options?.actorUser) {
    const actor = options.actorUser;
    const role = String(actor.role || "").toLowerCase();
    if (role !== "admin") {
      if (role === "organizer") {
        const hackathon = await Hackathon.findById(round.hackathon).select("organizer").lean();
        if (!hackathon || String(hackathon.organizer) !== String(actor._id)) {
          throw fail("Not authorized: you do not own this hackathon.", 403);
        }
      } else if (role === "judge") {
        await assertUserCanEvaluateRoundAndTeam({
          hackathonId: round.hackathon,
          round,
          teamId,
          userOrId: actor,
        });
      } else {
        throw fail("Not authorized to view evaluation aggregates.", 403);
      }
    }
  }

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
const getRoundAggregates = async (hackathonId, roundId, options = {}) => {
  const round = await ReviewRound.findById(roundId);
  if (!round || round.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Review round not found for this hackathon", 404);
  }

  if (options?.actorUser) {
    const actor = options.actorUser;
    const role = String(actor.role || "").toLowerCase();
    if (role !== "admin") {
      const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
      if (!hackathon || role !== "organizer" || String(hackathon.organizer) !== String(actor._id)) {
        throw fail("Not authorized: only the hackathon organizer can view round aggregates.", 403);
      }
    }
  }

  const roundNum = Number(round.roundNumber || 2);
  const teams = await Team.find({
    hackathon: hackathonId,
    status: { $nin: ["eliminated", "disqualified", "deleted"] },
    currentQualifiedRound: { $gte: roundNum },
  });
  const aggregates = await Promise.all(teams.map((t) => getTeamAggregate(roundId, t._id)));

  return teams
    .map((t, i) => ({
      team: { _id: t._id, teamName: t.teamName, teamNumber: t.teamNumber },
      ...aggregates[i],
    }))
    .sort((a, b) => (b.averageScore ?? -1) - (a.averageScore ?? -1));
};

module.exports = {
  submitScore,
  getJudgeScore,
  getMyRoundScores,
  getTeamAggregate,
  getRoundAggregates,
  assertJudgeCanScore,
};
