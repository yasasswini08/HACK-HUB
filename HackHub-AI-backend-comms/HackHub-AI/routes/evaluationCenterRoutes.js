// =============================================
//      HackHub AI — Evaluation Center Routes
// =============================================

const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const { evaluationRateLimit } = require("../middleware/rateLimitMiddleware");
const {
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
} = require("../controllers/evaluationCenterController");

router.get("/rubric-templates", protect, authorize("organizer", "judge", "admin"), getRubricTemplates);

router.put(
  "/:hackathonId/rounds/:roundId/rubric",
  protect,
  authorize("organizer", "admin"),
  configureRound1Rubric
);

router.get(
  "/:hackathonId/overview",
  protect,
  authorize("organizer", "admin"),
  getEvaluationOverview
);

router.get(
  "/:hackathonId/readiness",
  protect,
  authorize("organizer", "admin"),
  getEvaluationReadiness
);

router.post(
  "/:hackathonId/batches/start",
  protect,
  authorize("organizer", "admin"),
  evaluationRateLimit,
  startAIEvaluationBatch
);

router.get(
  "/:hackathonId/batches/latest",
  protect,
  authorize("organizer", "admin"),
  getLatestEvaluationBatch
);

router.post(
  "/:hackathonId/teams/:teamId/retry",
  protect,
  authorize("organizer", "admin"),
  evaluationRateLimit,
  retryTeamEvaluation
);

router.get(
  "/:hackathonId/teams/:teamId/execution-logs",
  protect,
  authorize("organizer", "admin"),
  getTeamExecutionLogs
);

router.get(
  "/:hackathonId/exceptions",
  protect,
  authorize("organizer", "admin"),
  listExceptions
);

router.patch(
  "/exceptions/:exceptionId",
  protect,
  authorize("organizer", "admin"),
  reviewException
);

router.get(
  "/:hackathonId/datasets",
  protect,
  authorize("organizer", "admin"),
  listDatasetSamples
);

router.post(
  "/:hackathonId/datasets",
  protect,
  authorize("organizer", "admin"),
  createDatasetSample
);

router.post(
  "/:hackathonId/datasets/seed-synthetic",
  protect,
  authorize("organizer", "admin"),
  seedSyntheticSamples
);

router.patch(
  "/datasets/:sampleId/review",
  protect,
  authorize("organizer", "admin"),
  reviewDatasetSample
);

router.get(
  "/:hackathonId/models",
  protect,
  authorize("organizer", "admin"),
  listModelVersions
);

router.post(
  "/:hackathonId/models",
  protect,
  authorize("organizer", "admin"),
  createModelVersion
);

router.post(
  "/:hackathonId/models/:modelVersionId/benchmark",
  protect,
  authorize("organizer", "admin"),
  runBlindBenchmark
);

router.post(
  "/:hackathonId/models/:modelVersionId/deploy",
  protect,
  authorize("organizer", "admin"),
  deployModelVersion
);

router.post(
  "/:hackathonId/models/:modelVersionId/rollback",
  protect,
  authorize("organizer", "admin"),
  rollbackModelVersion
);

module.exports = router;
