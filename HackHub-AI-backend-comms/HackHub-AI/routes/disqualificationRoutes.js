// =============================================
//      HackHub AI — Disqualification Routes
// =============================================
const express = require("express");
const router = express.Router();

const {
  flag,
  confirm,
  organizerDisqualify,
  override,
  appeal,
  resolveAppeal,
  getTeamReport,
  listForHackathon,
} = require("../controllers/disqualificationController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

router.get("/hackathon/:hackathonId", protect, authorize("organizer", "judge", "admin"), listForHackathon);
router.get("/team/:teamId", protect, getTeamReport);
router.post("/", protect, authorize("organizer", "judge", "admin"), flag);
router.post("/organizer-disqualify", protect, authorize("organizer", "admin"), organizerDisqualify);
router.post("/:id/confirm", protect, authorize("organizer", "admin"), confirm);
router.post("/:id/override", protect, authorize("organizer", "admin"), override);
router.post("/:id/appeal", protect, authorize("student", "admin"), appeal);
router.post("/:id/resolve-appeal", protect, authorize("organizer", "admin"), resolveAppeal);

module.exports = router;
