const express = require("express");
const router = express.Router();
const { advanceTeams, getAdvancementStatus } = require("../controllers/advancementController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

router.post("/:hackathonId/advance", protect, authorize("organizer"), advanceTeams);
router.get("/:hackathonId/status", protect, authorize("organizer", "judge"), getAdvancementStatus);

module.exports = router;
