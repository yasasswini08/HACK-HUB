// =============================================
//      HackHub AI — Disqualification Routes
// =============================================
const express = require("express");
const router = express.Router();

const {
  flag,
  confirm,
  override,
  appeal,
  resolveAppeal,
  getTeamReport,
  listForHackathon,
} = require("../controllers/disqualificationController");
const { protect } = require("../middleware/authMiddleware");

router.get("/hackathon/:hackathonId", protect, listForHackathon);
router.get("/team/:teamId", protect, getTeamReport);
router.post("/", protect, flag);
router.post("/:id/confirm", protect, confirm);
router.post("/:id/override", protect, override);
router.post("/:id/appeal", protect, appeal);
router.post("/:id/resolve-appeal", protect, resolveAppeal);

module.exports = router;
