// =============================================
//      HackHub AI — Evaluation Center Controller
// =============================================

const evaluationCenterService = require("../services/evaluationCenterService");

const getRubricTemplates = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      ...evaluationCenterService.getDomainRubricTemplates(),
    });
  } catch (err) {
    next(err);
  }
};

const configureRound1Rubric = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await evaluationCenterService.configureRound1Rubric(
      hackathonId,
      roundId,
      req.user,
      req.body
    );
    res.status(200).json({
      success: true,
      message: "Round 1 rubric & evaluation configuration saved.",
      round,
    });
  } catch (err) {
    next(err);
  }
};

const getEvaluationOverview = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber, status, domain, onlyExceptions, search } = req.query;
    const data = await evaluationCenterService.getEvaluationCenterOverview(
      hackathonId,
      roundId || null,
      req.user,
      { roundNumber, status, domain, onlyExceptions, search }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const retryTeamEvaluation = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const roundId = req.body.roundId || req.query.roundId || null;
    const roundNumber = req.body.roundNumber || req.query.roundNumber || null;
    const result = await evaluationCenterService.retryTeamExtractionAndEvaluation(
      hackathonId,
      roundId,
      teamId,
      req.user,
      { roundNumber }
    );
    res.status(200).json({
      success: true,
      message: "Team evaluation retried successfully.",
      ...result,
    });
  } catch (err) {
    next(err);
  }
};

const listExceptions = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, status, exceptionType } = req.query;
    const exceptions = await evaluationCenterService.listExceptions(
      hackathonId,
      roundId || null,
      req.user,
      { status, exceptionType }
    );
    res.status(200).json({ success: true, exceptions });
  } catch (err) {
    next(err);
  }
};

const reviewException = async (req, res, next) => {
  try {
    const { exceptionId } = req.params;
    const exc = await evaluationCenterService.reviewException(exceptionId, req.user, req.body);
    res.status(200).json({
      success: true,
      message: `Exception updated (${exc.status}).`,
      exception: exc,
    });
  } catch (err) {
    next(err);
  }
};

const listDatasetSamples = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const samples = await evaluationCenterService.listDatasetSamples(hackathonId, req.user, req.query);
    res.status(200).json({ success: true, samples });
  } catch (err) {
    next(err);
  }
};

const createDatasetSample = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const sample = await evaluationCenterService.createDatasetSample(hackathonId, req.user, req.body);
    res.status(201).json({ success: true, sample });
  } catch (err) {
    next(err);
  }
};

const seedSyntheticSamples = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const created = await evaluationCenterService.seedValidatedSyntheticSamples(hackathonId, req.user);
    res.status(201).json({
      success: true,
      message: `Seeded ${created.length} labelled synthetic sample(s) awaiting organizer approval.`,
      samples: created,
    });
  } catch (err) {
    next(err);
  }
};

const reviewDatasetSample = async (req, res, next) => {
  try {
    const { sampleId } = req.params;
    const sample = await evaluationCenterService.reviewDatasetSample(sampleId, req.user, req.body);
    res.status(200).json({
      success: true,
      message: `Dataset sample marked ${sample.approvalStatus}.`,
      sample,
    });
  } catch (err) {
    next(err);
  }
};

const listModelVersions = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const models = await evaluationCenterService.listModelVersions(hackathonId, req.user);
    res.status(200).json({ success: true, models });
  } catch (err) {
    next(err);
  }
};

const createModelVersion = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const model = await evaluationCenterService.createModelVersion(hackathonId, req.user, req.body);
    res.status(201).json({ success: true, model });
  } catch (err) {
    next(err);
  }
};

const runBlindBenchmark = async (req, res, next) => {
  try {
    const { hackathonId, modelVersionId } = req.params;
    const run = await evaluationCenterService.runBlindBenchmarkForModel(
      modelVersionId,
      hackathonId,
      req.user,
      req.body
    );
    res.status(200).json({
      success: true,
      message: run.passedThresholds
        ? "Blind benchmark passed all release acceptance thresholds."
        : "Blind benchmark completed with threshold failures.",
      benchmarkRun: run,
    });
  } catch (err) {
    next(err);
  }
};

const deployModelVersion = async (req, res, next) => {
  try {
    const { hackathonId, modelVersionId } = req.params;
    const model = await evaluationCenterService.deployModelVersion(modelVersionId, hackathonId, req.user);
    res.status(200).json({
      success: true,
      message: `Model version ${model.modelVersion} deployed.`,
      model,
    });
  } catch (err) {
    next(err);
  }
};

const rollbackModelVersion = async (req, res, next) => {
  try {
    const { hackathonId, modelVersionId } = req.params;
    const out = await evaluationCenterService.rollbackModelVersion(modelVersionId, hackathonId, req.user);
    res.status(200).json({
      success: true,
      message: `Rolled back to ${out.restoredModel.modelVersion}.`,
      ...out,
    });
  } catch (err) {
    next(err);
  }
};

const getEvaluationReadiness = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber } = req.query;
    const data = await evaluationCenterService.getEvaluationReadiness(
      hackathonId,
      roundId || null,
      req.user,
      { roundNumber }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const startAIEvaluationBatch = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber, allowEarlyEvaluation, forceRegenerate, idempotencyKey } = req.body || {};
    const batch = await evaluationCenterService.startAIEvaluationBatch(
      hackathonId,
      roundId || null,
      req.user,
      { roundNumber, allowEarlyEvaluation, forceRegenerate, idempotencyKey }
    );
    res.status(202).json({
      success: true,
      message: `AI evaluation batch started for ${batch.eligibleTeamCount} team submission(s).`,
      batch,
    });
  } catch (err) {
    next(err);
  }
};

const getLatestEvaluationBatch = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber } = req.query;
    const data = await evaluationCenterService.getLatestEvaluationBatch(
      hackathonId,
      roundId || null,
      req.user,
      { roundNumber }
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const getTeamExecutionLogs = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { roundNumber } = req.query;
    const data = await evaluationCenterService.getTeamExecutionLogsForOrganizer(
      hackathonId,
      teamId,
      roundNumber,
      req.user
    );
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getRubricTemplates,
  configureRound1Rubric,
  getEvaluationOverview,
  getEvaluationReadiness,
  startAIEvaluationBatch,
  getLatestEvaluationBatch,
  getTeamExecutionLogs,
  retryTeamEvaluation,
  listExceptions,
  reviewException,
  listDatasetSamples,
  createDatasetSample,
  seedSyntheticSamples,
  reviewDatasetSample,
  listModelVersions,
  createModelVersion,
  runBlindBenchmark,
  deployModelVersion,
  rollbackModelVersion,
};
