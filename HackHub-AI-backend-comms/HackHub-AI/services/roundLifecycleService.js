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

  // Scheduled future window
  if (startMs !== null || endMs !== null || round.scheduleState === "scheduled" || round.autoOpenOnSchedule) {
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
    isLatest: true,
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
  round.blockedReason = "";
  round.evaluationStartedAt = round.evaluationStartedAt || now;
  await round.save();

  if (hackathon) {
    hackathon.currentReviewRound = round._id;
    hackathon.submissionStatus = "closed";
    if (["hackathon_active", "problem_allocation", "draft"].includes(hackathon.lifecycleStage)) {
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

  await LifecycleEvent.create({
    hackathon: hackathonId,
    triggeredBy: actorId,
    eventType: "round_evaluation_started",
    fromStage: "closed",
    toStage: "evaluating",
    reason: `Evaluation started for Round ${round.roundNumber} (${round.title}) via ${source}.`,
    metadata: { roundId: round._id, roundNumber: round.roundNumber, source },
  }).catch(() => {});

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

  const allCompleted = allRounds.every(
    (r) => r.status === "completed" || r.lifecycleState === "completed"
  );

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
  } else if (hackathon.lifecycleStage === "hackathon_active") {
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
  round.resultsPublishedAt = round.resultsPublishedAt || now;
  round.qualificationCompleted = true;
  round.qualificationCompletedAt = round.qualificationCompletedAt || now;
  round.evaluationCompletedAt = round.evaluationCompletedAt || now;
  round.blockedReason = "";

  if (options.markCompleted === false) {
    round.lifecycleState = "results_published";
  } else {
    round.lifecycleState = "completed";
    round.status = "completed";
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
  const timezone = hackathon?.timezone || "Asia/Kolkata";
  const stage = hackathon?.lifecycleStage || "draft";

  const STAGE_ORDER_MAP = {
    draft: 0,
    registration_open: 1,
    registration_closed: 2,
    team_finalization: 3,
    problem_allocation: 4,
    hackathon_active: 5,
    evaluation: 6,
    results: 7,
    completed: 8,
  };
  const currentHackStageIdx = STAGE_ORDER_MAP[stage] ?? 0;
  const anyRoundActiveOrDone = sortedRounds.some(
    (r) => r.status === "active" || r.status === "completed" || r.submissionStatus === "open"
  );

  // Pre-round stages
  const preStages = [
    {
      key: "hackathon_created",
      label: "Hackathon Created",
      category: "setup",
      status: "completed",
      timestamp: hackathon?.createdAt || null,
      timezone,
    },
    {
      key: "registration",
      label: "Registration",
      category: "setup",
      status:
        currentHackStageIdx >= 2 || anyRoundActiveOrDone
          ? "completed"
          : stage === "registration_open"
            ? "active"
            : "upcoming",
      startAt: hackathon?.registrationStartAt || null,
      endAt: hackathon?.registrationDeadline || null,
      timezone,
    },
    {
      key: "team_finalization",
      label: "Team Formation & Finalisation",
      category: "setup",
      status:
        currentHackStageIdx >= 4 || anyRoundActiveOrDone
          ? "completed"
          : stage === "team_finalization" || stage === "registration_closed"
            ? "active"
            : "upcoming",
      timezone,
    },
    {
      key: "problem_allocation",
      label: "Problem Allocation",
      category: "setup",
      status:
        currentHackStageIdx >= 5 || anyRoundActiveOrDone
          ? "completed"
          : stage === "problem_allocation"
            ? "active"
            : "upcoming",
      timezone,
    },
  ];

  // Dynamic Rounds + Sub-stages
  let prevRound = null;
  let completedCheckpoints = preStages.filter((s) => s.status === "completed").length;
  let totalCheckpoints = preStages.length;
  const totalRoundsCount = sortedRounds.length;

  const roundsTimeline = sortedRounds.map((r, rIdx) => {
    const computed = computeRoundLifecycleState(r, prevRound, hackathon, now);
    const lState = computed.lifecycleState;
    const meta = roundMetadata[String(r._id)] || {};
    const qualifiedCount = typeof meta.qualifiedCount === "number" ? meta.qualifiedCount : null;
    const isFinalRound = rIdx === totalRoundsCount - 1;
    const nextRoundNum = Number(r.roundNumber || rIdx + 1) + 1;

    const isCompleted = lState === "completed";
    const isResultsPublished = isCompleted || lState === "results_published" || Boolean(r.resultsPublished || r.isPublished);
    const isQualDone = isCompleted || isResultsPublished || Boolean(r.qualificationCompleted);
    const isQualActive = !isQualDone && lState === "qualification_pending";
    const isEvalDone = isCompleted || isResultsPublished || isQualDone || isQualActive || Boolean(r.evaluationCompletedAt);
    const isEvalActive = !isEvalDone && lState === "evaluating";
    const isClosed = isEvalDone || isEvalActive || lState === "closed";
    const isOpen = isClosed || lState === "open";
    const isBlocked = lState === "blocked";

    const subStages = [
      {
        key: `round_${r.roundNumber}_open`,
        label: "Submissions Open",
        status: isClosed ? "completed" : isOpen ? "active" : isBlocked ? "blocked" : "upcoming",
        startAt: r.startAt || null,
        endAt: r.endAt || r.deadline || null,
      },
      {
        key: `round_${r.roundNumber}_closed`,
        label: "Submissions Closed",
        status: isEvalActive || isEvalDone ? "completed" : isClosed ? "active" : isBlocked ? "blocked" : "upcoming",
        endAt: r.endAt || r.deadline || null,
      },
      {
        key: `round_${r.roundNumber}_evaluation`,
        label: r.evaluatorType === "judge" ? "Judge Evaluation" : "AI Evaluation",
        status: isEvalDone ? "completed" : isEvalActive ? "active" : isBlocked ? "blocked" : "upcoming",
        startAt: r.evaluationStartAt || null,
        endAt: r.evaluationEndAt || null,
      },
      {
        key: `round_${r.roundNumber}_qualification`,
        label: "Qualification",
        status: isQualDone ? "completed" : isQualActive ? "active" : isBlocked ? "blocked" : "upcoming",
        completedAt: r.qualificationCompletedAt || null,
      },
      {
        key: `round_${r.roundNumber}_results`,
        label: "Results Published",
        status: isResultsPublished ? "completed" : isBlocked ? "blocked" : "upcoming",
        scheduledAt: r.resultsAnnouncementAt || null,
        publishedAt: r.resultsPublishedAt || null,
      },
    ];

    totalCheckpoints += subStages.length;
    completedCheckpoints += subStages.filter((s) => s.status === "completed").length;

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
          ? `Blocked until Round ${prevRound.roundNumber} (${prevRound.title || `Round ${prevRound.roundNumber}`}) completes evaluation, qualification, and results publication.`
          : `Blocked until Round ${Number(r.roundNumber) - 1} completes evaluation, qualification, and results publication.`);
    } else if (lState === "qualification_pending") {
      statusExplanation = "Evaluation complete. Run qualification preview and publish results.";
    } else if (lState === "evaluating") {
      statusExplanation = "Submission window closed. Evaluation is currently in progress.";
    } else if (lState === "closed") {
      statusExplanation = "Submission window closed. Ready to begin evaluation.";
    } else if (lState === "results_published") {
      statusExplanation = `Round ${r.roundNumber} results published. Ready to mark round completed.`;
    } else if (lState === "open") {
      statusExplanation = `Submissions are currently open for ${r.title || `Round ${r.roundNumber}`}.`;
    } else if (prevRound) {
      statusExplanation = `Will open after Round ${prevRound.roundNumber} results and qualification.`;
    } else if (r.startAt) {
      statusExplanation = `Scheduled to open at the configured start time.`;
    } else {
      statusExplanation = `Configure schedule dates in Manage Lifecycle to schedule this round.`;
    }

    const roundNode = {
      _id: r._id,
      roundNumber: r.roundNumber,
      title: r.title || `Round ${r.roundNumber}`,
      roundType: r.roundType,
      evaluatorType: r.evaluatorType,
      submissionType: r.submissionType,
      roundMode: r.roundMode || "online",
      status: r.status,
      submissionStatus: r.submissionStatus,
      scheduleState: r.scheduleState,
      lifecycleState: lState,
      blockedReason: computed.blockedReason || r.blockedReason || "",
      statusExplanation,
      qualifiedCount,
      isPublished: Boolean(r.resultsPublished || r.isPublished),
      startAt: r.startAt || null,
      endAt: r.endAt || r.deadline || null,
      evaluationStartAt: r.evaluationStartAt || null,
      evaluationEndAt: r.evaluationEndAt || null,
      resultsAnnouncementAt: r.resultsAnnouncementAt || null,
      resultsPublishedAt: r.resultsPublishedAt || null,
      timezone: r.timezone || timezone,
      subStages,
    };

    prevRound = { ...r, lifecycleState: lState };
    return roundNode;
  });

  const allRoundsCompleted =
    roundsTimeline.length > 0 && roundsTimeline.every((r) => r.lifecycleState === "completed");
  const hackathonCompleted = stage === "completed" || hackathon?.status === "completed" || allRoundsCompleted;
  const finalResultsPublished =
    hackathonCompleted ||
    stage === "results" ||
    (roundsTimeline.length > 0 && roundsTimeline[roundsTimeline.length - 1].isPublished);

  const postStages = [
    {
      key: "final_results",
      label: "Final Results",
      category: "completion",
      status: hackathonCompleted ? "completed" : finalResultsPublished ? "active" : "upcoming",
      timezone,
    },
    {
      key: "completed",
      label: "Hackathon Completed",
      category: "completion",
      status: hackathonCompleted ? "completed" : "upcoming",
      timezone,
    },
  ];

  totalCheckpoints += postStages.length;
  completedCheckpoints += postStages.filter((s) => s.status === "completed").length;

  const progressPct = totalCheckpoints > 0 ? Math.round((completedCheckpoints / totalCheckpoints) * 100) : 0;

  const activeRound =
    roundsTimeline.find((r) =>
      ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(r.lifecycleState)
    ) || null;

  const nextEligibleRound =
    roundsTimeline.find((r) => ["scheduled", "draft"].includes(r.lifecycleState)) || null;

  return {
    serverTime: new Date(now).toISOString(),
    timezone,
    totalRounds: roundsTimeline.length,
    completedRoundsCount: roundsTimeline.filter((r) => r.lifecycleState === "completed").length,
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
 * Fetches hackathon + rounds, reconciles schedule states, persists drifted
 * lifecycleState/blockedReason fields, and returns the dynamic timeline.
 */
async function getHackathonLifecycleTimeline(hackathonId) {
  const { reconcileRoundWindowState } = require("./reviewRoundService");
  const [hackathon, reviewRounds, publishedResults] = await Promise.all([
    Hackathon.findById(hackathonId),
    ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }),
    RoundResult.find({ hackathon: hackathonId, isLatest: true, status: "published" })
      .select("reviewRound statistics leaderboard")
      .lean()
      .catch(() => []),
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

  const roundMetadata = {};
  for (const rr of publishedResults || []) {
    if (!rr.reviewRound) continue;
    const qCount =
      typeof rr.statistics?.advancedCount === "number"
        ? rr.statistics.advancedCount
        : typeof rr.statistics?.advanced === "number"
          ? rr.statistics.advanced
          : Array.isArray(rr.leaderboard)
            ? rr.leaderboard.filter((e) => e.decision === "advance").length
            : null;
    roundMetadata[String(rr.reviewRound)] = { qualifiedCount: qCount };
  }

  return buildDynamicHackathonTimeline(hackathon, reviewRounds, now, roundMetadata);
}

module.exports = {
  ROUND_LIFECYCLE_STATES,
  VALID_ROUND_TRANSITIONS,
  isValidRoundTransition,
  computeRoundLifecycleState,
  checkRoundCompletionPrerequisites,
  startRoundEvaluation,
  markRoundEvaluationCompleted,
  syncHackathonCompletionAfterRound,
  markRoundResultsPublishedAndComplete,
  buildDynamicHackathonTimeline,
  getHackathonLifecycleTimeline,
};
