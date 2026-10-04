const express = require("express");
const router = express.Router();
const {
  screenSubmission,
  screenAllSubmissions,
  getReport,
  getAllReports,
  updateDecision,
  runPreCheck,
  getPreCheckHistory,
  getMyTeamReport,
} = require("../controllers/originalityController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// Student Pre-Check and My Team Report
router.post("/:hackathonId/precheck", protect, authorize("student"), runPreCheck);
router.get("/:hackathonId/precheck/history", protect, authorize("student"), getPreCheckHistory);
router.get("/:hackathonId/my-team", protect, authorize("student"), getMyTeamReport);

// Organizer / Judge routes
router.post("/:hackathonId/screen/:teamId", protect, authorize("organizer"), screenSubmission);
router.post("/:hackathonId/screen-all", protect, authorize("organizer"), screenAllSubmissions);
router.get("/:hackathonId/:teamId", protect, authorize("organizer", "judge"), getReport);
router.get("/:hackathonId", protect, authorize("organizer", "judge"), getAllReports);
router.patch("/:hackathonId/:teamId/decision", protect, authorize("organizer"), updateDecision);

module.exports = router;

