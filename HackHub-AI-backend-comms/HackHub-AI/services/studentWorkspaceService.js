// =============================================
//   HackHub AI — Student Workspace Service
// =============================================
// Aggregates all hackathon data scoped to the
// authenticated student and their team.
//
// Strictly enforces student privacy and role authorization:
//   - Only registered students can access
//   - Only student's own team and submission are exposed
//   - Private judge remarks/scores are hidden before publish
// =============================================

const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const Submission = require("../models/Submission");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const OriginalityReport = require("../models/OriginalityReport");
const RoundResult = require("../models/RoundResult");
const AIReport = require("../models/AIReport");
const ReviewRound = require("../models/ReviewRound");
const ExecutionJob = require("../models/ExecutionJob");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const User = require("../models/User");
const resultsService = require("./resultsService");
const { evaluateSubmissionAvailability } = require("./submissionService");
const { reconcileRoundWindowState } = require("./reviewRoundService");
const {
  resolveActorPermission,
  computeRound1Readiness,
  computeAuthoritativeApprovalSummary,
} = require("./submissionAuthorizationService");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const { computeRegistrationStatus } = require("../utils/registrationTiming");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const { normalizeRoundDisplayTitle } = require("../config/hackathonTemplates");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// Format countdown duration helper
// ---------------------------------------------
const formatDuration = (targetDate, now = new Date()) => {
  if (!targetDate) return null;
  const diff = new Date(targetDate).getTime() - now.getTime();
  if (diff <= 0) return { passed: true, text: "Closed", days: 0, hours: 0, minutes: 0, seconds: 0, ms: 0 };

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((diff % (1000 * 60)) / 1000);

  let text = "";
  if (days > 0) {
    text = `${days}d ${hours}h`;
  } else if (hours > 0) {
    text = `${hours}h ${minutes}m`;
  } else {
    text = `${minutes}m ${seconds}s`;
  }

  return { passed: false, text, days, hours, minutes, seconds, ms: diff };
};

// ---------------------------------------------
// Format student workspace problem helper
// Ensures constraints, requirements, deliverables,
// and evaluationCriteria are safely structured.
// ---------------------------------------------
function formatStudentWorkspaceProblem(p) {
  if (!p) return null;

  // Normalize constraints into an array of strings
  let constraints = [];
  if (Array.isArray(p.constraints)) {
    constraints = p.constraints.filter(Boolean);
  } else if (typeof p.constraints === "string" && p.constraints.trim()) {
    constraints = p.constraints
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^[-*•]\s*/, ""))
      .filter(Boolean);
  }

  // Normalize requirements into an array of strings
  let requirements = [];
  if (Array.isArray(p.requirements) && p.requirements.length > 0) {
    requirements = p.requirements.filter(Boolean);
  } else if (Array.isArray(p.functionalRequirements) && p.functionalRequirements.length > 0) {
    requirements = p.functionalRequirements.filter(Boolean);
  } else if (Array.isArray(p.objectives) && p.objectives.length > 0) {
    requirements = p.objectives.filter(Boolean);
  } else if (typeof p.requirements === "string" && p.requirements.trim()) {
    requirements = p.requirements
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^[-*•]\s*/, ""))
      .filter(Boolean);
  }

  // Normalize deliverables into an array of strings
  let deliverables = [];
  if (Array.isArray(p.deliverables) && p.deliverables.length > 0) {
    deliverables = p.deliverables.filter(Boolean);
  } else if (Array.isArray(p.acceptanceCriteria) && p.acceptanceCriteria.length > 0) {
    deliverables = p.acceptanceCriteria.filter(Boolean);
  } else if (typeof p.deliverables === "string" && p.deliverables.trim()) {
    deliverables = p.deliverables
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^[-*•]\s*/, ""))
      .filter(Boolean);
  } else if (typeof p.expectedOutcome === "string" && p.expectedOutcome.trim()) {
    deliverables = p.expectedOutcome
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^[-*•]\s*/, ""))
      .filter(Boolean);
  }

  // Normalize evaluation criteria
  let evaluationCriteria = [];
  if (Array.isArray(p.evaluationCriteria)) {
    evaluationCriteria = p.evaluationCriteria.map((crit) => ({
      name: crit.name || crit.criterion || "Evaluation Criterion",
      weight: Number(crit.weight) || 0,
      description: crit.description || "",
    }));
  }

  return {
    _id: p._id ? p._id.toString() : (p.id || ""),
    id: p._id ? p._id.toString() : (p.id || ""),
    problemId: p.code || p.problemId || (p._id ? p._id.toString() : (p.id || "")),
    title: p.title || "Allocated Problem",
    organization: p.source || p.organization || "",
    domain: p.domain || "",
    description: p.description || "",
    requirements,
    constraints,
    deliverables,
    evaluationCriteria,
    resources: Array.isArray(p.resources) ? p.resources : [],
    faqs: Array.isArray(p.faqs) ? p.faqs : [],
    attachments: Array.isArray(p.attachments) ? p.attachments : [],
    isGeneral: Boolean(p.isGeneral),
  };
}

// ---------------------------------------------
// GET WORKSPACE DATA
// ---------------------------------------------
const getWorkspaceData = async (hackathonId, studentId, options = {}) => {
  const now = new Date();
  const requestedRoundNumber = options?.roundNumber ? Number(options.roundNumber) : null;

  // 1. Verify Hackathon exists
  const hackathon = await Hackathon.findById(hackathonId)
    .populate("organizer", "name email")
    .lean();

  if (!hackathon) {
    throw fail("Hackathon not found", 404);
  }

  // 2. Verify student registration
  const registration = await Registration.findOne({
    hackathon: hackathonId,
    student: studentId,
  }).lean();

  if (!registration || registration.status === "withdrawn") {
    throw fail("You are not registered for this hackathon. Please register first.", 403);
  }

  // 3. Parallel fetch core entities (resolve registration.team authoritatively first before $or fallback)
  const resolveStudentTeam = async () => {
    const populateTeam = (query) =>
      query
        .populate("members", "name email skills interests preferredDomain experienceLevel college bio")
        .populate("assignedProblem")
        .populate("leader", "name email skills college bio")
        .populate("invitations.recipient", "name email")
        .lean();

    if (registration?.team) {
      const regTeam = await populateTeam(
        Team.findOne({
          _id: registration.team,
          hackathon: hackathonId,
          status: { $ne: "deleted" },
        })
      );
      if (regTeam) return regTeam;
    }

    return await populateTeam(
      Team.findOne({
        hackathon: hackathonId,
        status: { $ne: "deleted" },
        $or: [
          { members: studentId },
          { "members._id": studentId },
          { "members.user": studentId },
          { createdBy: studentId },
          { leader: studentId },
        ],
      })
    );
  };

  const RoundResult = require("../models/RoundResult");
  let [team, reviewRounds, assignedJudgesUsers, announcementThread, publishedRoundResults] = await Promise.all([
    resolveStudentTeam(),

    ReviewRound.find({ hackathon: hackathonId })
      .sort({ roundNumber: 1 })
      .lean(),

    User.find({ _id: { $in: hackathon.assignedJudges || [] } })
      .select("name email role")
      .lean(),

    Conversation.findOne({ hackathon: hackathonId, type: "announcement" }).lean(),

    RoundResult.find({ hackathon: hackathonId, isLatest: true, status: "published" })
      .select("reviewRound version publishedAt statistics leaderboard")
      .lean()
      .catch(() => []),
  ]);

  // Auto-provision solo team for registered students when team size allows solo
  if (!team && registration && registration.status === "registered" && (!hackathon.minTeamSize || hackathon.minTeamSize <= 1)) {
    const studentUser = await User.findById(studentId);
    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    const autoInviteCode = await generateUniqueInviteCode(hackathonId);
    const autoTeam = await Team.create({
      hackathon: hackathonId,
      teamNumber: teamCount + 1,
      teamName: `${studentUser?.name || "Student"} (Solo)`,
      members: [studentId],
      formationMode: "manual",
      formedByAI: false,
      isSoloTeam: true,
      createdBy: studentId,
      leader: studentId,
      status: "active",
      currentQualifiedRound: 1,
      inviteCode: autoInviteCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });
    await Registration.findByIdAndUpdate(registration._id, { team: autoTeam._id });
    team = await Team.findById(autoTeam._id)
      .populate("members", "name email skills interests preferredDomain experienceLevel college bio")
      .populate("assignedProblem")
      .populate("leader", "name email skills college bio")
      .lean();
  }

  // Safe backward-compatible recovery for existing teams without codes
  if (team && (!team.inviteCode || !/^\d{6}$/.test(String(team.inviteCode).trim()))) {
    const isRosterEligible = !team.isFinalized && team.status !== "finalized" && (!team.members || team.members.length < (hackathon.maxTeamSize || 4));
    const newInviteCode = await generateUniqueInviteCode(hackathonId);
    const updatedTeam = await Team.findOneAndUpdate(
      {
        _id: team._id,
        $or: [
          { inviteCode: null },
          { inviteCode: { $exists: false } },
          { inviteCode: "" },
          { inviteCode: { $not: /^\d{6}$/ } },
        ],
      },
      {
        $set: {
          inviteCode: newInviteCode,
          inviteCodeStatus: isRosterEligible ? "active" : "revoked",
          inviteCodeCreatedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    if (updatedTeam?.inviteCode) {
      team.inviteCode = updatedTeam.inviteCode;
      team.inviteCodeStatus = updatedTeam.inviteCodeStatus;
      team.inviteCodeCreatedAt = updatedTeam.inviteCodeCreatedAt;
    } else {
      const refreshedTeam = await Team.findById(team._id).select("inviteCode inviteCodeStatus inviteCodeCreatedAt").lean();
      if (refreshedTeam?.inviteCode) {
        team.inviteCode = refreshedTeam.inviteCode;
        team.inviteCodeStatus = refreshedTeam.inviteCodeStatus;
        team.inviteCodeCreatedAt = refreshedTeam.inviteCodeCreatedAt;
      }
    }
  }

  // Resolve authoritative team leadership
  let isLeader = false;
  let resolvedLeaderUser = null;
  if (team) {
    const leaderId = Team.resolveLeaderId ? Team.resolveLeaderId(team) : (team.leader?._id || team.leader || team.createdBy || (team.members && team.members[0]));
    isLeader = Boolean(leaderId && leaderId.toString() === studentId.toString());

    if (team.leader && typeof team.leader === "object" && team.leader.name) {
      resolvedLeaderUser = team.leader;
    } else if (leaderId) {
      const memberMatch = (team.members || []).find((m) => {
        const uid = m?.user?._id || m?.user || m?._id || m;
        return String(uid || "") === leaderId.toString();
      });
      const resolvedMember = memberMatch?.user && typeof memberMatch.user === "object" ? memberMatch.user : memberMatch;
      if (resolvedMember && resolvedMember.name) {
        resolvedLeaderUser = resolvedMember;
      } else {
        resolvedLeaderUser = await User.findById(leaderId).select("name email skills college bio").lean();
      }
    }
  }

  // Self-healing: if no rounds exist yet, ensure canonical template rounds are generated
  if (!reviewRounds || reviewRounds.length === 0) {
    const { ensureHackathonRounds } = require("./reviewRoundService");
    const seeded = await ensureHackathonRounds(hackathonId, hackathon.organizer);
    reviewRounds = (seeded || []).map((r) => (r.toObject ? r.toObject() : r));
  }

  // 4. Team-dependent queries
  let submission = null;
  let preCheck = null;
  let originalityReport = null;
  let aiReport = null;
  let myResult = null;
  let announcements = [];
  let judgeConversations = [];
  let executionSummary = null;
  let submissionAuthorization = null;
  let latestApprovalRequest = null;

  const teamQueries = [];

  if (team) {
    teamQueries.push(
      Submission.findOne({ hackathon: hackathonId, team: team._id })
        .select(
          "-presentationFile.extraction.extractedText -presentationFile.extraction.slides -roundSubmissions.presentationFile.extraction.extractedText -roundSubmissions.presentationFile.extraction.slides"
        )
        .lean()
        .then(async (sub) => {
          submission = sub;
          const hasRound2Entry =
            sub &&
            (Number(sub.roundNumber || 1) >= 2 ||
              (Array.isArray(sub.roundSubmissions) &&
                sub.roundSubmissions.some((rs) => Number(rs.roundNumber) >= 2)));
          const canQueryExec =
            hasRound2Entry &&
            sub?._id &&
            typeof ExecutionJob?.findOne === "function" &&
            (mongoose.connection?.readyState === 1 ||
              ExecutionJob.findOne !== mongoose.Model.findOne);
          if (canQueryExec) {
            const ex = await ExecutionJob.findOne({ submission: sub._id })
              .sort({ createdAt: -1 })
              .select(
                "jobId roundNumber status progressStage progressPercent detectedRuntime.framework detectedRuntime.language buildResult.status testResult.status testResult.totalTests testResult.passedTests testResult.failedTests runtimeResult.status failureReason errorCode evidence.limitations startedAt completedAt durationMs"
              )
              .lean()
              .catch(() => null);
            if (ex) {
              executionSummary = {
                jobId: ex.jobId,
                roundNumber: ex.roundNumber || 2,
                status: ex.status,
                progressStage: ex.progressStage,
                progressPercent: ex.progressPercent || 0,
                framework: ex.detectedRuntime?.framework || "",
                language: ex.detectedRuntime?.language || "",
                buildStatus: ex.buildResult?.status || "",
                testStatus: ex.testResult?.status || "",
                totalTests: ex.testResult?.totalTests || 0,
                passedTests: ex.testResult?.passedTests || 0,
                failedTests: ex.testResult?.failedTests || 0,
                runtimeStatus: ex.runtimeResult?.status || "",
                errorCode: ex.errorCode || "",
                failureReason: ex.failureReason || "",
                limitations: Array.isArray(ex.evidence?.limitations) ? ex.evidence.limitations.slice(0, 5) : [],
                startedAt: ex.startedAt || null,
                completedAt: ex.completedAt || null,
                durationMs: ex.durationMs || 0,
              };
            }
          }
        })
    );
    teamQueries.push(
      SubmissionApprovalRequest.findOne({ hackathon: hackathonId, team: team._id, roundNumber: 1 })
        .sort({ createdAt: -1 })
        .populate("requestedBy", "name email")
        .populate("reviewedBy", "name email")
        .lean()
        .then((reqDoc) => {
          latestApprovalRequest = reqDoc;
        })
    );

    teamQueries.push(
      OriginalityReport.findOne({ hackathon: hackathonId, team: team._id })
        .select("-similarityMatches.matchedSubmissionId")
        .lean()
        .then((rep) => {
          originalityReport = rep;
        })
    );

    teamQueries.push(
      AIReport.find({
        hackathon: hackathonId,
        team: team._id,
        status: { $in: ["completed", "partial"] },
      })
        .select(
          "_id reviewRound status totalScore criterionScores scores overallFeedback summary strengths concerns recommendation createdAt"
        )
        .sort({ createdAt: -1 })
        .limit(Math.max(Array.isArray(reviewRounds) ? reviewRounds.length : 1, 1))
        .lean()
        .then((aiReps) => {
          aiReport = Array.isArray(aiReps) ? aiReps : [];
        })
    );

    teamQueries.push(
      resultsService
        .getMyResult(hackathonId, studentId, {
          hackathon,
          registration,
          team,
          reviewRounds,
          publishedRoundResults,
        })
        .catch(() => null)
        .then((res) => {
          myResult = res;
        })
    );

    teamQueries.push(
      Conversation.find({ hackathon: hackathonId, team: team._id, type: "judge_team" })
        .populate("participants", "name email role")
        .lean()
        .then((convs) => {
          judgeConversations = convs;
        })
    );
  }

  // Pre-check can be queried by team or by student
  teamQueries.push(
    OriginalityPreCheck.findOne({
      hackathon: hackathonId,
      $or: [{ student: studentId }, ...(team ? [{ team: team._id }] : [])],
    })
      .sort({ createdAt: -1 })
      .lean()
      .then((pc) => {
        preCheck = pc;
      })
  );

  // Fetch announcements messages if thread exists
  if (announcementThread) {
    teamQueries.push(
      Message.find({ conversation: announcementThread._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .populate("sender", "name email role")
        .lean()
        .then((msgs) => {
          announcements = msgs;
        })
    );
  }

  await Promise.all(teamQueries);

  const activeRoundObj =
    (requestedRoundNumber ? reviewRounds.find((r) => Number(r.roundNumber) === requestedRoundNumber) : null) ||
    reviewRounds.find((r) => r.status === "active") ||
    reviewRounds[0] ||
    null;
  const effectiveRoundNumber = activeRoundObj ? Number(activeRoundObj.roundNumber || 1) : (requestedRoundNumber || 1);

  let approvalSummary = null;
  if (team) {
    submissionAuthorization = await resolveActorPermission(
      hackathonId,
      team,
      studentId,
      effectiveRoundNumber
    );
    approvalSummary = await computeAuthoritativeApprovalSummary({
      hackathonId,
      team,
      submission,
      roundNumber: effectiveRoundNumber,
      actorId: studentId,
      actorPermission: submissionAuthorization,
      prefetchedLatestRequest: effectiveRoundNumber === 1 ? latestApprovalRequest : undefined,
    });
    if (approvalSummary?.latestRequest) {
      latestApprovalRequest = approvalSummary.latestRequest;
    }
  }

  const teamNameLookup = new Map();
  if (team) {
    if (team.leader && typeof team.leader === "object" && team.leader._id) {
      teamNameLookup.set(String(team.leader._id), team.leader.name || team.leader.email || "Team Leader");
    }
    for (const m of team.members || []) {
      const targetUser = m?.user && typeof m.user === "object" ? m.user : m;
      const memberUid = m?.user?._id || (typeof m?.user === "string" || typeof m?.user === "object" ? m.user : null) || m?._id;
      if (memberUid) {
        teamNameLookup.set(
          String(memberUid?._id || memberUid),
          targetUser?.name || targetUser?.email || "Team Member"
        );
      }
    }
  }

  const { sanitizeInternalFileMeta } = require("../utils/submissionFileStorage");
  const stripStoredPathFromPres = (pf, fallbackVersion = null) => {
    if (!pf || !pf.fileId) return null;
    const safe = sanitizeInternalFileMeta(pf);
    if (!safe) return null;
    const uploaderId = safe.uploadedBy ? String(safe.uploadedBy) : "";
    return {
      ...safe,
      uploadedByName: safe.uploadedByName || (uploaderId ? teamNameLookup.get(uploaderId) : null) || null,
      documentVersion: safe.documentVersion || fallbackVersion || submission?.version || 1,
    };
  };
  const stripStoredPathFromDocs = (docs = []) =>
    (Array.isArray(docs) ? docs : [])
      .map((d) => sanitizeInternalFileMeta(d))
      .filter(Boolean)
      .map((safe) => ({
        ...safe,
        uploadedByName: safe.uploadedByName || (safe.uploadedBy ? teamNameLookup.get(String(safe.uploadedBy)) : null) || null,
        documentVersion: safe.documentVersion || 1,
      }));

  // 5. Determine assigned Problem Statement
  let assignedProblem = null;
  if (team?.assignedProblem) {
    if (typeof team.assignedProblem === "object" && team.assignedProblem.title) {
      assignedProblem = team.assignedProblem;
    } else {
      assignedProblem = await ProblemStatement.findById(team.assignedProblem).lean();
    }
  } else if (hackathon.problemStatement) {
    // Preserve legitimate public problem statement fallback only when hackathon does not maintain a dedicated problem bank pool
    const hasProblemBankPool = await ProblemStatement.exists({ hackathons: hackathonId, status: "active" });
    if (!hasProblemBankPool) {
      assignedProblem = {
        title: "Hackathon Challenge",
        description: hackathon.problemStatement,
        isGeneral: true,
      };
    }
  }

  // 6. Compute dynamic deadline indicator
  const regStatus = computeRegistrationStatus(hackathon, now);
  const stage = hackathon.lifecycleStage || "draft";

  let prevRoundForReconcile = null;
  for (const r of reviewRounds) {
    await reconcileRoundWindowState(r, hackathon, now, prevRoundForReconcile);
    prevRoundForReconcile = r;
  }
  const roundMetaMap = {};
  for (const rr of publishedRoundResults || []) {
    if (!rr.reviewRound) continue;
    const qCount =
      typeof rr.statistics?.advancedCount === "number"
        ? rr.statistics.advancedCount
        : typeof rr.statistics?.advanced === "number"
          ? rr.statistics.advanced
          : Array.isArray(rr.leaderboard)
            ? rr.leaderboard.filter((e) => e.decision === "advance").length
            : null;
    roundMetaMap[String(rr.reviewRound)] = { qualifiedCount: qCount };
  }
  const { buildDynamicHackathonTimeline } = require("./roundLifecycleService");
  const timeline = buildDynamicHackathonTimeline(hackathon, reviewRounds, now, roundMetaMap);

  const activeRound =
    reviewRounds.find((r) => r.status === "active") ||
    reviewRounds.find((r) => hackathon.currentReviewRound && r._id.toString() === hackathon.currentReviewRound.toString()) ||
    reviewRounds.find((r) => r.autoOpenOnSchedule && r.startAt && now.getTime() < new Date(r.startAt).getTime());

  let activeDeadline = null;
  let deadlinePhase = stage;
  let deadlineLabel = "No active deadline";

  if (regStatus === "open" && ["draft", "registration_open", "registration_closed"].includes(stage)) {
    activeDeadline = hackathon.registrationDeadline;
    deadlinePhase = "registration";
    deadlineLabel = "Registration closes in";
  } else if (regStatus === "scheduled" && hackathon.registrationStartAt && ["draft", "registration_open"].includes(stage)) {
    activeDeadline = hackathon.registrationStartAt;
    deadlinePhase = "registration_scheduled";
    deadlineLabel = "Registration opens in";
  } else if (stage === "registration_closed" || stage === "team_finalization" || stage === "problem_allocation") {
    activeDeadline = hackathon.hackathonStart;
    deadlinePhase = "countdown_to_start";
    deadlineLabel = "Hackathon starts in";
  } else if (activeRound) {
    const avail = evaluateSubmissionAvailability(activeRound, hackathon, now);
    if (avail.reason === "WINDOW_NOT_OPEN" && activeRound.startAt) {
      activeDeadline = activeRound.startAt;
      deadlinePhase = "round_scheduled";
      deadlineLabel = `${activeRound.title || `Round ${activeRound.roundNumber}`} opens in`;
    } else {
      activeDeadline = activeRound.endAt || activeRound.deadline || hackathon.hackathonEnd;
      if (avail.isOpen || activeRound.submissionStatus === "open") {
        deadlinePhase = "submission";
        deadlineLabel = `${activeRound.title || `Round ${activeRound.roundNumber}`} submissions close in`;
      } else {
        deadlinePhase = "evaluation";
        deadlineLabel = `${activeRound.title || `Round ${activeRound.roundNumber}`} evaluation ends in`;
      }
    }
  } else if (stage === "hackathon_active") {
    activeDeadline = hackathon.hackathonEnd || hackathon.submissionDeadline;
    deadlinePhase = "submission";
    deadlineLabel = "Submission closes in";
  } else if (stage === "evaluation") {
    activeDeadline = hackathon.hackathonEnd;
    deadlinePhase = "evaluation";
    deadlineLabel = "Evaluation ends in";
  } else if (stage === "results" || stage === "completed") {
    activeDeadline = null;
    deadlinePhase = "completed";
    deadlineLabel = "Results published";
  }

  const duration = formatDuration(activeDeadline, now);
  const deadlineInfo = {
    serverTime: now.toISOString(),
    lifecycleStage: stage,
    phase: deadlinePhase,
    targetDate: activeDeadline ? new Date(activeDeadline).toISOString() : null,
    label: deadlineLabel,
    countdown: duration,
    isNearDeadline: duration && !duration.passed && duration.days === 0 && duration.hours < 6,
  };

  // 7. Compute Submission Readiness Checklist
  const readinessChecks = [
    {
      key: "team",
      label: "Team Formed",
      status: team ? "pass" : "fail",
      details: team ? `${team.teamName} (${team.members?.length || 1} members)` : "No team formed yet",
      section: "team",
    },
    {
      key: "problem",
      label: "Problem Assigned",
      status: assignedProblem ? "pass" : "fail",
      details: assignedProblem ? assignedProblem.title : "Waiting for organizer problem allocation",
      section: "problem",
    },
    {
      key: "title",
      label: "Project Title",
      status: submission?.title ? "pass" : "fail",
      details: submission?.title ? submission.title : "Title not set",
      section: "base",
    },
    {
      key: "description",
      label: "Project Description",
      status: submission?.description && submission.description.length >= 20 ? "pass" : "fail",
      details: submission?.description ? `${submission.description.length} characters` : "Description missing or too brief",
      section: "base",
    },
    {
      key: "github",
      label: "GitHub Repository",
      status: submission?.githubLink ? "pass" : "warn",
      details: submission?.githubLink ? submission.githubLink : "Repository link recommended",
      section: "base",
    },
    {
      key: "demo",
      label: "Live Demo URL",
      status: submission?.demoLink ? "pass" : "warn",
      details: submission?.demoLink ? submission.demoLink : "Optional live deployment link",
      section: "base",
    },
    {
      key: "presentation",
      label: "Slide Deck / PPT",
      status: submission?.presentationLink ? "pass" : "warn",
      details: submission?.presentationLink ? submission.presentationLink : "Presentation deck link",
      section: "base",
    },
    {
      key: "video",
      label: "Demo Video",
      status: submission?.videoLink ? "pass" : "warn",
      details: submission?.videoLink ? submission.videoLink : "Walkthrough video URL",
      section: "base",
    },
    {
      key: "precheck",
      label: "Originality Pre-Check",
      status: preCheck?.status === "completed" ? "pass" : preCheck?.status === "queued" ? "warn" : "fail",
      details: preCheck?.status === "completed"
        ? `Score: ${preCheck.originalityScore}% (${preCheck.riskLevel} risk)`
        : "Advisory code scan not run yet",
      section: "base",
    },
    {
      key: "final_submission",
      label: "Official Project Submission",
      status: submission?.status === "submitted" ? "pass" : "fail",
      details: submission?.status === "submitted"
        ? `Submitted on ${new Date(submission.submittedAt || submission.updatedAt).toLocaleDateString()}`
        : "Draft status — remember to click Submit before deadline",
      section: "base",
    },
  ];

  const passedCount = readinessChecks.filter((c) => c.status === "pass").length;
  const readiness = {
    total: readinessChecks.length,
    passed: passedCount,
    percentage: Math.round((passedCount / readinessChecks.length) * 100),
    checks: readinessChecks,
  };

  // 8. Compute "Your Next Action"
  const round1 = (reviewRounds || []).find((r) => r.roundNumber === 1);
  const targetActiveRound = activeRound || (round1?.status === "active" ? round1 : null);
  const targetAvailability = targetActiveRound ? evaluateSubmissionAvailability(targetActiveRound, hackathon, now) : null;
  const hasSubmittedTargetRound = targetActiveRound && submission?.roundSubmissions?.some((rs) => rs.roundNumber === targetActiveRound.roundNumber);

  let nextAction = {
    title: "Explore Hackathon",
    description: "Check your team, problem statement, and workspace resources.",
    linkSection: "overview",
    actionButton: "View Workspace",
  };

  if (targetActiveRound && targetAvailability && !targetAvailability.isOpen && targetAvailability.reason === "WINDOW_NOT_OPEN") {
    nextAction = {
      title: targetActiveRound.roundNumber === 1 ? "Round 1 Submissions Scheduled" : `Round ${targetActiveRound.roundNumber} Scheduled`,
      description: targetAvailability.message,
      linkSection: "base",
      actionButton: "Prepare Submission",
    };
  } else if (targetActiveRound && (!submission || submission.status === "draft" || !hasSubmittedTargetRound)) {
    if (isLeader) {
      nextAction = {
        title: targetActiveRound.roundNumber === 1 ? "Submit Idea for Round 1" : `Submit Round ${targetActiveRound.roundNumber} Deliverables`,
        description: targetActiveRound.roundNumber === 1
          ? "Round 1 Idea Submissions are open! Complete your problem definition and proposed solution."
          : `Round ${targetActiveRound.roundNumber} is active! Submit your project deliverables before the deadline.`,
        linkSection: "base",
        actionButton: targetActiveRound.roundNumber === 1 ? "Submit Idea" : "Submit Deliverables",
      };
    } else {
      nextAction = {
        title: `Round ${targetActiveRound.roundNumber} Deliverables in Progress`,
        description: `Only your Team Leader (${resolvedLeaderUser?.name || "Team Leader"}) can edit and submit deliverables for Round ${targetActiveRound.roundNumber}.`,
        linkSection: "base",
        actionButton: "View Submission Status",
      };
    }
  } else if (!team) {
    nextAction = {
      title: "Complete Team Formation",
      description: "You are not assigned to a team yet. Wait for AI formation or finalize your team.",
      linkSection: "team",
      actionButton: "View Team Details",
    };
  } else if (!assignedProblem && (!targetActiveRound || targetActiveRound.roundNumber > 1)) {
    nextAction = {
      title: "Await Problem Allocation",
      description: "Your team is set! Problem statements will appear once the organizer confirms allocation.",
      linkSection: "problem",
      actionButton: "Check Problem Status",
    };
  } else if (!submission || submission.status === "draft") {
    if (!submission?.title || !submission?.githubLink) {
      nextAction = {
        title: "Draft Your Submission",
        description: "Set up your project title, repository link, and tech stack in Hackathon Base.",
        linkSection: "base",
        actionButton: "Open Project Base",
      };
    } else if (!preCheck || preCheck.status !== "completed") {
      nextAction = {
        title: "Run Originality Pre-Check",
        description: "Run an advisory code check to verify repository provenance and originality.",
        linkSection: "base",
        actionButton: "Run Pre-Check",
      };
    } else {
      nextAction = {
        title: "Complete Project Submission",
        description: "Your project draft is ready! Submit your final deliverables before the deadline.",
        linkSection: "base",
        actionButton: "Submit Project",
      };
    }
  } else if (submission.status === "submitted" && (stage === "hackathon_active" || stage === "evaluation")) {
    nextAction = {
      title: "Submission Under Review",
      description: "Your project is safely locked in. Evaluation and AI screening are in progress.",
      linkSection: "timeline",
      actionButton: "View Evaluation Progress",
    };
  } else if (stage === "results" || stage === "completed" || myResult) {
    nextAction = {
      title: "View Final Results",
      description: "Official results and rankings have been published.",
      linkSection: "results",
      actionButton: "View Results",
    };
  }

  // 9. Synthesize Recent Real Activity Stream
  const activityEvents = [];

  if (registration?.registeredAt) {
    activityEvents.push({
      id: "reg",
      title: "Registration Confirmed",
      description: `Registered as ${registration.teamFormationMode === "existing_team" ? "Team participant" : "Solo participant"}`,
      timestamp: registration.registeredAt,
      type: "success",
    });
  }

  if (team?.createdAt) {
    activityEvents.push({
      id: "team_created",
      title: "Team Formed",
      description: `Team "${team.teamName}" #${team.teamNumber} formed (${team.formationMode})`,
      timestamp: team.createdAt,
      type: "primary",
    });
  }

  if (team?.assignedProblem) {
    activityEvents.push({
      id: "prob_alloc",
      title: "Problem Statement Assigned",
      description: `Allocated to: "${assignedProblem.title}"`,
      timestamp: team.updatedAt || team.createdAt,
      type: "info",
    });
  }

  if (submission?.createdAt) {
    activityEvents.push({
      id: "sub_draft",
      title: "Project Draft Saved",
      description: `Project "${submission.title || 'Untitled'}" draft initialized (v${submission.version || 1})`,
      timestamp: submission.createdAt,
      type: "neutral",
    });
  }

  if (preCheck?.createdAt) {
    activityEvents.push({
      id: "precheck_run",
      title: "Originality Pre-Check Completed",
      description: `Originality score: ${preCheck.originalityScore}% (${preCheck.riskLevel} risk)`,
      timestamp: preCheck.createdAt,
      type: preCheck.riskLevel === "clear" || preCheck.riskLevel === "low" ? "success" : "warning",
    });
  }

  if (submission?.submittedAt) {
    activityEvents.push({
      id: "sub_final",
      title: "Final Project Submitted",
      description: `Submission locked in with status: "${submission.status}"`,
      timestamp: submission.submittedAt,
      type: "success",
    });
  }

  if (announcements.length > 0) {
    const latestAnn = announcements[0];
    activityEvents.push({
      id: `ann_${latestAnn._id}`,
      title: "Announcement from Organizer",
      description: latestAnn.content ? latestAnn.content.slice(0, 100) : "New announcement posted",
      timestamp: latestAnn.createdAt,
      type: "warning",
    });
  }

  // Sort descending by timestamp
  activityEvents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const round1Readiness = team
    ? computeRound1Readiness({
        hackathon,
        team,
        submission,
        actorPermission: submissionAuthorization,
        latestApprovalRequest,
      })
    : null;

  const submissionConfig = {
    maxTitleLength: hackathon.submissionConfig?.maxTitleLength || 120,
    maxFileSizeMb: Math.min(20, hackathon.submissionConfig?.maxFileSizeMb || 20),
    allowedFileTypes:
      Array.isArray(hackathon.submissionConfig?.allowedFileTypes) &&
      hackathon.submissionConfig.allowedFileTypes.length > 0
        ? hackathon.submissionConfig.allowedFileTypes
        : ["ppt", "pptx", "pdf"],
    maxSupportingFiles: hackathon.submissionConfig?.maxSupportingFiles || 5,
    maxSupportingFileSizeMb: hackathon.submissionConfig?.maxSupportingFileSizeMb || 15,
  };

  // Enforce publication privacy WITHOUT letting an unpublished later round hide an already-published earlier round
  let safeAiReport = null;
  const candidateReports = Array.isArray(aiReport) ? aiReport : (aiReport ? [aiReport] : []);
  if (candidateReports.length > 0) {
    const publishedRoundIds = new Set(
      reviewRounds
        .filter((r) => Boolean(r.resultsPublished || r.isPublished))
        .map((r) => String(r._id))
    );
    const unpublishedRoundIds = candidateReports
      .map((r) => r?.reviewRound)
      .filter((id) => id && !publishedRoundIds.has(String(id)));
    if (unpublishedRoundIds.length > 0) {
      const pubDocs = await RoundResult.find({
        hackathon: hackathonId,
        reviewRound: { $in: unpublishedRoundIds },
        status: "published",
      })
        .select("reviewRound")
        .lean()
        .catch(() => []);
      for (const pd of pubDocs || []) {
        if (pd?.reviewRound) publishedRoundIds.add(String(pd.reviewRound));
      }
    }
    safeAiReport =
      candidateReports.find((r) => r?.reviewRound && publishedRoundIds.has(String(r.reviewRound))) || null;
  }

  // Return full aggregated workspace payload
  return {
    success: true,
    workspace: {
      hackathon: {
        _id: hackathon._id,
        title: hackathon.title,
        status: hackathon.status || "upcoming",
        description: hackathon.description,
        rules: hackathon.rules || [],
        resources: hackathon.resources || [],
        minTeamSize: hackathon.minTeamSize,
        maxTeamSize: hackathon.maxTeamSize,
        numberOfRounds: hackathon.numberOfRounds || 1,
        hackathonType: hackathon.hackathonType || "full_stack",
        registrationFee: hackathon.registrationFee,
        registrationStatus: regStatus,
        submissionStatus: hackathon.submissionStatus,
        submissionConfig,
        lifecycleStage: stage,
        lifecycleStageEnteredAt: hackathon.lifecycleStageEnteredAt,
        hackathonStart: hackathon.hackathonStart,
        hackathonEnd: hackathon.hackathonEnd,
        registrationStartAt: hackathon.registrationStartAt,
        registrationDeadline: hackathon.registrationDeadline,
        submissionDeadline: hackathon.submissionDeadline,
        problemAllocationStrategy: hackathon.problemAllocationStrategy,
        problemEvaluationStrategy: hackathon.problemEvaluationStrategy,
        organizer: hackathon.organizer,
      },
      registration: {
        _id: registration._id,
        status: registration.status,
        teamFormationMode: registration.teamFormationMode,
        registeredAt: registration.registeredAt,
        currentStep: registration.currentStep,
      },
      team: team
        ? {
            _id: team._id,
            teamName: team.teamName,
            teamNumber: team.teamNumber,
            status: team.status,
            formationMode: team.formationMode,
            formedByAI: team.formedByAI,
            createdBy: team.createdBy,
            leader: resolvedLeaderUser,
            isLeader: Boolean(isLeader),
            isNamePending: Boolean(team.isNamePending),
            namingStatus: team.namingStatus || (team.isNamePending ? "pending" : "completed"),
            members: team.members || [],
            description: team.description || "",
            currentQualifiedRound: team.currentQualifiedRound || 1,
            roundStatus: team.roundStatus || [],
            isFinalized: Boolean(team.isFinalized),
            finalizedAt: team.finalizedAt || null,
            isPaid: Boolean(team.isPaid),
            payment: team.payment || null,
            inviteCode: team.inviteCode || null,
            joinCode: team.inviteCode || team.joinCode || null,
            inviteCodeStatus: team.inviteCodeStatus || "active",
            inviteCodeCreatedAt: team.inviteCodeCreatedAt || null,
            invitations: team.invitations || [],
            createdAt: team.createdAt || null,
            updatedAt: team.updatedAt || null,
          }
        : null,
      isLeader: Boolean(isLeader),
      submissionAuthorization: submissionAuthorization
        ? {
            ...submissionAuthorization,
            latestApprovalRequest,
            approvalSummary,
          }
        : null,
      round1Readiness,
      problem: formatStudentWorkspaceProblem(assignedProblem),
      submission: submission
        ? {
            _id: submission._id,
            title: submission.title,
            projectTitle: submission.title,
            description: submission.description,
            githubLink: submission.githubLink,
            demoLink: submission.demoLink,
            presentationLink: submission.presentationLink,
            videoLink: submission.videoLink,
            techStack: submission.techStack || [],
            problemStatementText: submission.problemStatementText || "",
            proposedSolution: submission.proposedSolution || "",
            coreInnovation: submission.coreInnovation || "",
            pitchDeckUrl: submission.pitchDeckUrl || submission.presentationLink || "",
            ideaDocumentUrl: submission.ideaDocumentUrl || "",
            architectureDocumentUrl: submission.architectureDocumentUrl || "",
            implementationApproach: submission.implementationApproach || "",
            modelDetails: submission.modelDetails || "",
            attachments: submission.attachments || [],
            presentationFile: stripStoredPathFromPres(submission.presentationFile),
            supportingDocuments: stripStoredPathFromDocs(submission.supportingDocuments),
            externalReferences: submission.externalReferences || [],
            referenceId: submission.referenceId || "",
            contentHash: submission.contentHash || "",
            approvalStatus: submission.approvalStatus || "draft",
            status: submission.status,
            version: submission.version,
            round: submission.round,
            roundNumber: submission.roundNumber || 1,
            roundSubmissions: (submission.roundSubmissions || []).map((rs) => ({
              ...rs,
              presentationFile: stripStoredPathFromPres(rs.presentationFile, rs.version),
              supportingDocuments: stripStoredPathFromDocs(rs.supportingDocuments),
            })),
            submittedAt: submission.submittedAt,
            createdAt: submission.createdAt,
            updatedAt: submission.updatedAt,
          }
        : null,
      originality: {
        latestPreCheck: preCheck,
        report: originalityReport,
      },
      originalityPreCheck: preCheck,
      originalityReport: originalityReport,
      executionSummary,
      aiScreening: safeAiReport
        ? {
            _id: safeAiReport._id,
            status: safeAiReport.status,
            totalScore: safeAiReport.totalScore,
            technicalScore: safeAiReport.totalScore,
            scores: safeAiReport.criterionScores || safeAiReport.scores || [],
            criteriaBreakdown: (safeAiReport.criterionScores || safeAiReport.scores || []).map((s) => ({
              criterion: s.name || s.criterion || s.key || "Criterion",
              score: typeof s.score === "number" ? s.score : (s.recommended_marks || 0),
              maxScore: typeof s.maxScore === "number" ? s.maxScore : (s.max_marks || 100),
              justification: s.feedback || s.explanation || s.justification || "",
            })),
            summary: safeAiReport.overallFeedback || safeAiReport.summary || "",
            strengths: safeAiReport.strengths || (safeAiReport.criterionScores || []).flatMap((c) => c.strengths || []),
            concerns: safeAiReport.concerns || (safeAiReport.criterionScores || []).flatMap((c) => c.weaknesses || []),
            recommendation: safeAiReport.recommendation,
          }
        : null,
      assignedJudges: assignedJudgesUsers.map((j) => ({
        _id: j._id,
        name: j.name,
        email: j.email,
      })),
      judges: assignedJudgesUsers.map((j) => ({
        _id: j._id,
        name: j.name,
        email: j.email,
        expertise: j.skills || j.expertise || ["Judge & Mentor"],
      })),
      reviewRounds: reviewRounds.map((r) => {
        const availability = evaluateSubmissionAvailability(r, hackathon, now);
        return {
          _id: r._id,
          roundNumber: r.roundNumber,
          reviewOrder: r.reviewOrder || r.roundNumber,
          title: normalizeRoundDisplayTitle(r.title, r.roundNumber, hackathon?.hackathonType) || r.title,
          description: r.description,
          evaluatorType: r.evaluatorType || "judge",
          roundType: r.roundType,
          submissionType: r.submissionType,
          submissionRequirements: r.submissionRequirements,
          status: r.status,
          submissionStatus: r.submissionStatus,
          scheduleState: r.scheduleState || "draft",
          lifecycleState: r.lifecycleState || "draft",
          blockedReason: r.blockedReason || "",
          roundState: availability.roundState,
          manualOpenOverride: Boolean(r.manualOpenOverride),
          autoOpenOnSchedule: Boolean(r.autoOpenOnSchedule),
          isSubmissionOpen: availability.isOpen,
          submissionAvailabilityReason: availability.reason,
          submissionAvailabilityMessage: availability.message,
          isPublished: Boolean(r.resultsPublished || r.isPublished),
          resultsPublished: Boolean(r.resultsPublished || r.isPublished),
          resultsPublishedAt: r.resultsPublishedAt ? new Date(r.resultsPublishedAt).toISOString() : null,
          qualificationCompleted: Boolean(r.qualificationCompleted),
          evaluationStartedAt: r.evaluationStartedAt ? new Date(r.evaluationStartedAt).toISOString() : null,
          evaluationCompletedAt: r.evaluationCompletedAt ? new Date(r.evaluationCompletedAt).toISOString() : null,
          deadline: r.deadline || r.endAt || null,
          durationHours: r.durationHours || 48,
          timezone: r.timezone || hackathon.timezone || "Asia/Kolkata",
          startDate: r.startDate || "",
          startTime: r.startTime || "",
          endDate: r.endDate || "",
          endTime: r.endTime || "",
          startAt: r.startAt ? new Date(r.startAt).toISOString() : null,
          endAt: r.endAt ? new Date(r.endAt).toISOString() : null,
          evaluationStartDate: r.evaluationStartDate || "",
          evaluationStartTime: r.evaluationStartTime || "",
          evaluationEndDate: r.evaluationEndDate || "",
          evaluationEndTime: r.evaluationEndTime || "",
          resultsAnnouncementDate: r.resultsAnnouncementDate || "",
          resultsAnnouncementTime: r.resultsAnnouncementTime || "",
          evaluationStartAt: r.evaluationStartAt ? new Date(r.evaluationStartAt).toISOString() : null,
          evaluationEndAt: r.evaluationEndAt ? new Date(r.evaluationEndAt).toISOString() : null,
          resultsAnnouncementAt: r.resultsAnnouncementAt ? new Date(r.resultsAnnouncementAt).toISOString() : null,
          evaluationCriteria: (r.evaluationCriteria || []).map((c) => ({
            key: c.key,
            name: c.name,
            description: c.description,
            maxScore: c.maxScore,
            weight: c.weight,
            mandatory: c.mandatory,
          })),
        };
      }),
      timeline,
      results: myResult || { published: false },
      announcements: announcements.map((a) => ({
        _id: a._id,
        title: a.title || "Organizer Announcement",
        message: a.content || "",
        content: a.content,
        sender: a.sender,
        senderName: a.sender?.name || "Hackathon Organizer",
        priority: a.priority || "normal",
        createdAt: a.createdAt,
      })),
      judgeConversations,
      deadline: {
        ...deadlineInfo,
        deadline: deadlineInfo.targetDate,
        stageName: deadlineInfo.label,
        timeRemainingText: deadlineInfo.countdown?.text || "Active",
        isUrgent: deadlineInfo.isNearDeadline,
        isExpired: deadlineInfo.countdown?.passed || false,
        isResultsPublishingSoon: deadlineInfo.lifecycleStage === "results",
        message: `${deadlineInfo.label}: ${deadlineInfo.countdown?.text || "Active"}`,
      },
      readiness,
      readinessChecklist: {
        completedCount: readiness.passed,
        totalCount: readiness.total,
        isReady: readiness.passed === readiness.total,
        items: readiness.checks.map((c) => ({
          id: c.key,
          label: c.label,
          completed: c.status === "pass",
          required: c.status !== "warn",
          hint: c.details,
        })),
      },
      nextAction: {
        ...nextAction,
        id: nextAction.linkSection,
        actionText: nextAction.actionButton,
        actionSection: nextAction.linkSection,
        priority: "high",
        completed: false,
      },
      recentActivity: activityEvents,
      activityStream: activityEvents.map((a) => ({
        id: a.id,
        type: a.type,
        title: a.title,
        description: a.description,
        timestamp: a.timestamp,
        icon: a.type,
      })),
      lifecycleStages: [
        ...(timeline?.preStages || []).map((ps) => ({
          key: ps.key,
          name: ps.label,
          status: ps.status === "active" ? "current" : ps.status,
          stateLabel: ps.stateLabel || ps.status,
          description: ps.description || "",
          startAt: ps.startAt || null,
          endAt: ps.endAt || null,
          action:
            ps.key === "team_finalization"
              ? "View Team"
              : ps.key === "problem_allocation"
                ? "View Problem"
                : "View Details",
          actionSection:
            ps.key === "team_finalization"
              ? "team"
              : ps.key === "problem_allocation"
                ? "problem"
                : "overview",
        })),
        ...(timeline?.rounds || []).map((r) => {
          const teamRoundStanding = (team?.roundStatus || []).find((rs) => Number(rs.roundNumber) === Number(r.roundNumber));
          const teamQualifiedRound = Number(team?.currentQualifiedRound || 1);
          const isLockedForTeam =
            r.lifecycleState === "blocked" ||
            team?.status === "disqualified" ||
            team?.status === "eliminated" ||
            teamQualifiedRound < Number(r.roundNumber);
          const isDone = r.lifecycleState === "completed";
          const isCurr = ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
            r.lifecycleState
          );
          let teamStandingLabel = r.statusExplanation || "";
          if (teamRoundStanding?.status === "qualified") teamStandingLabel = "Qualified";
          else if (teamRoundStanding?.status === "not_qualified") teamStandingLabel = "Not Qualified";
          else if (isLockedForTeam) teamStandingLabel = r.blockedReason || "Locked until previous round qualification";

          return {
            key: `round_${r.roundNumber}`,
            roundNumber: r.roundNumber,
            name: `Round ${r.roundNumber} — ${r.title}`,
            status: isDone ? "completed" : isCurr ? "current" : isLockedForTeam ? "blocked" : "upcoming",
            stateLabel: r.lifecycleState,
            evaluationMethod: r.evaluationMethod,
            subLabel: teamStandingLabel,
            startAt: r.startAt || null,
            endAt: r.endAt || null,
            resultsPublicationStatus: r.resultsPublicationStatus || "not_ready",
            resultsPublicationLabel: r.resultsPublicationLabel || "Not Ready",
            resultsPublishedAt: r.resultsPublishedAt || null,
            subStages: r.subStages || [],
            blockedReason: r.blockedReason || "",
            action: r.isPublished ? "View Results" : "Open Submissions",
            actionSection: r.isPublished ? "results" : "base",
          };
        }),
        ...(timeline?.postStages || []).map((ps) => ({
          key: ps.key,
          name: ps.label,
          status: ps.status === "active" ? "current" : ps.status,
          stateLabel: ps.stateLabel || ps.status,
          description: ps.description || "",
          action: "View Results",
          actionSection: "results",
        })),
      ],
    },
  };
};

// ---------------------------------------------
// ASK HACKHUB AI — Context-Aware Student Assistant
// ---------------------------------------------
const askAssistant = async (hackathonId, studentId, question) => {
  if (!question || !question.trim()) {
    throw fail("Please enter a question", 400);
  }

  // Load authorized workspace context
  const { workspace } = await getWorkspaceData(hackathonId, studentId);
  const q = question.toLowerCase().trim();

  // Intelligent context-aware answers scoped strictly to student's data
  if (q.includes("problem") || q.includes("topic") || q.includes("challenge")) {
    if (workspace.problem) {
      return {
        answer: `Your team "${workspace.team?.teamName || "Team"}" is allocated to problem: "${workspace.problem.title}".\n\nDescription: ${workspace.problem.description || "No detailed description provided."}\n\n${workspace.problem.constraints ? `Constraints: ${workspace.problem.constraints}\n` : ""}${workspace.problem.expectedOutcome ? `Expected Outcome: ${workspace.problem.expectedOutcome}` : ""}`,
        category: "problem",
      };
    } else {
      return {
        answer: "Your problem statement has not been allocated yet. Once the organizer runs and confirms the problem allocation step, your assigned problem will appear here immediately.",
        category: "problem",
      };
    }
  }

  if (q.includes("deadline") || q.includes("when") || q.includes("due") || q.includes("time left")) {
    const d = workspace.deadline;
    return {
      answer: `Current Lifecycle Stage: ${d.lifecycleStage.replace(/_/g, " ").toUpperCase()}.\n${d.label}: ${d.targetDate ? new Date(d.targetDate).toLocaleString() : "No fixed deadline currently active."}${d.countdown?.text ? ` (${d.countdown.text} remaining)` : ""}.`,
      category: "deadline",
    };
  }

  if (q.includes("incomplete") || q.includes("missing") || q.includes("checklist") || q.includes("ready") || q.includes("readiness")) {
    const missing = workspace.readiness.checks.filter((c) => c.status !== "pass");
    if (missing.length === 0) {
      return {
        answer: "Great job! All 10 readiness checks are complete. Your project is in excellent standing!",
        category: "readiness",
      };
    }
    const items = missing.map((m) => `• ${m.label}: ${m.details}`).join("\n");
    return {
      answer: `You have completed ${workspace.readiness.passed}/${workspace.readiness.total} readiness checks (${workspace.readiness.percentage}%).\n\nItems requiring attention:\n${items}`,
      category: "readiness",
    };
  }

  if (q.includes("criteria") || q.includes("evaluate") || q.includes("score") || q.includes("rubric")) {
    const round = workspace.reviewRounds.find((r) => r.status === "active") || workspace.reviewRounds[0];
    if (round && round.criteria && round.criteria.length > 0) {
      const criteriaList = round.criteria
        .map((c) => `• ${c.name} (${c.weightPercent ? `${c.weightPercent}% weight, ` : ""}max ${c.maxScore || 10} pts): ${c.description || "General evaluation"}`)
        .join("\n");
      return {
        answer: `Evaluation criteria for ${round.title}:\n\n${criteriaList}`,
        category: "evaluation",
      };
    }
    return {
      answer: `This hackathon uses a ${workspace.hackathon.problemEvaluationStrategy || "hybrid"} evaluation strategy. Specific criteria will be visible once the review round is active.`,
      category: "evaluation",
    };
  }

  if (q.includes("screening") || q.includes("ai report") || q.includes("ai score")) {
    if (workspace.aiScreening) {
      return {
        answer: `Latest AI Technical Screening:\n• Total Score: ${workspace.aiScreening.totalScore}/100\n• Recommendation: ${workspace.aiScreening.recommendation || "N/A"}\n• Strengths: ${workspace.aiScreening.strengths?.join(", ") || "Good execution"}\n• Key concerns: ${workspace.aiScreening.concerns?.join(", ") || "None flagged"}`,
        category: "screening",
      };
    }
    return {
      answer: "AI Technical Screening has not been generated for your submission yet. It runs automatically after project submission during the evaluation phase.",
      category: "screening",
    };
  }

  if (q.includes("originality") || q.includes("plagiarism") || q.includes("pre-check") || q.includes("precheck")) {
    if (workspace.originality.latestPreCheck) {
      const pc = workspace.originality.latestPreCheck;
      return {
        answer: `Your latest Originality Pre-Check status is ${pc.status.toUpperCase()}.\n• Originality Score: ${pc.originalityScore}%\n• Risk Level: ${pc.riskLevel.toUpperCase()}\n• Analyzed Repo: ${pc.githubLink}`,
        category: "originality",
      };
    }
    return {
      answer: "You haven't run an advisory Originality Pre-Check yet. You can run one from the 'Hackathon Base' tab to scan your GitHub repository before final submission.",
      category: "originality",
    };
  }

  if (q.includes("team") || q.includes("members") || q.includes("leader")) {
    if (workspace.team) {
      const memberNames = workspace.team.members.map((m) => `${m.name} (${m.email})`).join("\n• ");
      return {
        answer: `You are in Team "${workspace.team.teamName}" (#${workspace.team.teamNumber}).\nFormation: ${workspace.team.formationMode}.\n\nMembers:\n• ${memberNames}`,
        category: "team",
      };
    }
    return {
      answer: "You are not currently assigned to a team. If you registered as solo, the organizer will form balanced AI teams during the team finalization stage.",
      category: "team",
    };
  }

  if (q.includes("judge") || q.includes("feedback")) {
    if (workspace.results?.entry?.remarks) {
      return {
        answer: `Judge Feedback:\n"${workspace.results.entry.remarks}"\nRank: #${workspace.results.entry.rank || "N/A"}, Final Score: ${workspace.results.entry.finalScore}`,
        category: "judges",
      };
    }
    const judgeCount = workspace.assignedJudges.length;
    return {
      answer: `There are ${judgeCount} assigned judge(s) for this hackathon. You can reach out directly with questions via the 'Connect with Judges' section in the sidebar.`,
      category: "judges",
    };
  }

  // General fallback synthesized from context
  return {
    answer: `Here is a summary for ${workspace.hackathon.title}:\n\n` +
      `• Team: ${workspace.team?.teamName || "Not assigned"}\n` +
      `• Problem: ${workspace.problem?.title || "Pending allocation"}\n` +
      `• Current Phase: ${workspace.deadline.lifecycleStage.replace(/_/g, " ").toUpperCase()}\n` +
      `• Next Step: ${workspace.nextAction.title} (${workspace.nextAction.description})\n` +
      `• Submission Status: ${workspace.submission?.status || "Not started"}\n` +
      `• Readiness: ${workspace.readiness.passed}/${workspace.readiness.total} checks complete (${workspace.readiness.percentage}%).\n\n` +
      `Feel free to ask specific questions about your problem, deadline, team, evaluation criteria, or submission requirements!`,
    category: "general",
  };
};

// ---------------------------------------------
// ADD RESOURCE (Organizer)
// ---------------------------------------------
const addHackathonResource = async (hackathonId, organizerId, { title, description, url, type }) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Only the organizer of this hackathon can add resources", 403);
  }

  if (!title || !url) throw fail("Title and URL are required", 400);

  hackathon.resources.push({
    title: title.trim(),
    description: (description || "").trim(),
    url: url.trim(),
    type: type || "link",
  });

  await hackathon.save();
  return hackathon.resources;
};

module.exports = {
  getWorkspaceData,
  askAssistant,
  addHackathonResource,
  formatDuration,
  formatStudentWorkspaceProblem,
};
