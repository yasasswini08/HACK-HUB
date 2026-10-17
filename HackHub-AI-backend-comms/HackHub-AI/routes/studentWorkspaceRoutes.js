// =============================================
//   HackHub AI — Student Workspace Routes
// =============================================
// Mounted in server.js under: /api/student-workspace
// =============================================

const express = require("express");
const router = express.Router();
const {
  getWorkspace,
  askAssistant,
  addResource,
} = require("../controllers/studentWorkspaceController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// Student Workspace
router.get("/:hackathonId", protect, authorize("student"), getWorkspace);
router.get("/:hackathonId/workspace", protect, authorize("student"), getWorkspace);
router.post("/:hackathonId/assistant", protect, authorize("student"), askAssistant);

// Organizer can manage resources
router.post("/:hackathonId/resources", protect, authorize("organizer", "admin"), addResource);

module.exports = router;
