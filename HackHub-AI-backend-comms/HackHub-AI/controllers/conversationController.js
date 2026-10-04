// =============================================
//      HackHub AI — Conversation Controller
// =============================================
// THIN controller for services/conversationService.js.
// =============================================

const conversationService = require("../services/conversationService");
const Team = require("../models/Team");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// @desc  List every conversation the current user is a participant in
// @route GET /api/conversations
// @access Private - any authenticated role
const list = async (req, res, next) => {
  try {
    const conversations = await conversationService.listConversations(req.user._id);
    res.status(200).json({ success: true, count: conversations.length, conversations });
  } catch (error) {
    next(error);
  }
};

// @desc  Get (marking as read) all messages in a conversation
// @route GET /api/conversations/:conversationId/messages
// @access Private - must be a participant
const getMessages = async (req, res, next) => {
  try {
    const messages = await conversationService.getMessages(req.params.conversationId, req.user._id);
    res.status(200).json({ success: true, count: messages.length, messages });
  } catch (error) {
    next(error);
  }
};

// @desc  Send a message in an existing conversation
// @route POST /api/conversations/:conversationId/messages
// @access Private - must be a participant
const sendMessage = async (req, res, next) => {
  try {
    const message = await conversationService.sendMessage(req.params.conversationId, req.user._id, req.body.body);
    res.status(201).json({ success: true, message });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) the Organizer <-> Team thread
// @route POST /api/conversations/hackathons/:hackathonId/organizer-team/:teamId
// @access Private - Organizer (owner) or a member of that team
const openOrganizerTeamThread = async (req, res, next) => {
  try {
    const conversation = await conversationService.getOrCreateOrganizerTeamThread(
      req.params.hackathonId,
      req.user._id,
      req.params.teamId
    );
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) the Organizer <-> Judge thread
// @route POST /api/conversations/hackathons/:hackathonId/organizer-judge/:judgeId
// @access Private - Organizer (owner) or that Judge
const openOrganizerJudgeThread = async (req, res, next) => {
  try {
    const conversation = await conversationService.getOrCreateOrganizerJudgeThread(
      req.params.hackathonId,
      req.user._id,
      req.params.judgeId
    );
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) the Judge <-> Team thread
// @route POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/:teamId
// @access Private - that Judge, or a member of that team
const openJudgeTeamThread = async (req, res, next) => {
  try {
    const { hackathonId, judgeId, teamId } = req.params;
    const conversation = await conversationService.getOrCreateJudgeTeamThread(
      hackathonId,
      req.user._id,
      req.user.role,
      judgeId,
      teamId
    );
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) MY judge<->team thread as a student, resolving my own team automatically
// @route POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/mine
// @access Private - Student (must be on a team in this hackathon)
const openMyJudgeTeamThread = async (req, res, next) => {
  try {
    const { hackathonId, judgeId } = req.params;
    const team = await Team.findOne({ hackathon: hackathonId, members: req.user._id });
    if (!team) throw fail("You are not on a team for this hackathon.", 400);

    const conversation = await conversationService.getOrCreateJudgeTeamThread(
      hackathonId,
      req.user._id,
      req.user.role,
      judgeId,
      team._id
    );
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) MY organizer<->team thread as a student, resolving my own team automatically
// @route POST /api/conversations/hackathons/:hackathonId/organizer-team/mine
// @access Private - Student (must be on a team in this hackathon)
const openMyOrganizerTeamThread = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const team = await Team.findOne({ hackathon: hackathonId, members: req.user._id });
    if (!team) throw fail("You are not on a team for this hackathon.", 400);

    const conversation = await conversationService.getOrCreateOrganizerTeamThread(hackathonId, req.user._id, team._id);
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

// @desc  Open (or reuse) the hackathon-wide announcement thread
// @route POST /api/conversations/hackathons/:hackathonId/announcements
// @access Private - any participant (organizer creates/posts, teams read)
const openAnnouncementThread = async (req, res, next) => {
  try {
    const conversation = await conversationService.getOrCreateAnnouncementThread(req.params.hackathonId);
    res.status(200).json({ success: true, conversation });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  list,
  getMessages,
  sendMessage,
  openOrganizerTeamThread,
  openOrganizerJudgeThread,
  openJudgeTeamThread,
  openMyJudgeTeamThread,
  openMyOrganizerTeamThread,
  openAnnouncementThread,
};
