// =============================================
//      HackHub AI — Evaluation Score Routes
// =============================================
// Mounted in server.js under: /api/evaluation-scores
//
// Full URLs:
//   PUT  /api/evaluation-scores/:hackathonId/:roundId/:teamId              Judge
//   GET  /api/evaluation-scores/:hackathonId/:roundId/:teamId/mine         Judge
//   GET  /api/evaluation-scores/:hackathonId/:roundId/:teamId/aggregate    Organizer/Judge
//   GET  /api/evaluation-scores/:hackathonId/:roundId/aggregates           Organizer
// =============================================

const express = require("express");
const router = express.Router();

const { submitScore, getMyScore, getMyRoundScores, getTeamAggregate, getRoundAggregates } = require("../controllers/evaluationScoreController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

router.put("/:hackathonId/:roundId/:teamId", protect, authorize("judge"), submitScore);
router.get("/:hackathonId/:roundId/mine", protect, authorize("judge"), getMyRoundScores);
router.get("/:hackathonId/:roundId/:teamId/mine", protect, authorize("judge"), getMyScore);
router.get("/:hackathonId/:roundId/:teamId/aggregate", protect, authorize("organizer", "judge", "admin"), getTeamAggregate);
router.get("/:hackathonId/:roundId/aggregates", protect, authorize("organizer", "admin"), getRoundAggregates);

module.exports = router;
