// =============================================
//   HackHub AI — Judge Account Routes
// =============================================
const express = require("express");
const router = express.Router();
const { createJudge, listJudges, resendActivation } = require("../controllers/judgeAccountController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// POST /api/judge-accounts/:hackathonId — Create judge + assign
router.post("/:hackathonId", protect, authorize("organizer"), createJudge);

// GET /api/judge-accounts/:hackathonId — List judges for hackathon
router.get("/:hackathonId", protect, authorize("organizer"), listJudges);

// POST /api/judge-accounts/:hackathonId/:judgeId/resend — Resend activation
router.post("/:hackathonId/:judgeId/resend", protect, authorize("organizer"), resendActivation);

module.exports = router;
