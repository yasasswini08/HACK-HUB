// =============================================
//  HackHub AI — GitHub Change Request Routes
// =============================================

const express = require("express");
const router = express.Router();

const {
  createChangeRequest,
  getMyChangeRequests,
  cancelMyChangeRequest,
  getOrganizerChangeRequests,
  reviewChangeRequest,
} = require("../controllers/githubChangeRequestController");

const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// Student Routes
router.post("/", protect, authorize("student"), createChangeRequest);
router.get("/my", protect, authorize("student"), getMyChangeRequests);
router.delete("/:id/cancel", protect, authorize("student"), cancelMyChangeRequest);

// Organizer / Admin Routes
router.get("/organizer", protect, authorize("organizer", "admin"), getOrganizerChangeRequests);
router.patch("/:id/review", protect, authorize("organizer", "admin"), reviewChangeRequest);

module.exports = router;
