// =============================================
//      HackHub AI — Qualification Routes
// =============================================

const express = require("express");
const router = express.Router();

const {
  configureRule,
  getRule,
  preview,
  generatePreview,
  updatePreviewSelections,
  finalize,
  correctResults,
} = require("../controllers/qualificationController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

router.get("/:hackathonId/:roundId/rule", protect, authorize("organizer", "admin"), getRule);
router.put("/:hackathonId/:roundId/rule", protect, authorize("organizer", "admin"), configureRule);
router.get("/:hackathonId/:roundId/preview", protect, authorize("organizer", "admin"), preview);
router.post("/:hackathonId/:roundId/preview", protect, authorize("organizer", "admin"), generatePreview);
router.patch("/:hackathonId/:roundId/preview/selections", protect, authorize("organizer", "admin"), updatePreviewSelections);
router.post("/:hackathonId/:roundId/finalize", protect, authorize("organizer", "admin"), finalize);
router.post("/:hackathonId/:roundId/publish", protect, authorize("organizer", "admin"), finalize);
router.post("/:hackathonId/:roundId/correct", protect, authorize("organizer", "admin"), correctResults);

module.exports = router;
