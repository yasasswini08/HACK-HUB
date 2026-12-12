// =============================================
//      HackHub AI — Round Timer Service
// =============================================
// Enforces round duration timers server-side.
//
// Architecture:
//   - Organizer sets `startAt` and `endAt` on a
//     ReviewRound when creating/activating it.
//   - This service provides:
//     1. getTimeRemaining(round) → ms remaining
//     2. isRoundExpired(round) → boolean
//     3. startTimerCheck(roundId) → starts a
//        periodic check that auto-completes the
//        round when the deadline passes.
//
// The countdown is SERVER-AUTHORITATIVE — the
// frontend reads `endAt` from the server and
// displays it, but never computes it locally.
// =============================================

const ReviewRound = require("../models/ReviewRound");
const Hackathon   = require("../models/Hackathon");

// In-memory timers for active rounds (cleared on
// server restart — rounds will be checked on next
// API call if a timer was lost).
const activeTimers = new Map();


// =============================================
// getTimeRemaining(round)
// =============================================
// Returns milliseconds remaining until the round
// deadline, or 0 if expired. Uses server time only.
const getTimeRemaining = (round) => {
  const deadline = round?.endAt || round?.deadline;
  if (!round || !deadline) return null;
  const remaining = new Date(deadline).getTime() - Date.now();
  return Math.max(0, remaining);
};


// =============================================
// isRoundExpired(round)
// =============================================
const isRoundExpired = (round) => {
  const deadline = round?.endAt || round?.deadline;
  if (!round || !deadline) return false;
  return Date.now() >= new Date(deadline).getTime();
};


// =============================================
// getRoundTimerInfo(round)
// =============================================
// Returns a structured timer object for the API
// response, used by the frontend countdown display.
const getRoundTimerInfo = (round) => {
  if (!round) return null;

  const now = Date.now();
  const startAt = round.startAt ? new Date(round.startAt).getTime() : null;
  const endAt = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
  const activatedAt = round.activatedAt ? new Date(round.activatedAt).getTime() : null;

  let timerState = "not_configured";
  let remainingMs = null;
  let totalDurationMs = null;
  let elapsedMs = null;
  let percentComplete = null;

  if (startAt && endAt) {
    totalDurationMs = endAt - startAt;

    if (now < startAt) {
      timerState = "not_started";
      remainingMs = endAt - now;
    } else if (now >= endAt) {
      timerState = "expired";
      remainingMs = 0;
      elapsedMs = totalDurationMs;
      percentComplete = 100;
    } else {
      timerState = "running";
      remainingMs = endAt - now;
      elapsedMs = now - startAt;
      percentComplete = Math.round((elapsedMs / totalDurationMs) * 100);
    }
  } else if (endAt) {
    // Only deadline set, no start time
    if (now >= endAt) {
      timerState = "expired";
      remainingMs = 0;
    } else {
      timerState = "running";
      remainingMs = endAt - now;
    }
  }

  return {
    timerState,
    remainingMs,
    totalDurationMs,
    elapsedMs,
    percentComplete,
    startAt: round.startAt || null,
    endAt: round.endAt || round.deadline || null,
    serverTime: new Date().toISOString(),
  };
};


// =============================================
// autoCompleteExpiredRound(roundId)
// =============================================
// Checks if a round is expired and auto-completes
// it if so. Called by the periodic timer check and
// on API access.
const autoOpenScheduledRound = async (roundId) => {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round || round.status === "completed" || round.lifecycleState === "completed") {
      return false;
    }
    if (!round.autoOpenOnSchedule || round.manualClosedOverride) {
      return false;
    }
    if (!round.startAt) return false;
    const now = new Date();
    const startMs = new Date(round.startAt).getTime();
    const endMs = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
    if (now.getTime() < startMs || (endMs && now.getTime() > endMs)) {
      return false;
    }

    // Prerequisite check: Round N > 1 cannot open until Round N-1 finishes completely
    if (Number(round.roundNumber || 1) > 1) {
      const prevRound = await ReviewRound.findOne({
        hackathon: round.hackathon,
        roundNumber: Number(round.roundNumber) - 1,
      });
      if (!prevRound || (prevRound.status !== "completed" && prevRound.lifecycleState !== "completed")) {
        const blockedMsg = prevRound
          ? `Blocked until Round ${prevRound.roundNumber} (${prevRound.title || `Round ${prevRound.roundNumber}`}) completes evaluation, qualification, and results publication.`
          : `Blocked until Round ${Number(round.roundNumber) - 1} completes.`;
        if (round.lifecycleState !== "blocked" || round.blockedReason !== blockedMsg) {
          round.lifecycleState = "blocked";
          round.blockedReason = blockedMsg;
          await round.save();
        }
        return false;
      }
    }

    if (round.status === "active" && round.submissionStatus === "open") {
      if (round.lifecycleState !== "open") {
        round.lifecycleState = "open";
        round.blockedReason = "";
        await round.save();
      }
      return false;
    }

    round.status = "active";
    round.submissionStatus = "open";
    round.scheduleState = "open";
    round.lifecycleState = "open";
    round.blockedReason = "";
    round.activatedAt = round.activatedAt || now;
    await round.save();

    await Hackathon.findByIdAndUpdate(round.hackathon, {
      currentReviewRound: round._id,
      submissionStatus: "open",
      status: "ongoing",
      lifecycleStage: "evaluation",
    });

    try {
      const { dispatchRoundStartNotifications } = require("./roundNotificationService");
      dispatchRoundStartNotifications(round._id).catch(() => {});
    } catch (_) {}

    console.log(
      `[RoundTimer] Auto-opened scheduled round ${roundId} (startAt ${new Date(round.startAt).toISOString()})`
    );
    return true;
  } catch (err) {
    console.error(`[RoundTimer] Error auto-opening round ${roundId}:`, err.message);
    return false;
  }
};

/**
 * Closes expired submission window at/after deadline WITHOUT prematurely marking
 * the entire round completed. Evaluation, qualification, and results must complete first.
 */
const autoCloseExpiredSubmissionWindow = async (roundId) => {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round) {
      clearRoundTimer(roundId);
      return false;
    }

    // Attempt scheduled opening if due
    if (round.status !== "active" && round.status !== "completed") {
      await autoOpenScheduledRound(roundId);
    }

    const latest = await ReviewRound.findById(roundId);
    if (!latest || latest.status === "completed") {
      if (latest?.status === "completed") clearRoundTimer(roundId);
      return false;
    }

    const now = new Date();
    const nowMs = now.getTime();
    const evalStartMs = latest.evaluationStartAt ? new Date(latest.evaluationStartAt).getTime() : null;

    // If submissions already closed, only check whether scheduled evaluationStartAt should begin
    if (latest.submissionStatus === "closed") {
      if (latest.lifecycleState === "closed" && evalStartMs !== null && nowMs >= evalStartMs) {
        latest.lifecycleState = "evaluating";
        latest.evaluationStartedAt = latest.evaluationStartedAt || now;
        await latest.save();
        try {
          const { dispatchEvaluationStartedNotifications } = require("./roundNotificationService");
          dispatchEvaluationStartedNotifications(latest._id).catch(() => {});
        } catch (_) {}
      }
      return false;
    }

    if (latest.status !== "active" || !isRoundExpired(latest)) {
      return false;
    }

    const shouldStartEvalNow = evalStartMs !== null && nowMs >= evalStartMs;

    // Close submission window ONLY — preserve active round lifecycle for evaluation/qualification/results
    latest.status = "active";
    latest.submissionStatus = "closed";
    latest.scheduleState = "closed";
    latest.lifecycleState = shouldStartEvalNow ? "evaluating" : "closed";
    latest.blockedReason = "";
    if (shouldStartEvalNow) {
      latest.evaluationStartedAt = latest.evaluationStartedAt || now;
    }
    await latest.save();

    // Sync global submissionStatus closed while preserving currentReviewRound during evaluation
    await Hackathon.findByIdAndUpdate(latest.hackathon, {
      submissionStatus: "closed",
    });

    console.log(
      `[RoundTimer] Closed expired submission window for round ${roundId} (lifecycleState=${latest.lifecycleState}, deadline=${(latest.endAt || latest.deadline).toISOString()})`
    );

    try {
      const { dispatchRoundClosedNotifications, dispatchEvaluationStartedNotifications } = require("./roundNotificationService");
      dispatchRoundClosedNotifications(latest._id).catch(() => {});
      if (shouldStartEvalNow) {
        dispatchEvaluationStartedNotifications(latest._id).catch(() => {});
      }
    } catch (_) {}

    // Trigger automatic AI evaluation if configured for AI/preliminary Round 1
    if (latest.roundType === "preliminary" || latest.roundNumber === 1 || latest.evaluatorType === "ai") {
      try {
        latest.lifecycleState = "evaluating";
        latest.evaluationStartedAt = latest.evaluationStartedAt || now;
        await latest.save();

        const aiEvaluationService = require("./aiEvaluationService");
        const actorUserId = latest.createdBy || (await Hackathon.findById(latest.hackathon))?.organizer;
        console.log(
          `[RoundTimer] Triggering automatic Round ${latest.roundNumber} AI evaluation for hackathon ${latest.hackathon}`
        );
        aiEvaluationService.generateAllAIReports(latest.hackathon, actorUserId).catch((evalErr) => {
          console.warn("[RoundTimer] Auto-evaluation background task note:", evalErr.message);
        });
      } catch (triggerErr) {
        console.warn("[RoundTimer] Could not auto-trigger evaluation:", triggerErr.message);
      }
    }

    clearRoundTimer(roundId);
    return true;
  } catch (err) {
    console.error(`[RoundTimer] Error closing expired submission window for round ${roundId}:`, err.message);
    return false;
  }
};

// Backward-compatible alias
const autoCompleteExpiredRound = autoCloseExpiredSubmissionWindow;


// =============================================
// startTimerCheck(roundId, intervalMs)
// =============================================
// Starts periodic checking of a round's deadline.
// Default interval: 30 seconds.
const startTimerCheck = (roundId, intervalMs = 30000) => {
  // Clear any existing timer for this round
  clearRoundTimer(roundId);

  const timer = setInterval(async () => {
    const completed = await autoCompleteExpiredRound(roundId);
    if (completed) {
      clearRoundTimer(roundId);
    }
  }, intervalMs);

  activeTimers.set(roundId.toString(), timer);
  console.log(
    `[RoundTimer] Started timer check for round ${roundId} ` +
    `(interval: ${intervalMs}ms)`
  );
};


// =============================================
// clearRoundTimer(roundId)
// =============================================
const clearRoundTimer = (roundId) => {
  const key = roundId.toString();
  if (activeTimers.has(key)) {
    clearInterval(activeTimers.get(key));
    activeTimers.delete(key);
  }
};


// =============================================
// restoreActiveTimers()
// =============================================
// Called on server startup to restore timers for
// any rounds that are currently active with deadlines.
const restoreActiveTimers = async () => {
  try {
    const watchedRounds = await ReviewRound.find({
      $or: [
        { status: "active", $or: [{ endAt: { $ne: null } }, { deadline: { $ne: null } }] },
        { autoOpenOnSchedule: true, manualClosedOverride: { $ne: true }, status: { $ne: "completed" }, startAt: { $ne: null } },
      ],
    });

    for (const round of watchedRounds) {
      if (round.autoOpenOnSchedule && !round.manualClosedOverride && round.status !== "completed") {
        await autoOpenScheduledRound(round._id);
      }
      if (isRoundExpired(round)) {
        await autoCompleteExpiredRound(round._id);
      } else {
        startTimerCheck(round._id);
      }
    }

    if (watchedRounds.length > 0) {
      console.log(
        `[RoundTimer] Restored ${watchedRounds.length} active/scheduled round timer(s)`
      );
    }
  } catch (err) {
    console.error("[RoundTimer] Failed to restore timers:", err.message);
  }
};


let globalLifecycleInterval = null;

/**
 * Runs a single sweep across all non-completed rounds in the database so that
 * scheduled openings, submission closings, and scheduled evaluation starts
 * execute server-side even when no organizer has the dashboard open.
 */
const runGlobalLifecycleSweep = async () => {
  try {
    const candidateRounds = await ReviewRound.find({
      status: { $ne: "completed" },
      lifecycleState: { $ne: "completed" },
    }).sort({ hackathon: 1, roundNumber: 1 });

    for (const round of candidateRounds) {
      if (round.autoOpenOnSchedule && !round.manualClosedOverride) {
        await autoOpenScheduledRound(round._id);
      }
      if (isRoundExpired(round) || (round.submissionStatus === "closed" && round.evaluationStartAt)) {
        await autoCloseExpiredSubmissionWindow(round._id);
      }
    }
    return { scanned: candidateRounds.length };
  } catch (err) {
    console.error("[RoundTimer] Global lifecycle sweep error:", err.message);
    return { scanned: 0, error: err.message };
  }
};

const startGlobalLifecycleScheduler = (intervalMs = 30000) => {
  if (globalLifecycleInterval) clearInterval(globalLifecycleInterval);
  globalLifecycleInterval = setInterval(() => {
    runGlobalLifecycleSweep().catch(() => {});
  }, intervalMs);
  console.log(`[RoundTimer] Started global multi-round lifecycle scheduler (interval: ${intervalMs}ms)`);
  return globalLifecycleInterval;
};

const stopGlobalLifecycleScheduler = () => {
  if (globalLifecycleInterval) {
    clearInterval(globalLifecycleInterval);
    globalLifecycleInterval = null;
  }
};

module.exports = {
  getTimeRemaining,
  isRoundExpired,
  getRoundTimerInfo,
  autoOpenScheduledRound,
  autoCloseExpiredSubmissionWindow,
  autoCompleteExpiredRound,
  startTimerCheck,
  clearRoundTimer,
  restoreActiveTimers,
  runGlobalLifecycleSweep,
  startGlobalLifecycleScheduler,
  stopGlobalLifecycleScheduler,
};
