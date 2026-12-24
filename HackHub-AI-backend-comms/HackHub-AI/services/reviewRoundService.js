// =============================================
//      HackHub AI — Review Round Service
// =============================================
// This service contains ALL business logic for
// creating and managing Review Rounds.
//
// Follows the same layered pattern as:
//   services/teamFormationService.js
//   services/submissionService.js
//
// Exported functions:
//   1. createReviewRound(hackathonId, judgeId, data)
//      → Validates guards, creates the round,
//        increments hackathon.reviewRoundsCreated
//
//   2. activateReviewRound(roundId, judgeId)
//      → Transitions round from "pending" to "active"
//      → Sets hackathon.currentReviewRound
//      → Uses MongoDB transaction (round + hackathon)
//
//   3. completeReviewRound(roundId, judgeId)
//      → Transitions round from "active" to "completed"
//      → Clears hackathon.currentReviewRound
//      → Uses MongoDB transaction (round + hackathon)
//
//   4. getReviewRounds(hackathonId, judgeId)
//      → Returns all rounds sorted by reviewOrder
//
//   5. getCurrentReviewRound(hackathonId, judgeId)
//      → Reads hackathon.currentReviewRound directly
//        (O(1) lookup) and returns populated round
// =============================================

const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const {
  getTemplateForType,
  resolveRoundsForHackathon,
  getEffectiveRoundEvaluator,
  normalizeRoundDisplayTitle,
} = require("../config/hackathonTemplates");
const { resolveTimeZone } = require("../utils/roundSchedule");
const { runInTransaction } = require("../utils/transactionHelper");

// =============================================
// Timezone and Date Synchronization Helpers
// =============================================
function parseZonedDateTime(dateStr, timeStr, timeZone = "UTC") {
  if (!dateStr) return null;
  const time = timeStr && timeStr.includes(":") ? timeStr : "00:00";
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  if (!year || !month || !day) return null;

  if (!timeZone || timeZone === "UTC") {
    return new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));
  }

  const utcGuess = new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false,
    });

    const parts = formatter.formatToParts(utcGuess);
    const p = {};
    for (const part of parts) {
      p[part.type] = part.value;
    }
    let tzHours = parseInt(p.hour, 10);
    if (tzHours === 24) tzHours = 0;
    const tzDate = new Date(Date.UTC(
      parseInt(p.year, 10),
      parseInt(p.month, 10) - 1,
      parseInt(p.day, 10),
      tzHours,
      parseInt(p.minute, 10),
      parseInt(p.second, 10)
    ));

    const offsetMs = tzDate.getTime() - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offsetMs);
  } catch (_) {
    return new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));
  }
}

function formatDateInTimezone(d, timeZone = "UTC") {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (isNaN(dateObj.getTime())) return "";
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      year: "numeric", month: "2-digit", day: "2-digit",
    });
    const parts = formatter.formatToParts(dateObj);
    const p = {};
    for (const part of parts) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}`;
  } catch (_) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${dateObj.getUTCFullYear()}-${pad(dateObj.getUTCMonth() + 1)}-${pad(dateObj.getUTCDate())}`;
  }
}

function formatTimeInTimezone(d, timeZone = "UTC") {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (isNaN(dateObj.getTime())) return "";
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      hour: "2-digit", minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(dateObj);
    const p = {};
    for (const part of parts) p[part.type] = part.value;
    let h = p.hour;
    if (h === "24") h = "00";
    return `${h}:${p.minute}`;
  } catch (_) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(dateObj.getUTCHours())}:${pad(dateObj.getUTCMinutes())}`;
  }
}

function toValidDateOrNull(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Authoritatively synchronizes derived zoned date/time strings and aliases
 * (`deadline`, `startDate`, `startTime`, `endDate`, `endTime`, evaluation & results strings)
 * from the canonical UTC instants (`startAt`, `endAt`) + resolved IANA timezone.
 */
function syncDerivedScheduleFields(round, hackathon = null, explicitTz = null) {
  if (!round) return round;
  const tz = resolveTimeZone(explicitTz || round.timezone || hackathon?.timezone);
  const startObj = toValidDateOrNull(round.startAt);
  const endObj = toValidDateOrNull(round.endAt || round.deadline);
  const evalStartObj = toValidDateOrNull(round.evaluationStartAt);
  const evalEndObj = toValidDateOrNull(round.evaluationEndAt);
  const resultsAnnObj = toValidDateOrNull(round.resultsAnnouncementAt);

  round.timezone = tz;
  round.startAt = startObj;
  round.endAt = endObj;
  round.deadline = endObj;
  round.startDate = startObj ? formatDateInTimezone(startObj, tz) : "";
  round.startTime = startObj ? formatTimeInTimezone(startObj, tz) : "";
  round.endDate = endObj ? formatDateInTimezone(endObj, tz) : "";
  round.endTime = endObj ? formatTimeInTimezone(endObj, tz) : "";

  round.evaluationStartAt = evalStartObj;
  round.evaluationStartDate = evalStartObj ? formatDateInTimezone(evalStartObj, tz) : "";
  round.evaluationStartTime = evalStartObj ? formatTimeInTimezone(evalStartObj, tz) : "";

  round.evaluationEndAt = evalEndObj;
  round.evaluationEndDate = evalEndObj ? formatDateInTimezone(evalEndObj, tz) : "";
  round.evaluationEndTime = evalEndObj ? formatTimeInTimezone(evalEndObj, tz) : "";

  round.resultsAnnouncementAt = resultsAnnObj;
  round.resultsAnnouncementDate = resultsAnnObj ? formatDateInTimezone(resultsAnnObj, tz) : "";
  round.resultsAnnouncementTime = resultsAnnObj ? formatTimeInTimezone(resultsAnnObj, tz) : "";

  if (startObj && endObj && endObj.getTime() > startObj.getTime()) {
    const diffMin = Math.round((endObj.getTime() - startObj.getTime()) / 60000);
    if (diffMin > 0) {
      round.durationMinutes = diffMin;
      round.durationHours = Number((diffMin / 60).toFixed(4));
    }
  }
  return round;
}


// =============================================
// PRIVATE HELPER: verifyJudgeAssignment
// =============================================
// Shared by all service functions.
// Verifies that:
//   1. The hackathon exists
//   2. The Judge's _id is in hackathon.assignedJudges
//
// Returns the hackathon document on success.
// Throws a structured error on failure.
const verifyJudgeAssignment = async (hackathonId, judgeId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // .some() returns true if judgeId exists anywhere
  // in the assignedJudges array.
  // .toString() is required because comparing ObjectIds
  // directly always returns false in JavaScript.
  const isAssigned = hackathon.assignedJudges.some(
    (id) => id.toString() === judgeId.toString()
  );

  if (!isAssigned) {
    const err = new Error(
      "Not authorized. You are not assigned to this hackathon."
    );
    err.statusCode = 403;
    throw err;
  }

  return hackathon;
};


// =============================================
// PRIVATE HELPER: verifyOrganizerOwnership
// =============================================
// Evaluation ROUND CONFIGURATION (create/activate/
// complete) is an organizer capability, not a judge
// one — judges evaluate within rounds the organizer
// has set up; they don't configure the rounds
// themselves (spec Part H, and config/permissions.js
// which already forbids "evaluation:createRound" for
// the judge role). This mirrors verifyJudgeAssignment
// above but checks hackathon ownership instead of
// judge assignment.
const verifyOrganizerOwnership = async (hackathonId, organizerId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  if (hackathon.organizer.toString() !== organizerId.toString()) {
    const err = new Error(
      "Not authorized. Only the organizer who owns this hackathon can configure evaluation rounds."
    );
    err.statusCode = 403;
    throw err;
  }

  return hackathon;
};


// =============================================
// PRIVATE HELPER: verifyReadAccess
// =============================================
// Viewing rounds (not configuring them) is allowed for
// either the owning organizer OR an assigned judge —
// both need to see round structure/criteria/test cases
// to do their jobs.
const verifyReadAccess = async (hackathonId, userId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // Any authenticated user can read public round info
  return hackathon;
};


// =============================================
// PRIVATE HELPER: verifyRoundBelongsToHackathon
// =============================================
// Verifies that a ReviewRound exists and belongs
// to the expected hackathon. Used by activate and
// complete to prevent cross-hackathon manipulation.
//
// Returns the round document on success.
const verifyRoundBelongsToHackathon = async (roundId, hackathonId) => {
  const round = await ReviewRound.findById(roundId);

  if (!round) {
    const err = new Error("Review round not found");
    err.statusCode = 404;
    throw err;
  }

  if (round.hackathon.toString() !== hackathonId.toString()) {
    const err = new Error(
      "This review round does not belong to the specified hackathon."
    );
    err.statusCode = 403;
    throw err;
  }

  return round;
};


// =============================================
// PRIVATE HELPER: canActivateNextRound
// =============================================
// Centralises all pre-conditions required before
// a review round can be activated.
//
// Checks:
//   1. hackathon.status === "reviewing"
//      Rounds can only run during the reviewing phase.
//
//   2. hackathon.currentReviewRound === null
//      Enforces the "one active round" invariant —
//      the hackathon document is the single source of
//      truth. If another round is already active, this
//      returns false before we even look at the round.
//
//   3. reviewRound.status === "pending"
//      Only un-started rounds can be activated.
//      "active" → already running
//      "completed" → already done
//
// Why a dedicated helper?
//   If we later add rules like:
//     - "All AI evaluations from the previous round
//       must be completed before activating the next"
//     - "All judge decisions must be submitted"
//   We update ONLY this helper. Every activation
//   path automatically inherits the new rule.
//
// Returns: { canActivate: true } on success
// Throws:  Error with .statusCode on failure
const canActivateNextRound = async (hackathon, reviewRound) => {
  // Rule 1: Hackathon must be in "ongoing" or "reviewing" phase (or transitioning from open/upcoming/teamsFormed)
  if (!["ongoing", "reviewing"].includes(hackathon.status)) {
    if (hackathon.teamsFormed || ["open", "upcoming"].includes(hackathon.status)) {
      hackathon.status = "ongoing";
      await hackathon.save();
    } else {
      const err = new Error(
        `Review rounds can only be activated when hackathon status is "ongoing" or "reviewing" and teams are formed. ` +
        `Current status: "${hackathon.status}".`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // Rule 2: No other round can currently be active
  if (hackathon.currentReviewRound !== null && hackathon.currentReviewRound.toString() !== reviewRound._id.toString()) {
    const err = new Error(
      "Another review round is already active for this hackathon. " +
      "Complete the current round before activating a new one."
    );
    err.statusCode = 400;
    throw err;
  }

  // Rule 3: Sequential check: if roundNumber > 1, preceding round must have published results and qualification finalized
  if (reviewRound.roundNumber > 1) {
    const prevRound = await ReviewRound.findOne({
      hackathon: hackathon._id,
      roundNumber: reviewRound.roundNumber - 1,
    });
    if (prevRound && prevRound.status !== "completed") {
      if ((prevRound.resultsPublished || prevRound.isPublished) && prevRound.lifecycleState === "results_published") {
        prevRound.status = "completed";
        prevRound.lifecycleState = "completed";
        prevRound.resultsPublicationStatus = "completed";
        prevRound.completedAt = prevRound.completedAt || new Date();
        await prevRound.save();
      } else {
        const err = new Error(
          `Cannot activate Round ${reviewRound.roundNumber} until Round ${reviewRound.roundNumber - 1} ("${prevRound.title}") publishes results and finalizes qualification.`
        );
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // Rule 4: The round itself must be in "pending" or "upcoming" state
  // Genuinely active rounds have both status === "active" AND activatedAt timestamp.
  const isGenuinelyActive = reviewRound.status === "active" && Boolean(reviewRound.activatedAt);
  if (isGenuinelyActive || (!["pending", "upcoming", "active"].includes(reviewRound.status))) {
    const err = new Error(
      isGenuinelyActive
        ? `Round "${reviewRound.title}" is already active.`
        : `Cannot activate a round with status "${reviewRound.status}". Only "upcoming" or "pending" rounds can be activated.`
    );
    err.statusCode = 400;
    throw err;
  }

  // All rules passed
  return { canActivate: true };
};


// =============================================
// PRIVATE HELPER: canCompleteRound
// =============================================
// Centralises all pre-conditions required before
// a review round can be marked as completed.
//
// Currently checks:
//   1. reviewRound.status === "active"
//      Only a running round can be completed.
//      "pending"   → hasn't started yet
//      "completed" → already done
//
// Why a dedicated helper?
//   Future rules can be added here without
//   changing the completeReviewRound() signature
//   or the controller. For example:
//     - "All AI reports for this round must be generated"
//     - "All judges must have submitted their decisions"
//     - "No submissions remain in pending review state"
//   Each rule becomes one more check here.
//   completeReviewRound() stays clean.
//
// Parameters:
//   hackathon   → Hackathon document (available for
//                 future cross-document rule checks)
//   reviewRound → ReviewRound document to validate
//
// Returns: { canComplete: true } on success
// Throws:  Error with .statusCode on failure
const canCompleteRound = async (hackathon, reviewRound, options = {}) => {
  if (reviewRound.status !== "active") {
    const err = new Error(
      `Cannot complete a round with status "${reviewRound.status}". ` +
      `Only "active" rounds can be completed.`
    );
    err.statusCode = 400;
    throw err;
  }

  const { checkRoundCompletionPrerequisites } = require("./roundLifecycleService");
  const check = await checkRoundCompletionPrerequisites(reviewRound, hackathon._id, options);
  if (!check.allowed) {
    const err = new Error(check.reasons.join(" "));
    err.statusCode = 400;
    throw err;
  }

  return { canComplete: true };
};


// =============================================
// @desc   Create a new Review Round for a hackathon
// @access Judge only (assigned to this hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: reviewRoundsCreated < numberOfRounds
//   GUARD 3: evaluationCriteria not empty
//
// Auto-assigned fields:
//   roundNumber = reviewRoundsCreated + 1
//   reviewOrder = roundNumber (mirrors initially)
//
// Side effect:
//   hackathon.reviewRoundsCreated is incremented
//   (NOT in a transaction — if round creation fails
//   after the increment, the count is corrected by
//   not committing. We use findByIdAndUpdate $inc
//   in sequence with the create, both on same session
//   to keep atomic.)
const createReviewRound = async (hackathonId, organizerId, data) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Organizer owns it
  // ──────────────────────────────────────────
  // Round CONFIGURATION is an organizer capability
  // (spec Part H) — judges evaluate within rounds the
  // organizer sets up, they do not configure them.
  const hackathon = await verifyOrganizerOwnership(hackathonId, organizerId);

  // ──────────────────────────────────────────
  // GUARD 2: Round limit not exceeded
  // ──────────────────────────────────────────
  // The Organizer set hackathon.numberOfRounds when
  // creating the hackathon. Judges cannot create
  // more rounds than that limit.
  //
  // reviewRoundsCreated tracks how many rounds exist.
  // If it equals numberOfRounds, no more can be added.
  if (hackathon.reviewRoundsCreated >= hackathon.numberOfRounds) {
    const err = new Error(
      `Maximum number of review rounds reached. ` +
      `This hackathon allows ${hackathon.numberOfRounds} round(s). ` +
      `${hackathon.reviewRoundsCreated} have already been created.`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 3: evaluationCriteria must not be empty
  // ──────────────────────────────────────────
  // The schema validator also checks this, but
  // checking here gives a cleaner error message
  // before touching the database.
  const { title, roundType, submissionType, evaluationCriteria, deadline, startAt, testCases, assignedJudges, humanWeightPercent, aiWeightPercent } = data;

  if (
    !evaluationCriteria ||
    !Array.isArray(evaluationCriteria) ||
    evaluationCriteria.length === 0
  ) {
    const err = new Error(
      "At least one evaluation criterion is required to create a review round."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 4: Required fields
  // ──────────────────────────────────────────
  if (!title || !roundType || !submissionType) {
    const err = new Error(
      "Please provide title, roundType, and submissionType."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 5: Human/AI weight must sum to 100
  // ──────────────────────────────────────────
  // Spec Part M: "Weights must NOT be hardcoded" — the
  // organizer configures how much AI scoring counts
  // toward the final result vs human judges. Defaults
  // to 100% human / 0% AI if not specified, preserving
  // today's "AI is advisory only" behavior.
  const humanWeight = humanWeightPercent ?? 100;
  const aiWeight = aiWeightPercent ?? 0;
  if (humanWeight + aiWeight !== 100) {
    const err = new Error(
      `Human weight (${humanWeight}%) and AI weight (${aiWeight}%) must sum to 100%.`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // Auto-assign roundNumber and reviewOrder
  // ──────────────────────────────────────────
  // roundNumber is always one more than the current count.
  // reviewOrder mirrors roundNumber by default —
  // it can be changed later without affecting the ID.
  const roundNumber = hackathon.reviewRoundsCreated + 1;
  const reviewOrder = roundNumber;

  // ──────────────────────────────────────────
  // GUARD 6: Assigned judges must already be assigned
  // to the hackathon (Round 1 is AI-only: never assign judges)
  // ──────────────────────────────────────────
  const roundJudges =
    roundNumber === 1
      ? []
      : assignedJudges && assignedJudges.length > 0
      ? assignedJudges
      : hackathon.assignedJudges;
  const invalidJudges = roundJudges.filter(
    (jid) => !hackathon.assignedJudges.some((hj) => hj.toString() === jid.toString())
  );
  if (invalidJudges.length > 0) {
    const err = new Error(
      "One or more assigned judges are not assigned to this hackathon. Assign them to the hackathon first."
    );
    err.statusCode = 400;
    throw err;
  }

  const createdRound = await runInTransaction(async (session) => {
    const createOpts = session ? { session } : {};
    // Create the ReviewRound document
    const [round] = await ReviewRound.create(
      [
        {
          hackathon: hackathonId,
          roundNumber,
          reviewOrder,
          title,
          roundType,
          submissionType,
          evaluationCriteria,
          deadline: deadline || null,
          startAt: startAt || null,
          testCases: testCases || [],
          assignedJudges: roundJudges,
          humanWeightPercent: humanWeight,
          aiWeightPercent: aiWeight,
          createdBy: organizerId,
          durationHours: data.durationHours || 48,
          durationMinutes: data.durationMinutes || (data.durationHours ? Math.round(data.durationHours * 60) : 2880),
          // status defaults to "pending" (schema default)
          // activatedAt and completedAt default to null
        },
      ],
      createOpts
    );

    // Increment reviewRoundsCreated atomically.
    const updateOpts = session ? { session } : {};
    try {
      await Hackathon.findByIdAndUpdate(
        hackathonId,
        { $inc: { reviewRoundsCreated: 1 } },
        updateOpts
      );
    } catch (hackErr) {
      if (!session && round?._id) {
        await ReviewRound.findByIdAndDelete(round._id);
      }
      throw hackErr;
    }

    return round;
  });

  return createdRound;
};


// =============================================
// 2. activateReviewRound
// =============================================
// @desc   Activate a pending review round
// @access Judge only (assigned to this hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Round exists + belongs to hackathon
//   GUARD 3: Round status must be "pending"
//   GUARD 4: hackathon.currentReviewRound must be null
//            (only one round can be active at a time)
//   GUARD 5: hackathon.status must be "reviewing"
//
// Side effects (in transaction):
//   ReviewRound: status → "active", activatedAt = now
//   Hackathon: currentReviewRound = round._id
const reconcileRoundWindowState = async (round, hackathon, now = new Date(), prevRound = null) => {
  if (!round) return round;
  if (round.status === "completed") {
    if (round.lifecycleState !== "completed" || round.blockedReason) {
      round.lifecycleState = "completed";
      round.blockedReason = "";
      if (typeof round.save === "function") {
        try { await round.save(); } catch (_) {}
      }
    }
    return round;
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const startMs = round.startAt ? new Date(round.startAt).getTime() : null;
  const endMs = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
  const evalStartMs = round.evaluationStartAt ? new Date(round.evaluationStartAt).getTime() : null;

  let roundDirty = false;
  if ((!startMs || !endMs) && round.autoOpenOnSchedule) {
    round.autoOpenOnSchedule = false;
    roundDirty = true;
  }
  syncDerivedScheduleFields(round, hackathon);
  let hackathonDirty = false;

  // Check prerequisite round completion for Round N > 1
  let resolvedPrev = prevRound;
  if (!resolvedPrev && Number(round.roundNumber || 1) > 1 && round.hackathon && typeof ReviewRound.findOne === "function") {
    try {
      resolvedPrev = await ReviewRound.findOne({
        hackathon: round.hackathon,
        roundNumber: Number(round.roundNumber) - 1,
      });
    } catch (_) {}
  }

  const prevIncomplete = Boolean(
    Number(round.roundNumber || 1) > 1 &&
      resolvedPrev &&
      resolvedPrev.status !== "completed" &&
      resolvedPrev.lifecycleState !== "completed"
  );

  // 1. Auto-open scheduled rounds once opening time has arrived (only if lifecycle prerequisites & prior round finished & not manually closed)
  const { canEnterEvaluationStage } = require("./lifecycleService");
  const evalGate = canEnterEvaluationStage(hackathon, { isAuto: true });
  if (
    evalGate.allowed &&
    !prevIncomplete &&
    round.autoOpenOnSchedule &&
    !round.manualClosedOverride &&
    startMs !== null &&
    nowMs >= startMs &&
    (!endMs || nowMs <= endMs)
  ) {
    if (
      round.status !== "active" ||
      round.submissionStatus !== "open" ||
      round.scheduleState !== "open" ||
      round.lifecycleState !== "open"
    ) {
      round.status = "active";
      round.submissionStatus = "open";
      round.scheduleState = "open";
      round.lifecycleState = "open";
      round.blockedReason = "";
      round.activatedAt = round.activatedAt || nowDate;
      roundDirty = true;
    }
    if (hackathon) {
      if (String(hackathon.currentReviewRound || "") !== String(round._id || "")) {
        hackathon.currentReviewRound = round._id;
        hackathonDirty = true;
      }
      if (hackathon.submissionStatus !== "open") {
        hackathon.submissionStatus = "open";
        hackathonDirty = true;
      }
      if (hackathon.status !== "completed" && hackathon.status !== "ongoing") {
        hackathon.status = "ongoing";
        hackathonDirty = true;
      }
      if (!["completed", "results"].includes(hackathon.lifecycleStage)) {
        hackathon.lifecycleStage = "evaluation";
        hackathonDirty = true;
      }
    }
  }

  // 2. Auto-close expired submission window at/after deadline WITHOUT prematurely completing the round
  if (
    round.status === "active" &&
    endMs !== null &&
    nowMs > endMs &&
    (round.submissionStatus === "open" || round.scheduleState !== "closed")
  ) {
    round.status = "active";
    round.submissionStatus = "closed";
    round.scheduleState = "closed";
    round.lifecycleState = evalStartMs !== null && nowMs >= evalStartMs ? "evaluating" : "closed";
    if (round.lifecycleState === "evaluating" && !round.evaluationStartedAt) {
      round.evaluationStartedAt = nowDate;
    }
    roundDirty = true;
    if (hackathon && String(hackathon.currentReviewRound || "") === String(round._id || "")) {
      hackathon.submissionStatus = "closed";
      hackathonDirty = true;
    }
  }

  // 3. Synchronize authoritative lifecycleState & blockedReason without overriding active work
  try {
    const { computeRoundLifecycleState } = require("./roundLifecycleService");
    const computed = computeRoundLifecycleState(round, resolvedPrev, hackathon, nowDate);
    if (computed.lifecycleState === "evaluating" && !round.evaluationStartedAt) {
      round.evaluationStartedAt = nowDate;
      roundDirty = true;
    }
    if (round.lifecycleState !== computed.lifecycleState || (round.blockedReason || "") !== (computed.blockedReason || "")) {
      round.lifecycleState = computed.lifecycleState;
      round.blockedReason = computed.blockedReason || "";
      roundDirty = true;
    }
  } catch (_) {}

  if (roundDirty && typeof round.save === "function") {
    try { await round.save(); } catch (_) {}
  }
  if (hackathonDirty && hackathon && typeof hackathon.save === "function") {
    try { await hackathon.save(); } catch (_) {}
  }
  return round;
};

const activateReviewRound = async (roundId, hackathonId, organizerId, options = {}) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Organizer owns it
  // ──────────────────────────────────────────
  const hackathon = await verifyOrganizerOwnership(hackathonId, organizerId);

  // ──────────────────────────────────────────
  // GUARD 2: Round exists + belongs to hackathon
  // ──────────────────────────────────────────
  const round = await verifyRoundBelongsToHackathon(roundId, hackathonId);

  // ──────────────────────────────────────────
  // GUARDS 3–5: All activation pre-conditions + lifecycle stage gate
  // ──────────────────────────────────────────
  const { canEnterEvaluationStage } = require("./lifecycleService");
  const evalGate = canEnterEvaluationStage(hackathon, { isAuto: false });
  if (!evalGate.allowed) {
    const err = new Error(evalGate.reason);
    err.statusCode = 409;
    err.code = evalGate.code;
    throw err;
  }
  await canActivateNextRound(hackathon, round);

  // ──────────────────────────────────────────
  // Transactional update: Round + Hackathon
  // ──────────────────────────────────────────
  const activatedRound = await runInTransaction(async (session) => {
    const now = new Date();
    const updateOpts = session ? { new: true, session } : { new: true };
    const effectiveTz = round.timezone || hackathon.timezone || "Asia/Kolkata";
    const durMinutes = Number(round.durationMinutes) || (Number(round.durationHours) ? Math.round(Number(round.durationHours) * 60) : 2880);
    const existingStartMs = round.startAt ? new Date(round.startAt).getTime() : null;
    const existingEndMs = (round.endAt || round.deadline) ? new Date(round.endAt || round.deadline).getTime() : null;

    const updateFields = {
      status: "active",
      submissionStatus: "open",
      scheduleState: "open",
      lifecycleState: "open",
      blockedReason: "",
      manualOpenOverride: options.keepScheduledStart ? false : true,
      manualClosedOverride: false,
      autoOpenOnSchedule: Boolean(options.keepScheduledStart && existingStartMs && existingStartMs > now.getTime()),
      activatedAt: now,
    };

    // Manual start overrides an unreached scheduled start time so Round 1 opens immediately.
    if (!existingStartMs || (!options.keepScheduledStart && existingStartMs > now.getTime())) {
      updateFields.startAt = now;
      updateFields.startDate = formatDateInTimezone(now, effectiveTz);
      updateFields.startTime = formatTimeInTimezone(now, effectiveTz);
    }

    const effectiveStartMs = (updateFields.startAt || round.startAt || now).getTime();
    if (!existingEndMs || existingEndMs <= effectiveStartMs) {
      const computedEnd = new Date(effectiveStartMs + durMinutes * 60000);
      updateFields.endAt = computedEnd;
      updateFields.deadline = computedEnd;
      updateFields.endDate = formatDateInTimezone(computedEnd, effectiveTz);
      updateFields.endTime = formatTimeInTimezone(computedEnd, effectiveTz);
    }

    // Mark the round as active and open for submissions
    const updatedRound = await ReviewRound.findByIdAndUpdate(
      roundId,
      { $set: updateFields },
      updateOpts
    );

    // Point the hackathon at the now-active round and sync submissionStatus
    const hackOpts = session ? { session } : {};
    try {
      const hackUpdate = {
        currentReviewRound: roundId,
        submissionStatus: "open",
      };
      if (hackathon.status !== "completed") {
        hackUpdate.status = "ongoing";
      }
      if (hackathon.lifecycleStage !== "completed" && hackathon.lifecycleStage !== "results") {
        hackUpdate.lifecycleStage = "evaluation";
      }
      await Hackathon.findByIdAndUpdate(
        hackathonId,
        { $set: hackUpdate },
        hackOpts
      );
    } catch (hackErr) {
      if (!session) {
        // Rollback round status if hackathon update fails in non-transactional mode
        await ReviewRound.findByIdAndUpdate(roundId, {
          $set: {
            status: round.status || "upcoming",
            submissionStatus: round.submissionStatus || "closed",
            activatedAt: round.activatedAt || null,
          },
        });
      }
      throw hackErr;
    }

    return updatedRound;
  });

  // Start the server-side timer enforcement if
  // the round has a deadline (endAt).
  if (activatedRound && activatedRound.endAt) {
    try {
      const { startTimerCheck } = require("./roundTimerService");
      startTimerCheck(activatedRound._id);
    } catch (err) {
      console.warn("[reviewRoundService] Timer start skipped:", err.message);
    }
  }

  // Trigger Phase 5: Round-start email notifications and in-app alerts
  if (activatedRound) {
    try {
      const { dispatchRoundStartNotifications } = require("./roundNotificationService");
      dispatchRoundStartNotifications(activatedRound._id).catch((notifErr) => {
        console.warn("[reviewRoundService] Round-start notification dispatch note:", notifErr.message);
      });
    } catch (err) {
      console.warn("[reviewRoundService] Round-start notification skipped:", err.message);
    }
  }

  return activatedRound;
};


// =============================================
// 3. completeReviewRound
// =============================================
// @desc   Complete an active review round
// @access Judge only (assigned to this hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Round exists + belongs to hackathon
//   GUARD 3: Round status must be "active"
//
// Side effects (in transaction):
//   ReviewRound: status → "completed", completedAt = now
//   Hackathon: currentReviewRound = null
//
// NOTE: This does NOT automatically activate the
// next round. The Judge explicitly activates the
// next round when they are ready — maintaining full
// control over the evaluation pace.
const completeReviewRound = async (roundId, hackathonId, organizerId, options = {}) => {
  const hackathon = await verifyOrganizerOwnership(hackathonId, organizerId);
  const round = await verifyRoundBelongsToHackathon(roundId, hackathonId);

  await canCompleteRound(hackathon, round, options);

  const completedRound = await runInTransaction(async (session) => {
    const now = new Date();
    const updateOpts = session ? { new: true, session } : { new: true };

    const updatedRound = await ReviewRound.findByIdAndUpdate(
      roundId,
      {
        $set: {
          status: "completed",
          submissionStatus: "closed",
          scheduleState: "closed",
          lifecycleState: "completed",
          ...(round.resultsPublished || round.isPublished ? { resultsPublicationStatus: "completed" } : {}),
          blockedReason: "",
          completedAt: now,
        },
      },
      updateOpts
    );

    const hackOpts = session ? { session } : {};
    try {
      await Hackathon.findByIdAndUpdate(
        hackathonId,
        { $set: { currentReviewRound: null, submissionStatus: "closed" } },
        hackOpts
      );
    } catch (hackErr) {
      if (!session) {
        await ReviewRound.findByIdAndUpdate(roundId, {
          $set: {
            status: round.status || "active",
            submissionStatus: round.submissionStatus || "open",
            lifecycleState: round.lifecycleState || "evaluating",
            completedAt: round.completedAt || null,
          },
        });
      }
      throw hackErr;
    }

    return updatedRound;
  });

  try {
    const { syncHackathonCompletionAfterRound } = require("./roundLifecycleService");
    const syncInfo = await syncHackathonCompletionAfterRound(hackathonId, completedRound, organizerId);
    if (syncInfo?.nextRound) {
      const { dispatchNextRoundAvailableNotifications } = require("./roundNotificationService");
      dispatchNextRoundAvailableNotifications(hackathonId, syncInfo.nextRound._id).catch(() => {});
    }
  } catch (syncErr) {
    console.warn("[reviewRoundService] Hackathon completion sync note:", syncErr.message);
  }

  return completedRound;
};


// =============================================
// ensureHackathonRounds
// =============================================
// Authoritatively ensures that all rounds configured
// for this hackathon type and delivery mode exist in MongoDB.
// Idempotent and thread-safe.
const ensureHackathonRounds = async (hackathonId, userId = null, options = {}) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) return [];

  // Check if rounds already exist
  const existingRounds = await ReviewRound.find({ hackathon: hackathonId })
    .populate("createdBy", "name email")
    .populate("assignedJudges", "name email")
    .sort({ reviewOrder: 1 });

  if (existingRounds && existingRounds.length > 0) {
    // If existing rounds are missing roundMode, backfill based on hackathon deliveryMode
    const needsModeUpdate = existingRounds.some((r) => !r.roundMode);
    if (needsModeUpdate) {
      for (const r of existingRounds) {
        if (!r.roundMode) {
          const rMode = hackathon.deliveryMode === "offline" ? "offline" : "online";
          const evalType = getEffectiveRoundEvaluator(hackathon.deliveryMode, rMode);
          await ReviewRound.findByIdAndUpdate(r._id, {
            $set: { roundMode: rMode, evaluatorType: evalType },
          });
        }
      }
      return ReviewRound.find({ hackathon: hackathonId })
        .populate("createdBy", "name email")
        .populate("assignedJudges", "name email")
        .sort({ reviewOrder: 1 });
    }
    return existingRounds;
  }

  // Resolve template and per-round configurations based on domain and delivery mode
  const canonicalRounds = resolveRoundsForHackathon(
    hackathon.hackathonType,
    hackathon.deliveryMode,
    options.roundModes || {}
  );

  if (!canonicalRounds || canonicalRounds.length === 0) {
    return [];
  }

  // Do NOT invent synthetic default round timestamps when none were explicitly configured.
  const creatorId = userId || hackathon.organizer;
  const now = new Date();
  const explicitSchedules = options.roundSchedules || {};
  const defaultTz = resolveTimeZone(hackathon && hackathon.timezone);

  for (let i = 0; i < canonicalRounds.length; i++) {
    const r = canonicalRounds[i];
    const explicitCfg = explicitSchedules[r.roundNumber] || explicitSchedules[String(r.roundNumber)] || null;
    const roundStart = explicitCfg?.startAt ? toValidDateOrNull(explicitCfg.startAt) : null;
    const roundEnd = explicitCfg?.endAt || explicitCfg?.deadline
      ? toValidDateOrNull(explicitCfg.endAt || explicitCfg.deadline)
      : null;
    const hasExplicitSchedule = Boolean(roundStart && roundEnd && roundEnd.getTime() > roundStart.getTime());
    const roundDurationMinutes = hasExplicitSchedule
      ? Math.max(1, Math.round((roundEnd.getTime() - roundStart.getTime()) / 60000))
      : 2880;
    const roundDurationHours = Number((roundDurationMinutes / 60).toFixed(4));

    const startDateStr = hasExplicitSchedule ? formatDateInTimezone(roundStart, defaultTz) : "";
    const startTimeStr = hasExplicitSchedule ? formatTimeInTimezone(roundStart, defaultTz) : "";
    const endDateStr = hasExplicitSchedule ? formatDateInTimezone(roundEnd, defaultTz) : "";
    const endTimeStr = hasExplicitSchedule ? formatTimeInTimezone(roundEnd, defaultTz) : "";

    await ReviewRound.findOneAndUpdate(
      { hackathon: hackathonId, roundNumber: r.roundNumber },
      {
        $setOnInsert: {
          hackathon: hackathonId,
          roundNumber: r.roundNumber,
          reviewOrder: r.reviewOrder || r.roundNumber,
          title: r.title,
          purpose: r.purpose || "",
          description: r.description || "",
          roundMode: r.roundMode || (hackathon.deliveryMode === "offline" ? "offline" : "online"),
          evaluatorType: r.evaluatorType,
          roundType: r.roundType,
          submissionType: r.submissionType,
          submissionRequirements: r.submissionRequirements,
          evaluationCriteria: r.evaluationCriteria,
          status: "upcoming",
          submissionStatus: "closed",
          scheduleState: hasExplicitSchedule
            ? (roundStart.getTime() > now.getTime() ? "scheduled" : "draft")
            : "draft",
          lifecycleState: Number(r.roundNumber) > 1
            ? "blocked"
            : hasExplicitSchedule && roundStart.getTime() > now.getTime()
              ? "scheduled"
              : "draft",
          blockedReason: Number(r.roundNumber) > 1 ? `Blocked until Round ${Number(r.roundNumber) - 1} completes evaluation, qualification, and results publication.` : "",
          autoOpenOnSchedule: hasExplicitSchedule,
          isPublished: false,
          createdBy: creatorId,
          startAt: hasExplicitSchedule ? roundStart : null,
          endAt: hasExplicitSchedule ? roundEnd : null,
          deadline: hasExplicitSchedule ? roundEnd : null,
          durationHours: roundDurationHours,
          durationMinutes: roundDurationMinutes,
          timezone: defaultTz,
          startDate: startDateStr,
          startTime: startTimeStr,
          endDate: endDateStr,
          endTime: endTimeStr,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }

  // Sync hackathon document counters and type
  await Hackathon.findByIdAndUpdate(hackathonId, {
    $set: {
      reviewRoundsCreated: canonicalRounds.length,
      numberOfRounds: canonicalRounds.length,
      hackathonType: hackathon.hackathonType,
    },
  });

  return ReviewRound.find({ hackathon: hackathonId })
    .populate("createdBy", "name email")
    .populate("assignedJudges", "name email")
    .sort({ reviewOrder: 1 });
};

// =============================================
// 4. getReviewRounds
// =============================================
// @desc   Get all review rounds for a hackathon
// @access Judge (assigned to hackathon)
//
// Returns all rounds sorted by reviewOrder (asc),
// not roundNumber, to respect any future reordering.
// Populates createdBy with Judge's name and email.
const getReviewRounds = async (hackathonId, userId) => {
  const hackathon = await verifyReadAccess(hackathonId, userId);

  let rounds = await ReviewRound.find({ hackathon: hackathonId })
    .populate("createdBy", "name email")
    .populate("assignedJudges", "name email")
    .sort({ reviewOrder: 1 }); // Sort by display order

  if (!rounds || rounds.length === 0) {
    rounds = await ensureHackathonRounds(hackathonId, userId);
  }

  const now = new Date();
  let prevRound = null;
  for (const r of rounds) {
    syncDerivedScheduleFields(r, hackathon);
    await reconcileRoundWindowState(r, hackathon, now, prevRound);
    const normalizedTitle = normalizeRoundDisplayTitle(r.title, r.roundNumber, hackathon.hackathonType);
    if (normalizedTitle && normalizedTitle !== r.title) {
      r.title = normalizedTitle;
    }
    prevRound = r;
  }

  return rounds;
};


// =============================================
// 5. getCurrentReviewRound
// =============================================
// @desc   Get the currently active review round
// @access Organizer or assigned Judge
//
// Uses hackathon.currentReviewRound for O(1) lookup.
// No need to query ReviewRound collection with a
// { status: "active" } filter — the hackathon
// document already has a direct pointer.
//
// Returns null if no round is currently active.
const getCurrentReviewRound = async (hackathonId, userId) => {
  // verifyReadAccess already fetches the hackathon
  const hackathon = await verifyReadAccess(hackathonId, userId);

  // If no active round, return null — the controller
  // will send a friendly "no active round" message
  if (!hackathon.currentReviewRound) {
    return null;
  }

  // Populate the full ReviewRound document from the
  // ObjectId stored in hackathon.currentReviewRound
  const activeRound = await ReviewRound.findById(
    hackathon.currentReviewRound
  ).populate("createdBy", "name email");

  if (activeRound) {
    syncDerivedScheduleFields(activeRound, hackathon);
    await reconcileRoundWindowState(activeRound, hackathon, new Date());
    const normalizedTitle = normalizeRoundDisplayTitle(activeRound.title, activeRound.roundNumber, hackathon.hackathonType);
    if (normalizedTitle && normalizedTitle !== activeRound.title) {
      activeRound.title = normalizedTitle;
    }
  }

  return activeRound;
};

// =============================================
// 6. updateRoundSchedule
// =============================================
// @desc   Update schedule and timing window for a review round
// @access Organizer only
const updateRoundSchedule = async (roundId, hackathonId, organizerId, scheduleData) => {
  const hackathon = await verifyOrganizerOwnership(hackathonId, organizerId);
  const round = await verifyRoundBelongsToHackathon(roundId, hackathonId);

  // Prevent modifying schedule of completed rounds unless explicitly forced
  if (round.status === "completed" && !scheduleData?.force) {
    const err = new Error(`Cannot edit schedule: Round ${round.roundNumber} is already completed.`);
    err.statusCode = 400;
    err.code = "ROUND_COMPLETED_LOCKED";
    throw err;
  }

  const prevStartMs = toValidDateOrNull(round.startAt)?.getTime() ?? null;
  const prevEndMs = toValidDateOrNull(round.endAt || round.deadline)?.getTime() ?? null;
  const prevEvalStartMs = toValidDateOrNull(round.evaluationStartAt)?.getTime() ?? null;
  const prevEvalEndMs = toValidDateOrNull(round.evaluationEndAt)?.getTime() ?? null;
  const prevResultsMs = toValidDateOrNull(round.resultsAnnouncementAt)?.getTime() ?? null;

  // Stale edit conflict detection
  if (scheduleData?.lastUpdatedAt && round.updatedAt) {
    const serverUpdated = new Date(round.updatedAt).getTime();
    const clientKnownUpdated = new Date(scheduleData.lastUpdatedAt).getTime();
    if (serverUpdated > clientKnownUpdated + 1000) {
      const err = new Error("Round schedule was modified in another session. Please refresh the page to view the latest configuration.");
      err.statusCode = 409;
      throw err;
    }
  }

  let {
    startAt,
    endAt,
    deadline: deadlineAlias,
    startDate,
    startTime,
    endDate,
    endTime,
    evaluationStartAt,
    evaluationStartDate,
    evaluationStartTime,
    evaluationEndAt,
    evaluationEndDate,
    evaluationEndTime,
    resultsAnnouncementAt,
    resultsAnnouncementDate,
    resultsAnnouncementTime,
    durationMinutes,
    durationHours,
    timezone,
    purpose,
    description,
    title,
    submissionType,
    evaluatorType,
    roundMode,
    venueDetails,
    advancementPolicy,
    finalistCount,
    shortlistQuotaPerJudge,
    perJudgeShortlist,
  } = scheduleData || {};

  if (endAt === undefined && deadlineAlias !== undefined) {
    endAt = deadlineAlias;
  }

  // Validate and update round title if provided
  if (title !== undefined) {
    if (!title || !title.trim()) {
      const err = new Error("Round title cannot be empty.");
      err.statusCode = 400;
      throw err;
    }
    round.title = title.trim();
  }

  // Validate and update submissionType if provided
  if (submissionType !== undefined) {
    const validSubmissionTypes = ["github", "video", "presentation", "live", "document", "zip", "text", "demo"];
    if (!validSubmissionTypes.includes(submissionType)) {
      const err = new Error(`Invalid submission type "${submissionType}". Allowed: ${validSubmissionTypes.join(", ")}`);
      err.statusCode = 400;
      throw err;
    }
    round.submissionType = submissionType;
  }

  // Validate and update evaluatorType if provided
  if (evaluatorType !== undefined) {
    const validEvaluators = ["judge", "ai", "hybrid"];
    if (!validEvaluators.includes(evaluatorType)) {
      const err = new Error(`Invalid evaluator type "${evaluatorType}". Allowed: ${validEvaluators.join(", ")}`);
      err.statusCode = 400;
      throw err;
    }
    round.evaluatorType = evaluatorType;
  }

  // Validate and update roundMode and venueDetails if provided
  if (roundMode !== undefined) {
    const validModes = ["online", "offline"];
    if (!validModes.includes(roundMode)) {
      const err = new Error(`Invalid round mode "${roundMode}". Allowed: online, offline`);
      err.statusCode = 400;
      throw err;
    }
    round.roundMode = roundMode;
  }
  if (venueDetails !== undefined) {
    round.venueDetails = typeof venueDetails === "string" ? venueDetails.trim() : "";
  }

  // Validate and update advancementPolicy and finalistCount if provided
  if (advancementPolicy !== undefined) {
    const validPolicies = ["ai_recommendation", "manual_selection", "ai_recommendation_organizer_approval", "human_decision"];
    if (!validPolicies.includes(advancementPolicy)) {
      const err = new Error(`Invalid advancement policy "${advancementPolicy}".`);
      err.statusCode = 400;
      throw err;
    }
    round.advancementPolicy = advancementPolicy;
  }
  if (finalistCount !== undefined && finalistCount !== null && finalistCount !== "") {
    const parsedCount = Number(finalistCount);
    if (!Number.isFinite(parsedCount) || parsedCount < 1) {
      const err = new Error("Finalist count must be a positive number.");
      err.statusCode = 400;
      throw err;
    }
    round.finalistCount = parsedCount;
  }

  const incomingShortlistQuota = shortlistQuotaPerJudge !== undefined ? shortlistQuotaPerJudge : perJudgeShortlist;
  if (incomingShortlistQuota !== undefined && incomingShortlistQuota !== null && incomingShortlistQuota !== "") {
    const parsedQuota = Number(incomingShortlistQuota);
    if (!Number.isFinite(parsedQuota) || parsedQuota < 1) {
      const err = new Error("Shortlist quota per judge must be a positive number.");
      err.statusCode = 400;
      throw err;
    }
    round.shortlistQuotaPerJudge = Math.floor(parsedQuota);
  }

  // Validate duration if explicitly provided
  let effectiveDurationMinutes = null;
  let candidateDurationMinutes = null;
  let candidateDurationHours = null;
  if (durationMinutes !== undefined && durationMinutes !== null && durationMinutes !== "") {
    const parsedMin = Number(durationMinutes);
    if (!Number.isFinite(parsedMin) || parsedMin <= 0) {
      const err = new Error("Submission duration must be a valid number greater than zero.");
      err.statusCode = 400;
      throw err;
    }
    candidateDurationMinutes = parsedMin;
    candidateDurationHours = Number((parsedMin / 60).toFixed(4));
  } else if (durationHours !== undefined && durationHours !== null && durationHours !== "") {
    const parsedHours = Number(durationHours);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0) {
      const err = new Error("Submission duration must be a valid number greater than zero.");
      err.statusCode = 400;
      throw err;
    }
    candidateDurationHours = parsedHours;
    candidateDurationMinutes = Math.round(parsedHours * 60);
  }
  effectiveDurationMinutes = candidateDurationMinutes;

  const effectiveTimezone = resolveTimeZone(timezone || round.timezone || (hackathon && hackathon.timezone));

  const hasExplicitStart = Boolean(
    scheduleData && (scheduleData.startAt !== undefined || scheduleData.startDate !== undefined)
  );
  const hasExplicitEnd = Boolean(
    scheduleData &&
      (scheduleData.endAt !== undefined ||
        scheduleData.deadline !== undefined ||
        scheduleData.endDate !== undefined)
  );

  // Authoritative resolution of candidate UTC startAt and endAt in local variables before mutating `round`
  let startDateObj = null;
  if (startDate !== undefined && startDate !== "") {
    const timeStr = startTime !== undefined && startTime !== "" ? startTime : round.startTime || "00:00";
    startDateObj = parseZonedDateTime(startDate, timeStr, effectiveTimezone);
  } else if (startAt !== undefined && startAt !== null && startAt !== "") {
    startDateObj = new Date(startAt);
  } else if (round.startAt) {
    startDateObj = new Date(round.startAt);
  } else if (round.startDate) {
    const timeStr = round.startTime || "00:00";
    startDateObj = parseZonedDateTime(round.startDate, timeStr, effectiveTimezone);
  }

  let endDateObj = null;
  if (effectiveDurationMinutes && !hasExplicitEnd && startDateObj && !isNaN(startDateObj.getTime())) {
    endDateObj = new Date(startDateObj.getTime() + effectiveDurationMinutes * 60000);
  } else if (endDate !== undefined && endDate !== "") {
    const timeStr = endTime !== undefined && endTime !== "" ? endTime : round.endTime || "23:59";
    endDateObj = parseZonedDateTime(endDate, timeStr, effectiveTimezone);
  } else if (endAt !== undefined && endAt !== null && endAt !== "") {
    endDateObj = new Date(endAt);
  } else if (round.endAt || round.deadline) {
    const existingEnd = new Date(round.endAt || round.deadline);
    if (
      hasExplicitStart &&
      !hasExplicitEnd &&
      startDateObj &&
      !isNaN(startDateObj.getTime()) &&
      existingEnd.getTime() <= startDateObj.getTime()
    ) {
      const dur = round.durationMinutes || (round.durationHours ? round.durationHours * 60 : 2880);
      endDateObj = new Date(startDateObj.getTime() + dur * 60000);
    } else {
      endDateObj = existingEnd;
    }
  } else if (round.endDate) {
    const timeStr = round.endTime || "23:59";
    endDateObj = parseZonedDateTime(round.endDate, timeStr, effectiveTimezone);
  } else if (startDateObj && !isNaN(startDateObj.getTime()) && (hasExplicitStart || effectiveDurationMinutes)) {
    const dur = effectiveDurationMinutes || round.durationMinutes || (round.durationHours ? round.durationHours * 60 : 2880);
    endDateObj = new Date(startDateObj.getTime() + dur * 60000);
  }

  if (startDateObj && isNaN(startDateObj.getTime())) {
    const err = new Error("Invalid start date format.");
    err.statusCode = 400;
    throw err;
  }
  if (endDateObj && isNaN(endDateObj.getTime())) {
    const err = new Error("Invalid end date format.");
    err.statusCode = 400;
    throw err;
  }
  if ((startDateObj && !endDateObj) || (!startDateObj && endDateObj)) {
    const err = new Error("Both round start and end times are required to configure a round schedule.");
    err.statusCode = 400;
    throw err;
  }
  if (startDateObj && endDateObj && endDateObj <= startDateObj) {
    const err = new Error("Round end time must be after start time.");
    err.statusCode = 400;
    throw err;
  }

  const candidateStartAt = startDateObj && endDateObj ? startDateObj : toValidDateOrNull(round.startAt);
  const candidateEndAt = startDateObj && endDateObj ? endDateObj : toValidDateOrNull(round.endAt || round.deadline);

  // Lifecycle ordering check relative to preceding round
  if (round.roundNumber > 1 && candidateStartAt) {
    const prevRound = await ReviewRound.findOne({
      hackathon: hackathonId,
      roundNumber: round.roundNumber - 1,
    });
    if (prevRound && prevRound.startAt) {
      if (new Date(candidateStartAt).getTime() < new Date(prevRound.startAt).getTime()) {
        const err = new Error(`Round ${round.roundNumber} start time cannot be earlier than Round ${prevRound.roundNumber} start time.`);
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // Parse optional Evaluation & Results schedule windows in hackathon timezone -> UTC
  const parseScheduleWindow = (isoVal, dateStr, timeStr, fallbackTime = "00:00", existingDate = null) => {
    if (isoVal === null || isoVal === "" || (dateStr === "" && timeStr === "")) return null;
    if (dateStr) {
      return parseZonedDateTime(dateStr, timeStr || fallbackTime, effectiveTimezone);
    }
    if (isoVal !== undefined && isoVal !== null && isoVal !== "") {
      return new Date(isoVal);
    }
    return existingDate ? new Date(existingDate) : undefined;
  };

  const nextEvalStart = parseScheduleWindow(
    evaluationStartAt,
    evaluationStartDate,
    evaluationStartTime,
    "00:00",
    round.evaluationStartAt
  );
  const nextEvalEnd = parseScheduleWindow(
    evaluationEndAt,
    evaluationEndDate,
    evaluationEndTime,
    "23:59",
    round.evaluationEndAt
  );
  const nextResultsAt = parseScheduleWindow(
    resultsAnnouncementAt,
    resultsAnnouncementDate,
    resultsAnnouncementTime,
    "18:00",
    round.resultsAnnouncementAt
  );

  if (nextEvalStart !== undefined && nextEvalStart && isNaN(nextEvalStart.getTime())) {
    const err = new Error("Invalid evaluation start date/time format.");
    err.statusCode = 400;
    throw err;
  }
  if (nextEvalEnd !== undefined && nextEvalEnd && isNaN(nextEvalEnd.getTime())) {
    const err = new Error("Invalid evaluation end date/time format.");
    err.statusCode = 400;
    throw err;
  }
  if (nextResultsAt !== undefined && nextResultsAt && isNaN(nextResultsAt.getTime())) {
    const err = new Error("Invalid results announcement date/time format.");
    err.statusCode = 400;
    throw err;
  }

  const candidateEvalStart = nextEvalStart !== undefined ? nextEvalStart : toValidDateOrNull(round.evaluationStartAt);
  const candidateEvalEnd = nextEvalEnd !== undefined ? nextEvalEnd : toValidDateOrNull(round.evaluationEndAt);
  const candidateResultsAt = nextResultsAt !== undefined ? nextResultsAt : toValidDateOrNull(round.resultsAnnouncementAt);

  // Validate chronological sequence across submission -> evaluation -> results
  if (candidateEvalStart && candidateEvalEnd) {
    if (new Date(candidateEvalEnd).getTime() <= new Date(candidateEvalStart).getTime()) {
      const err = new Error("Evaluation end time must be after evaluation start time.");
      err.statusCode = 400;
      throw err;
    }
  }
  if (candidateEvalStart && candidateStartAt) {
    if (new Date(candidateEvalStart).getTime() < new Date(candidateStartAt).getTime()) {
      const err = new Error("Evaluation start time cannot be earlier than submission start time.");
      err.statusCode = 400;
      throw err;
    }
  }
  if (candidateResultsAt && candidateEvalStart) {
    if (new Date(candidateResultsAt).getTime() < new Date(candidateEvalStart).getTime()) {
      const err = new Error("Results announcement time cannot be earlier than evaluation start time.");
      err.statusCode = 400;
      throw err;
    }
  }

  // Schedule change safety checks BEFORE mutating `round`
  const nextStartMs = candidateStartAt?.getTime() ?? null;
  const nextEndMs = candidateEndAt?.getTime() ?? null;
  const nextEvalStartMs = candidateEvalStart?.getTime() ?? null;
  const nextEvalEndMs = candidateEvalEnd?.getTime() ?? null;
  const nextResultsMs = candidateResultsAt?.getTime() ?? null;

  const sameScheduledTimestamp = (prevMs, nextMs, rawDateStr, rawTimeStr) => {
    if (prevMs === null && nextMs === null) return true;
    if (prevMs === null || nextMs === null) return false;
    if (Math.abs(nextMs - prevMs) <= 1000) return true;
    if (rawDateStr !== undefined && rawTimeStr !== undefined) {
      return (
        formatDateInTimezone(new Date(prevMs), effectiveTimezone) === rawDateStr &&
        formatTimeInTimezone(new Date(prevMs), effectiveTimezone) === rawTimeStr
      );
    }
    return false;
  };

  const submissionDatesChanged =
    !sameScheduledTimestamp(prevStartMs, nextStartMs, startDate, startTime) ||
    !sameScheduledTimestamp(prevEndMs, nextEndMs, endDate, endTime);
  const evalOrResultsDatesChanged =
    !sameScheduledTimestamp(prevEvalStartMs, nextEvalStartMs, evaluationStartDate, evaluationStartTime) ||
    !sameScheduledTimestamp(prevEvalEndMs, nextEvalEndMs, evaluationEndDate, evaluationEndTime) ||
    !sameScheduledTimestamp(prevResultsMs, nextResultsMs, resultsAnnouncementDate, resultsAnnouncementTime);

  if ((round.isPublished || round.resultsPublished) && (submissionDatesChanged || evalOrResultsDatesChanged) && !scheduleData?.force) {
    const err = new Error(
      `Cannot modify schedule: Round ${round.roundNumber} results have already been published.`
    );
    err.statusCode = 400;
    err.code = "SCHEDULE_EDIT_BLOCKED_AFTER_PUBLICATION";
    throw err;
  }

  if (round.qualificationCompleted && submissionDatesChanged && !scheduleData?.force) {
    const err = new Error(
      `Cannot modify submission schedule: Round ${round.roundNumber} qualification decisions have already been finalized.`
    );
    err.statusCode = 400;
    err.code = "SCHEDULE_EDIT_BLOCKED_AFTER_QUALIFICATION";
    throw err;
  }

  const isClosedRound =
    round.submissionStatus === "closed" &&
    (round.status === "active" ||
      round.manualClosedOverride ||
      ["closed", "evaluating", "qualification_pending"].includes(round.lifecycleState));
  if (isClosedRound && submissionDatesChanged && !scheduleData?.force) {
    const err = new Error(
      `Cannot modify submission window: submissions for Round ${round.roundNumber} are already closed.`
    );
    err.statusCode = 400;
    err.code = "SUBMISSIONS_ALREADY_CLOSED";
    throw err;
  }

  // Commit validated schedule values onto `round`
  if (candidateDurationMinutes !== null) {
    round.durationMinutes = candidateDurationMinutes;
    round.durationHours = candidateDurationHours;
  }
  if (startDateObj && endDateObj) {
    round.startAt = startDateObj;
    round.endAt = endDateObj;
    round.deadline = endDateObj;
    if (!effectiveDurationMinutes) {
      const diffMinutes = Math.round((endDateObj.getTime() - startDateObj.getTime()) / 60000);
      if (diffMinutes > 0) {
        round.durationMinutes = diffMinutes;
        round.durationHours = Number((diffMinutes / 60).toFixed(4));
      }
    }
  }
  if (nextEvalStart !== undefined) {
    round.evaluationStartAt = nextEvalStart;
  }
  if (nextEvalEnd !== undefined) {
    round.evaluationEndAt = nextEvalEnd;
  }
  if (nextResultsAt !== undefined) {
    round.resultsAnnouncementAt = nextResultsAt;
  }

  round.timezone = effectiveTimezone;
  syncDerivedScheduleFields(round, hackathon, effectiveTimezone);

  if (hackathon && hackathon.timezone !== effectiveTimezone) {
    hackathon.timezone = effectiveTimezone;
    if (typeof hackathon.save === "function") {
      await hackathon.save();
    }
  }
  if (purpose !== undefined) {
    round.purpose = purpose;
  }
  if (description !== undefined) {
    round.description = description;
  }

  // Warnings when modifying an active open round (existing submissions are NEVER silently invalidated)
  const warnings = [];
  if (round.status === "active" || round.submissionStatus === "open") {
    warnings.push(
      `Round ${round.roundNumber} is currently active. Updated schedule dates take effect immediately; all existing team submissions remain preserved.`
    );
  }

  // Synchronize explicit scheduled / open / blocked state based on saved window
  const now = new Date();
  let prevRoundForState = null;
  if (Number(round.roundNumber || 1) > 1 && typeof ReviewRound.findOne === "function") {
    try {
      prevRoundForState = await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: Number(round.roundNumber) - 1 });
    } catch (_) {}
  }

  if (round.status !== "completed" && round.startAt) {
    const startMs = new Date(round.startAt).getTime();
    const endMs = round.endAt || round.deadline ? new Date(round.endAt || round.deadline).getTime() : null;
    if (startMs > now.getTime() && !round.manualClosedOverride && round.status !== "active") {
      round.autoOpenOnSchedule = true;
      round.scheduleState = "scheduled";
      round.manualOpenOverride = false;
    } else if (endMs && now.getTime() > endMs) {
      round.scheduleState = "closed";
    } else if (round.status === "active" && round.submissionStatus === "open") {
      round.scheduleState = "open";
    }
  }

  if (prevEndMs !== nextEndMs && nextEndMs !== null) {
    round.deadlineReminderSent = false;
    round.deadlineReminderLastDeadline = null;
    try {
      const DeadlineReminderJob = require("../models/DeadlineReminderJob");
      await DeadlineReminderJob.updateMany(
        { round: round._id, status: "scheduled", targetDeadline: { $ne: new Date(nextEndMs) } },
        { $set: { status: "cancelled" } }
      );
    } catch (_) {}
  }

  try {
    const { computeRoundLifecycleState } = require("./roundLifecycleService");
    const computed = computeRoundLifecycleState(round, prevRoundForState, hackathon, now);
    round.lifecycleState = computed.lifecycleState;
    round.blockedReason = computed.blockedReason || "";
  } catch (_) {}

  // Ensure activatedAt is set if round is active
  if (round.status === "active" && !round.activatedAt) {
    round.activatedAt = new Date();
    if (!hackathon.currentReviewRound) {
      hackathon.currentReviewRound = round._id;
      await hackathon.save();
    }
  }

  await round.save();
  round._scheduleWarnings = warnings;

  // Keep sibling rounds' timezone & derived local date/time strings aligned cleanly (without altering UTC instants)
  if (typeof ReviewRound.find === "function") {
    try {
      const siblings = await ReviewRound.find({ hackathon: hackathonId, _id: { $ne: round._id } });
      if (Array.isArray(siblings)) {
        for (const sib of siblings) {
          if (sib.timezone !== effectiveTimezone) {
            sib.timezone = effectiveTimezone;
            syncDerivedScheduleFields(sib, hackathon, effectiveTimezone);
            if (typeof sib.save === "function") {
              await sib.save();
            }
          }
        }
      }
    } catch (_) {}
  }

  // Dispatch schedule-change notifications to affected participants & judges cleanly
  if (round.status === "active" || round.scheduleState === "scheduled" || warnings.length > 0) {
    try {
      const { dispatchScheduleUpdatedNotifications } = require("./roundNotificationService");
      const summary = `Schedule updated for Round ${round.roundNumber} (${round.title}): ${round.startDate || ""} ${round.startTime || ""} – ${round.endDate || ""} ${round.endTime || ""} (${round.timezone || "Asia/Kolkata"}).`;
      dispatchScheduleUpdatedNotifications(round._id, summary).catch(() => {});
    } catch (_) {}
  }

  // Record AuditLog
  try {
    const AuditLog = require("../models/AuditLog");
    await AuditLog.create({
      hackathon: hackathon._id,
      round: round._id,
      actor: organizerId,
      action: "ROUND_SCHEDULE_UPDATED",
      details: {
        roundNumber: round.roundNumber,
        title: round.title,
        startAt: round.startAt,
        endAt: round.endAt,
        evaluationStartAt: round.evaluationStartAt,
        evaluationEndAt: round.evaluationEndAt,
        resultsAnnouncementAt: round.resultsAnnouncementAt,
        durationHours: round.durationHours,
        submissionType: round.submissionType,
        evaluatorType: round.evaluatorType,
        roundMode: round.roundMode,
        warnings,
      },
    });
  } catch (auditErr) {
    console.warn("[reviewRoundService] AuditLog recording warning:", auditErr.message);
  }

  // Record in LifecycleEvent for the organizer audit feed
  try {
    const LifecycleEvent = require("../models/LifecycleEvent");
    await LifecycleEvent.create({
      hackathon: hackathon._id,
      actor: organizerId,
      eventType: "schedule_updated",
      previousStage: `round_${round.roundNumber}`,
      newStage: `round_${round.roundNumber}`,
      newDeadline: round.endAt || round.deadline,
      reason: `Schedule updated for Round ${round.roundNumber} (${round.title}): ${round.startDate} ${round.startTime} – ${round.endDate} ${round.endTime}`,
    });
  } catch (lcErr) {
    console.warn("[reviewRoundService] LifecycleEvent recording warning:", lcErr.message);
  }

  // Start server timer monitoring for active OR auto-open scheduled rounds
  if (round.status !== "completed" && (round.startAt || round.endAt)) {
    try {
      const { startTimerCheck } = require("./roundTimerService");
      startTimerCheck(round._id);
    } catch (_) {}
  }

  return round;
};

// =============================================
// updateRoundDeliveryMode
// =============================================
// Allows organizer to configure round delivery mode (Online or Offline).
// In Hybrid hackathons, Organizer has round-level control.
// Changing roundMode strictly overrides the evaluator strategy:
//   - "online"  → evaluatorType: "ai"
//   - "offline" → evaluatorType: "judge"
// Enforces transition safety: if submissions or evaluations exist,
// explicit confirmation is required (confirmTransition: true).
const updateRoundDeliveryMode = async (roundId, hackathonId, organizerId, modeData = {}) => {
  await verifyOrganizerOwnership(hackathonId, organizerId);
  const round = await verifyRoundBelongsToHackathon(roundId, hackathonId);

  const newMode = (modeData.roundMode || "").toLowerCase();
  if (!["online", "offline"].includes(newMode)) {
    const err = new Error("Invalid roundMode. Must be 'online' or 'offline'");
    err.statusCode = 400;
    throw err;
  }

  // Safety checks if transitioning mode with existing data
  if (round.roundMode !== newMode) {
    const Submission = require("../models/Submission");
    const AIReport = require("../models/AIReport");
    const Judgment = require("../models/Judgment");

    const [hasSubmissions, hasAiReports, hasJudgments] = await Promise.all([
      Submission.countDocuments({ hackathon: hackathonId, roundNumber: round.roundNumber }),
      AIReport.countDocuments({ hackathon: hackathonId, reviewRound: round._id }),
      Judgment.countDocuments({ hackathon: hackathonId, reviewRound: round._id }),
    ]);

    const hasExistingData = hasSubmissions > 0 || hasAiReports > 0 || hasJudgments > 0;

    if (hasExistingData && !modeData.confirmTransition) {
      const err = new Error(
        `Round ${round.roundNumber} already has ${hasSubmissions} submissions, ${hasAiReports} AI reports, and ${hasJudgments} judge evaluations. Changing delivery mode from ${round.roundMode.toUpperCase()} to ${newMode.toUpperCase()} requires explicit confirmation (confirmTransition: true).`
      );
      err.statusCode = 409;
      err.requiresConfirmation = true;
      err.existingDataCounts = {
        submissions: hasSubmissions,
        aiReports: hasAiReports,
        judgments: hasJudgments,
      };
      throw err;
    }
  }

  const hackathon = await Hackathon.findById(hackathonId);
  const effectiveEvaluator = getEffectiveRoundEvaluator(hackathon.deliveryMode, newMode);

  round.roundMode = newMode;
  round.evaluatorType = effectiveEvaluator;
  if (typeof modeData.venueDetails === "string") {
    round.venueDetails = modeData.venueDetails;
  }

  await round.save();
  return round;
};

// =============================================
// resetRoundToUpcoming
// =============================================
// Safe recovery path: Allows the organizer to reset an active or misconfigured round
// back to "upcoming", clearing activation status and closing submissions.
// Completed rounds cannot be reset. If teams have already submitted deliverables,
// requires explicit force=true confirmation.
const resetRoundToUpcoming = async (roundId, hackathonId, organizerId, force = false) => {
  const hackathon = await verifyOrganizerOwnership(hackathonId, organizerId);
  const round = await verifyRoundBelongsToHackathon(roundId, hackathonId);

  if (round.status === "completed") {
    const err = new Error("Cannot reset a completed round.");
    err.statusCode = 400;
    throw err;
  }

  // Check if any team has already submitted for this round
  const Submission = require("../models/Submission");
  const submissionCount = await Submission.countDocuments({
    hackathon: hackathonId,
    $or: [
      { roundNumber: round.roundNumber, status: "submitted" },
      { "roundSubmissions.roundNumber": round.roundNumber, "roundSubmissions.status": "submitted" },
    ],
  });

  if (submissionCount > 0 && !force) {
    const err = new Error(
      `Cannot reset Round ${round.roundNumber} because ${submissionCount} team(s) have already submitted deliverables. Re-attempt with confirmation to force reset.`
    );
    err.statusCode = 400;
    throw err;
  }

  round.status = "upcoming";
  round.submissionStatus = "closed";
  round.activatedAt = null;
  await round.save();

  if (hackathon.currentReviewRound && hackathon.currentReviewRound.toString() === round._id.toString()) {
    hackathon.currentReviewRound = null;
    hackathon.submissionStatus = "closed";
    await hackathon.save();
  }

  try {
    const AuditLog = require("../models/AuditLog");
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId,
      actor: organizerId,
      action: "ROUND_RESET_TO_UPCOMING",
      details: { roundNumber: round.roundNumber, title: round.title },
    });
  } catch (_) {}

  return round;
};

// Export all service functions
module.exports = {
  createReviewRound,
  activateReviewRound,
  completeReviewRound,
  getReviewRounds,
  getCurrentReviewRound,
  updateRoundSchedule,
  ensureHackathonRounds,
  updateRoundDeliveryMode,
  resetRoundToUpcoming,
  reconcileRoundWindowState,
  syncDerivedScheduleFields,
  parseZonedDateTime,
  formatDateInTimezone,
  formatTimeInTimezone,
};
