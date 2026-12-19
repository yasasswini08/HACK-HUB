// =============================================
//      HackHub AI — Evaluation Score Controller
// =============================================
// THIN controller for multi-judge scoring
// (services/evaluationScoreService.js).
// =============================================

const evaluationScoreService = require("../services/evaluationScoreService");

// @desc  Judge submits/updates their score for a team
// @route PUT /api/evaluation-scores/:hackathonId/:roundId/:teamId
// @access Private — Judge only
const submitScore = async (req, res, next) => {
  try {
    const { hackathonId, roundId, teamId } = req.params;
    const evaluation = await evaluationScoreService.submitScore(hackathonId, roundId, teamId, req.user._id, req.body);
    res.status(200).json({ success: true, evaluation });
  } catch (error) {
    next(error);
  }
};

// @desc  Judge views their own (possibly draft) score for a team
// @route GET /api/evaluation-scores/:hackathonId/:roundId/:teamId/mine
// @access Private — Judge only
const getMyScore = async (req, res, next) => {
  try {
    const { hackathonId, roundId, teamId } = req.params;
    const evaluation = await evaluationScoreService.getJudgeScore(roundId, teamId, req.user._id, hackathonId);
    res.status(200).json({ success: true, evaluation });
  } catch (error) {
    next(error);
  }
};

const getMyRoundScores = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const evaluations = await evaluationScoreService.getMyRoundScores(hackathonId, roundId, req.user._id);
    res.status(200).json({ success: true, count: evaluations.length, evaluations });
  } catch (error) {
    next(error);
  }
};

// @desc  Organizer/judge views the multi-judge aggregate for one team
// @route GET /api/evaluation-scores/:hackathonId/:roundId/:teamId/aggregate
// @access Private — Organizer or assigned Judge
const getTeamAggregate = async (req, res, next) => {
  try {
    const { hackathonId, roundId, teamId } = req.params;
    const aggregate = await evaluationScoreService.getTeamAggregate(roundId, teamId, {
      hackathonId,
      actorUser: req.user,
    });
    res.status(200).json({ success: true, aggregate });
  } catch (error) {
    next(error);
  }
};

// @desc  Organizer views every team's aggregate for a round
// @route GET /api/evaluation-scores/:hackathonId/:roundId/aggregates
// @access Private — Organizer only
const getRoundAggregates = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const aggregates = await evaluationScoreService.getRoundAggregates(hackathonId, roundId, {
      actorUser: req.user,
    });
    res.status(200).json({ success: true, count: aggregates.length, aggregates });
  } catch (error) {
    next(error);
  }
};

module.exports = { submitScore, getMyScore, getMyRoundScores, getTeamAggregate, getRoundAggregates };
