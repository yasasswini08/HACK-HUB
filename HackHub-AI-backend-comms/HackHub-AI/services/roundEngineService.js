// =============================================
//      HackHub AI — Round Engine Service
// =============================================
// Manages round lifecycle, server-authoritative timer,
// start/pause/resume/stop state transitions, and deadline enforcement.
// =============================================

const mongoose = require("mongoose");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const AuditLog = require("../models/AuditLog");
const { notifyMany } = require("./notificationService");
const User = require("../models/User");
const { resolveTimeZone } = require("../utils/roundSchedule");
const { formatDateInTimezone, formatTimeInTimezone } = require("./reviewRoundService");

async function assertHackathonOwnerOrAdmin(hackathonOrId, actorOrId) {
  const isRawId =
    !hackathonOrId ||
    typeof hackathonOrId === "string" ||
    hackathonOrId instanceof mongoose.Types.ObjectId ||
    Boolean(hackathonOrId._bsontype);
  const hackathon =
    !isRawId && hackathonOrId._id
      ? hackathonOrId
      : await Hackathon.findById(hackathonOrId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  let actor = actorOrId;
  if (!actor) {
    const err = new Error("Not authorized to manage hackathon rounds.");
    err.statusCode = 403;
    throw err;
  }
  if (typeof actor === "string" || !actor.role) {
    const uid = actor?._id || actor;
    actor = await User.findById(uid).select("_id role").lean();
  }
  const uid = String(actor?._id || actorOrId?._id || actorOrId || "");
  const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
  const isAdmin = actor?.role === "admin";
  if (!isOwner && !isAdmin) {
    const err = new Error("Not authorized: only the hackathon organizer can manage rounds.");
    err.statusCode = 403;
    throw err;
  }
  return { hackathon, actorId: actor?._id || uid };
}

/**
 * Calculates authoritative remaining time and status for a round.
 */
function computeRoundTimer(round, nowOverride = new Date()) {
  const now = nowOverride instanceof Date ? nowOverride : new Date(nowOverride);
  const startAt = round.startAt ? new Date(round.startAt) : null;
  const endAt = round.endAt || round.deadline ? new Date(round.endAt || round.deadline) : null;

  let remainingSeconds = 0;
  let timerPhase = "inactive"; // "upcoming" | "active" | "ended" | "paused"

  if (round.status === "paused") {
    timerPhase = "paused";
    if (endAt && endAt > now) {
      remainingSeconds = Math.max(0, Math.floor((endAt - now) / 1000));
    }
  } else if (round.status === "completed" || round.status === "cancelled") {
    timerPhase = "ended";
    remainingSeconds = 0;
  } else if (round.status === "upcoming" || round.status === "pending") {
    timerPhase = "upcoming";
    if (startAt && startAt > now) {
      remainingSeconds = Math.max(0, Math.floor((startAt - now) / 1000));
    }
  } else if (round.status === "active") {
    if (startAt && startAt > now) {
      timerPhase = "upcoming";
      remainingSeconds = Math.max(0, Math.floor((startAt - now) / 1000));
    } else if (endAt && endAt > now) {
      timerPhase = "active";
      remainingSeconds = Math.max(0, Math.floor((endAt - now) / 1000));
    } else if (endAt && endAt <= now) {
      timerPhase = "ended";
      remainingSeconds = 0;
    } else {
      timerPhase = "active";
      remainingSeconds = 3600 * 24; // default 24h if no explicit end time
    }
  }

  // Format into HH:MM:SS
  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;
  const formatted = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

  const isSubmissionOpen =
    round.status === "active" &&
    round.submissionStatus === "open" &&
    (!startAt || now >= startAt) &&
    (!endAt || now <= endAt);

  return {
    serverTime: now.toISOString(),
    status: round.status,
    timerPhase,
    remainingSeconds,
    remainingFormatted: formatted,
    formattedTimer: formatted,
    startAt: round.startAt,
    endAt: round.endAt || round.deadline,
    isExpired: endAt ? now > endAt : false,
    isSubmissionOpen,
  };
}

/**
 * Creates a new round with complete policy configuration.
 */
async function createRound(hackathonId, organizerId, roundData) {
  const { hackathon } = await assertHackathonOwnerOrAdmin(hackathonId, organizerId);

  const existingCount = await ReviewRound.countDocuments({ hackathon: hackathonId });
  const roundNumber = existingCount + 1;

  const roundTz = resolveTimeZone(roundData.timezone || hackathon.timezone);
  const startAtDate = roundData.startAt ? new Date(roundData.startAt) : null;
  const endAtDate = roundData.endAt ? new Date(roundData.endAt) : roundData.deadline ? new Date(roundData.deadline) : null;
  const hasSchedule = Boolean(
    startAtDate && endAtDate && !isNaN(startAtDate.getTime()) && !isNaN(endAtDate.getTime()) && endAtDate > startAtDate
  );

  const round = new ReviewRound({
    hackathon: hackathonId,
    roundNumber,
    reviewOrder: roundNumber,
    title: roundData.title || `Round ${roundNumber}`,
    description: roundData.description || "",
    purpose: roundData.purpose || "",
    roundType: roundData.roundType || "code",
    submissionType: roundData.submissionType || "github",
    status: "upcoming",
    submissionStatus: "closed",
    startAt: hasSchedule ? startAtDate : null,
    endAt: hasSchedule ? endAtDate : null,
    deadline: hasSchedule ? endAtDate : null,
    startDate: hasSchedule ? formatDateInTimezone(startAtDate, roundTz) : "",
    startTime: hasSchedule ? formatTimeInTimezone(startAtDate, roundTz) : "",
    endDate: hasSchedule ? formatDateInTimezone(endAtDate, roundTz) : "",
    endTime: hasSchedule ? formatTimeInTimezone(endAtDate, roundTz) : "",
    timezone: roundTz,
    scheduleState: hasSchedule ? (startAtDate.getTime() > Date.now() ? "scheduled" : "draft") : "draft",
    autoOpenOnSchedule: hasSchedule,
    submissionRequirements: roundData.submissionRequirements || {
      github: true,
      demo: false,
      video: false,
      presentation: false,
      description: true,
      instructions: "",
    },
    aiPolicy: roundData.aiPolicy || "required",
    humanReviewPolicy: roundData.humanReviewPolicy || "optional",
    advancementPolicy: roundData.advancementPolicy || "ai_recommendation_organizer_approval",
    finalistCount: roundData.finalistCount || 10,
    shortlistQuotaPerJudge: roundData.shortlistQuotaPerJudge || 3,
    validationMode: roundData.validationMode || "evaluate_all",
    resubmissionPolicy: roundData.resubmissionPolicy || { allowResubmission: true, maxAttempts: 3 },
    evaluationCriteria: roundData.evaluationCriteria || [
      {
        key: "functional_implementation",
        name: "Functional Implementation",
        description: "Core features working end-to-end",
        category: "functional",
        weight: 40,
        maxScore: 40,
        passingScore: 24,
        mandatory: true,
        evidenceExpected: "Working source code files and endpoints",
      },
      {
        key: "technical_architecture",
        name: "Code Quality & Architecture",
        description: "Modular structure, clean separation of concerns",
        category: "technical",
        weight: 30,
        maxScore: 30,
        passingScore: 18,
        mandatory: false,
        evidenceExpected: "Project structure and design patterns",
      },
      {
        key: "problem_fit",
        name: "Problem Understanding & Impact",
        description: "Solution addresses challenge objectives",
        category: "problem_relevance",
        weight: 30,
        maxScore: 30,
        passingScore: 18,
        mandatory: false,
        evidenceExpected: "Project documentation and workflow",
      },
    ],
    createdBy: organizerId,
  });

  await round.save();

  hackathon.reviewRoundsCreated = roundNumber;
  if (hackathon.numberOfRounds < roundNumber) {
    hackathon.numberOfRounds = roundNumber;
  }
  await hackathon.save();

  return round;
}

/**
 * START ROUND — Organizer starts or activates the round.
 */
async function startRound(hackathonId, roundId, organizerId) {
  const { hackathon, actorId } = await assertHackathonOwnerOrAdmin(hackathonId, organizerId);

  const { canEnterEvaluationStage } = require("./lifecycleService");
  const evalGate = canEnterEvaluationStage(hackathon, { isAuto: false });
  if (!evalGate.allowed) {
    const err = new Error(evalGate.reason);
    err.statusCode = 409;
    err.code = evalGate.code;
    throw err;
  }

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  round.status = "active";
  round.submissionStatus = "open";
  round.scheduleState = "open";
  round.lifecycleState = "open";
  round.blockedReason = "";
  round.activatedAt = new Date();
  if (!round.startAt) {
    round.startAt = new Date();
    const tz = resolveTimeZone(round.timezone || hackathon?.timezone);
    round.timezone = tz;
    round.startDate = formatDateInTimezone(round.startAt, tz);
    round.startTime = formatTimeInTimezone(round.startAt, tz);
  }
  await round.save();

  // Update hackathon currentReviewRound, submissionStatus, status, and lifecycleStage
  const hackUpdate = {
    currentReviewRound: round._id,
    submissionStatus: "open",
    lifecycleStage: "evaluation",
  };
  if (hackathon && hackathon.status !== "completed") {
    hackUpdate.status = "ongoing";
  }
  await Hackathon.findByIdAndUpdate(hackathonId, { $set: hackUpdate });

  // Record AuditLog
  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: actorId,
    action: "ROUND_STARTED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  // Trigger Phase 5: Round-start email notifications and in-app alerts
  try {
    const { dispatchRoundStartNotifications } = require("./roundNotificationService");
    dispatchRoundStartNotifications(round._id).catch((notifErr) => {
      console.warn("[roundEngineService] Round-start notification dispatch note:", notifErr.message);
    });
  } catch (err) {
    console.warn("[roundEngineService] Round-start notification skipped:", err.message);
  }

  return round;
}

/**
 * PAUSE ROUND — Temporarily freezes submissions and evaluations.
 */
async function pauseRound(hackathonId, roundId, organizerId) {
  const { actorId } = await assertHackathonOwnerOrAdmin(hackathonId, organizerId);
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  round.status = "paused";
  round.submissionStatus = "closed";
  await round.save();

  await Hackathon.findByIdAndUpdate(hackathonId, { submissionStatus: "closed" });

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: actorId,
    action: "ROUND_PAUSED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  return round;
}

/**
 * RESUME ROUND — Resumes an active paused round.
 */
async function resumeRound(hackathonId, roundId, organizerId) {
  const { actorId } = await assertHackathonOwnerOrAdmin(hackathonId, organizerId);
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  round.status = "active";
  round.submissionStatus = "open";
  await round.save();

  await Hackathon.findByIdAndUpdate(hackathonId, { submissionStatus: "open" });

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: actorId,
    action: "ROUND_RESUMED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  return round;
}

/**
 * STOP / COMPLETE ROUND — Closes submissions and locks round for evaluation review.
 */
async function stopRound(hackathonId, roundId, organizerId) {
  const { hackathon, actorId } = await assertHackathonOwnerOrAdmin(hackathonId, organizerId);
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  round.status = "completed";
  round.submissionStatus = "closed";
  round.completedAt = new Date();
  await round.save();

  // Clear currentReviewRound on hackathon if it matches
  if (hackathon && String(hackathon.currentReviewRound) === String(roundId)) {
    hackathon.currentReviewRound = null;
    hackathon.submissionStatus = "closed";
    await hackathon.save();
  }

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: actorId,
    action: "ROUND_COMPLETED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  return round;
}

/**
 * Validates whether a student can submit or resubmit to this round right now.
 */
async function validateSubmissionEligibility(hackathonId, roundId, teamId) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    return { eligible: false, message: "Round not found" };
  }

  if (round.status !== "active") {
    return { eligible: false, message: `Submissions are closed. Round is currently ${round.status.toUpperCase()}.` };
  }

  if (round.submissionStatus !== "open") {
    return { eligible: false, message: "Submissions are currently locked for this round by the organizer." };
  }

  const timer = computeRoundTimer(round);
  if (timer.isExpired) {
    return { eligible: false, message: "Round submission deadline has passed." };
  }

  return { eligible: true, round };
}

/**
 * Fetches round and computes timer
 */
async function getRoundTimer(hackathonId, roundId) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) throw new Error("Review round not found");
  return computeRoundTimer(round);
}

module.exports = {
  computeRoundTimer,
  getRoundTimer,
  createRound,
  startRound,
  pauseRound,
  resumeRound,
  stopRound,
  validateSubmissionEligibility,
};
