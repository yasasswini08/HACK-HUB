// =============================================
//      HackHub AI — Lifecycle Service
// =============================================
// Implements the flexible hackathon lifecycle state
// machine (spec Part F) on top of the `lifecycleStage`
// field added to the Hackathon model in Phase 1, and
// the `LifecycleEvent` audit trail model.
//
// Two kinds of transitions:
//   1. AUTOMATIC — draft <-> registration_open <->
//      registration_closed, driven purely by the
//      registration schedule (registrationStartAt /
//      registrationDeadline). The organizer never has
//      to click anything for these; they're synced
//      alongside registrationStatus every time a
//      hackathon is read (see
//      controllers/hackathonController.js).
//   2. MANUAL — every stage from team_finalization
//      onward requires an explicit organizer action,
//      because each of those steps has real
//      consequences (forming teams, allocating
//      problems, starting the clock, etc) that should
//      never happen silently.
//
// Every transition — automatic or manual — is logged
// to LifecycleEvent for the organizer's audit trail.
// =============================================

const Hackathon = require("../models/Hackathon");
const LifecycleEvent = require("../models/LifecycleEvent");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const {
  computeRegistrationStatus,
  getRegistrationWindowState,
} = require("../utils/registrationTiming");
const { resolveTimeZone, formatIstDateTime } = require("../utils/roundSchedule");
const {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  STAGE_DEFINITION_MAP,
  normalizeStageName,
  getAllowedNextStages,
  getCanonicalNextStage,
} = require("../config/lifecycleStages");

const fail = (message, statusCode = 400, code = null) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
};

// ---------------------------------------------
// The full forward order of the lifecycle.
// ---------------------------------------------
const STAGE_ORDER = CANONICAL_STAGE_ORDER;

// ---------------------------------------------
// MANUAL_TRANSITIONS — explicit allow-list of stage
// changes an organizer may trigger via
// transitionLifecycle(). Keyed by current stage, value
// is the set of stages it may move to.
//
// Moving OUT of registration_closed into team-formation
// is manual; entering/leaving the registration stages
// themselves is schedule/override driven (see
// hackathonController.updateRegistrationStatus and
// autoSyncLifecycleStage below).
// ---------------------------------------------
const MANUAL_TRANSITIONS = {
  draft: ["registration_open"],
  registration_open: ["registration_closed"],
  registration_closed: ["team_finalization"],
  team_finalization: ["hackathon_active", "registration_closed"], // strictly to hackathon_active forward; undo to registration_closed
  hackathon_active: ["problem_allocation", "team_finalization"], // strictly to problem_allocation forward; undo to team_finalization
  problem_allocation: ["evaluation", "hackathon_active"], // strictly to evaluation forward; undo to hackathon_active
  evaluation: ["results", "problem_allocation"], // forward to results; undo to problem_allocation
  results: ["completed", "evaluation"], // undo: re-review before finalizing
  completed: [],
};

const isForwardMove = (from, to) => {
  const normFrom = normalizeStageName(from);
  const normTo = normalizeStageName(to);
  return STAGE_ORDER.indexOf(normTo) > STAGE_ORDER.indexOf(normFrom);
};

// ---------------------------------------------
// GUARDS — stage-specific preconditions beyond "is this
// transition on the allow-list". These encode the real
// safety rules (spec: "Do not allow arbitrary invalid
// jumps").
// ---------------------------------------------
const GUARDS = {
  team_finalization: async (h) => {
    const liveReg = computeRegistrationStatus(h, new Date());
    if (["open", "scheduled"].includes(liveReg) && h.registrationOverride !== "closed_early") {
      const err = fail(
        "Registration must be closed before entering Team Formation & Finalisation.",
        400
      );
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    const regCount = await Registration.countDocuments({
      hackathon: h._id,
      status: "registered",
    });
    const teamCount = await Team.countDocuments({
      hackathon: h._id,
    });
    if (regCount === 0 && teamCount === 0 && (h.registrationCount || 0) === 0) {
      throw fail("Cannot move to team finalization — no one has registered yet.", 400);
    }
    // Reconcile registrationCount if out of sync
    if (regCount > (h.registrationCount || 0)) {
      h.registrationCount = regCount;
      await Hackathon.findByIdAndUpdate(h._id, { registrationCount: regCount });
    }
  },

  problem_allocation: async (h) => {
    const liveReg = computeRegistrationStatus(h, new Date());
    if (["open", "scheduled"].includes(liveReg) && h.registrationOverride !== "closed_early") {
      const err = fail(
        "Registration must be closed before entering Problem Allocation.",
        400
      );
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    const activeTeams = await Team.find({
      hackathon: h._id,
      status: { $nin: ["eliminated", "disqualified"] },
    })
      .select("status isFinalized")
      .lean();
    const unfinalized = activeTeams.filter((t) => !t.isFinalized || t.status === "forming");
    if (unfinalized.length > 0) {
      const err = fail(
        `${unfinalized.length} eligible team(s) are not yet finalized. Complete Team Formation & Finalisation before moving to Problem Allocation.`,
        400
      );
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    if (!h.teamsFormed && activeTeams.length === 0 && (h.registrationCount || 0) === 0) {
      const err = fail("Complete Team Formation & Finalisation before moving to Problem Allocation.", 400);
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
  },

  hackathon_active: async (h) => {
    const liveReg = computeRegistrationStatus(h, new Date());
    if (["open", "scheduled"].includes(liveReg)) {
      const err = fail("Cannot start hackathon while registration is still open.", 400);
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    const activeTeams = await Team.find({
      hackathon: h._id,
      status: { $nin: ["eliminated", "disqualified"] },
    })
      .select("status isFinalized")
      .lean();
    const unfinalized = activeTeams.filter((t) => !t.isFinalized || t.status === "forming");
    if (unfinalized.length > 0) {
      const err = fail(
        `${unfinalized.length} eligible team(s) are not yet finalized. Complete Team Formation & Finalisation before starting the hackathon.`,
        400
      );
      err.code = "TEAM_FINALIZATION_PREREQUISITES_NOT_MET";
      throw err;
    }
    if (!h.teamsFormed && activeTeams.length === 0 && (h.registrationCount || 0) === 0) {
      throw fail("Cannot activate hackathon before teams are formed.", 400);
    }
  },
  evaluation: async (h) => {
    if (!h.hackathonEnd) {
      throw fail("Set a hackathon end date before starting evaluation.", 400);
    }

    // Problem Allocation validation
    const activeTeams = await Team.find({
      hackathon: h._id,
      status: { $nin: ["eliminated", "disqualified"] },
    });

    if (activeTeams.length > 0) {
      const unassignedTeams = activeTeams.filter((t) => !t.assignedProblem);

      // Case B: Not started (no teams allocated)
      if (unassignedTeams.length === activeTeams.length) {
        throw fail(
          "Problem statements have not been allocated yet. Please allocate problem statements to all participating teams in the Problem Allocation stage before advancing to Round 1.",
          400,
          "PROBLEM_ALLOCATION_REQUIRED"
        );
      }

      // Case C: Partially completed (some teams unassigned)
      if (unassignedTeams.length > 0) {
        const unassignedNames = unassignedTeams
          .map((t) => t.teamName || `Team #${t.teamNumber || t._id}`)
          .join(", ");
        throw fail(
          `Problem allocation is incomplete. ${unassignedTeams.length} team(s) do not have an assigned problem statement: ${unassignedNames}. Please allocate problems to all teams before advancing to Round 1.`,
          400,
          "PROBLEM_ALLOCATION_INCOMPLETE"
        );
      }

      // Case A: All active teams assigned
      if (h.problemAllocationStatus !== "confirmed") {
        h.problemAllocationStatus = "confirmed";
        await Hackathon.findByIdAndUpdate(h._id, { problemAllocationStatus: "confirmed" });
      }
    } else {
      // If no teams exist in DB, verify problemAllocationStatus
      if (h.problemAllocationStatus !== "confirmed") {
        throw fail(
          "Problem statements have not been allocated yet. Please allocate problem statements before advancing to Round 1.",
          400,
          "PROBLEM_ALLOCATION_REQUIRED"
        );
      }
    }
  },
  round_1: async (h) => GUARDS.evaluation(h),
  round_2: async (h) => GUARDS.evaluation(h),
  round_3: async (h) => GUARDS.evaluation(h),
  completed: async (h) => {
    const ReviewRound = require("../models/ReviewRound");
    const rounds = await ReviewRound.find({ hackathon: h._id }).sort({ roundNumber: 1 });
    const finalRound = rounds && rounds.length > 0 ? rounds[rounds.length - 1] : null;
    if (finalRound && !(finalRound.resultsPublished || finalRound.isPublished)) {
      throw fail(
        "Final round results must be published before marking the hackathon completed.",
        400
      );
    }
  },
};

// ---------------------------------------------
// autoSyncLifecycleStage — the automatic half of the
// state machine. Called alongside registration-status
// sync on every read. Only ever moves between
// draft/registration_open/registration_closed — never
// touches team_finalization or later, which are always
// organizer-initiated.
// ---------------------------------------------
const autoSyncLifecycleStage = async (hackathon, now = new Date()) => {
  if (!["draft", "registration_open", "registration_closed"].includes(hackathon.lifecycleStage)) {
    return hackathon; // already past the auto-managed range
  }

  const regStatus = computeRegistrationStatus(hackathon, now);
  let nextStage = hackathon.lifecycleStage;

  if (regStatus === "open" && hackathon.lifecycleStage !== "registration_open") {
    nextStage = "registration_open";
  } else if (
    regStatus === "scheduled" &&
    hackathon.lifecycleStage !== "draft" &&
    hackathon.registrationOverride !== "closed_early"
  ) {
    nextStage = "draft";
  } else if (
    (regStatus === "closed" || regStatus === "full") &&
    ["draft", "registration_open"].includes(hackathon.lifecycleStage)
  ) {
    nextStage = "registration_closed";
  }

  if (nextStage !== hackathon.lifecycleStage) {
    const previousStage = hackathon.lifecycleStage;
    const updateResult = await Hackathon.updateOne(
      { _id: hackathon._id, lifecycleStage: previousStage },
      { $set: { lifecycleStage: nextStage, lifecycleStageEnteredAt: now } }
    );
    hackathon.lifecycleStage = nextStage;
    hackathon.lifecycleStageEnteredAt = now;

    if (updateResult?.modifiedCount !== 0) {
      await LifecycleEvent.create({
        hackathon: hackathon._id,
        actor: hackathon.organizer,
        eventType: "stage_transition",
        previousStage,
        newStage: nextStage,
        reason: "Automatic — driven by the configured registration schedule",
      });
    }
  }

  return hackathon;
};

// ---------------------------------------------
// transitionLifecycle — the manual half. Organizer-
// triggered stage change with full validation + audit
// logging. Supports early activation schedule confirmation
// via allowEarlyStart flag when starting before hackathonStart.
// ---------------------------------------------
const transitionLifecycle = async (hackathonId, organizerId, targetStage, reason, options = {}) => {
  const allowEarlyStart = typeof options === "object" ? !!options?.allowEarlyStart : !!options;

  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. Only the organizer who owns this hackathon can change its lifecycle stage.", 403);
  }

  // Auto-sync schedule-driven stages (draft <-> registration_open <-> registration_closed)
  await autoSyncLifecycleStage(hackathon);

  const currentStage = hackathon.lifecycleStage;
  const normalizedCurrent = normalizeStageName(currentStage);

  // Resolve intended target stage using canonical workflow if not explicitly provided
  const rawTarget = targetStage || getCanonicalNextStage(normalizedCurrent, hackathon);
  const resolvedTarget = normalizeStageName(rawTarget);
  if (!resolvedTarget) {
    throw fail(`Cannot advance beyond terminal stage "${currentStage}".`, 400);
  }

  // Idempotent self-transition: If already in the target stage, return success safely
  if (resolvedTarget === normalizedCurrent) {
    if (resolvedTarget === "registration_closed" && hackathon.registrationStatus !== "closed") {
      hackathon.registrationStatus = "closed";
      hackathon.registrationOverride = "closed_early";
      await hackathon.save();
    }
    if (["hackathon_active", "problem_allocation"].includes(resolvedTarget)) {
      await GUARDS[resolvedTarget](hackathon);
      const unfinalizedCount = await Team.countDocuments({
        hackathon: hackathon._id,
        status: { $nin: ["eliminated", "disqualified"] },
        $or: [{ status: { $ne: "active" } }, { isFinalized: { $ne: true } }],
      });
      if (unfinalizedCount === 0 && !hackathon.teamsFormed) {
        hackathon.teamsFormed = true;
        await Hackathon.findByIdAndUpdate(hackathon._id, { teamsFormed: true });
      }
    }
    return {
      hackathon,
      currentStage: resolvedTarget,
      allowedNextStages: getAllowedNextStages(hackathon),
      nextStage: getCanonicalNextStage(resolvedTarget, hackathon),
      isEarlyStart: false,
      actualStartedAt: hackathon.actualStartedAt,
      idempotent: true,
    };
  }

  if (!STAGE_ORDER.includes(resolvedTarget)) {
    throw fail(`Invalid lifecycle stage: "${rawTarget || resolvedTarget}"`, 400);
  }

  const allowed = getAllowedNextStages(hackathon);
  if (!allowed.includes(resolvedTarget) && !allowed.includes(rawTarget)) {
    throw fail(
      `Cannot move from "${currentStage}" to "${rawTarget || resolvedTarget}". Allowed next stage(s): ${allowed.join(", ") || "none"}.`,
      400
    );
  }

  // Backward moves ("undo") always require a reason, so
  // the audit trail explains why the organizer stepped
  // back — forward moves are self-explanatory from the
  // stage name alone and don't need one.
  if (!isForwardMove(currentStage, resolvedTarget) && !reason) {
    throw fail(`A reason is required to move backward from "${currentStage}" to "${resolvedTarget}".`, 400);
  }

  const guard = GUARDS[resolvedTarget];
  if (guard) await guard(hackathon);

  // Schedule guard: If activating hackathon before scheduled start time,
  // require explicit confirmation via allowEarlyStart: true (only after prerequisites pass)
  let isEarlyStart = false;
  if (resolvedTarget === "hackathon_active") {
    if (hackathon.hackathonStart && Date.now() < new Date(hackathon.hackathonStart).getTime()) {
      isEarlyStart = true;
      if (!allowEarlyStart) {
        const err = fail(
          `Hackathon is scheduled to start on ${formatIstDateTime(hackathon.hackathonStart)}. Early activation confirmation is required to start before the scheduled start time.`,
          400,
          "EARLY_ACTIVATION_CONFIRMATION_REQUIRED"
        );
        err.requiresConfirmation = true;
        err.scheduledStart = hackathon.hackathonStart;
        err.scheduledEnd = hackathon.hackathonEnd;
        throw err;
      }
    }
  }

  const STAGE_STATUS_MAP = {
    draft: "upcoming",
    registration_open: "open",
    registration_closed: "open",
    team_finalization: "ongoing",
    problem_allocation: "ongoing",
    hackathon_active: "ongoing",
    evaluation: "reviewing",
    results: "completed",
    completed: "completed",
  };
  if (STAGE_STATUS_MAP[resolvedTarget]) {
    hackathon.status = STAGE_STATUS_MAP[resolvedTarget];
  }

  if (resolvedTarget === "registration_closed") {
    hackathon.registrationStatus = "closed";
    hackathon.registrationOverride = "closed_early";
  } else if (resolvedTarget === "team_finalization") {
    if (hackathon.registrationStatus !== "closed") {
      hackathon.registrationStatus = "closed";
      hackathon.registrationOverride = "closed_early";
    }
  } else if (resolvedTarget === "registration_open") {
    hackathon.registrationStatus = "open";
    hackathon.registrationOverride = "none";
  }

  hackathon.lifecycleStage = resolvedTarget;
  hackathon.lifecycleStageEnteredAt = new Date();

  // If entering hackathon_active, stamp actualStartedAt
  if (resolvedTarget === "hackathon_active" && !hackathon.actualStartedAt) {
    hackathon.actualStartedAt = new Date();
  }

  // Confirm teamsFormed only when no unfinalized active teams remain
  if (["hackathon_active", "problem_allocation"].includes(resolvedTarget)) {
    const unfinalizedCount = await Team.countDocuments({
      hackathon: hackathon._id,
      status: { $nin: ["eliminated", "disqualified"] },
      $or: [{ status: { $ne: "active" } }, { isFinalized: { $ne: true } }],
    });
    if (unfinalizedCount === 0 && !hackathon.teamsFormed) {
      hackathon.teamsFormed = true;
    }
  }

  // When entering evaluation phase, ensure review rounds exist and activate Round 1 if no round is active
  if (["evaluation", "round_1"].includes(resolvedTarget)) {
    const { ensureHackathonRounds, formatDateInTimezone, formatTimeInTimezone } = require("./reviewRoundService");
    const rounds = await ensureHackathonRounds(hackathon._id, organizerId);
    let activeRound = rounds.find((r) => r.status === "active") || rounds.find((r) => r.roundNumber === 1) || rounds[0];
    if (activeRound) {
      const now = new Date();
      const tz = activeRound.timezone || hackathon.timezone || "Asia/Kolkata";
      if (activeRound.status !== "active") {
        activeRound.status = "active";
        activeRound.activatedAt = activeRound.activatedAt || now;
      }
      // If Round 1 has not been explicitly closed manually by the organizer, ensure manual transition opens submissions now
      if (!activeRound.manualClosedOverride) {
        const hadConfiguredStart = Boolean(activeRound.startAt);
        const hadConfiguredEnd = Boolean(activeRound.endAt || activeRound.deadline);
        if (hadConfiguredStart && new Date(activeRound.startAt).getTime() > now.getTime()) {
          activeRound.startAt = now;
          activeRound.startDate = formatDateInTimezone(now, tz);
          activeRound.startTime = formatTimeInTimezone(now, tz);
        }
        // Preserve unconfigured rounds as open-without-synthetic-deadline rather than inventing a 48h fake deadline
        if (!hadConfiguredStart && !hadConfiguredEnd) {
          activeRound.startAt = now;
          activeRound.startDate = formatDateInTimezone(now, tz);
          activeRound.startTime = formatTimeInTimezone(now, tz);
        }
        activeRound.submissionStatus = "open";
        activeRound.scheduleState = "open";
        activeRound.lifecycleState = "open";
        activeRound.manualOpenOverride = true;
        activeRound.autoOpenOnSchedule = false;
        hackathon.submissionStatus = "open";
      }
      await activeRound.save();
      hackathon.currentReviewRound = activeRound._id;
      try {
        const { startTimerCheck } = require("./roundTimerService");
        if (activeRound.endAt || activeRound.startAt) startTimerCheck(activeRound._id);
      } catch (_) {}
    }
  }

  await hackathon.save();

  const transitionReason = isEarlyStart
    ? (reason ? `${reason} (Early activation confirmed)` : "Early activation confirmed by organizer before scheduled start")
    : (reason || "");

  await LifecycleEvent.create({
    hackathon: hackathon._id,
    actor: organizerId,
    eventType: "stage_transition",
    previousStage: currentStage,
    newStage: resolvedTarget,
    reason: transitionReason,
  });

  return {
    hackathon,
    currentStage: resolvedTarget,
    allowedNextStages: getAllowedNextStages(hackathon),
    nextStage: getCanonicalNextStage(resolvedTarget, hackathon),
    isEarlyStart,
    actualStartedAt: hackathon.actualStartedAt,
  };
};

// ---------------------------------------------
// getLifecycleStages — returns authoritative stages & transitions
// ---------------------------------------------
const getLifecycleStages = async (hackathonId, organizerId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (organizerId && hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized to view lifecycle stages.", 403);
  }

  return {
    currentStage: hackathon.lifecycleStage,
    allowedNextStages: getAllowedNextStages(hackathon),
    nextStage: getCanonicalNextStage(hackathon.lifecycleStage, hackathon),
    stages: CANONICAL_STAGE_DEFINITIONS,
    stageOrder: CANONICAL_STAGE_ORDER,
  };
};

// ---------------------------------------------
// getHistory — the organizer's lifecycle audit trail
// ---------------------------------------------
const getHistory = async (hackathonId) => {
  return LifecycleEvent.find({ hackathon: hackathonId })
    .populate("actor", "name email")
    .sort({ createdAt: -1 });
};

// ---------------------------------------------
// getTimer — server-authoritative countdown data for
// the frontend (spec Part G: "Never reset because the
// browser refreshed", "Use server timestamps"). The
// frontend computes a clock-skew offset once from
// serverTime and drives the visible countdown off
// (Date.now() + offset), instead of trusting the local
// clock outright.
// ---------------------------------------------
const toValidMs = (val) => {
  if (!val) return null;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : null;
};

/**
 * Single authoritative predicate checking whether a hackathon has completed
 * pre-round lifecycle prerequisites and may activate / auto-open evaluation rounds.
 * Preserves minimal unit mocks where lifecycleStage is unset (undefined).
 */
const canEnterEvaluationStage = (hackathon, { isAuto = false } = {}) => {
  if (!hackathon || !hackathon.lifecycleStage) {
    return { allowed: true, code: null, reason: null };
  }
  const stage = String(hackathon.lifecycleStage);
  if (stage === "evaluation" || stage === "results" || stage.startsWith("round_")) {
    return { allowed: true, code: null, reason: null };
  }
  if (["draft", "registration_open", "registration_closed", "team_finalization", "hackathon_active"].includes(stage)) {
    return {
      allowed: false,
      code: "PRE_ROUND_STAGE_INCOMPLETE",
      reason: `Cannot start or auto-open evaluation rounds while hackathon is in "${stage}" stage. Complete Team Formation & Finalisation, Hackathon Start, and Problem Allocation first.`,
    };
  }
  if (stage === "problem_allocation") {
    if (hackathon.problemAllocationStatus !== "confirmed") {
      return {
        allowed: false,
        code: isAuto ? "PROBLEM_ALLOCATION_NOT_CONFIRMED" : "PROBLEM_ALLOCATION_REQUIRED",
        reason: "Complete and confirm Problem Allocation before opening Round 1.",
      };
    }
    return { allowed: true, code: null, reason: null };
  }
  return {
    allowed: false,
    code: "LIFECYCLE_STAGE_NOT_READY",
    reason: `Cannot open evaluation rounds from "${stage}" stage.`,
  };
};

const isRoundSubmissionCurrentlyOpen = (round, nowMs) => {
  if (!round || round.manualClosedOverride) return false;
  const startMs = toValidMs(round.startAt);
  const endMs = toValidMs(round.endAt || round.deadline);
  if (round.manualOpenOverride) {
    return endMs === null || nowMs < endMs;
  }
  if (round.submissionStatus !== "open") return false;
  if (startMs !== null && nowMs < startMs) return false;
  if (endMs !== null && nowMs >= endMs) return false;
  return true;
};

const buildActiveStageTimer = (hackathon, reviewRounds = [], now = new Date()) => {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const timezone = resolveTimeZone(hackathon?.timezone);
  const stage = String(hackathon?.lifecycleStage || "draft");
  const regWindow = getRegistrationWindowState(hackathon, nowDate);
  const liveRegStatus = regWindow.status;
  const sortedRounds = Array.isArray(reviewRounds)
    ? [...reviewRounds].sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0))
    : [];

  const base = {
    timezone,
    serverTime: nowDate.toISOString(),
    remainingMs: 0,
    isExpired: false,
    roundNumber: null,
    roundTitle: null,
  };

  if (stage === "completed" || hackathon?.status === "completed") {
    return {
      ...base,
      stageKey: "completed",
      badgeLabel: "Completed",
      label: "Hackathon Completed",
      mode: "status",
      target: null,
      statusText: "Hackathon Completed",
    };
  }

  if (stage === "results") {
    return {
      ...base,
      stageKey: "results",
      badgeLabel: "Results",
      label: "Results Published",
      mode: "status",
      target: null,
      statusText: "Results Published",
    };
  }

  if (stage === "evaluation" || stage.startsWith("round_")) {
    let targetRound = null;
    if (hackathon?.currentReviewRound) {
      targetRound = sortedRounds.find((r) => String(r._id) === String(hackathon.currentReviewRound)) || null;
    }
    if (!targetRound) {
      targetRound = sortedRounds.find((r) => r.status === "active") || null;
    }
    if (!targetRound && stage.startsWith("round_")) {
      const num = parseInt(stage.replace("round_", ""), 10);
      if (Number.isFinite(num)) {
        targetRound = sortedRounds.find((r) => r.roundNumber === num) || null;
      }
    }
    if (!targetRound) {
      targetRound = sortedRounds.find((r) => r.status !== "completed") || sortedRounds[sortedRounds.length - 1] || null;
    }

    if (!targetRound) {
      return {
        ...base,
        stageKey: "evaluation",
        badgeLabel: "Evaluation",
        label: "Evaluation Phase",
        mode: "status",
        target: null,
        statusText: "Awaiting Round Activation",
      };
    }

    const rn = targetRound.roundNumber || 1;
    const roundTimezone = resolveTimeZone(targetRound.timezone || timezone);
    const roundTitle = targetRound.title || `Round ${rn}`;
    const startMs = toValidMs(targetRound.startAt);
    const endMs = toValidMs(targetRound.endAt || targetRound.deadline);
    const isOpenNow = isRoundSubmissionCurrentlyOpen(targetRound, nowMs);

    if (isOpenNow && endMs !== null && endMs > nowMs) {
      return {
        ...base,
        timezone: roundTimezone,
        stageKey: `round_${rn}`,
        badgeLabel: `Round ${rn}`,
        label: `Round ${rn} Closes In`,
        mode: "countdown",
        target: new Date(endMs).toISOString(),
        remainingMs: Math.max(0, endMs - nowMs),
        statusText: "Submissions Open",
        roundNumber: rn,
        roundTitle,
      };
    }

    if (isOpenNow) {
      return {
        ...base,
        timezone: roundTimezone,
        stageKey: `round_${rn}`,
        badgeLabel: `Round ${rn}`,
        label: `Round ${rn} Open`,
        mode: "status",
        target: null,
        statusText: "Submissions Open",
        roundNumber: rn,
        roundTitle,
      };
    }

    if (
      targetRound.status === "upcoming" &&
      !targetRound.manualClosedOverride &&
      startMs !== null &&
      startMs > nowMs
    ) {
      return {
        ...base,
        timezone: roundTimezone,
        stageKey: `round_${rn}`,
        badgeLabel: `Round ${rn}`,
        label: `Round ${rn} Opens In`,
        mode: "countdown",
        target: new Date(startMs).toISOString(),
        remainingMs: Math.max(0, startMs - nowMs),
        statusText: "Scheduled",
        roundNumber: rn,
        roundTitle,
      };
    }

    const roundStatusText =
      targetRound.resultsPublished || targetRound.isPublished
        ? "Results Published"
        : targetRound.status === "completed"
          ? "Round Completed"
          : targetRound.lifecycleState === "evaluating" || targetRound.submissionStatus === "closed"
            ? "Submissions Closed — Evaluating"
            : "Awaiting Submissions Opening";

    return {
      ...base,
      stageKey: `round_${rn}`,
      badgeLabel: `Round ${rn}`,
      label: `Round ${rn}`,
      mode: "status",
      target: null,
      statusText: roundStatusText,
      roundNumber: rn,
      roundTitle,
    };
  }

  if (stage === "problem_allocation") {
    const allocStatus = hackathon?.problemAllocationStatus || "not_started";
    const statusText =
      allocStatus === "confirmed"
        ? "Confirmed — Ready for Round 1"
        : allocStatus === "previewed"
          ? "Preview Ready"
          : "Pending Allocation";
    return {
      ...base,
      stageKey: "problem_allocation",
      badgeLabel: "Problem Allocation",
      label: "Problem Allocation",
      mode: "status",
      target: null,
      statusText,
    };
  }

  if (stage === "hackathon_active") {
    return {
      ...base,
      stageKey: "hackathon_active",
      badgeLabel: "Hackathon Started",
      label: "Hackathon Started",
      mode: "status",
      target: null,
      statusText: "Awaiting Problem Allocation",
    };
  }

  if (stage === "team_finalization") {
    const hackStartMs = toValidMs(hackathon?.hackathonStart);
    if (hackStartMs !== null && hackStartMs > nowMs) {
      return {
        ...base,
        stageKey: "team_finalization",
        badgeLabel: "Team Formation & Finalisation",
        label: "Hackathon Starts In",
        mode: "countdown",
        target: new Date(hackStartMs).toISOString(),
        remainingMs: Math.max(0, hackStartMs - nowMs),
        statusText: hackathon?.teamsFormed ? "Teams Finalised" : "Finalising Teams",
      };
    }
    return {
      ...base,
      stageKey: "team_finalization",
      badgeLabel: "Team Formation & Finalisation",
      label: "Team Formation & Finalisation",
      mode: "status",
      target: null,
      statusText: hackStartMs ? "Ready for Hackathon Start" : "Awaiting Hackathon Start",
    };
  }

  // Pre-team-finalization (draft, registration_open, registration_closed) driven by live registration window
  if (liveRegStatus === "open") {
    const regEndMs = toValidMs(regWindow.target);
    if (regEndMs !== null && regEndMs > nowMs) {
      return {
        ...base,
        stageKey: "registration_open",
        badgeLabel: "Registration Open",
        label: "Registration Closes In",
        mode: "countdown",
        target: new Date(regEndMs).toISOString(),
        remainingMs: Math.max(0, regEndMs - nowMs),
        statusText: "Registration Open",
      };
    }
  }

  if (liveRegStatus === "scheduled") {
    const regStartMs = toValidMs(regWindow.target);
    if (regStartMs !== null && regStartMs > nowMs) {
      return {
        ...base,
        stageKey: "draft",
        badgeLabel: "Registration Scheduled",
        label: "Registration Opens In",
        mode: "countdown",
        target: new Date(regStartMs).toISOString(),
        remainingMs: Math.max(0, regStartMs - nowMs),
        statusText: "Registration Scheduled",
      };
    }
  }

  if (liveRegStatus === "closed" || liveRegStatus === "full" || stage === "registration_closed") {
    return {
      ...base,
      stageKey: "registration_closed",
      badgeLabel: liveRegStatus === "full" ? "Registration Full" : "Registration Closed",
      label: liveRegStatus === "full" ? "Registration Full" : "Registration Closed",
      mode: "status",
      target: null,
      statusText: "Awaiting Team Finalisation",
    };
  }

  return {
    ...base,
    stageKey: "draft",
    badgeLabel: "Draft",
    label: "Registration Not Scheduled",
    mode: "status",
    target: null,
    statusText: "Schedule Pending",
  };
};

const getTimer = (hackathon, now = new Date(), reviewRounds = []) => {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const regWindow = getRegistrationWindowState(hackathon, nowDate);
  const timezone =
    hackathon?.timezone && hackathon.timezone !== "UTC"
      ? resolveTimeZone(hackathon.timezone)
      : "Asia/Kolkata";

  const registration = {
    phase: regWindow.phase,
    status: regWindow.status,
    label: regWindow.label,
    target: regWindow.target,
    remainingMs: regWindow.remainingMs,
    isExpired: regWindow.isExpired,
  };

  let hackathonTimer = {
    phase: "not_scheduled",
    label: null,
    target: null,
    remainingMs: 0,
    isExpired: false,
  };
  if (hackathon?.hackathonStart && hackathon?.hackathonEnd) {
    const startMs = new Date(hackathon.hackathonStart).getTime();
    const endMs = new Date(hackathon.hackathonEnd).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) {
      hackathonTimer = {
        phase: "before_start",
        label: "Hackathon starts in",
        target: hackathon.hackathonStart,
        remainingMs: Math.max(0, startMs - nowMs),
        isExpired: false,
      };
    } else if (Number.isFinite(startMs) && Number.isFinite(endMs) && nowMs >= startMs && nowMs < endMs) {
      hackathonTimer = {
        phase: "live",
        label: "Ends in",
        target: hackathon.hackathonEnd,
        remainingMs: Math.max(0, endMs - nowMs),
        isExpired: false,
      };
    } else {
      hackathonTimer = {
        phase: "ended",
        label: null,
        target: null,
        remainingMs: 0,
        isExpired: true,
      };
    }
  }

  const activeStageTimer = buildActiveStageTimer(hackathon, reviewRounds, nowDate);

  return {
    serverTime: nowDate.toISOString(),
    timezone,
    lifecycleStage: hackathon.lifecycleStage,
    registration,
    hackathon: hackathonTimer,
    activeStageTimer,
  };
};

module.exports = {
  STAGE_ORDER,
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  MANUAL_TRANSITIONS,
  getAllowedNextStages,
  getCanonicalNextStage,
  getLifecycleStages,
  autoSyncLifecycleStage,
  transitionLifecycle,
  getHistory,
  getTimer,
  buildActiveStageTimer,
  canEnterEvaluationStage,
};
