// =============================================
//      HackHub AI — Review Round Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Parse the HTTP request (params, body, user)
//   2. Call the correct service function
//   3. Return a clean HTTP response
//
// ALL business logic, guard checks, and database
// operations live in:
//   services/reviewRoundService.js
//
// Functions:
//   1. createReviewRound    → Organizer configures a new round
//   2. activateReviewRound  → Organizer starts a round
//   3. completeReviewRound  → Organizer finalises a round
//   4. getReviewRounds      → Organizer or assigned Judge views all rounds
//   5. getCurrentReviewRound → Organizer or assigned Judge views active round
//
// Access: Configuration (create/activate/complete) is
// Organizer-only (spec Part H: round CONFIGURATION is an
// organizer capability; judges evaluate within rounds,
// they don't set them up — config/permissions.js already
// forbids "evaluation:createRound" for the judge role).
// Reading rounds is open to both the owning organizer and
// any judge assigned to the hackathon.
// =============================================

const reviewRoundService = require("../services/reviewRoundService");
const roundEngineService = require("../services/roundEngineService");
const judgeAssignmentService = require("../services/judgeAssignmentService");
const rankingAdvancementService = require("../services/rankingAdvancementService");
const pythonAiClient = require("../services/pythonAiClient");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");


// =============================================
// @desc    Create a new Review Round
// @route   POST /api/review-rounds/:hackathonId
// @access  Private — Judge only (must be assigned)
// =============================================
// Judge defines the round structure: title, type,
// evaluation criteria with AI prompts, and deadline.
// Business rules (round limit, criteria count) are
// enforced in the service.
const createReviewRound = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    // Pass the full body to the service.
    // Expected fields: title, roundType, submissionType,
    // evaluationCriteria[], deadline (optional)
    const reviewRound = await reviewRoundService.createReviewRound(
      hackathonId,
      req.user._id,
      req.body
    );

    res.status(201).json({
      success: true,
      message: `Review round "${reviewRound.title}" created successfully`,
      reviewRound,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while creating review round",
    });
  }
};


// =============================================
// @desc    Activate a pending review round
// @route   PATCH /api/review-rounds/:hackathonId/:roundId/activate
// @access  Private — Judge only (must be assigned)
// =============================================
// Transitions the round from "pending" to "active".
// Sets hackathon.currentReviewRound to this round's _id.
// Only one round can be active at a time — the service
// enforces this via canActivateNextRound().
const activateReviewRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;

    const activatedRound = await reviewRoundService.activateReviewRound(
      roundId,
      hackathonId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      message: `Round "${activatedRound.title}" is now active.`,
      activatedAt: activatedRound.activatedAt,
      currentReviewRound: activatedRound._id,
      reviewRound: activatedRound,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while activating review round",
    });
  }
};


// =============================================
// @desc    Complete an active review round
// @route   PATCH /api/review-rounds/:hackathonId/:roundId/complete
// @access  Private — Judge only (must be assigned)
// =============================================
// Transitions the round from "active" to "completed".
// Clears hackathon.currentReviewRound so the next
// round can be activated.
// The Judge calls this after reviewing all AI reports
// and submitting all team decisions.
const completeReviewRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;

    const completedRound = await reviewRoundService.completeReviewRound(
      roundId,
      hackathonId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      message: `Round "${completedRound.title}" has been completed.`,
      completedAt: completedRound.completedAt,
      reviewRound: completedRound,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while completing review round",
    });
  }
};


// =============================================
// @desc    Get all review rounds for a hackathon
// @route   GET /api/review-rounds/:hackathonId
// @access  Private — Judge only (must be assigned)
// =============================================
// Returns all rounds sorted by reviewOrder.
// Useful for the Judge's dashboard to see the
// full round structure and current progress.
const getReviewRounds = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    const reviewRounds = await reviewRoundService.getReviewRounds(
      hackathonId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      totalRounds: reviewRounds.length,
      reviewRounds,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while fetching review rounds",
    });
  }
};


// =============================================
// @desc    Get the currently active review round
// @route   GET /api/review-rounds/:hackathonId/current
// @access  Private — Judge only (must be assigned)
// =============================================
// Uses hackathon.currentReviewRound for O(1) lookup.
// Returns null with a friendly message if no round
// is active (instead of a confusing 404).
const getCurrentReviewRound = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    const reviewRound = await reviewRoundService.getCurrentReviewRound(
      hackathonId,
      req.user._id
    );

    // No round is currently active — this is a normal
    // state between rounds or before the first round starts.
    // Return 200 with null rather than 404 (which would
    // imply something went wrong).
    if (!reviewRound) {
      return res.status(200).json({
        success: true,
        message: "No review round is currently active.",
        reviewRound: null,
      });
    }

    res.status(200).json({
      success: true,
      reviewRound,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while fetching current review round",
    });
  }
};


// =============================================
// @desc    Update submission status for a round
// @route   PATCH /api/review-rounds/:hackathonId/:roundId/submission-status
// @access  Private — Organizer only
// =============================================
// Opens or closes submissions for a specific round.
// Syncs the global hackathon.submissionStatus for
// backward compatibility.
//
// Pre-conditions:
//   - Caller must be the hackathon organizer
//   - Round must belong to the hackathon
//   - When opening: round status must be "active"
//
// Side effects:
//   - ReviewRound.submissionStatus → "open"/"closed"
//   - Hackathon.submissionStatus → synced to same value
//   - When opening: Hackathon.currentReviewRound set
const updateRoundSubmissionStatus = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { status } = req.body;

    // Validate status value
    if (!status || !["open", "closed"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be "open" or "closed".',
      });
    }

    // Verify hackathon exists and caller is organizer
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found.",
      });
    }
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Only the hackathon organizer can control submissions.",
      });
    }

    // Verify round exists and belongs to this hackathon
    const round = await ReviewRound.findOne({
      _id: roundId,
      hackathon: hackathonId,
    });
    if (!round) {
      return res.status(404).json({
        success: false,
        message: "Review round not found for this hackathon.",
      });
    }

    // Completed rounds cannot have their submission status modified
    if (round.status === "completed") {
      return res.status(400).json({
        success: false,
        message: "Cannot modify submission status for a completed round. Submissions are permanently closed for completed rounds.",
      });
    }

    // Lifecycle stage prerequisite gate: cannot open evaluation rounds before pre-round stages complete
    if (status === "open") {
      const { canEnterEvaluationStage } = require("../services/lifecycleService");
      const evalGate = canEnterEvaluationStage(hackathon, { isAuto: false });
      if (!evalGate.allowed) {
        return res.status(409).json({
          success: false,
          code: evalGate.code,
          message: evalGate.reason,
        });
      }
    }

    // Sequential prerequisite guard: Round N > 1 cannot open until Round N-1 finishes
    if (status === "open" && Number(round.roundNumber || 1) > 1) {
      const prevRound = await ReviewRound.findOne({
        hackathon: hackathonId,
        roundNumber: Number(round.roundNumber) - 1,
      });
      if (prevRound && prevRound.status !== "completed" && prevRound.lifecycleState !== "completed") {
        return res.status(400).json({
          success: false,
          message: `Cannot open Round ${round.roundNumber} until Round ${round.roundNumber - 1} ("${prevRound.title}") completes evaluation, qualification, and results publication.`,
        });
      }
    }

    // When opening, if the round is not yet active, activate it unless another round is actively running
    if (status === "open" && round.status !== "active") {
      if (hackathon.currentReviewRound && hackathon.currentReviewRound.toString() !== round._id.toString()) {
        const otherActive = await ReviewRound.findOne({
          _id: hackathon.currentReviewRound,
          hackathon: hackathonId,
          status: "active",
        });
        if (otherActive && otherActive._id.toString() !== round._id.toString()) {
          return res.status(400).json({
            success: false,
            message: `Cannot open submissions for Round ${round.roundNumber}: Round ${otherActive.roundNumber} ("${otherActive.title}") is currently active. Please complete it first.`,
          });
        }
      }
      round.status = "active";
      round.activatedAt = round.activatedAt || new Date();
    }

    const now = new Date();

    if (status === "open") {
      const durMinutes =
        Number(round.durationMinutes) ||
        (Number(round.durationHours) ? Math.round(Number(round.durationHours) * 60) : 2880);

      const roundTz = round.timezone || hackathon.timezone || "Asia/Kolkata";
      const { formatDateInTimezone, formatTimeInTimezone } = require("../services/reviewRoundService");

      const isFutureScheduled = Boolean(round.startAt && new Date(round.startAt).getTime() > now.getTime());
      const existingEnd = round.endAt || round.deadline;
      const isDeadlinePassed = Boolean(
        existingEnd && new Date(existingEnd).getTime() <= now.getTime()
      );

      // Manual opening by organizer opens the submission window NOW.
      if (isFutureScheduled || !round.startAt) {
        round.startAt = now;
        round.startDate = formatDateInTimezone(now, roundTz);
        round.startTime = formatTimeInTimezone(now, roundTz);
      }
      if (!existingEnd || isDeadlinePassed) {
        const computedEnd = new Date(now.getTime() + durMinutes * 60000);
        round.endAt = computedEnd;
        round.deadline = computedEnd;
        round.endDate = formatDateInTimezone(computedEnd, roundTz);
        round.endTime = formatTimeInTimezone(computedEnd, roundTz);
      }

      round.manualOpenOverride = true;
      round.manualClosedOverride = false;
      round.autoOpenOnSchedule = false;
      round.scheduleState = "open";
      round.lifecycleState = "open";
      round.blockedReason = "";

      // Update round submission status
      round.submissionStatus = "open";
      await round.save();

      // Sync global hackathon submission status for backward compat
      hackathon.submissionStatus = "open";
      hackathon.currentReviewRound = round._id;
      if (hackathon.status !== "completed") {
        hackathon.status = "ongoing";
      }
      if (hackathon.lifecycleStage !== "completed" && hackathon.lifecycleStage !== "results") {
        hackathon.lifecycleStage = "evaluation";
      }
      await hackathon.save();

      // Restart server-side timer enforcement with updated deadline
      if (round.endAt || round.deadline) {
        try {
          const { startTimerCheck } = require("../services/roundTimerService");
          startTimerCheck(round._id);
        } catch (_) {}
      }
    } else {
      // status === "closed" (closes submissions ONLY; round stays active for evaluation/qualification)
      round.submissionStatus = "closed";
      round.manualClosedOverride = true;
      round.manualOpenOverride = false;
      round.autoOpenOnSchedule = false;
      round.scheduleState = "closed";
      if (!["evaluating", "results_published", "completed"].includes(round.lifecycleState)) {
        round.lifecycleState = "closed";
      }
      round.blockedReason = "";
      await round.save();

      hackathon.submissionStatus = "closed";
      await hackathon.save();

      try {
        const { dispatchRoundClosedNotifications } = require("../services/roundNotificationService");
        dispatchRoundClosedNotifications(round._id).catch(() => {});
      } catch (_) {}
    }

    // Record AuditLog
    try {
      const AuditLog = require("../models/AuditLog");
      await AuditLog.create({
        hackathon: hackathon._id,
        round: round._id,
        actor: req.user._id,
        action: status === "open" ? "ROUND_SUBMISSIONS_OPENED" : "ROUND_SUBMISSIONS_CLOSED",
        details: {
          roundNumber: round.roundNumber,
          title: round.title,
          startAt: round.startAt,
          endAt: round.endAt,
          submissionStatus: round.submissionStatus,
        },
      });
    } catch (_) {}

    res.status(200).json({
      success: true,
      message: `Submissions for "${round.title}" are now ${status}.`,
      roundSubmissionStatus: round.submissionStatus,
      hackathonSubmissionStatus: hackathon.submissionStatus,
      startAt: round.startAt,
      endAt: round.endAt,
      deadline: round.deadline,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while updating round submission status",
    });
  }
};


// =============================================
// Round Engine Handlers (Start, Pause, Resume, Stop, Timer)
// =============================================

const startRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await roundEngineService.startRound(hackathonId, roundId, req.user);
    const timer = roundEngineService.computeRoundTimer(round);
    res.status(200).json({
      success: true,
      message: `Round "${round.title}" started successfully.`,
      round,
      timer,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const pauseRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await roundEngineService.pauseRound(hackathonId, roundId, req.user);
    const timer = roundEngineService.computeRoundTimer(round);
    res.status(200).json({
      success: true,
      message: `Round "${round.title}" is paused. Submissions and evaluations are frozen.`,
      round,
      timer,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const resumeRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await roundEngineService.resumeRound(hackathonId, roundId, req.user);
    const timer = roundEngineService.computeRoundTimer(round);
    res.status(200).json({
      success: true,
      message: `Round "${round.title}" has resumed.`,
      round,
      timer,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const stopRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await roundEngineService.stopRound(hackathonId, roundId, req.user);
    const timer = roundEngineService.computeRoundTimer(round);
    res.status(200).json({
      success: true,
      message: `Round "${round.title}" stopped and marked completed.`,
      round,
      timer,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const getRoundTimer = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }
    const uid = String(req.user._id);
    const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
    const isAssignedJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (req.user.role !== "admin" && !isOwner && !isAssignedJudge) {
      if (req.user.role === "student") {
        const Registration = require("../models/Registration");
        const Team = require("../models/Team");
        const [reg, team] = await Promise.all([
          Registration.findOne({ hackathon: hackathonId, student: uid }).select("_id").lean(),
          Team.findOne({ hackathon: hackathonId, $or: [{ leader: uid }, { members: uid }] }).select("_id").lean(),
        ]);
        if (!reg && !team) {
          return res.status(403).json({ success: false, message: "Not authorized to access this hackathon timer." });
        }
      } else {
        return res.status(403).json({ success: false, message: "Not authorized to access this hackathon timer." });
      }
    }
    const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (!round) {
      return res.status(404).json({ success: false, message: "Round not found" });
    }
    const timer = roundEngineService.computeRoundTimer(round);
    res.status(200).json({ success: true, timer, round });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// =============================================
// Balanced Judge Assignment & Calibration Handlers
// =============================================

const autoAssignJudges = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { judgesPerTeam, preview, enforceCOI, roleMode, judgeIds } = req.body || {};
    const result = await judgeAssignmentService.autoAssignJudgesBalanced(
      hackathonId,
      roundId,
      req.user._id,
      { judgesPerTeam, preview, enforceCOI, roleMode, judgeIds }
    );
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const getRoundAllocations = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const allocations = await judgeAssignmentService.getRoundAllocations(hackathonId, roundId, req.user);
    res.status(200).json({ success: true, allocations });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const getMyRoleContext = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { resolveUserWorkspaceContext } = require("../services/roundRoleService");
    const roleContext = await resolveUserWorkspaceContext(hackathonId, req.user);
    res.status(200).json({ success: true, roleContext });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const getJudgeCalibration = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { varianceThreshold } = req.query;
    const reports = await judgeAssignmentService.detectJudgeCalibrationVariance(
      hackathonId,
      roundId,
      varianceThreshold ? Number(varianceThreshold) : 15,
      req.user
    );
    res.status(200).json({ success: true, calibrationReports: reports });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// =============================================
// AI Ranking, Why-not-finalist & Advancement Handlers
// =============================================

const getRoundRankings = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const rankings = await rankingAdvancementService.computeRoundRankings(hackathonId, roundId, req.user);
    res.status(200).json({ success: true, rankings });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const explainWhyNotFinalist = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }
    if (req.user.role !== "admin" && String(hackathon.organizer) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "Not authorized: only the hackathon organizer can access this resource." });
    }
    const { teamId, candidate, finalists, cutoffScore } = req.body;
    const explanation = await pythonAiClient.explainWhyNotFinalist({
      teamId,
      candidate,
      finalists,
      cutoffScore,
    });
    res.status(200).json({ success: true, explanation });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const recordAdvancementDecision = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { teamId, decision, reason } = req.body;
    const result = await rankingAdvancementService.recordAdvancementDecision(
      hackathonId,
      roundId,
      req.user._id,
      teamId,
      decision,
      reason
    );
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const publishRoundResults = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const result = await rankingAdvancementService.publishRoundResults(hackathonId, roundId, req.user._id);
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const finalizeQualification = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const result = await rankingAdvancementService.finalizeRoundQualification(
      hackathonId,
      roundId,
      req.user._id,
      req.body
    );
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const updateRoundSchedule = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const round = await reviewRoundService.updateRoundSchedule(
      roundId,
      hackathonId,
      req.user._id,
      req.body
    );
    const warnings = round?._scheduleWarnings || [];
    res.status(200).json({
      success: true,
      message: warnings.length > 0
        ? `Round schedule updated with notice: ${warnings[0]}`
        : "Round schedule updated successfully",
      warnings,
      round,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

const startRoundEvaluation = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { startRoundEvaluation: transitionEvaluation } = require("../services/roundLifecycleService");
    const round = await transitionEvaluation(hackathonId, roundId, req.user._id, "manual");
    try {
      const { dispatchEvaluationStartedNotifications } = require("../services/roundNotificationService");
      dispatchEvaluationStartedNotifications(round._id).catch(() => {});
    } catch (_) {}
    res.status(200).json({
      success: true,
      message: `Evaluation started for Round ${round.roundNumber} (${round.title}).`,
      round,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

const getHackathonLifecycleTimeline = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { getHackathonLifecycleTimeline: buildTimeline } = require("../services/roundLifecycleService");
    const timeline = await buildTimeline(hackathonId);
    res.status(200).json({
      success: true,
      timeline,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

const unlockNextRound = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { unlockNextRound: doUnlock } = require("../services/roundLifecycleService");
    const result = await doUnlock(hackathonId, roundId, req.user._id, req.body || {});
    res.status(200).json({
      success: true,
      message: `Round ${result.nextRound.roundNumber} (${result.nextRound.title}) unlocked successfully.`,
      currentRound: result.currentRound,
      nextRound: result.nextRound,
      openedImmediately: result.openedImmediately,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

const resetRoundToUpcoming = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { force } = req.body || {};
    const round = await reviewRoundService.resetRoundToUpcoming(
      roundId,
      hackathonId,
      req.user._id,
      Boolean(force)
    );
    res.status(200).json({
      success: true,
      message: `Round ${round.roundNumber} reset to upcoming successfully.`,
      round,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
    });
  }
};

const analyzeProblemCriteria = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { problemStatement, title, domain, hackathonType } = req.body;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }
    if (req.user.role !== "admin" && String(hackathon.organizer) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "Not authorized: only the hackathon organizer can analyze criteria." });
    }

    const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (!round) {
      return res.status(404).json({ success: false, message: "Review round not found" });
    }

    const analysis = await pythonAiClient.analyzeProblemStatement({
      title: title || round.title,
      problemStatement: problemStatement || round.problemStatement || round.description,
      domain: domain || "general",
      hackathonType: hackathonType || hackathon?.hackathonType || "full_stack",
    });

    if (problemStatement) {
      round.problemStatement = problemStatement;
      round.problemRequirements = analysis.requirements || [];
      await round.save();
    }

    res.status(200).json({
      success: true,
      analysis,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

const approveRoundCriteria = async (req, res) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { criteria, problemStatement, problemRequirements } = req.body;

    const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }
    if (req.user.role !== "admin" && String(hackathon.organizer) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "Not authorized: only the hackathon organizer can approve round criteria." });
    }

    const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (!round) {
      return res.status(404).json({ success: false, message: "Review round not found" });
    }

    if (!Array.isArray(criteria) || criteria.length === 0) {
      return res.status(400).json({ success: false, message: "At least one evaluation criterion is required" });
    }

    const validation = await pythonAiClient.validateCriteria({
      hackathonId,
      roundId,
      criteria,
    });

    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: "Criteria validation failed",
        errors: validation.errors,
      });
    }

    round.evaluationCriteria = criteria.map(c => ({
      key: c.key || (c.name || "criterion").toLowerCase().replace(/[^a-z0-9]+/g, "_"),
      name: c.name,
      description: c.description || "",
      aiPrompt: c.aiPrompt || `Assess submission for ${c.name}`,
      category: c.category || "functional",
      weight: c.weight || 20,
      evidenceExpected: c.evidenceExpected || "",
      confidence: c.confidence || 0.85,
      mandatory: Boolean(c.mandatory),
      maxScore: c.maxScore || 20,
      passingScore: c.passingScore || 0,
    }));

    if (problemStatement) round.problemStatement = problemStatement;
    if (problemRequirements) round.problemRequirements = problemRequirements;
    round.criteriaApproved = true;
    await round.save();

    const AuditLog = require("../models/AuditLog");
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId,
      actor: req.user._id,
      action: "CRITERIA_APPROVED",
      details: { criteriaCount: round.evaluationCriteria.length, validationWarnings: validation.warnings },
    }).catch(err => console.warn("Audit log error:", err.message));

    res.status(200).json({
      success: true,
      message: "Evaluation criteria approved and activated successfully",
      round,
      validation,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// =============================================
// @desc    Update delivery mode (Online/Offline) for a round
// @route   PATCH /api/review-rounds/:hackathonId/:roundId/mode
// @access  Organizer only
// =============================================
const updateRoundDeliveryMode = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { roundMode, venueDetails, confirmTransition } = req.body;

    const round = await reviewRoundService.updateRoundDeliveryMode(
      roundId,
      hackathonId,
      req.user._id,
      { roundMode, venueDetails, confirmTransition }
    );

    res.status(200).json({
      success: true,
      message: `Round ${round.roundNumber} mode updated to ${round.roundMode} with evaluator ${round.evaluatorType}`,
      round,
    });
  } catch (error) {
    if (error.requiresConfirmation) {
      return res.status(409).json({
        success: false,
        requiresConfirmation: true,
        message: error.message,
        existingDataCounts: error.existingDataCounts,
      });
    }
    next(error);
  }
};

// Export all controller functions
module.exports = {
  createReviewRound,
  activateReviewRound,
  completeReviewRound,
  getReviewRounds,
  getCurrentReviewRound,
  updateRoundSubmissionStatus,
  startRound,
  pauseRound,
  resumeRound,
  stopRound,
  getRoundTimer,
  autoAssignJudges,
  getRoundAllocations,
  getMyRoleContext,
  getJudgeCalibration,
  getRoundRankings,
  explainWhyNotFinalist,
  recordAdvancementDecision,
  finalizeQualification,
  updateRoundSchedule,
  startRoundEvaluation,
  unlockNextRound,
  getHackathonLifecycleTimeline,
  publishRoundResults,
  analyzeProblemCriteria,
  approveRoundCriteria,
  updateRoundDeliveryMode,
  resetRoundToUpcoming,
};

