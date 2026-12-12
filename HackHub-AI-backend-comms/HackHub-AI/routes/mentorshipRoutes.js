// =============================================
//      HackHub AI — Mentorship Routes
// =============================================

const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const {
  getOrganizerOverview,
  assignMentor,
  smartAllocate,
  updateMentorSettings,
  removeMentorAssignment,
  getMentorWorkspace,
  createSession,
  updateSession,
  replyToQuery,
  recordFeedback,
  getStudentDashboard,
  submitQuery,
  updateFollowUpAction,
} = require("../controllers/mentorshipController");

// Organizer routes
router.get("/:hackathonId/organizer/overview", protect, authorize("organizer", "admin"), getOrganizerOverview);
router.post("/:hackathonId/organizer/assign", protect, authorize("organizer", "admin"), assignMentor);
router.post("/:hackathonId/organizer/smart-allocate", protect, authorize("organizer", "admin"), smartAllocate);
router.patch("/:hackathonId/organizer/mentors/:mentorId", protect, authorize("organizer", "admin"), updateMentorSettings);
router.delete("/:hackathonId/organizer/assignments/:assignmentId", protect, authorize("organizer", "admin"), removeMentorAssignment);

// Mentor (assigned Judge) routes
router.get("/:hackathonId/mentor/workspace", protect, authorize("judge", "organizer", "admin"), getMentorWorkspace);
router.post("/:hackathonId/sessions", protect, authorize("judge", "organizer", "admin"), createSession);
router.patch("/sessions/:sessionId", protect, authorize("judge", "organizer", "admin"), updateSession);
router.post("/queries/:queryId/reply", protect, authorize("judge", "organizer", "admin"), replyToQuery);
router.post("/:hackathonId/teams/:teamId/feedback", protect, authorize("judge", "organizer", "admin"), recordFeedback);

// Student / Team routes
router.get("/:hackathonId/student/dashboard", protect, authorize("student"), getStudentDashboard);
router.post("/:hackathonId/student/queries", protect, authorize("student"), submitQuery);
router.patch("/feedback/:feedbackId/actions/:actionId", protect, authorize("student", "judge", "organizer", "admin"), updateFollowUpAction);

module.exports = router;
