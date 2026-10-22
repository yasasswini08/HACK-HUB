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

router.get("/hackathon/:hackathonId", protect, listForHackathon);
router.get("/team/:teamId", protect, getTeamReport);
router.post("/", protect, flag);
router.post("/organizer-disqualify", protect, authorize("organizer"), organizerDisqualify);
router.post("/:id/confirm", protect, authorize("organizer"), confirm);
router.post("/:id/override", protect, authorize("organizer"), override);
router.post("/:id/appeal", protect, appeal);
router.post("/:id/resolve-appeal", protect, authorize("organizer"), resolveAppeal);

module.exports = router;
