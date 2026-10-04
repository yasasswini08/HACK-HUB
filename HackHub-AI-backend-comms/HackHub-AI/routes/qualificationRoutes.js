// =============================================
//      HackHub AI — Qualification Routes
// =============================================
// Mounted in server.js under: /api/qualification
//
// Full URLs (all Organizer-only — see
// controllers/qualificationController.js header):
//   PUT  /api/qualification/:hackathonId/:roundId/rule
//   GET  /api/qualification/:hackathonId/:roundId/preview
//   POST /api/qualification/:hackathonId/:roundId/finalize
// =============================================

const express = require("express");
const router = express.Router();

const { configureRule, preview, finalize } = require("../controllers/qualificationController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

router.put("/:hackathonId/:roundId/rule", protect, authorize("organizer"), configureRule);
router.get("/:hackathonId/:roundId/preview", protect, authorize("organizer"), preview);
router.post("/:hackathonId/:roundId/finalize", protect, authorize("organizer"), finalize);

module.exports = router;
