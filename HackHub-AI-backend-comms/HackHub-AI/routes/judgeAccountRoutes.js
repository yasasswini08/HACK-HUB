// =============================================
//   HackHub AI — Judge Account Routes
// =============================================
const express = require("express");
const router = express.Router();
const { createJudge, listJudges, resendActivation, testEmailDiagnostic, removeJudge } = require("../controllers/judgeAccountController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// POST /api/judge-accounts — Create judge + assign (body contains hackathonIds or hackathonId)
router.post("/", protect, authorize("organizer"), createJudge);

// POST /api/judge-accounts/:hackathonId — Create judge + assign (path param)
router.post("/:hackathonId", protect, authorize("organizer"), createJudge);

// GET /api/judge-accounts/:hackathonId — List judges for hackathon
router.get("/:hackathonId", protect, authorize("organizer"), listJudges);

// POST /api/judge-accounts/:hackathonId/:judgeId/resend — Resend activation
router.post("/:hackathonId/:judgeId/resend", protect, authorize("organizer"), resendActivation);

// DELETE /api/judge-accounts/:hackathonId/:judgeId — Remove judge from hackathon
router.delete("/:hackathonId/:judgeId", protect, authorize("organizer"), removeJudge);

// POST /api/judge-accounts/:hackathonId/test-email — Diagnostic email test (organizer/admin only)
router.post("/:hackathonId/test-email", protect, authorize("organizer", "admin"), testEmailDiagnostic);

module.exports = router;

