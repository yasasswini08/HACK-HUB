// =============================================
//      HackHub AI — Mentorship Controller
// =============================================

const mentorshipService = require("../services/mentorshipService");

const getOrganizerOverview = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId } = req.query;
    const data = await mentorshipService.getOrganizerMentorshipOverview(hackathonId, req.user, roundId || null);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const smartAllocate = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const result = await mentorshipService.smartAllocateMentors(hackathonId, req.user, req.body || {});
    res.status(200).json({
      success: true,
      message: result.previewOnly
        ? `Preview generated for ${result.proposals.length} team(s).`
        : `Assigned ${result.assignedCount} team(s) to mentors.`,
      ...result,
    });
  } catch (err) {
    next(err);
  }
};

const assignMentor = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const assignment = await mentorshipService.assignMentorToTeam(hackathonId, req.user, req.body);
    res.status(200).json({
      success: true,
      message: "Mentor assigned to team successfully.",
      assignment,
    });
  } catch (err) {
    next(err);
  }
};

const updateMentorSettings = async (req, res, next) => {
  try {
    const { hackathonId, mentorId } = req.params;
    const result = await mentorshipService.updateMentorSettings(hackathonId, mentorId, req.user, req.body);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

const removeMentorAssignment = async (req, res, next) => {
  try {
    const { hackathonId, assignmentId } = req.params;
    await mentorshipService.removeMentorAssignment(hackathonId, assignmentId, req.user);
    res.status(200).json({ success: true, message: "Mentor assignment removed." });
  } catch (err) {
    next(err);
  }
};

const getMentorWorkspace = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId } = req.query;
    const data = await mentorshipService.getMentorWorkspace(hackathonId, req.user, roundId || null);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const createSession = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const session = await mentorshipService.createMentorshipSession(hackathonId, req.user, req.body);
    res.status(201).json({ success: true, session });
  } catch (err) {
    next(err);
  }
};

const updateSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const session = await mentorshipService.updateMentorshipSession(sessionId, req.user, req.body);
    res.status(200).json({ success: true, session });
  } catch (err) {
    next(err);
  }
};

const replyToQuery = async (req, res, next) => {
  try {
    const { queryId } = req.params;
    const query = await mentorshipService.replyToMentorQuery(queryId, req.user, req.body);
    res.status(200).json({ success: true, query });
  } catch (err) {
    next(err);
  }
};

const recordFeedback = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const feedback = await mentorshipService.recordMentorFeedback(hackathonId, teamId, req.user, req.body);
    res.status(201).json({ success: true, feedback });
  } catch (err) {
    next(err);
  }
};

const getStudentDashboard = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const data = await mentorshipService.getStudentMentorshipDashboard(hackathonId, req.user);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
};

const submitQuery = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const query = await mentorshipService.submitMentorQuery(hackathonId, req.user, req.body);
    res.status(201).json({ success: true, query });
  } catch (err) {
    next(err);
  }
};

const updateFollowUpAction = async (req, res, next) => {
  try {
    const { feedbackId, actionId } = req.params;
    const feedback = await mentorshipService.updateFollowUpActionProgress(
      feedbackId,
      actionId,
      req.user,
      req.body
    );
    res.status(200).json({ success: true, feedback });
  } catch (err) {
    next(err);
  }
};

module.exports = {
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
};
