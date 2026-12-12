// =============================================
//      HackHub AI — Mentorship Service
// =============================================
// Manages Round 1 Judge-as-Mentor workflows:
//   - Organizer: assign/reassign mentors, capacity,
//     availability, monitor mentorship activity
//   - Mentor: assigned teams, 1-to-1 / group sessions,
//     Ask-a-Mentor inbox replies, structured guidance
//   - Team/Student: ask mentor, view sessions/feedback,
//     track follow-up progress
//
// INVARIANT: Mentor feedback is strictly non-scoring
// and NEVER modifies AIReport, Judge scores, or
// qualification eligibility/rankings.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const JudgeAssignment = require("../models/JudgeAssignment");
const MentorshipSession = require("../models/MentorshipSession");
const MentorQuery = require("../models/MentorQuery");
const MentorFeedback = require("../models/MentorFeedback");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");

const verifyOrganizerAccess = async (hackathonId, userOrId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }
  const uid = userOrId?._id ? userOrId._id.toString() : String(userOrId || "");
  const role = userOrId?.role;
  const isOwner = hackathon.organizer && hackathon.organizer.toString() === uid;
  if (!isOwner && role !== "admin") {
    const err = new Error("Only the hackathon organizer can manage mentor assignments.");
    err.statusCode = 403;
    throw err;
  }
  return hackathon;
};

const resolveRound1 = async (hackathonId, roundId = null) => {
  if (roundId) {
    const r = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (r) return r;
  }
  const r1 = await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 });
  if (r1) return r1;
  return await ReviewRound.findOne({ hackathon: hackathonId }).sort({ roundNumber: 1 });
};

const notifyUsers = async (recipientIds, payload) => {
  try {
    const unique = [...new Set(recipientIds.filter(Boolean).map((id) => String(id)))];
    if (unique.length === 0) return;
    await Notification.insertMany(
      unique.map((recipient) => ({
        recipient,
        hackathon: payload.hackathonId,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        actionUrl: payload.actionUrl || "",
      }))
    );
  } catch (err) {
    console.warn(`[mentorshipService] Notification note: ${err.message}`);
  }
};

const logAudit = async (hackathonId, roundId, actorId, action, details = {}) => {
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId || null,
      actor: actorId,
      action,
      details,
    });
  } catch (err) {
    console.warn(`[mentorshipService] AuditLog note (${action}): ${err.message}`);
  }
};

const getTeamMemberUserIds = (team) => {
  const ids = [];
  if (team?.leader) ids.push(team.leader._id || team.leader);
  for (const m of team?.members || []) {
    if (!m) continue;
    if (typeof m === "object" && m.user) ids.push(m.user._id || m.user);
    else if (typeof m === "object" && m._id) ids.push(m._id);
    else ids.push(m);
  }
  return [...new Set(ids.filter(Boolean).map(String))];
};

// =============================================
// ORGANIZER WORKFLOWS
// =============================================

const getOrganizerMentorshipOverview = async (hackathonId, user, roundId = null) => {
  const hackathon = await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRound1(hackathonId, roundId);

  const [teams, assignments, sessions, queries, feedbacks] = await Promise.all([
    Team.find({ hackathon: hackathonId, status: { $ne: "deleted" } })
      .select("teamName teamNumber members leader problemStatement")
      .populate("leader", "name email")
      .lean(),
    JudgeAssignment.find({ hackathon: hackathonId, ...(round ? { round: round._id } : {}) })
      .populate("judge", "name email")
      .populate("team", "teamName teamNumber")
      .lean(),
    MentorshipSession.find({ hackathon: hackathonId })
      .populate("mentor", "name email")
      .populate("teams", "teamName teamNumber")
      .sort({ scheduledAt: -1 })
      .lean(),
    MentorQuery.find({ hackathon: hackathonId })
      .populate("mentor", "name email")
      .populate("team", "teamName teamNumber")
      .sort({ createdAt: -1 })
      .lean(),
    MentorFeedback.find({ hackathon: hackathonId })
      .populate("mentor", "name email")
      .populate("team", "teamName teamNumber")
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  // Summarize mentors from Hackathon.assignedJudges + JudgeAssignments
  const mentorMap = new Map();
  const User = require("../models/User");
  const judgeDocs = await User.find({
    _id: { $in: hackathon.assignedJudges || [] },
  })
    .select("name email")
    .lean();

  for (const j of judgeDocs) {
    mentorMap.set(String(j._id), {
      mentorId: String(j._id),
      name: j.name,
      email: j.email,
      capacity: 5,
      availabilityStatus: "available",
      expertise: [],
      assignedTeamsCount: 0,
      assignedTeams: [],
      sessionsCount: 0,
      queriesOpen: 0,
      queriesAnswered: 0,
      feedbackCount: 0,
    });
  }

  for (const a of assignments) {
    if (!a.judge) continue;
    const mid = String(a.judge._id || a.judge);
    if (!mentorMap.has(mid)) {
      mentorMap.set(mid, {
        mentorId: mid,
        name: a.judge.name || "Mentor",
        email: a.judge.email || "",
        capacity: a.capacity || 5,
        availabilityStatus: a.availabilityStatus || "available",
        expertise: a.expertise || [],
        assignedTeamsCount: 0,
        assignedTeams: [],
        sessionsCount: 0,
        queriesOpen: 0,
        queriesAnswered: 0,
        feedbackCount: 0,
      });
    }
    const entry = mentorMap.get(mid);
    entry.capacity = a.capacity || entry.capacity;
    entry.availabilityStatus = a.availabilityStatus || entry.availabilityStatus;
    if (Array.isArray(a.expertise) && a.expertise.length > 0) entry.expertise = a.expertise;
    if (a.team) {
      entry.assignedTeamsCount += 1;
      entry.assignedTeams.push({
        assignmentId: String(a._id),
        teamId: String(a.team._id || a.team),
        teamName: a.team.teamName,
        teamNumber: a.team.teamNumber,
        roleMode: a.roleMode || "mentor",
      });
    }
  }

  for (const s of sessions) {
    const mid = String(s.mentor?._id || s.mentor);
    if (mentorMap.has(mid)) mentorMap.get(mid).sessionsCount += 1;
  }
  for (const q of queries) {
    const mid = String(q.mentor?._id || q.mentor);
    if (mentorMap.has(mid)) {
      if (q.status === "open") mentorMap.get(mid).queriesOpen += 1;
      else mentorMap.get(mid).queriesAnswered += 1;
    }
  }
  for (const f of feedbacks) {
    const mid = String(f.mentor?._id || f.mentor);
    if (mentorMap.has(mid)) mentorMap.get(mid).feedbackCount += 1;
  }

  return {
    round,
    mentors: Array.from(mentorMap.values()),
    teams,
    assignments,
    sessions,
    queries,
    feedbacks,
    summary: {
      totalMentors: mentorMap.size,
      totalAssignedTeams: assignments.length,
      totalSessions: sessions.length,
      openQueries: queries.filter((q) => q.status === "open").length,
      totalFeedbacks: feedbacks.length,
    },
  };
};

const assignMentorToTeam = async (hackathonId, user, payload) => {
  const hackathon = await verifyOrganizerAccess(hackathonId, user);
  const { teamId, mentorId, roundId, capacity, availabilityStatus, expertise, reassign } = payload;
  if (!teamId || !mentorId) {
    const err = new Error("teamId and mentorId are required.");
    err.statusCode = 400;
    throw err;
  }

  const round = await resolveRound1(hackathonId, roundId);
  if (!round) {
    const err = new Error("Round 1 not found for mentorship assignment.");
    err.statusCode = 404;
    throw err;
  }

  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // Enforce mentor capacity across this round
  const effectiveCapacity = Number(capacity || 5);
  const existingMentorAssignments = await JudgeAssignment.find({
    hackathon: hackathonId,
    round: round._id,
    judge: mentorId,
  });

  const alreadyAssignedThisTeam = existingMentorAssignments.some(
    (a) => String(a.team) === String(teamId)
  );
  if (!alreadyAssignedThisTeam && existingMentorAssignments.length >= effectiveCapacity) {
    const err = new Error(
      `Mentor has reached configured team capacity (${effectiveCapacity}). Increase capacity or pick another mentor.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (reassign) {
    await JudgeAssignment.deleteMany({
      hackathon: hackathonId,
      round: round._id,
      team: teamId,
      judge: { $ne: mentorId },
    });
  }

  const assignment = await JudgeAssignment.findOneAndUpdate(
    { round: round._id, judge: mentorId, team: teamId },
    {
      $set: {
        hackathon: hackathonId,
        round: round._id,
        judge: mentorId,
        team: teamId,
        assignedBy: user._id,
        roleMode: "mentor",
        capacity: effectiveCapacity,
        availabilityStatus: availabilityStatus || "available",
        expertise: Array.isArray(expertise) ? expertise : [],
      },
    },
    { upsert: true, new: true }
  )
    .populate("judge", "name email")
    .populate("team", "teamName teamNumber");

  // Ensure mentor is registered on Hackathon.assignedJudges
  const alreadyJudge = (hackathon.assignedJudges || []).some((j) => String(j) === String(mentorId));
  if (!alreadyJudge) {
    hackathon.assignedJudges.push(mentorId);
    await hackathon.save();
  }

  await logAudit(hackathonId, round._id, user._id, "MENTOR_ASSIGNED", {
    mentorId,
    teamId,
    teamName: team.teamName,
    roleMode: "mentor",
  });

  await notifyUsers([mentorId], {
    hackathonId,
    type: "judge_assigned",
    title: "Round 1 Mentorship Team Assigned",
    body: `You have been assigned as Round 1 Mentor for team "${team.teamName}".`,
    actionUrl: `/judge/hackathons/${hackathonId}`,
  });

  return assignment;
};

const updateMentorSettings = async (hackathonId, mentorId, user, payload) => {
  await verifyOrganizerAccess(hackathonId, user);
  const updateFields = {};
  if (payload.capacity !== undefined) updateFields.capacity = Math.max(1, Number(payload.capacity));
  if (payload.availabilityStatus) updateFields.availabilityStatus = payload.availabilityStatus;
  if (Array.isArray(payload.expertise)) updateFields.expertise = payload.expertise;

  const res = await JudgeAssignment.updateMany(
    { hackathon: hackathonId, judge: mentorId },
    { $set: updateFields }
  );

  return { modifiedCount: res.modifiedCount, updateFields };
};

const removeMentorAssignment = async (hackathonId, assignmentId, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const deleted = await JudgeAssignment.findOneAndDelete({
    _id: assignmentId,
    hackathon: hackathonId,
  });
  if (!deleted) {
    const err = new Error("Mentor assignment not found.");
    err.statusCode = 404;
    throw err;
  }
  return deleted;
};

// =============================================
// MENTOR WORKFLOWS (Assigned Judge in Round 1)
// =============================================

const verifyMentorForTeam = async (hackathonId, mentorUser, teamId) => {
  const uid = String(mentorUser?._id || mentorUser);
  if (mentorUser?.role === "admin") return true;
  const assignment = await JudgeAssignment.findOne({
    hackathon: hackathonId,
    judge: uid,
    team: teamId,
  });
  if (assignment) return assignment;

  // Fallback check: is organizer?
  const hack = await Hackathon.findById(hackathonId).select("organizer");
  if (hack && String(hack.organizer) === uid) return true;

  const err = new Error("Not authorized. You are not assigned as mentor for this team.");
  err.statusCode = 403;
  throw err;
};

const getMentorWorkspace = async (hackathonId, user, roundId = null) => {
  const uid = String(user._id);
  const round = await resolveRound1(hackathonId, roundId);

  const assignmentFilter = { hackathon: hackathonId };
  if (user.role !== "admin") {
    const hack = await Hackathon.findById(hackathonId).select("organizer");
    const isOrg = hack && String(hack.organizer) === uid;
    if (!isOrg) assignmentFilter.judge = uid;
  }
  if (round) assignmentFilter.round = round._id;

  const assignments = await JudgeAssignment.find(assignmentFilter)
    .populate({
      path: "team",
      select: "teamName teamNumber leader members problemStatement assignedProblem",
      populate: [
        { path: "leader", select: "name email" },
        { path: "members", select: "name email preferredDomain skills" },
      ],
    })
    .lean();

  const teamIds = assignments.map((a) => a.team?._id).filter(Boolean);

  // Security isolation: mentor sees ONLY their assigned teams' submissions (never confidential unreleased scores from other teams)
  const [submissions, sessions, queries, feedbacks] = await Promise.all([
    Submission.find({ hackathon: hackathonId, team: { $in: teamIds } }).lean(),
    MentorshipSession.find({
      hackathon: hackathonId,
      ...(user.role !== "admin" ? { mentor: uid } : {}),
    })
      .populate("teams", "teamName teamNumber")
      .sort({ scheduledAt: 1 })
      .lean(),
    MentorQuery.find({
      hackathon: hackathonId,
      ...(user.role !== "admin" ? { mentor: uid } : {}),
    })
      .populate("team", "teamName teamNumber")
      .populate("askedBy", "name email")
      .sort({ createdAt: -1 })
      .lean(),
    MentorFeedback.find({
      hackathon: hackathonId,
      ...(user.role !== "admin" ? { mentor: uid } : {}),
    })
      .populate("team", "teamName teamNumber")
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const subByTeam = new Map(submissions.map((s) => [String(s.team), s]));

  const assignedTeams = assignments
    .filter((a) => a.team)
    .map((a) => {
      const tid = String(a.team._id);
      const sub = subByTeam.get(tid) || null;
      const openQueries = queries.filter((q) => String(q.team?._id || q.team) === tid && q.status === "open").length;
      const teamFeedbacks = feedbacks.filter((f) => String(f.team?._id || f.team) === tid);
      return {
        assignmentId: String(a._id),
        roleMode: a.roleMode || "mentor",
        team: a.team,
        submission: sub
          ? {
              _id: String(sub._id),
              title: sub.title,
              description: sub.description,
              status: sub.status,
              submittedAt: sub.submittedAt,
              presentationFile: sub.presentationFile || null,
            }
          : null,
        aiReport: null,
        openQueries,
        feedbackCount: teamFeedbacks.length,
        latestFeedbackAt: teamFeedbacks[0]?.createdAt || null,
      };
    });

  return {
    round,
    assignedTeams,
    sessions,
    queries,
    feedbacks,
    nonScoringNotice:
      "Round 1 Mentorship Guidance Only: Mentor feedback, sessions, and Q&A are strictly isolated from AI scores and qualification cutoffs.",
  };
};

const createMentorshipSession = async (hackathonId, user, payload) => {
  const { teamIds = [], sessionType = "one_to_one", title, agenda, scheduledAt, durationMinutes, meetingLink, location, roundId } = payload;
  if (!title || !scheduledAt || !Array.isArray(teamIds) || teamIds.length === 0) {
    const err = new Error("title, scheduledAt, and at least one teamId are required.");
    err.statusCode = 400;
    throw err;
  }

  if (sessionType === "one_to_one" && teamIds.length > 1) {
    const err = new Error("One-to-one mentorship sessions can target only one team.");
    err.statusCode = 400;
    throw err;
  }

  for (const tid of teamIds) {
    await verifyMentorForTeam(hackathonId, user, tid);
  }

  const round = await resolveRound1(hackathonId, roundId);
  const sessionDoc = await MentorshipSession.create({
    hackathon: hackathonId,
    reviewRound: round?._id || null,
    mentor: user._id,
    sessionType,
    teams: teamIds,
    title: String(title).trim(),
    agenda: String(agenda || ""),
    scheduledAt: new Date(scheduledAt),
    durationMinutes: Number(durationMinutes || 30),
    meetingLink: String(meetingLink || ""),
    location: String(location || ""),
    status: "scheduled",
  });

  const teams = await Team.find({ _id: { $in: teamIds } }).lean();
  const recipientIds = teams.flatMap((t) => getTeamMemberUserIds(t));
  await notifyUsers(recipientIds, {
    hackathonId,
    type: "mentorship_session_scheduled",
    title: `Mentorship Session Scheduled: ${sessionDoc.title}`,
    body: `Your mentor scheduled a ${sessionType.replace(/_/g, "-")} session for ${new Date(scheduledAt).toLocaleString()}.`,
    actionUrl: `/student/hackathons/${hackathonId}/team`,
  });

  await logAudit(hackathonId, round?._id || null, user._id, "MENTORSHIP_SESSION_CREATED", {
    sessionId: sessionDoc._id,
    sessionType,
    teamCount: teamIds.length,
  });

  return await MentorshipSession.findById(sessionDoc._id).populate("teams", "teamName teamNumber");
};

const updateMentorshipSession = async (sessionId, user, payload) => {
  const doc = await MentorshipSession.findById(sessionId);
  if (!doc) {
    const err = new Error("Mentorship session not found.");
    err.statusCode = 404;
    throw err;
  }
  if (String(doc.mentor) !== String(user._id) && user.role !== "admin") {
    const hack = await Hackathon.findById(doc.hackathon).select("organizer");
    if (!hack || String(hack.organizer) !== String(user._id)) {
      const err = new Error("Not authorized to update this mentorship session.");
      err.statusCode = 403;
      throw err;
    }
  }
  if (payload.status) doc.status = payload.status;
  if (payload.summaryNotes !== undefined) doc.summaryNotes = String(payload.summaryNotes);
  if (payload.meetingLink !== undefined) doc.meetingLink = String(payload.meetingLink);
  await doc.save();
  return doc;
};

const replyToMentorQuery = async (queryId, user, { response, status = "answered" }) => {
  const queryDoc = await MentorQuery.findById(queryId).populate("team", "teamName leader members");
  if (!queryDoc) {
    const err = new Error("Mentor query not found.");
    err.statusCode = 404;
    throw err;
  }
  if (String(queryDoc.mentor) !== String(user._id) && user.role !== "admin") {
    const err = new Error("Only the assigned mentor can reply to this query.");
    err.statusCode = 403;
    throw err;
  }
  if (!response || !String(response).trim()) {
    const err = new Error("Response text cannot be empty.");
    err.statusCode = 400;
    throw err;
  }

  queryDoc.response = String(response).trim();
  queryDoc.respondedAt = new Date();
  queryDoc.status = ["answered", "resolved"].includes(status) ? status : "answered";
  await queryDoc.save();

  await notifyUsers(getTeamMemberUserIds(queryDoc.team), {
    hackathonId: queryDoc.hackathon,
    type: "mentor_query_replied",
    title: `Mentor Replied: ${queryDoc.subject}`,
    body: queryDoc.response.slice(0, 140),
    actionUrl: `/student/hackathons/${queryDoc.hackathon}/team`,
  });

  await logAudit(queryDoc.hackathon, null, user._id, "MENTOR_QUERY_ANSWERED", {
    queryId: queryDoc._id,
    teamId: queryDoc.team?._id,
  });

  return queryDoc;
};

const recordMentorFeedback = async (hackathonId, teamId, user, payload) => {
  await verifyMentorForTeam(hackathonId, user, teamId);
  const round = await resolveRound1(hackathonId, payload.roundId);
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found.");
    err.statusCode = 404;
    throw err;
  }

  const actions = Array.isArray(payload.followUpActions)
    ? payload.followUpActions.map((a) =>
        typeof a === "string"
          ? { actionText: a, addressed: false }
          : { actionText: String(a.actionText || "").trim(), addressed: Boolean(a.addressed) }
      ).filter((a) => a.actionText)
    : [];

  const fb = await MentorFeedback.create({
    hackathon: hackathonId,
    reviewRound: round?._id || null,
    team: teamId,
    mentor: user._id,
    strengthsObserved: Array.isArray(payload.strengthsObserved) ? payload.strengthsObserved.filter(Boolean) : [],
    technicalSuggestions: Array.isArray(payload.technicalSuggestions) ? payload.technicalSuggestions.filter(Boolean) : [],
    improvementRecommendations: Array.isArray(payload.improvementRecommendations) ? payload.improvementRecommendations.filter(Boolean) : [],
    architectureSuggestions: String(payload.architectureSuggestions || ""),
    technologyRecommendations: Array.isArray(payload.technologyRecommendations) ? payload.technologyRecommendations.filter(Boolean) : [],
    followUpActions: actions,
    overallGuidanceNote: String(payload.overallGuidanceNote || ""),
  });

  await notifyUsers(getTeamMemberUserIds(team), {
    hackathonId,
    type: "mentor_feedback_posted",
    title: "New Round 1 Mentor Guidance Available",
    body: `Your Round 1 mentor shared technical suggestions and ${actions.length} follow-up item(s). Note: mentorship guidance does not affect AI scores.`,
    actionUrl: `/student/hackathons/${hackathonId}/team`,
  });

  await logAudit(hackathonId, round?._id || null, user._id, "MENTOR_FEEDBACK_RECORDED", {
    feedbackId: fb._id,
    teamId,
    followUpCount: actions.length,
  });

  return await MentorFeedback.findById(fb._id).populate("mentor", "name email").populate("team", "teamName");
};

// =============================================
// STUDENT / TEAM WORKFLOWS
// =============================================

const verifyStudentTeam = async (hackathonId, userId) => {
  const team = await Team.findOne({
    hackathon: hackathonId,
    status: { $ne: "deleted" },
    $or: [{ leader: userId }, { members: userId }, { "members._id": userId }, { "members.user": userId }],
  });
  if (!team) {
    const err = new Error("You are not a member of any team in this hackathon.");
    err.statusCode = 403;
    throw err;
  }
  return team;
};

const getStudentMentorshipDashboard = async (hackathonId, user) => {
  const team = await verifyStudentTeam(hackathonId, user._id);
  const round = await resolveRound1(hackathonId, null);

  const [assignment, sessions, queries, feedbacks] = await Promise.all([
    JudgeAssignment.findOne({
      hackathon: hackathonId,
      team: team._id,
      ...(round ? { round: round._id } : {}),
    })
      .populate("judge", "name email")
      .lean(),
    MentorshipSession.find({ hackathon: hackathonId, teams: team._id })
      .populate("mentor", "name email")
      .sort({ scheduledAt: 1 })
      .lean(),
    MentorQuery.find({ hackathon: hackathonId, team: team._id })
      .populate("mentor", "name email")
      .populate("askedBy", "name")
      .sort({ createdAt: -1 })
      .lean(),
    MentorFeedback.find({ hackathon: hackathonId, team: team._id })
      .populate("mentor", "name email")
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  return {
    teamId: String(team._id),
    teamName: team.teamName,
    assignedMentor: assignment?.judge
      ? {
          mentorId: String(assignment.judge._id),
          name: assignment.judge.name,
          email: assignment.judge.email,
          availabilityStatus: assignment.availabilityStatus || "available",
          expertise: assignment.expertise || [],
        }
      : null,
    sessions,
    queries,
    feedbacks,
    nonScoringNotice:
      "Mentorship participation is guidance only and never changes your AI evaluation scores or Round 1 qualification eligibility.",
  };
};

const submitMentorQuery = async (hackathonId, user, payload) => {
  const team = await verifyStudentTeam(hackathonId, user._id);
  const round = await resolveRound1(hackathonId, null);

  const assignment = await JudgeAssignment.findOne({
    hackathon: hackathonId,
    team: team._id,
    ...(round ? { round: round._id } : {}),
  });
  if (!assignment) {
    const err = new Error("No Round 1 mentor is currently assigned to your team.");
    err.statusCode = 400;
    throw err;
  }

  if (!payload.subject || !payload.question) {
    const err = new Error("subject and question are required.");
    err.statusCode = 400;
    throw err;
  }

  const queryDoc = await MentorQuery.create({
    hackathon: hackathonId,
    team: team._id,
    mentor: assignment.judge,
    askedBy: user._id,
    subject: String(payload.subject).trim(),
    question: String(payload.question).trim(),
    attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
    status: "open",
  });

  await notifyUsers([assignment.judge], {
    hackathonId,
    type: "mentor_query_submitted",
    title: `Ask a Mentor Question from ${team.teamName}`,
    body: `${queryDoc.subject}: ${queryDoc.question.slice(0, 120)}`,
    actionUrl: `/judge/hackathons/${hackathonId}`,
  });

  return queryDoc;
};

const updateFollowUpActionProgress = async (feedbackId, actionId, user, { addressed, teamNote }) => {
  const fb = await MentorFeedback.findById(feedbackId);
  if (!fb) {
    const err = new Error("Mentor feedback record not found.");
    err.statusCode = 404;
    throw err;
  }

  const team = await Team.findById(fb.team);
  const uid = String(user._id);
  const memberIds = getTeamMemberUserIds(team).map(String);
  const isMentor = String(fb.mentor) === uid;
  if (!memberIds.includes(uid) && !isMentor && user.role !== "admin") {
    const err = new Error("Not authorized to update feedback progress.");
    err.statusCode = 403;
    throw err;
  }

  const actionItem = fb.followUpActions.id(actionId);
  if (!actionItem) {
    const err = new Error("Follow-up action item not found.");
    err.statusCode = 404;
    throw err;
  }

  if (typeof addressed === "boolean") actionItem.addressed = addressed;
  if (teamNote !== undefined) actionItem.teamNote = String(teamNote).trim();
  actionItem.updatedAt = new Date();
  await fb.save();

  return fb;
};

/**
 * Smart Random Mentor Allocation for Round 1 (preview or persist).
 * Balances active teams across available Round 1 mentors by capacity & domain fit
 * while preserving existing confirmed mentor assignments unless regenerate=true.
 */
const smartAllocateMentors = async (hackathonId, user, options = {}) => {
  const hackathon = await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRound1(hackathonId, options.roundId || null);
  if (!round) {
    const err = new Error("Round 1 not found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  const preview = Boolean(options.preview);
  const regenerate = Boolean(options.regenerate);

  const User = require("../models/User");
  const mentorIds = Array.isArray(options.mentorIds) && options.mentorIds.length > 0
    ? options.mentorIds.map((j) => String(j?._id || j))
    : (hackathon.assignedJudges || []).map((j) => String(j?._id || j));

  if (mentorIds.length === 0) {
    const err = new Error("No mentors/judges are added to this hackathon yet. Add mentors in Judges Management first.");
    err.statusCode = 400;
    throw err;
  }

  const [teams, mentorUsers, existingAssignments] = await Promise.all([
    Team.find({ hackathon: hackathonId, status: { $nin: ["deleted", "eliminated"] } })
      .populate("assignedProblem", "title domain")
      .select("teamName teamNumber assignedProblem problemStatement")
      .lean(),
    User.find({ _id: { $in: mentorIds } }).select("name email expertise").lean(),
    JudgeAssignment.find({ hackathon: hackathonId, round: round._id, roleMode: "mentor" }).lean(),
  ]);

  if (teams.length === 0) {
    const err = new Error("No active teams available for mentor allocation.");
    err.statusCode = 400;
    throw err;
  }

  const loadByMentor = new Map();
  const existingTeamIds = new Set();
  for (const m of mentorUsers) {
    loadByMentor.set(String(m._id), {
      mentorId: String(m._id),
      name: m.name,
      email: m.email,
      expertise: m.expertise || [],
      capacity: Number(options.defaultCapacity || 8),
      assignedCount: 0,
      availabilityStatus: "available",
    });
  }

  for (const a of existingAssignments) {
    const mid = String(a.judge);
    const meta = loadByMentor.get(mid);
    if (meta) {
      if (a.capacity) meta.capacity = a.capacity;
      if (a.availabilityStatus) meta.availabilityStatus = a.availabilityStatus;
      if (Array.isArray(a.expertise) && a.expertise.length > 0) meta.expertise = a.expertise;
      if (!regenerate) {
        meta.assignedCount += 1;
        existingTeamIds.add(String(a.team));
      }
    }
  }

  const availableMentors = Array.from(loadByMentor.values()).filter(
    (m) => m.availabilityStatus !== "unavailable"
  );
  if (availableMentors.length === 0) {
    const err = new Error("All selected mentors are marked unavailable.");
    err.statusCode = 400;
    throw err;
  }

  const targetTeams = regenerate
    ? teams
    : teams.filter((t) => !existingTeamIds.has(String(t._id)));

  // Shuffle deterministically or randomize within load buckets for Smart Random Allocation
  const shuffledTeams = [...targetTeams].sort(() => Math.random() - 0.5);
  const proposals = [];
  const skippedTeams = [];

  for (const team of shuffledTeams) {
    const teamDomain = String(team.assignedProblem?.domain || "").toLowerCase();
    const candidates = availableMentors
      .filter((m) => m.assignedCount < m.capacity)
      .sort((a, b) => {
        const aFit = teamDomain && (a.expertise || []).some((e) => teamDomain.includes(String(e).toLowerCase())) ? 0 : 1;
        const bFit = teamDomain && (b.expertise || []).some((e) => teamDomain.includes(String(e).toLowerCase())) ? 0 : 1;
        if (a.assignedCount !== b.assignedCount) return a.assignedCount - b.assignedCount;
        return aFit - bFit;
      });

    if (candidates.length === 0) {
      skippedTeams.push({ teamId: String(team._id), teamName: team.teamName, reason: "All mentors at capacity" });
      continue;
    }

    const picked = candidates[0];
    picked.assignedCount += 1;
    proposals.push({
      teamId: String(team._id),
      teamName: team.teamName,
      teamNumber: team.teamNumber,
      mentorId: picked.mentorId,
      mentorName: picked.name,
      mentorEmail: picked.email,
      roleMode: "mentor",
    });
  }

  if (preview) {
    return {
      previewOnly: true,
      roundId: String(round._id),
      preservedCount: regenerate ? 0 : existingTeamIds.size,
      proposals,
      skippedTeams,
      mentorDistribution: availableMentors,
    };
  }

  if (regenerate) {
    await JudgeAssignment.deleteMany({ hackathon: hackathonId, round: round._id, roleMode: "mentor" });
  }

  const created = [];
  for (const prop of proposals) {
    const doc = await assignMentorToTeam(hackathonId, user, {
      mentorId: prop.mentorId,
      teamId: prop.teamId,
      roundId: round._id,
    });
    created.push(doc);
  }

  await logAudit(hackathonId, round._id, user._id, "MENTOR_SMART_ALLOCATED", {
    assignedCount: created.length,
    preservedCount: regenerate ? 0 : existingTeamIds.size,
    regenerate,
  });

  return {
    previewOnly: false,
    roundId: String(round._id),
    preservedCount: regenerate ? 0 : existingTeamIds.size,
    assignedCount: created.length,
    proposals,
    skippedTeams,
  };
};

module.exports = {
  getOrganizerMentorshipOverview,
  assignMentorToTeam,
  smartAllocateMentors,
  updateMentorSettings,
  removeMentorAssignment,
  getMentorWorkspace,
  createMentorshipSession,
  updateMentorshipSession,
  replyToMentorQuery,
  recordMentorFeedback,
  getStudentMentorshipDashboard,
  submitMentorQuery,
  updateFollowUpActionProgress,
};
