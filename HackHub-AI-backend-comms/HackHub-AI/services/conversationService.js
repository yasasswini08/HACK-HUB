// =============================================
//      HackHub AI — Conversation Service
// =============================================
// The real Communication Portal (previously just a
// "Coming Soon" placeholder on the student side, and
// entirely absent for organizer/judge). Uses the
// Conversation/Message models built in Phase 1.
//
// Supported threads, matching each role's actual
// permissions (config/permissions.js "communication:*"):
//   organizer_team    → Organizer <-> one Team's members
//   organizer_judge   → Organizer <-> one Judge
//   judge_team        → Judge <-> a Team in a hackathon
//                        they're assigned to
//   announcement      → Organizer -> all currently
//                        registered teams (read-only for
//                        teams; one thread per hackathon)
//
// Access control is enforced at TWO levels:
//   1. Who may INITIATE a given thread type (checked
//      here, based on role + hackathon relationship)
//   2. Who may READ/POST in an existing thread (always
//      "must be in conversation.participants" — checked
//      on every read/send, not just at creation time)
// =============================================

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const { notify } = require("./notificationService");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const isParticipant = (conversation, userId) =>
  conversation.participants.some((p) => p.toString() === userId.toString());

// ---------------------------------------------
// assertCanRead — the one gate every read/send path
// goes through. A user who isn't a listed participant
// can never see a conversation exists, regardless of
// role (spec: "Do not expose conversations to users who
// should not have access").
// ---------------------------------------------
const assertCanRead = async (conversationId, userId) => {
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw fail("Conversation not found", 404);
  if (!isParticipant(conversation, userId)) {
    throw fail("Not authorized. You are not a participant in this conversation.", 403);
  }
  return conversation;
};

// ---------------------------------------------
// getOrCreateOrganizerTeamThread — either the organizer
// or any member of the team can open/reuse this thread.
// ---------------------------------------------
const getOrCreateOrganizerTeamThread = async (hackathonId, actorId, teamId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const team = await Team.findById(teamId).populate("members", "_id");
  if (!team || team.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Team not found for this hackathon", 404);
  }

  const isOrganizer = hackathon.organizer.toString() === actorId.toString();
  const isTeamMember = team.members.some((m) => m._id.toString() === actorId.toString());
  if (!isOrganizer && !isTeamMember) {
    throw fail("Not authorized to open this conversation.", 403);
  }

  let conversation = await Conversation.findOne({ hackathon: hackathonId, team: teamId, type: "organizer_team" });
  if (!conversation) {
    conversation = await Conversation.create({
      hackathon: hackathonId,
      type: "organizer_team",
      team: teamId,
      participants: [hackathon.organizer, ...team.members.map((m) => m._id)],
      subject: `${team.teamName}`,
      createdBy: actorId,
    });
  }
  return conversation;
};

// ---------------------------------------------
// getOrCreateOrganizerJudgeThread
// ---------------------------------------------
const getOrCreateOrganizerJudgeThread = async (hackathonId, actorId, judgeId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOrganizer = hackathon.organizer.toString() === actorId.toString();
  const isTheJudge = judgeId.toString() === actorId.toString();
  if (!isOrganizer && !isTheJudge) {
    throw fail("Not authorized to open this conversation.", 403);
  }

  const targetJudgeId = isOrganizer ? judgeId : actorId;
  const isAssigned = hackathon.assignedJudges.some((j) => j.toString() === targetJudgeId.toString());
  if (!isAssigned) throw fail("This judge is not assigned to this hackathon.", 400);

  let conversation = await Conversation.findOne({
    hackathon: hackathonId,
    type: "organizer_judge",
    participants: { $all: [hackathon.organizer, targetJudgeId] },
  });
  if (!conversation) {
    conversation = await Conversation.create({
      hackathon: hackathonId,
      type: "organizer_judge",
      participants: [hackathon.organizer, targetJudgeId],
      createdBy: actorId,
    });
  }
  return conversation;
};

// ---------------------------------------------
// getOrCreateJudgeTeamThread — judge must be assigned to
// the hackathon; the organizer decides this is "where
// appropriate" simply by having assigned the judge at
// all (no finer-grained per-team judge permission exists
// in the current data model).
// ---------------------------------------------
const getOrCreateJudgeTeamThread = async (hackathonId, actorId, actorRole, judgeId, teamId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isAssignedJudge = hackathon.assignedJudges.some((j) => j.toString() === judgeId.toString());
  if (!isAssignedJudge) throw fail("This judge is not assigned to this hackathon.", 400);

  const team = await Team.findById(teamId).populate("members", "_id");
  if (!team || team.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Team not found for this hackathon", 404);
  }

  if (actorRole === "judge") {
    if (actorId.toString() !== judgeId.toString()) throw fail("Not authorized to open this conversation.", 403);
  } else if (actorRole === "student") {
    const isTeamMember = team.members.some((m) => m._id.toString() === actorId.toString());
    if (!isTeamMember) throw fail("Not authorized to open this conversation.", 403);
  } else {
    throw fail("Not authorized to open this conversation.", 403);
  }

  let conversation = await Conversation.findOne({ hackathon: hackathonId, team: teamId, type: "judge_team", participants: judgeId });
  if (!conversation) {
    conversation = await Conversation.create({
      hackathon: hackathonId,
      type: "judge_team",
      team: teamId,
      participants: [judgeId, ...team.members.map((m) => m._id)],
      subject: `${team.teamName}`,
      createdBy: actorId,
    });
  }
  return conversation;
};

// ---------------------------------------------
// getOrCreateAnnouncementThread — one per hackathon.
// Any registered team member is a participant (read
// access); only the organizer may post (enforced in
// sendMessage).
// ---------------------------------------------
const getOrCreateAnnouncementThread = async (hackathonId) => {
  let conversation = await Conversation.findOne({ hackathon: hackathonId, type: "announcement" });
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const teams = await Team.find({ hackathon: hackathonId }).select("members");
  const allMemberIds = [...new Set(teams.flatMap((t) => t.members.map((m) => m.toString())))];
  const participants = [hackathon.organizer.toString(), ...allMemberIds];

  if (!conversation) {
    conversation = await Conversation.create({
      hackathon: hackathonId,
      type: "announcement",
      participants,
      subject: "Announcements",
      createdBy: hackathon.organizer,
    });
  } else {
    // Keep participants in sync as new teams register —
    // additive only, never removes someone who already
    // has message history in this thread.
    const missing = participants.filter((p) => !conversation.participants.some((cp) => cp.toString() === p));
    if (missing.length > 0) {
      conversation.participants.push(...missing);
      await conversation.save();
    }
  }
  return conversation;
};

// ---------------------------------------------
// listConversations — every thread this user belongs
// to, with an unread count computed per-thread.
// ---------------------------------------------
const listConversations = async (userId) => {
  const conversations = await Conversation.find({ participants: userId })
    .populate("team", "teamName teamNumber")
    .populate("participants", "name email role")
    .sort({ lastMessageAt: -1 });

  const withUnread = await Promise.all(
    conversations.map(async (c) => {
      const unreadCount = await Message.countDocuments({
        conversation: c._id,
        sender: { $ne: userId },
        readBy: { $ne: userId },
      });
      return { ...c.toObject(), unreadCount };
    })
  );

  return withUnread;
};

// ---------------------------------------------
// getMessages — also marks every unread message in this
// conversation as read by this user (standard "opening a
// thread reads it" behavior).
// ---------------------------------------------
const getMessages = async (conversationId, userId) => {
  await assertCanRead(conversationId, userId);

  const messages = await Message.find({ conversation: conversationId })
    .populate("sender", "name email role")
    .sort({ createdAt: 1 });

  await Message.updateMany(
    { conversation: conversationId, sender: { $ne: userId }, readBy: { $ne: userId } },
    { $addToSet: { readBy: userId } }
  );

  return messages;
};

// ---------------------------------------------
// sendMessage
// ---------------------------------------------
const sendMessage = async (conversationId, userId, body) => {
  if (!body || !body.trim()) throw fail("Message body is required", 400);

  const conversation = await assertCanRead(conversationId, userId);

  // Announcement threads are organizer-broadcast only —
  // team members can read but not reply in-thread.
  if (conversation.type === "announcement") {
    const hackathon = await Hackathon.findById(conversation.hackathon);
    if (hackathon.organizer.toString() !== userId.toString()) {
      throw fail("Only the organizer can post announcements in this thread.", 403);
    }
  }

  const message = await Message.create({
    conversation: conversationId,
    sender: userId,
    body: body.trim(),
    readBy: [userId],
  });

  conversation.lastMessageAt = new Date();
  conversation.lastMessagePreview = body.trim().slice(0, 140);
  await conversation.save();

  // Notify every other participant.
  const recipients = conversation.participants.filter((p) => p.toString() !== userId.toString());
  await Promise.all(
    recipients.map((r) =>
      notify({
        recipient: r,
        hackathon: conversation.hackathon,
        type: "message_received",
        title: "New message",
        body: body.trim().slice(0, 140),
      })
    )
  );

  return Message.findById(message._id).populate("sender", "name email role");
};

module.exports = {
  getOrCreateOrganizerTeamThread,
  getOrCreateOrganizerJudgeThread,
  getOrCreateJudgeTeamThread,
  getOrCreateAnnouncementThread,
  listConversations,
  getMessages,
  sendMessage,
  assertCanRead,
};
