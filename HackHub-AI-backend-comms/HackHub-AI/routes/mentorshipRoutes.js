// =============================================
//      HackHub AI — Mentorship Routes
// =============================================

const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const { parseMultipartUpload } = require("../middleware/uploadMiddleware");
const MAX_MENTOR_MULTIPART_BYTES = 16 * 1024 * 1024; // 15 MB mentor limit + 1 MB multipart framing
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
  uploadMentorAttachment,
  downloadMentorAttachment,
  getStudentDashboard,
  submitQuery,
  updateFollowUpAction,
} = require("../controllers/mentorshipController");

// Conditional multipart parser: permits JSON or multipart/form-data cleanly on feedback endpoint
function optionalMultipartFeedback(req, res, next) {
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    return parseMultipartUpload(MAX_MENTOR_MULTIPART_BYTES)(req, res, next);
  }
  return next();
}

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
router.post("/:hackathonId/teams/:teamId/feedback", protect, authorize("judge", "organizer", "admin"), optionalMultipartFeedback, recordFeedback);
router.post("/:hackathonId/teams/:teamId/feedback/upload", protect, authorize("judge", "organizer", "admin"), parseMultipartUpload(MAX_MENTOR_MULTIPART_BYTES), uploadMentorAttachment);
router.get("/attachments/:feedbackId/:attachmentId", protect, downloadMentorAttachment);

// Student / Team routes
router.get("/:hackathonId/student/dashboard", protect, authorize("student"), getStudentDashboard);
router.post("/:hackathonId/student/queries", protect, authorize("student"), submitQuery);
router.patch("/feedback/:feedbackId/actions/:actionId", protect, authorize("student", "judge", "organizer", "admin"), updateFollowUpAction);

module.exports = router;
