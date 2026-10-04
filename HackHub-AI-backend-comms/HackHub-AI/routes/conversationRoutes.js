// =============================================
//      HackHub AI — Conversation Routes
// =============================================
// Mounted in server.js under: /api/conversations
//
// Full URLs:
//   GET  /api/conversations
//   GET  /api/conversations/:conversationId/messages
//   POST /api/conversations/:conversationId/messages
//   POST /api/conversations/hackathons/:hackathonId/organizer-team/:teamId
//   POST /api/conversations/hackathons/:hackathonId/organizer-team/mine
//   POST /api/conversations/hackathons/:hackathonId/organizer-judge/:judgeId
//   POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/:teamId
//   POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/mine
//   POST /api/conversations/hackathons/:hackathonId/announcements
//
// All routes require authentication. Fine-grained access
// (who may open/read/post in a given thread) is enforced
// in services/conversationService.js, not here.
// =============================================

const express = require("express");
const router = express.Router();

const {
  list,
  getMessages,
  sendMessage,
  openOrganizerTeamThread,
  openOrganizerJudgeThread,
  openJudgeTeamThread,
  openMyJudgeTeamThread,
  openMyOrganizerTeamThread,
  openAnnouncementThread,
} = require("../controllers/conversationController");
const { protect } = require("../middleware/authMiddleware");

router.get("/", protect, list);
router.get("/:conversationId/messages", protect, getMessages);
router.post("/:conversationId/messages", protect, sendMessage);

router.post("/hackathons/:hackathonId/organizer-team/mine", protect, openMyOrganizerTeamThread);
router.post("/hackathons/:hackathonId/organizer-team/:teamId", protect, openOrganizerTeamThread);
router.post("/hackathons/:hackathonId/organizer-judge/:judgeId", protect, openOrganizerJudgeThread);
router.post("/hackathons/:hackathonId/judge-team/:judgeId/mine", protect, openMyJudgeTeamThread);
router.post("/hackathons/:hackathonId/judge-team/:judgeId/:teamId", protect, openJudgeTeamThread);
router.post("/hackathons/:hackathonId/announcements", protect, openAnnouncementThread);

module.exports = router;
