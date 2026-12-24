// =============================================
//  HackHub AI — Dynamic Multi-Round Lifecycle Service
// =============================================
// Authoritative backend state machine, prerequisite guards,
// completion validation, and dynamic timeline computation
// supporting 2, 3, or any N configured hackathon rounds.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const RoundResult = require("../models/RoundResult");
const AIReport = require("../models/AIReport");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");
const { resolveRoundRoleType } = require("./roundRoleService");
const { computeRegistrationStatus } = require("../utils/registrationTiming");
const { resolveTimeZone, toTimestampMs } = require("../utils/roundSchedule");
const { normalizeRoundDisplayTitle } = require("../config/hackathonTemplates");

const ROUND_LIFECYCLE_STATES = [
  "draft",
  "scheduled",
  "open",
  "closed",
  "evaluating",
  "qualification_pending",
  "results_published",
  "completed",
  "blocked",
];

const RESULTS_PUBLICATION_STATES = [
  "not_ready",
  "preparing",
  "awaiting_approval",
  "published",
  "completed",
];

const RESULTS_PUBLICATION_LABELS = {
  not_ready: "Not Ready",
  preparing: "Preparing",
  awaiting_approval: "Awaiting Organizer Approval",
  published: "Published",
  completed: "Completed",
};

const VALID_ROUND_TRANSITIONS = {
  draft: ["draft", "scheduled", "open", "blocked"],
  blocked: ["blocked", "draft", "scheduled", "open"],
  scheduled: ["scheduled", "draft", "open", "closed", "blocked"],
  open: ["open", "closed", "evaluating", "qualification_pending", "results_published", "completed"],
  closed: ["closed", "open", "evaluating", "qualification_pending", "results_published", "completed"],
  evaluating: ["evaluating", "closed", "qualification_pending", "results_published", "completed"],
  qualification_pending: ["qualification_pending", "evaluating", "results_published", "completed"],
  results_published: ["results_published", "completed", "qualification_pending", "evaluating"],
  completed: ["completed"],
};

function isValidRoundTransition(fromState, toState) {
  if (!toState || !ROUND_LIFECYCLE_STATES.includes(toState)) return false;
  if (!fromState || !VALID_ROUND_TRANSITIONS[fromState]) return true;
  return VALID_ROUND_TRANSITIONS[fromState].includes(toState);
}

/**
 * Computes authoritative round lifecycleState & blockedReason without relying on
 * browser time or collapsing submission deadline expiration into round completion.
 */
function computeRoundLifecycleState(round, prevRound = null, hackathon = null, now = new Date()) {
  if (!round) return { lifecycleState: "draft", blockedReason: "" };

  const nowMs = new Date(now).getTime();
  const startMs = round.startAt ? new Date(round.startAt).getTime() : null;
  const endMs = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
  const evalStartMs = round.evaluationStartAt ? new Date(round.evaluationStartAt).getTime() : null;

  // Completed round stays completed
  if (round.status === "completed" || round.lifecycleState === "completed") {
    return { lifecycleState: "completed", blockedReason: "" };
  }

  // Published results (prior to explicit final completion, or synced with it)
  if (round.resultsPublished || round.isPublished || round.lifecycleState === "results_published") {
    return { lifecycleState: "results_published", blockedReason: "" };
  }

  // Prerequisite check: Round N > 1 cannot become active/open until Round N-1 finishes
  const roundNum = Number(round.roundNumber || 1);
  if (roundNum > 1) {
    const prevDone = Boolean(
      prevRound &&
        (prevRound.status === "completed" || prevRound.lifecycleState === "completed")
    );
    if (!prevDone && round.status !== "active") {
      return {
        lifecycleState: "blocked",
        blockedReason: prevRound
          ? `Blocked until Round ${prevRound.roundNumber} (${prevRound.title || `Round ${prevRound.roundNumber}`}) completes evaluation, qualification, and results publication.`
          : `Blocked until Round ${roundNum - 1} completes.`,
      };
    }
  }

  // Submission window explicitly closed or expired after opening
  const hasOpenedOrActive =
    round.status === "active" ||
    round.lifecycleState === "closed" ||
    round.lifecycleState === "evaluating" ||
    round.lifecycleState === "qualification_pending" ||
    round.scheduleState === "closed";

  const isDeadlineExpired = Boolean(endMs !== null && nowMs > endMs);

  if (
    round.lifecycleState === "qualification_pending" ||
    (round.evaluationCompletedAt && hasOpenedOrActive && !round.resultsPublished && !round.isPublished)
  ) {
    return { lifecycleState: "qualification_pending", blockedReason: "" };
  }

  if (
    round.lifecycleState === "evaluating" ||
    (round.evaluationStartedAt && hasOpenedOrActive)
  ) {
    return { lifecycleState: "evaluating", blockedReason: "" };
  }

  if (
    round.manualClosedOverride ||
    (hasOpenedOrActive && round.submissionStatus === "closed") ||
    (hasOpenedOrActive && isDeadlineExpired) ||
    (startMs !== null && endMs !== null && nowMs > endMs && !round.manualOpenOverride)
  ) {
    if (evalStartMs !== null && nowMs >= evalStartMs) {
      return { lifecycleState: "evaluating", blockedReason: "" };
    }
    return { lifecycleState: "closed", blockedReason: "" };
  }

  // Active & open submissions
  if (
    round.status === "active" &&
    round.submissionStatus === "open" &&
    (startMs === null || nowMs >= startMs || Boolean(round.manualOpenOverride))
  ) {
    return { lifecycleState: "open", blockedReason: "" };
  }

  // Scheduled future window (only when persisted schedule timestamps actually exist)
  if (startMs !== null || endMs !== null) {
    return { lifecycleState: "scheduled", blockedReason: "" };
  }

  return { lifecycleState: "draft", blockedReason: "" };
}

/**
 * Verifies prerequisites before marking a round completed.
 * A round CANNOT be marked completed merely because its submission deadline elapsed.
 */
async function checkRoundCompletionPrerequisites(round, hackathonId, options = {}) {
  if (!round) return { allowed: false, reasons: ["Round not found."] };
  const reasons = [];

  if (round.status === "upcoming" || round.lifecycleState === "draft" || round.lifecycleState === "blocked") {
    reasons.push(`Round ${round.roundNumber} has not started yet.`);
  }

  // Submissions must be closed (or deadline passed) unless explicitly overridden
  const nowMs = Date.now();
  const endMs = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
  const deadlinePassed = endMs !== null && nowMs > endMs;
  if (round.submissionStatus === "open" && !deadlinePassed && !options.allowOpenSubmissions) {
    reasons.push("Submissions are still open. Close submissions or wait for the deadline before completing the round.");
  }

  // If results are already published, completion is permitted
  const hasPublishedResults = Boolean(round.resultsPublished || round.isPublished);
  if (hasPublishedResults) {
    return { allowed: reasons.length === 0, reasons };
  }

  // Check if any submissions exist in this round
  const eligibleSubsCount = await Submission.countDocuments({
    hackathon: hackathonId,
    $or: [{ round: round._id }, { roundNumber: round.roundNumber }, { "roundSubmissions.round": round._id }],
    status: { $ne: "draft" },
  }).catch(() => 0);

  if (eligibleSubsCount > 0 && !options.force) {
    // Verify at least qualification / results published before completing
    const publishedDoc = await RoundResult.findOne({
      hackathon: hackathonId,
      reviewRound: round._id,
      status: "published",
    })
      .select("_id")
      .lean()
      .catch(() => null);

    if (!publishedDoc) {
      reasons.push(
        `Round ${round.roundNumber} has ${eligibleSubsCount} submitted project(s). Run evaluation, finalize qualification, and publish results before completing this round.`
      );
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    hasSubmissions: eligibleSubsCount > 0,
  };
}

/**
 * Marks evaluation finished for a round once all eligible submissions have been evaluated,
 * advancing evaluating -> qualification_pending (never fired just because an eval job began).
 */
async function markRoundEvaluationCompleted(hackathonId, roundId, actorId = null) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round || round.status === "completed" || round.resultsPublished || round.isPublished) {
    return round;
  }
  const now = new Date();
  round.submissionStatus = "closed";
  round.scheduleState = "closed";
  round.evaluationStartedAt = round.evaluationStartedAt || now;
  round.evaluationCompletedAt = round.evaluationCompletedAt || now;
  round.lifecycleState = "qualification_pending";
  round.resultsPublicationStatus = "awaiting_approval";
  round.blockedReason = "";
  await round.save();

  await AuditLog.create({
    hackathon: hackathonId,
    round: round._id,
    actor: actorId,
    action: "ROUND_EVALUATION_COMPLETED",
    details: { roundNumber: round.roundNumber, completedAt: now.toISOString() },
  }).catch(() => {});

  try {
    const { dispatchEvaluationCompletedNotifications } = require("./roundNotificationService");
    await dispatchEvaluationCompletedNotifications(round._id).catch(() => {});
  } catch (_) {}

  return round;
}

/**
 * Records that qualification calculations/decisions are prepared for a round
 * WITHOUT falsely marking results published or unlocking subsequent rounds.
 */
async function markRoundQualificationCompleted(hackathonId, roundId, actorId = null) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) return null;
  if (round.status === "completed" || round.resultsPublished || round.isPublished) {
    return round;
  }
  const now = new Date();
  round.submissionStatus = "closed";
  round.scheduleState = "closed";
  round.evaluationStartedAt = round.evaluationStartedAt || now;
  round.evaluationCompletedAt = round.evaluationCompletedAt || now;
  round.qualificationCompleted = true;
  round.qualificationCompletedAt = round.qualificationCompletedAt || now;
  round.lifecycleState = "qualification_pending";
  round.resultsPublicationStatus = "awaiting_approval";
  round.blockedReason = "";
  await round.save();

  await AuditLog.create({
    hackathon: hackathonId,
    round: round._id,
    actor: actorId,
    action: "ROUND_QUALIFICATION_PREPARED",
    details: { roundNumber: round.roundNumber, preparedAt: now.toISOString() },
  }).catch(() => {});

  return round;
}

/**
 * Transitions a round into "evaluating" state and records timestamps + audit log.
 */
async function startRoundEvaluation(hackathonId, roundId, actorId = null, source = "manual") {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  if (round.status === "completed" || round.lifecycleState === "completed") {
    const err = new Error(`Round ${round.roundNumber} is already completed.`);
    err.statusCode = 400;
    throw err;
  }

  const hackathon = await Hackathon.findById(hackathonId);
  const now = new Date();
  const prevRound =
    Number(round.roundNumber || 1) > 1
      ? await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: Number(round.roundNumber) - 1 })
      : null;

  const computed = computeRoundLifecycleState(round, prevRound, hackathon, now);
  if (computed.lifecycleState === "blocked") {
    const err = new Error(computed.blockedReason || "Previous round must be completed first.");
    err.statusCode = 409;
    throw err;
  }

  round.status = "active";
  round.submissionStatus = "closed";
  round.scheduleState = "closed";
  round.manualClosedOverride = source === "manual" ? true : round.manualClosedOverride;
  round.lifecycleState = "evaluating";
  if (!round.resultsPublished && !round.isPublished && !["awaiting_approval", "published", "completed"].includes(round.resultsPublicationStatus)) {
    round.resultsPublicationStatus = "preparing";
  }
  round.blockedReason = "";
  round.evaluationStartedAt = round.evaluationStartedAt || now;
  await round.save();

  if (hackathon) {
    hackathon.currentReviewRound = round._id;
    hackathon.submissionStatus = "closed";
    if (hackathon.lifecycleStage === "problem_allocation" && hackathon.problemAllocationStatus === "confirmed") {
      hackathon.lifecycleStage = "evaluation";
    }
    await hackathon.save();
  }

  await AuditLog.create({
    hackathon: hackathonId,
    round: round._id,
    actor: actorId,
    action: "ROUND_EVALUATION_STARTED",
    details: { roundNumber: round.roundNumber, source, startedAt: now.toISOString() },
  }).catch(() => {});

  if (actorId) {
    await LifecycleEvent.create({
      hackathon: hackathonId,
      actor: actorId,
      eventType: "round_evaluation_started",
      previousStage: "closed",
      newStage: "evaluating",
      reason: `Evaluation started for Round ${round.roundNumber} (${round.title}) via ${source}.`,
    }).catch(() => {});
  }

  return round;
}

/**
 * Updates hackathon completion when all configured rounds are finished.
 */
async function syncHackathonCompletionAfterRound(hackathonId, completedRound, actorId = null) {
  const [hackathon, allRounds] = await Promise.all([
    Hackathon.findById(hackathonId),
    ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }),
  ]);
  if (!hackathon || !allRounds || allRounds.length === 0) return { hackathon, allRoundsCompleted: false, nextRound: null };

  const finalRound = allRounds[allRounds.length - 1] || null;
  const finalResultsPublished = Boolean(finalRound && (finalRound.resultsPublished || finalRound.isPublished));
  const allCompleted =
    allRounds.every((r) => r.status === "completed" || r.lifecycleState === "completed") && finalResultsPublished;

  const nextRound = allRounds.find(
    (r) => Number(r.roundNumber) > Number(completedRound?.roundNumber || 0) && r.status !== "completed"
  ) || null;

  // Unlock next round from blocked -> scheduled/draft so organizer/scheduler can open it
  if (nextRound && nextRound.lifecycleState === "blocked") {
    const nextState = computeRoundLifecycleState(nextRound, completedRound, hackathon, new Date());
    nextRound.lifecycleState = nextState.lifecycleState;
    nextRound.blockedReason = "";
    await nextRound.save().catch(() => {});
  }

  if (hackathon.currentReviewRound && completedRound && String(hackathon.currentReviewRound) === String(completedRound._id)) {
    hackathon.currentReviewRound = null;
  }
  hackathon.submissionStatus = "closed";

  if (allCompleted) {
    hackathon.lifecycleStage = "completed";
    hackathon.status = "completed";
  } else if (hackathon.lifecycleStage === "problem_allocation" && hackathon.problemAllocationStatus === "confirmed") {
    hackathon.lifecycleStage = "evaluation";
  }
  await hackathon.save();

  if (allCompleted) {
    await AuditLog.create({
      hackathon: hackathonId,
      round: completedRound?._id || null,
      actor: actorId,
      action: "HACKATHON_ALL_ROUNDS_COMPLETED",
      details: {
        totalRounds: allRounds.length,
        finalRoundNumber: completedRound?.roundNumber,
      },
    }).catch(() => {});
  }

  return { hackathon, allRoundsCompleted: allCompleted, nextRound };
}

/**
 * Transitions a round after qualification + results publication.
 * By default (`markCompleted !== false`) advances results_published -> completed
 * so Round N+1 unlocks seamlessly, or leaves in `results_published` if explicitly requested.
 */
async function markRoundResultsPublishedAndComplete(hackathonId, roundId, actorId = null, options = {}) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) return null;

  const now = options.now ? new Date(options.now) : new Date();
  round.submissionStatus = "closed";
  round.scheduleState = "closed";
  round.isPublished = true;
  round.resultsPublished = true;
  round.resultsPublishedBy = actorId || round.resultsPublishedBy || null;
  round.resultsPublishedAt = round.resultsPublishedAt || now;
  round.qualificationCompleted = true;
  round.qualificationCompletedAt = round.qualificationCompletedAt || now;
  round.evaluationCompletedAt = round.evaluationCompletedAt || now;
  round.blockedReason = "";

  if (options.markCompleted === false) {
    round.lifecycleState = "results_published";
    round.resultsPublicationStatus = "published";
  } else {
    round.lifecycleState = "completed";
    round.status = "completed";
    round.resultsPublicationStatus = "completed";
    round.completedAt = round.completedAt || now;
  }

  await round.save();

  if (round.lifecycleState === "completed") {
    const syncInfo = await syncHackathonCompletionAfterRound(hackathonId, round, actorId);
    return { round, ...syncInfo };
  }
  return { round, hackathon: await Hackathon.findById(hackathonId), allRoundsCompleted: false, nextRound: null };
}

/**
 * Builds the canonical dynamic lifecycle timeline across pre-round stages,
 * any number N of configured rounds (with round sub-stages), and final completion.
 */
function buildDynamicHackathonTimeline(hackathon, reviewRounds = [], now = new Date(), roundMetadata = {}) {
  const sortedRounds = [...(reviewRounds || [])].sort(
    (a, b) => Number(a.roundNumber || 0) - Number(b.roundNumber || 0)
  );
  const timezone =
    hackathon?.timezone && hackathon.timezone !== "UTC"
      ? resolveTimeZone(hackathon.timezone)
      : "Asia/Kolkata";
  const stage = hackathon?.lifecycleStage || "draft";
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();

  const STAGE_ORDER_MAP = {
    draft: 0,
    registration_open: 1,
    registration_closed: 2,
    team_finalization: 3,
    hackathon_active: 4,
    problem_allocation: 5,
    evaluation: 6,
    results: 7,
    completed: 8,
  };
  const currentHackStageIdx = STAGE_ORDER_MAP[stage] ?? 0;
  const anyRoundActiveOrDone = sortedRounds.some(
    (r) => r.status === "active" || r.status === "completed" || r.submissionStatus === "open"
  );
  const regStartMs = toTimestampMs(hackathon?.registrationStartAt);
  const regEndMs = toTimestampMs(hackathon?.registrationDeadline);
  const hackStartMs = toTimestampMs(hackathon?.hackathonStart);
  const liveRegStatus = computeRegistrationStatus(hackathon, nowDate);

  const isRegOpenPast =
    currentHackStageIdx >= 3 ||
    liveRegStatus === "closed" ||
    liveRegStatus === "full";
  const isRegOpenActive = !isRegOpenPast && liveRegStatus === "open";

  const isRegClosedPast = currentHackStageIdx >= 3;
  const isRegClosedActive =
    !isRegClosedPast && (liveRegStatus === "closed" || liveRegStatus === "full");

  const isTeamFinPast = currentHackStageIdx >= 4;
  const isTeamFinActive = !isTeamFinPast && stage === "team_finalization";

  // Hackathon Start becomes completed ONLY after transitioning into problem_allocation or later
  // (never merely because Round 1 auto-open fired at hackathonStart timestamp).
  const isHackStartPast = currentHackStageIdx >= 5;
  const isHackStartActive = !isHackStartPast && stage === "hackathon_active";

  const preMeta = roundMetadata.__preStages || {};
  const eligibleTeamsCount = Number(preMeta.eligibleTeamsCount ?? 0);
  const unfinalizedTeamsCount = Number(preMeta.unfinalizedTeamsCount ?? 0);
  const allocatedTeamsCount = Number(preMeta.allocatedTeamsCount ?? 0);
  const unassignedTeamsCount =
    preMeta.unassignedTeamsCount !== undefined
      ? Number(preMeta.unassignedTeamsCount)
      : Math.max(0, eligibleTeamsCount - allocatedTeamsCount);
  const hasTeamAllocationMeta = preMeta.eligibleTeamsCount !== undefined;
  const isAllocationVerifiedOnTeams = hasTeamAllocationMeta
    ? eligibleTeamsCount > 0 && unassignedTeamsCount === 0
    : hackathon?.problemAllocationStatus === "confirmed";

  // Problem Allocation NEVER becomes completed at Hackathon Start, team existence, or round state alone.
  // It requires reaching problem_allocation (or later) AND confirmed allocation with zero unassigned eligible teams.
  const isProbAllocVerifiedCompleted =
    currentHackStageIdx >= 5 &&
    hackathon?.problemAllocationStatus === "confirmed" &&
    isAllocationVerifiedOnTeams;
  const isProbAllocPast = isProbAllocVerifiedCompleted;
  const isProbAllocActive = !isProbAllocPast && stage === "problem_allocation";

  // Six Canonical Pre-Round Stages
  const preStages = [
    {
      key: "hackathon_created",
      label: "Hackathon Created",
      category: "setup",
      status: "completed",
      stateLabel: stage === "draft" ? "Draft / Configuring" : "Completed",
      description: "Hackathon configured with domain, rules, and rounds.",
      timestamp: hackathon?.createdAt || null,
      timezone,
    },
    {
      key: "registration_open",
      label: "Registration Open",
      category: "setup",
      status: isRegOpenPast ? "completed" : isRegOpenActive ? "active" : "upcoming",
      stateLabel: isRegOpenPast
        ? "Completed"
        : isRegOpenActive
          ? "Open"
          : regStartMs && regStartMs > nowMs
            ? "Scheduled"
            : "Upcoming",
      description: "Participants register individually or with teams.",
      startAt: hackathon?.registrationStartAt || null,
      endAt: hackathon?.registrationDeadline || null,
      timezone,
    },
    {
      key: "registration_closed",
      label: "Registration Closed",
      category: "setup",
      status: isRegClosedPast ? "completed" : isRegClosedActive ? "active" : "upcoming",
      stateLabel: isRegClosedPast
        ? "Completed"
        : isRegClosedActive
          ? "Closed"
          : regEndMs && regEndMs > nowMs
            ? "Scheduled"
            : "Upcoming",
      description: "Registration deadline passed; entries locked.",
      startAt: hackathon?.registrationDeadline || null,
      endAt: hackathon?.registrationDeadline || null,
      timezone,
    },
    {
      key: "team_finalization",
      label: "Team Formation & Finalisation",
      category: "setup",
      status: isTeamFinPast ? "completed" : isTeamFinActive ? "active" : "upcoming",
      stateLabel: isTeamFinPast
        ? "Completed"
        : isTeamFinActive
          ? preMeta.unfinalizedTeamsCount > 0
            ? "Pending Finalisation"
            : "In Progress"
          : "Not Started",
      description: "Teams formed, verified, and finalized by organizer.",
      timezone,
    },
    {
      key: "hackathon_active",
      label: "Hackathon Start",
      category: "setup",
      status: isHackStartPast ? "completed" : isHackStartActive ? "active" : "upcoming",
      stateLabel: isHackStartPast
        ? "Completed"
        : isHackStartActive
          ? "Active"
          : hackStartMs && hackStartMs > nowMs
            ? "Scheduled"
            : "Upcoming",
      description: "Official hackathon kickoff and build phase active.",
      startAt: hackathon?.hackathonStart || null,
      endAt: hackathon?.hackathonEnd || null,
      timezone,
    },
    {
      key: "problem_allocation",
      label: "Problem Allocation",
      category: "setup",
      status: isProbAllocPast ? "completed" : isProbAllocActive ? "active" : "upcoming",
      stateLabel: isProbAllocPast
        ? "Completed"
        : isProbAllocActive
          ? hackathon?.problemAllocationStatus === "confirmed"
            ? "Confirmed"
            : hackathon?.problemAllocationStatus === "previewed"
              ? "Preview Ready"
              : "Pending Allocation"
          : "Locked",
      description: "Problem statements allocated to finalized teams.",
      allocatedTeamsCount,
      unassignedTeamsCount,
      eligibleTeamsCount,
      timezone,
    },
  ];

  // Dynamic Rounds + Sub-stages (4 distinct stages per round) + Authoritative Per-Round Telemetry
  let prevRound = null;
  let completedCheckpoints = preStages.filter((s) => s.status === "completed").length;
  let activeCheckpoints = preStages.filter((s) => s.status === "active").length;
  let upcomingCheckpoints = preStages.filter((s) => s.status === "upcoming").length;
  let blockedCheckpoints = preStages.filter((s) => s.status === "blocked").length;
  let totalCheckpoints = preStages.length;
  const totalRoundsCount = sortedRounds.length;

  const roundsTimeline = sortedRounds.map((r, rIdx) => {
    const computed = computeRoundLifecycleState(r, prevRound, hackathon, now);
    const lState = computed.lifecycleState;
    const meta = roundMetadata[String(r._id)] || {};
    const rolePolicy = resolveRoundRoleType(r, sortedRounds);
    const displayRoundTitle =
      normalizeRoundDisplayTitle(r.title, r.roundNumber, hackathon?.hackathonType) || `Round ${r.roundNumber}`;
    const prevDisplayRoundTitle = prevRound
      ? normalizeRoundDisplayTitle(prevRound.title, prevRound.roundNumber, hackathon?.hackathonType) || `Round ${prevRound.roundNumber}`
      : "";
    const isFinalRound = rIdx === totalRoundsCount - 1;
    const nextRoundObj = sortedRounds[rIdx + 1] || null;
    const nextRoundNum = Number(r.roundNumber || rIdx + 1) + 1;

    // Evaluation method resolution directly from configured round + round role policy
    let evaluationMethod = "Judge Evaluation";
    let evaluationMethodKey = "judge";
    if (rolePolicy.isRound1MentorOnly || r.evaluatorType === "ai") {
      evaluationMethod = "AI Evaluation";
      evaluationMethodKey = "ai";
    } else if (isFinalRound || rolePolicy.isFinalJury) {
      evaluationMethod = "Independent Jury Evaluation";
      evaluationMethodKey = "jury";
    } else if (r.evaluatorType === "hybrid") {
      evaluationMethod = "AI + Judge Evaluation";
      evaluationMethodKey = "hybrid";
    }

    const totalEligible =
      typeof meta.totalEligible === "number"
        ? meta.totalEligible
        : typeof preMeta.eligibleTeamsCount === "number"
          ? preMeta.eligibleTeamsCount
          : 0;
    const submittedCount = typeof meta.submittedCount === "number" ? meta.submittedCount : 0;
    const pendingSubCount = Math.max(0, totalEligible - submittedCount);
    const submissionPct =
      totalEligible > 0 ? Math.min(100, Math.round((submittedCount / totalEligible) * 100)) : 0;

    const evaluatedCount = typeof meta.evaluatedCount === "number" ? meta.evaluatedCount : 0;
    const failedEvalCount = typeof meta.failedCount === "number" ? meta.failedCount : 0;
    const exceptionCount = typeof meta.exceptionCount === "number" ? meta.exceptionCount : 0;
    const pendingEvalBase = submittedCount > 0 ? submittedCount : totalEligible;
    const pendingEvalCount = Math.max(0, pendingEvalBase - evaluatedCount);
    const evaluationPct =
      pendingEvalBase > 0 ? Math.min(100, Math.round((evaluatedCount / pendingEvalBase) * 100)) : 0;

    const qualifiedCount = typeof meta.qualifiedCount === "number" ? meta.qualifiedCount : null;
    const notQualifiedCount =
      typeof meta.notQualifiedCount === "number"
        ? meta.notQualifiedCount
        : qualifiedCount !== null && totalEligible > 0
          ? Math.max(0, totalEligible - qualifiedCount)
          : null;

    const hasPublishedRecord = Boolean(r.resultsPublished || r.isPublished || meta.hasPublishedResult || lState === "results_published");
    const isCompleted = lState === "completed";
    const isResultsPublished = (isCompleted && hasPublishedRecord) || lState === "results_published" || hasPublishedRecord;
    const isQualDone = isCompleted || isResultsPublished || Boolean(r.qualificationCompleted);
    const isQualActive = !isQualDone && lState === "qualification_pending";
    const isEvalDone =
      isCompleted || isResultsPublished || isQualDone || isQualActive || Boolean(r.evaluationCompletedAt);
    const isEvalActive = !isEvalDone && lState === "evaluating";
    const isClosed = isEvalDone || isEvalActive || lState === "closed";
    const isOpen = isClosed || lState === "open";
    const isBlocked = lState === "blocked";

    // Authoritative 5-state Results Publication resolution (NEVER inferred Published without DB record!)
    let resultsPubKey = "not_ready";
    if (isCompleted && hasPublishedRecord) {
      resultsPubKey = "completed";
    } else if (hasPublishedRecord || lState === "results_published") {
      resultsPubKey = r.resultsPublicationStatus === "completed" ? "completed" : "published";
    } else if (
      r.resultsPublicationStatus === "awaiting_approval" ||
      isQualDone ||
      isQualActive
    ) {
      resultsPubKey = "awaiting_approval";
    } else if (
      r.resultsPublicationStatus === "preparing" ||
      isEvalActive ||
      Boolean(meta.previewAvailable)
    ) {
      resultsPubKey = "preparing";
    } else if (
      r.resultsPublicationStatus &&
      ["not_ready", "preparing", "awaiting_approval"].includes(r.resultsPublicationStatus)
    ) {
      resultsPubKey = r.resultsPublicationStatus;
    }

    const resultsPubLabel = RESULTS_PUBLICATION_LABELS[resultsPubKey] || "Not Ready";

    const subStages = [
      {
        key: `round_${r.roundNumber}_submissions`,
        label: isFinalRound
          ? isClosed
            ? "Final Submissions Closed"
            : "Final Submissions"
          : isClosed
            ? "Submissions Closed"
            : "Submissions Open",
        stateLabel: isClosed ? "Closed" : isOpen ? "Open" : isBlocked ? "Blocked" : r.startAt ? "Scheduled" : "Upcoming",
        status: isClosed ? "completed" : isOpen ? "active" : isBlocked ? "blocked" : "upcoming",
        startAt: r.startAt || null,
        endAt: r.endAt || r.deadline || null,
      },
      {
        key: `round_${r.roundNumber}_evaluation`,
        label: evaluationMethod,
        stateLabel: isEvalDone ? "Completed" : isEvalActive ? "In Progress" : isBlocked ? "Blocked" : isClosed ? "Ready" : "Upcoming",
        status: isEvalDone ? "completed" : isEvalActive ? "active" : isBlocked ? "blocked" : "upcoming",
        startAt: r.evaluationStartAt || null,
        endAt: r.evaluationEndAt || null,
      },
      {
        key: `round_${r.roundNumber}_qualification`,
        label: isFinalRound ? "Final Results Preparation" : "Qualification",
        stateLabel: isQualDone ? "Finalized" : isQualActive ? "Pending Review" : isBlocked ? "Blocked" : "Upcoming",
        status: isQualDone ? "completed" : isQualActive ? "active" : isBlocked ? "blocked" : "upcoming",
        completedAt: r.qualificationCompletedAt || null,
      },
      {
        key: `round_${r.roundNumber}_results_publication`,
        label: isFinalRound ? "Final Results Publication" : "Results Publication",
        stateLabel: resultsPubLabel,
        resultsPublicationStatus: resultsPubKey,
        status: isResultsPublished
          ? "completed"
          : isQualDone || isQualActive || resultsPubKey === "awaiting_approval" || resultsPubKey === "preparing"
            ? "active"
            : isBlocked
              ? "blocked"
              : "upcoming",
        scheduledAt: r.resultsAnnouncementAt || null,
        publishedAt: meta.resultsPublishedAt || r.resultsPublishedAt || null,
        publishedBy: meta.resultsPublishedBy || r.resultsPublishedBy || null,
      },
    ];

    totalCheckpoints += subStages.length;
    completedCheckpoints += subStages.filter((s) => s.status === "completed").length;
    activeCheckpoints += subStages.filter((s) => s.status === "active").length;
    upcomingCheckpoints += subStages.filter((s) => s.status === "upcoming").length;
    blockedCheckpoints += subStages.filter((s) => s.status === "blocked").length;

    let evaluationStatusLabel = "Not Started";
    if (isEvalDone) evaluationStatusLabel = exceptionCount > 0 ? "Exception Review Required" : "Completed";
    else if (meta.batchStatus === "queued") evaluationStatusLabel = "Queued";
    else if (isEvalActive || meta.batchStatus === "running") evaluationStatusLabel = evaluationMethodKey === "ai" ? "Processing" : "In Progress";
    else if (isClosed) evaluationStatusLabel = "Ready for Evaluation";

    let qualificationStatusLabel = "Not Started";
    if (isResultsPublished) qualificationStatusLabel = "Published";
    else if (isQualDone) qualificationStatusLabel = "Awaiting Organizer Approval";
    else if (isQualActive) qualificationStatusLabel = "Ready for Preview";
    else if (isEvalActive || isClosed) qualificationStatusLabel = "Awaiting Evaluation";

    const resultsStatus = resultsPubKey;

    let nextRoundStatus = "locked";
    if (isFinalRound) {
      nextRoundStatus = isCompleted && isResultsPublished ? "completed" : "final_round";
    } else if (nextRoundObj && (nextRoundObj.status === "active" || nextRoundObj.submissionStatus === "open")) {
      nextRoundStatus = "active";
    } else if (isCompleted) {
      nextRoundStatus = "unlocked";
    } else if (isResultsPublished) {
      nextRoundStatus = "eligible_to_unlock";
    }

    // Conditional organizer round actions permitted for this exact round state & method
    const availableActions = [];
    if (!isCompleted) availableActions.push("edit_schedule");
    if (!isBlocked && !isCompleted) {
      if (lState === "draft" || lState === "scheduled" || lState === "closed") {
        availableActions.push("open_submissions");
      }
      if (lState === "open") {
        availableActions.push("close_submissions");
      }
      if (["closed", "evaluating"].includes(lState) && evaluationMethodKey === "ai") {
        availableActions.push("start_ai_evaluation");
      }
      if (["closed", "evaluating", "qualification_pending"].includes(lState) && (evaluationMethodKey === "judge" || evaluationMethodKey === "hybrid")) {
        availableActions.push("monitor_judge_evaluation");
      }
      if (["closed", "evaluating", "qualification_pending"].includes(lState) && evaluationMethodKey === "jury") {
        availableActions.push("monitor_jury_evaluation");
      }
      if (evaluatedCount > 0 || isEvalDone || isEvalActive) {
        availableActions.push("view_reports");
      }
      if (!isFinalRound && (isEvalDone || lState === "qualification_pending")) {
        availableActions.push("manage_qualification");
      }
      if ((isQualDone || isQualActive || isEvalDone) && !isResultsPublished) {
        availableActions.push("publish_results");
      }
      if (!isFinalRound && isResultsPublished && !isCompleted) {
        availableActions.push("unlock_next_round");
      }
      if (isResultsPublished && !isCompleted) {
        availableActions.push("complete_round");
      }
    }

    let statusExplanation = "";
    if (isCompleted) {
      if (isFinalRound) {
        statusExplanation = `Round ${r.roundNumber} completed.${
          qualifiedCount !== null ? ` ${qualifiedCount} finalist team${qualifiedCount === 1 ? "" : "s"} finalized.` : ""
        }`;
      } else {
        statusExplanation = `Round ${r.roundNumber} completed.${
          qualifiedCount !== null
            ? ` ${qualifiedCount} team${qualifiedCount === 1 ? "" : "s"} qualified for Round ${nextRoundNum}.`
            : ""
        }`;
      }
    } else if (isBlocked) {
      statusExplanation =
        computed.blockedReason ||
        (prevRound
          ? `Blocked until Round ${prevRound.roundNumber} (${prevDisplayRoundTitle}) completes evaluation, qualification, and results publication.`
          : `Blocked until Round ${Number(r.roundNumber) - 1} completes evaluation, qualification, and results publication.`);
    } else if (lState === "qualification_pending") {
      statusExplanation = isFinalRound
        ? `${evaluationMethod} complete. Consolidate final jury scores, obtain organizer approval, and publish final results.`
        : `${evaluationMethod} complete. Review qualification preview and explicitly publish results.`;
    } else if (lState === "evaluating") {
      statusExplanation = `Submission window closed. ${evaluationMethod} is currently in progress.`;
    } else if (lState === "closed") {
      statusExplanation =
        evaluationMethodKey === "ai"
          ? "Submission window closed. Organizer can start AI Evaluation in the Evaluation Center."
          : `Submission window closed. Ready for ${evaluationMethod}.`;
    } else if (lState === "results_published") {
      statusExplanation = isFinalRound
        ? `Final results published. Mark round completed to conclude the hackathon.`
        : `Round ${r.roundNumber} results published. Eligible to unlock Round ${nextRoundNum}.`;
    } else if (lState === "open") {
      statusExplanation = `Submissions are currently open for ${displayRoundTitle}.`;
    } else if (prevRound) {
      statusExplanation = `Will open after Round ${prevRound.roundNumber} qualification and results publication.`;
    } else if (r.startAt) {
      statusExplanation = "Scheduled to open at the configured start time.";
    } else {
      statusExplanation = "Configure schedule dates in Manage Lifecycle to schedule this round.";
    }

    const effectiveRoundTz = resolveTimeZone(r.timezone || timezone);
    const { formatDateInTimezone, formatTimeInTimezone } = require("./reviewRoundService");
    const canonicalEndRaw = r.endAt || r.deadline || null;

    roundNode = {
      _id: r._id,
      roundNumber: r.roundNumber,
      title: displayRoundTitle,
      description: r.description || r.purpose || "",
      roundType: r.roundType,
      evaluatorType: r.evaluatorType,
      evaluationMethod,
      evaluationMethodKey,
      submissionType: r.submissionType,
      roundMode: r.roundMode || "online",
      status: r.status,
      submissionStatus: r.submissionStatus,
      scheduleState: r.scheduleState,
      scheduleConfigured: Boolean(r.startAt && canonicalEndRaw),
      lifecycleState: lState,
      blockedReason: computed.blockedReason || r.blockedReason || "",
      statusExplanation,
      qualifiedCount,
      isFinalRound,
      isPublished: isResultsPublished,
      resultsPublicationStatus: resultsPubKey,
      resultsPublicationLabel: resultsPubLabel,
      resultsPublishedBy: meta.resultsPublishedBy || r.resultsPublishedBy || null,
      startAt: r.startAt ? new Date(r.startAt).toISOString() : null,
      endAt: canonicalEndRaw ? new Date(canonicalEndRaw).toISOString() : null,
      deadline: canonicalEndRaw ? new Date(canonicalEndRaw).toISOString() : null,
      startDate: r.startAt ? formatDateInTimezone(r.startAt, effectiveRoundTz) : "",
      startTime: r.startAt ? formatTimeInTimezone(r.startAt, effectiveRoundTz) : "",
      endDate: canonicalEndRaw ? formatDateInTimezone(canonicalEndRaw, effectiveRoundTz) : "",
      endTime: canonicalEndRaw ? formatTimeInTimezone(canonicalEndRaw, effectiveRoundTz) : "",
      evaluationStartAt: r.evaluationStartAt ? new Date(r.evaluationStartAt).toISOString() : null,
      evaluationStartDate: r.evaluationStartAt ? formatDateInTimezone(r.evaluationStartAt, effectiveRoundTz) : "",
      evaluationStartTime: r.evaluationStartAt ? formatTimeInTimezone(r.evaluationStartAt, effectiveRoundTz) : "",
      evaluationEndAt: r.evaluationEndAt ? new Date(r.evaluationEndAt).toISOString() : null,
      evaluationEndDate: r.evaluationEndAt ? formatDateInTimezone(r.evaluationEndAt, effectiveRoundTz) : "",
      evaluationEndTime: r.evaluationEndAt ? formatTimeInTimezone(r.evaluationEndAt, effectiveRoundTz) : "",
      resultsAnnouncementAt: r.resultsAnnouncementAt ? new Date(r.resultsAnnouncementAt).toISOString() : null,
      resultsAnnouncementDate: r.resultsAnnouncementAt ? formatDateInTimezone(r.resultsAnnouncementAt, effectiveRoundTz) : "",
      resultsAnnouncementTime: r.resultsAnnouncementAt ? formatTimeInTimezone(r.resultsAnnouncementAt, effectiveRoundTz) : "",
      resultsPublishedAt: meta.resultsPublishedAt || r.resultsPublishedAt || null,
      durationHours: r.durationHours || null,
      durationMinutes: r.durationMinutes || null,
      timezone: effectiveRoundTz,
      submissionsMetrics: {
        totalEligible,
        submittedCount,
        pendingCount: pendingSubCount,
        completionPct: submissionPct,
      },
      evaluationMetrics: {
        method: evaluationMethod,
        statusLabel: evaluationStatusLabel,
        evaluatedCount,
        pendingCount: pendingEvalCount,
        exceptionCount,
        failedCount: failedEvalCount,
        completionPct: evaluationPct,
        batchStatus: meta.batchStatus || null,
      },
      qualificationMetrics: {
        statusLabel: qualificationStatusLabel,
        evaluatedCount,
        qualifiedCount,
        notQualifiedCount,
        pendingCount: pendingEvalCount,
        previewAvailable: Boolean(meta.previewAvailable),
        published: isResultsPublished,
      },
      resultsStatus,
      nextRoundStatus,
      availableActions,
      subStages,
    };

    prevRound = { ...r, lifecycleState: lState };
    return roundNode;
  });

  const finalRoundNode = roundsTimeline[roundsTimeline.length - 1] || null;
  const allRoundsCompleted =
    roundsTimeline.length > 0 && roundsTimeline.every((r) => r.lifecycleState === "completed");
  const hackathonCompleted =
    roundsTimeline.length > 0
      ? allRoundsCompleted && Boolean(finalRoundNode?.isPublished)
      : stage === "completed" || hackathon?.status === "completed";

  const postStages = [
    {
      key: "completed",
      label: "Hackathon Completed",
      category: "completion",
      status: hackathonCompleted ? "completed" : "upcoming",
      stateLabel: hackathonCompleted
        ? "Completed"
        : finalRoundNode?.resultsPublicationStatus === "published"
          ? "Final Results Published"
          : "Upcoming",
      description: "Final submissions evaluated, scores consolidated, final results published, and hackathon concluded.",
      timestamp: hackathonCompleted ? hackathon?.completedAt || finalRoundNode?.resultsPublishedAt || null : null,
      timezone,
    },
  ];

  totalCheckpoints += postStages.length;
  completedCheckpoints += postStages.filter((s) => s.status === "completed").length;
  activeCheckpoints += postStages.filter((s) => s.status === "active").length;
  upcomingCheckpoints += postStages.filter((s) => s.status === "upcoming").length;

  const progressPct = totalCheckpoints > 0 ? Math.round((completedCheckpoints / totalCheckpoints) * 100) : 0;

  const completedPreStagesCount = preStages.filter((s) => s.status === "completed").length;
  const completedRoundsCount = roundsTimeline.filter((r) => r.lifecycleState === "completed").length;
  const totalStagesCount = totalCheckpoints;
  const completedStagesCount = completedCheckpoints;

  const activeRound =
    roundsTimeline.find((r) =>
      ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(r.lifecycleState)
    ) || null;

  const nextEligibleRound =
    roundsTimeline.find((r) => ["scheduled", "draft"].includes(r.lifecycleState)) || null;

  // Determine human-readable current stage & next upcoming stage across full lifecycle
  const allLinearStages = [
    ...preStages.map((s) => ({ key: s.key, label: s.label, status: s.status })),
    ...roundsTimeline.map((r) => ({
      key: `round_${r.roundNumber}`,
      label: `Round ${r.roundNumber} — ${r.title}`,
      status:
        r.lifecycleState === "completed"
          ? "completed"
          : ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(r.lifecycleState)
            ? "active"
            : r.lifecycleState === "blocked"
              ? "blocked"
              : "upcoming",
    })),
    ...postStages.map((s) => ({ key: s.key, label: s.label, status: s.status })),
  ];
  const currentLinear = allLinearStages.find((s) => s.status === "active") || allLinearStages[completedStagesCount] || allLinearStages[allLinearStages.length - 1];
  const nextLinearIdx = currentLinear ? allLinearStages.findIndex((s) => s.key === currentLinear.key) + 1 : 1;
  const nextLinear = nextLinearIdx >= 0 && nextLinearIdx < allLinearStages.length ? allLinearStages[nextLinearIdx] : null;

  return {
    serverTime: new Date(now).toISOString(),
    timezone,
    totalRounds: roundsTimeline.length,
    completedRoundsCount,
    totalPreStagesCount: preStages.length,
    completedPreStagesCount,
    totalStagesCount,
    completedStagesCount,
    workflowSummary: {
      totalStages: totalCheckpoints,
      completedStages: completedCheckpoints,
      activeStages: activeCheckpoints,
      upcomingStages: upcomingCheckpoints,
      blockedStages: blockedCheckpoints,
      preRoundCount: preStages.length,
      roundStageCount: roundsTimeline.reduce((acc, r) => acc + r.subStages.length, 0),
      perRoundStageCount: 4,
      completionCount: postStages.length,
    },
    currentStageName: currentLinear?.label || "Hackathon Created",
    nextStageName: nextLinear?.label || (hackathonCompleted ? "Concluded" : "Hackathon Completed"),
    progressPct,
    allRoundsCompleted,
    hackathonCompleted,
    activeRound,
    nextEligibleRound,
    preStages,
    rounds: roundsTimeline,
    postStages,
  };
}

/**
 * Unlocks Round N+1 explicitly after validating Round N has completed qualification & published results.
 */
async function unlockNextRound(hackathonId, currentRoundId, actorId = null, options = {}) {
  const [hackathon, reviewRounds] = await Promise.all([
    Hackathon.findById(hackathonId),
    ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }),
  ]);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  const currentIdx = reviewRounds.findIndex((r) => String(r._id) === String(currentRoundId));
  if (currentIdx < 0) {
    const err = new Error("Review round not found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  const currentRound = reviewRounds[currentIdx];
  const nextRound = reviewRounds[currentIdx + 1] || null;
  if (!nextRound) {
    const err = new Error(`Round ${currentRound.roundNumber} is the final round; there is no next round to unlock.`);
    err.statusCode = 400;
    throw err;
  }

  const prereq = await checkRoundCompletionPrerequisites(currentRound, hackathonId, options);
  if (!prereq.allowed) {
    const err = new Error(prereq.reasons.join(" "));
    err.statusCode = 400;
    throw err;
  }

  // Ensure current round is completed
  if (
    currentRound.status !== "completed" ||
    currentRound.lifecycleState !== "completed" ||
    currentRound.resultsPublicationStatus !== "completed"
  ) {
    currentRound.status = "completed";
    currentRound.lifecycleState = "completed";
    currentRound.resultsPublicationStatus = "completed";
    currentRound.submissionStatus = "closed";
    currentRound.completedAt = currentRound.completedAt || new Date();
    await currentRound.save();
  }

  // Validate next round schedule consistency
  const nStart = nextRound.startAt ? new Date(nextRound.startAt) : null;
  const nEnd = nextRound.endAt || nextRound.deadline ? new Date(nextRound.endAt || nextRound.deadline) : null;
  if (nStart && nEnd && nEnd.getTime() <= nStart.getTime()) {
    const err = new Error(`Round ${nextRound.roundNumber} schedule is invalid: end date must be after start date.`);
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  const shouldOpenNow = Boolean(
    options.activateNow ||
      (nextRound.autoOpenOnSchedule && (!nStart || now.getTime() >= nStart.getTime()) && (!nEnd || now.getTime() <= nEnd.getTime()))
  );

  nextRound.blockedReason = "";
  if (shouldOpenNow) {
    nextRound.status = "active";
    nextRound.submissionStatus = "open";
    nextRound.scheduleState = "open";
    nextRound.lifecycleState = "open";
    nextRound.activatedAt = nextRound.activatedAt || now;
    hackathon.currentReviewRound = nextRound._id;
    hackathon.submissionStatus = "open";
  } else {
    if (nextRound.status === "blocked") nextRound.status = "upcoming";
    nextRound.lifecycleState = nStart || nEnd ? "scheduled" : "draft";
    if (hackathon.currentReviewRound && String(hackathon.currentReviewRound) === String(currentRound._id)) {
      hackathon.currentReviewRound = null;
    }
  }

  if (
    hackathon.lifecycleStage === "results" ||
    (hackathon.lifecycleStage === "problem_allocation" && hackathon.problemAllocationStatus === "confirmed")
  ) {
    hackathon.lifecycleStage = "evaluation";
  }
  await Promise.all([nextRound.save(), hackathon.save()]);

  await AuditLog.create({
    hackathon: hackathonId,
    round: nextRound._id,
    actor: actorId,
    action: "NEXT_ROUND_UNLOCKED",
    details: {
      previousRoundNumber: currentRound.roundNumber,
      unlockedRoundNumber: nextRound.roundNumber,
      openedImmediately: shouldOpenNow,
    },
  }).catch(() => {});

  if (actorId) {
    await LifecycleEvent.create({
      hackathon: hackathonId,
      actor: actorId,
      eventType: "round_unlocked",
      previousStage: `round_${currentRound.roundNumber}`,
      newStage: `round_${nextRound.roundNumber}`,
      reason: `Unlocked Round ${nextRound.roundNumber} (${nextRound.title}) following completion of Round ${currentRound.roundNumber}.`,
    }).catch(() => {});
  }

  if (shouldOpenNow) {
    try {
      const { dispatchRoundStartNotifications } = require("./roundNotificationService");
      dispatchRoundStartNotifications(nextRound._id).catch(() => {});
    } catch (_) {}
  }

  return { currentRound, nextRound, hackathon, openedImmediately: shouldOpenNow };
}

/**
 * Fetches hackathon + rounds, reconciles schedule states, enriches live round telemetry,
 * and returns the authoritative dynamic timeline.
 */
async function getHackathonLifecycleTimeline(hackathonId) {
  const { reconcileRoundWindowState } = require("./reviewRoundService");
  let EvaluationScore = null;
  let EvaluationException = null;
  let EvaluationBatch = null;
  let Judgment = null;
  let QualificationPreview = null;
  try { EvaluationScore = require("../models/EvaluationScore"); } catch (_) {}
  try { EvaluationException = require("../models/EvaluationException"); } catch (_) {}
  try { EvaluationBatch = require("../models/EvaluationBatch"); } catch (_) {}
  try { Judgment = require("../models/Judgment"); } catch (_) {}
  try { QualificationPreview = require("../models/QualificationPreview"); } catch (_) {}

  const [
    hackathon,
    reviewRounds,
    publishedResults,
    qualPreviews,
    teams,
    submissions,
    aiReports,
    evalScores,
    evalExceptions,
    evalBatches,
    judgments,
  ] = await Promise.all([
    Hackathon.findById(hackathonId),
    ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }),
    RoundResult.find({ hackathon: hackathonId, isLatest: true, status: "published" })
      .select("reviewRound statistics leaderboard publishedBy publishedAt")
      .populate("publishedBy", "name email")
      .lean()
      .catch(() => []),
    QualificationPreview
      ? QualificationPreview.find({ hackathon: hackathonId })
          .select("reviewRound isStale reviewStatus")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    Team.find({ hackathon: hackathonId, status: { $nin: ["deleted"] } })
      .select("status isFinalized currentQualifiedRound assignedProblem")
      .lean()
      .catch(() => []),
    Submission.find({ hackathon: hackathonId })
      .select("round roundNumber status roundSubmissions isLatest team")
      .lean()
      .catch(() => []),
    AIReport.find({ hackathon: hackathonId })
      .select("reviewRound team status")
      .lean()
      .catch(() => []),
    EvaluationScore
      ? EvaluationScore.find({ hackathon: hackathonId })
          .select("reviewRound team status")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    EvaluationException
      ? EvaluationException.find({ hackathon: hackathonId, status: { $in: ["open", "retrying"] } })
          .select("reviewRound status")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    EvaluationBatch
      ? EvaluationBatch.find({ hackathon: hackathonId })
          .sort({ createdAt: -1 })
          .select("reviewRound status")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
    Judgment
      ? Judgment.find({ hackathon: hackathonId })
          .select("reviewRound team status")
          .lean()
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const now = new Date();
  let prevRound = null;
  for (const round of reviewRounds) {
    await reconcileRoundWindowState(round, hackathon, now, prevRound);
    prevRound = round;
  }

  const activeTeams = (teams || []).filter((t) => !["eliminated", "disqualified"].includes(t.status));
  const roundMetadata = {
    __preStages: {
      eligibleTeamsCount: activeTeams.length,
      unfinalizedTeamsCount: activeTeams.filter((t) => !t.isFinalized).length,
      allocatedTeamsCount: activeTeams.filter((t) => Boolean(t.assignedProblem)).length,
      unassignedTeamsCount: activeTeams.filter((t) => !t.assignedProblem).length,
      problemAllocationStatus: hackathon.problemAllocationStatus || "not_started",
    },
  };

  for (const r of reviewRounds) {
    const rid = String(r._id);
    const rNum = Number(r.roundNumber || 1);
    const eligibleForRound = activeTeams.filter((t) => (t.currentQualifiedRound || 1) >= rNum).length;

    const submittedTeamSet = new Set();
    for (const s of submissions || []) {
      const matchedRs = (s.roundSubmissions || []).find(
        (rs) => Number(rs.roundNumber) === rNum || String(rs.round) === rid
      );
      if (
        (matchedRs && ["submitted", "evaluated"].includes(matchedRs.status)) ||
        ((String(s.round) === rid || Number(s.roundNumber) === rNum) && ["submitted", "evaluated"].includes(s.status))
      ) {
        submittedTeamSet.add(String(s.team));
      }
    }

    const rReports = (aiReports || []).filter((rep) => String(rep.reviewRound) === rid);
    const rScores = (evalScores || []).filter((sc) => String(sc.reviewRound) === rid && sc.status === "submitted");
    const rJudgments = (judgments || []).filter((jg) => String(jg.reviewRound) === rid && jg.status === "finalized");

    const evaluatedTeamSet = new Set();
    if (rNum === 1 || r.evaluatorType === "ai") {
      rReports.filter((rep) => rep.status === "completed").forEach((rep) => evaluatedTeamSet.add(String(rep.team)));
    } else {
      rScores.forEach((sc) => evaluatedTeamSet.add(String(sc.team)));
      rJudgments.forEach((jg) => evaluatedTeamSet.add(String(jg.team)));
    }

    const failedReportsCount = rReports.filter((rep) => rep.status === "failed").length;
    const openExCount = (evalExceptions || []).filter((ex) => !ex.reviewRound || String(ex.reviewRound) === rid).length;
    const latestBatch = (evalBatches || []).find((b) => String(b.reviewRound) === rid) || null;
    const hasPreview = (qualPreviews || []).some((qp) => String(qp.reviewRound) === rid && !qp.isStale);

    roundMetadata[rid] = {
      totalEligible: eligibleForRound,
      submittedCount: submittedTeamSet.size,
      evaluatedCount: evaluatedTeamSet.size,
      failedCount: failedReportsCount,
      exceptionCount: openExCount,
      batchStatus: latestBatch?.status || null,
      previewAvailable: hasPreview,
    };
  }

  for (const rr of publishedResults || []) {
    if (!rr.reviewRound) continue;
    const rid = String(rr.reviewRound);
    const qCount =
      typeof rr.statistics?.advancedCount === "number"
        ? rr.statistics.advancedCount
        : typeof rr.statistics?.advanced === "number"
          ? rr.statistics.advanced
          : Array.isArray(rr.leaderboard)
            ? rr.leaderboard.filter((e) => e.decision === "advance").length
            : null;
    const nqCount =
      typeof rr.statistics?.eliminatedCount === "number"
        ? rr.statistics.eliminatedCount
        : Array.isArray(rr.leaderboard)
          ? rr.leaderboard.filter((e) => e.decision === "eliminate").length
          : null;
    roundMetadata[rid] = {
      ...(roundMetadata[rid] || {}),
      hasPublishedResult: true,
      resultsPublishedAt: rr.publishedAt || null,
      resultsPublishedBy: rr.publishedBy || null,
      qualifiedCount: qCount,
      notQualifiedCount: nqCount,
    };
  }

  return buildDynamicHackathonTimeline(hackathon, reviewRounds, now, roundMetadata);
}

module.exports = {
  ROUND_LIFECYCLE_STATES,
  RESULTS_PUBLICATION_STATES,
  RESULTS_PUBLICATION_LABELS,
  VALID_ROUND_TRANSITIONS,
  isValidRoundTransition,
  computeRoundLifecycleState,
  checkRoundCompletionPrerequisites,
  startRoundEvaluation,
  markRoundEvaluationCompleted,
  markRoundQualificationCompleted,
  syncHackathonCompletionAfterRound,
  markRoundResultsPublishedAndComplete,
  unlockNextRound,
  buildDynamicHackathonTimeline,
  getHackathonLifecycleTimeline,
};
