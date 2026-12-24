// =============================================
//      HackHub AI — Hackathon Controller
// =============================================
// This file contains all the business logic
// for managing hackathons.
//
// Functions in this file:
//   1. createHackathon          → Organizer creates a new hackathon
//   2. getAllHackathons          → Anyone views all hackathons
//   3. getHackathonById         → Anyone views one hackathon
//   4. updateHackathon          → Organizer updates hackathon details
//   5. deleteHackathon          → Organizer deletes a hackathon
//   6. updateHackathonStatus    → Organizer changes lifecycle status
//   7. updateRegistrationStatus → Organizer opens/closes registration
//   8. updateSubmissionStatus   → Organizer opens/closes submissions
//   9. assignJudges             → Organizer assigns Judges to hackathon
//  10. getAssignedHackathons    → Judge views their assigned hackathons
//
// Access Rules (enforced in routes):
//   Public        → getAllHackathons, getHackathonById
//   Organizer only → createHackathon, updateHackathon,
//                    deleteHackathon, updateHackathonStatus,
//                    updateRegistrationStatus, updateSubmissionStatus,
//                    assignJudges
//   Judge only    → getAssignedHackathons
// =============================================

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const JudgeAssignment = require("../models/JudgeAssignment");
const Judgment = require("../models/Judgment");
const Team = require("../models/Team");
const ReviewRound = require("../models/ReviewRound");
const { syncRegistrationStatus } = require("../utils/registrationTiming");
const { resolveTimeZone } = require("../utils/roundSchedule");
const lifecycleService = require("../services/lifecycleService");
const { getTemplateForType } = require("../config/hackathonTemplates");



// =============================================
// @desc    Create a new hackathon
// @route   POST /api/hackathons
// @access  Private — Organizer only
// =============================================
const createHackathon = async (req, res, next) => {
  const {
    title,
    description,
    problemStatement, // deprecated free-text theme; optional now
    rules,
    minTeamSize,
    maxTeamSize,
    maxRegistrations,
    registrationStartAt,
    registrationDeadline,
    submissionDeadline, // deprecated — kept for backward compat
    numberOfRounds,
    registrationFee,
    paymentConfig,
    teamFormationModes,
    problemAllocationStrategy,
    problemEvaluationStrategy,
    hackathonStart,
    hackathonEnd,
  } = req.body;

  try {
    // ------------------------------------------
    // Validate required fields
    // ------------------------------------------
    // NOTE: problemStatement is intentionally NOT
    // required. Hackathon creation only needs core
    // event settings — problems are managed separately
    // in the Problem Statement Bank and attached later
    // via ProblemAllocation (spec: "Dynamic Problem
    // Statement Management").
    //
    // submissionDeadline and numberOfRounds are no
    // longer required — submission availability is
    // per-round, and numberOfRounds is auto-set by
    // hackathon type selection.
    if (
      !title ||
      !maxRegistrations ||
      !registrationStartAt ||
      !registrationDeadline
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Please provide title, maxRegistrations, registrationStartAt, and registrationDeadline",
      });
    }

    // ------------------------------------------
    // Validate deadline logic
    // ------------------------------------------
    const regStart = new Date(registrationStartAt);
    const regDate = new Date(registrationDeadline);

    // Registration must open BEFORE it closes
    if (regStart >= regDate) {
      return res.status(400).json({
        success: false,
        message: "Registration start must be before the registration deadline",
      });
    }

    // Hackathon start/end (the actual building period) are
    // a separate concept from registration (spec Part E) —
    // when provided, validate them independently rather
    // than assuming any fixed relationship to registration.
    if (hackathonStart && hackathonEnd && new Date(hackathonStart) >= new Date(hackathonEnd)) {
      return res.status(400).json({
        success: false,
        message: "Hackathon start must be before hackathon end",
      });
    }

    if (hackathonStart && regDate > new Date(hackathonStart)) {
      return res.status(400).json({
        success: false,
        message: "Registration deadline must be on or before the hackathon start date and time",
      });
    }

    // ------------------------------------------
    // Validate team size logic
    // ------------------------------------------
    if (minTeamSize && maxTeamSize && minTeamSize > maxTeamSize) {
      return res.status(400).json({
        success: false,
        message: "Minimum team size cannot be greater than maximum team size",
      });
    }

    // ------------------------------------------
    // Create the hackathon
    // ------------------------------------------
    // req.user._id is set by authMiddleware (protect).
    // We store it in "organizer" to track ownership.
    //
    // registrationStatus is schedule-driven, not manually
    // toggled (spec Part D) — it starts as "scheduled" and
    // automatically becomes "open" once registrationStartAt
    // arrives, computed fresh on every read via
    // utils/registrationTiming.js. The organizer does NOT
    // need to manually "open" it.
    const {
      hackathonType,
      deliveryMode,
      evaluationStrategy,
      venue,
      physicalEventDetails,
      roundModes,
    } = req.body;

    const template = getTemplateForType(hackathonType);
    const roundCount = template.rounds ? template.rounds.length : (numberOfRounds || 1);

    const hackathon = await Hackathon.create({
      title,
      description: description || "",
      problemStatement: problemStatement || "",
      rules: rules || [],
      minTeamSize: minTeamSize || 2,
      maxTeamSize: maxTeamSize || 4,
      maxRegistrations,
      registrationStartAt,
      registrationDeadline,
      submissionDeadline: submissionDeadline || null,
      numberOfRounds: roundCount,
      hackathonType: template.type,
      deliveryMode: deliveryMode || "online",
      evaluationStrategy: evaluationStrategy || "ai_assisted",
      venue: venue || "",
      physicalEventDetails: physicalEventDetails || undefined,
      timezone: resolveTimeZone(req.body.timezone),
      reviewRoundsCreated: roundCount,
      registrationFee: registrationFee || 0,
      paymentConfig: paymentConfig || undefined,
      teamFormationModes: teamFormationModes || undefined,
      problemAllocationStrategy: problemAllocationStrategy || undefined,
      problemEvaluationStrategy: problemEvaluationStrategy || undefined,
      hackathonStart: hackathonStart || null,
      hackathonEnd: hackathonEnd || null,
      organizer: req.user._id, // Set from JWT token via authMiddleware
      // registrationCount defaults to 0 (set in schema)
      // registrationStatus defaults to "scheduled" (set in schema)
      // status defaults to "upcoming" (set in schema)
      // lifecycleStage defaults to "draft" (set in schema)
      // assignedJudges defaults to [] (set in schema)
    });

    // ------------------------------------------
    // Seed review rounds from the canonical template
    // passing per-round mode overrides for hybrid mode
    // ------------------------------------------
    const { ensureHackathonRounds } = require("../services/reviewRoundService");
    await ensureHackathonRounds(hackathon._id, req.user._id, { roundModes });

    // Compute the true opening status immediately (handles
    // the edge case where registrationStartAt is set to
    // "now" or the past at creation time).
    await syncRegistrationStatus(hackathon);

    res.status(201).json({
      success: true,
      message: "Hackathon created successfully with configured round template",
      serverTime: new Date().toISOString(),
      hackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get all hackathons
// @route   GET /api/hackathons
// @access  Public
// =============================================
const getAllHackathons = async (req, res, next) => {
  try {
    // .populate() replaces ObjectId references with actual data.
    // "organizer" → fetch name and email of the Organizer.
    // "assignedJudges" → fetch name and email of each Judge.
    let query = Hackathon.find()
      .populate("organizer", "name email")
      .populate("assignedJudges", "name email")
      .sort({ createdAt: -1 }); // Newest first

    const rawPage = req?.query?.page;
    const rawLimit = req?.query?.limit;
    if ((rawPage !== undefined || rawLimit !== undefined) && typeof query.limit === "function") {
      const limitNum = Math.min(Math.max(parseInt(rawLimit, 10) || 50, 1), 100);
      const pageNum = Math.max(parseInt(rawPage, 10) || 1, 1);
      if (typeof query.skip === "function") {
        query = query.skip((pageNum - 1) * limitNum);
      }
      query = query.limit(limitNum);
    }
    if (typeof query.lean === "function") {
      query = query.lean();
    }

    const hackathons = await query;

    // Keep each hackathon's cached registrationStatus fresh
    // against the server clock before returning it (spec
    // Part D/G — server-authoritative, not client-clock-driven).
    // syncRegistrationStatus() is a no-op write when nothing
    // changed, so this is cheap in the common case.
    const regSyncResults = await Promise.allSettled(
      hackathons.map((h) => syncRegistrationStatus(h))
    );
    regSyncResults.forEach((result, idx) => {
      if (result.status === "rejected") {
        console.warn(
          `[getAllHackathons] Failed to sync registrationStatus for hackathon ${hackathons[idx]?._id}: ${result.reason?.message || result.reason}`
        );
      }
    });

    const lifecycleSyncResults = await Promise.allSettled(
      hackathons.map((h) => lifecycleService.autoSyncLifecycleStage(h))
    );
    lifecycleSyncResults.forEach((result, idx) => {
      if (result.status === "rejected") {
        console.warn(
          `[getAllHackathons] Failed to sync lifecycleStage for hackathon ${hackathons[idx]?._id}: ${result.reason?.message || result.reason}`
        );
      }
    });

    res.status(200).json({
      success: true,
      count: hackathons.length,
      serverTime: new Date().toISOString(),
      hackathons,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get a single hackathon by ID
// @route   GET /api/hackathons/:id
// @access  Public
// =============================================
const getHackathonById = async (req, res, next) => {
  try {
    const hackathon = await Hackathon.findById(req.params.id)
      .populate("organizer", "name email")
      .populate("assignedJudges", "name email");

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    await syncRegistrationStatus(hackathon);
    await lifecycleService.autoSyncLifecycleStage(hackathon);

    // serverTime lets the frontend compute a clock-skew
    // offset once and drive countdown timers off
    // (serverTime + elapsedLocalMs) instead of trusting
    // the browser's clock outright (spec Part G).
    res.status(200).json({
      success: true,
      serverTime: new Date().toISOString(),
      hackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Update hackathon details
// @route   PUT /api/hackathons/:id
// @access  Private — Organizer only (must be the owner)
// =============================================
const updateHackathon = async (req, res, next) => {
  try {
    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // Ownership check
    // ------------------------------------------
    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can update it.",
      });
    }

    // ------------------------------------------
    // Validate deadline logic if updated (Requirement 3)
    // ------------------------------------------
    const deadlineFields = ["registrationStartAt", "registrationDeadline", "hackathonStart", "hackathonEnd"];

    for (const field of deadlineFields) {
      if (req.body[field] !== undefined && req.body[field] !== null && req.body[field] !== "") {
        const parsed = new Date(req.body[field]);
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({
            success: false,
            message: `Invalid date format for ${field}.`,
          });
        }
      }
    }

    let nextRegStart = req.body.registrationStartAt !== undefined
      ? (req.body.registrationStartAt ? new Date(req.body.registrationStartAt) : null)
      : hackathon.registrationStartAt;
    let nextRegDeadline = req.body.registrationDeadline !== undefined
      ? (req.body.registrationDeadline ? new Date(req.body.registrationDeadline) : null)
      : hackathon.registrationDeadline;
    const nextHackathonStart = req.body.hackathonStart !== undefined
      ? (req.body.hackathonStart ? new Date(req.body.hackathonStart) : null)
      : hackathon.hackathonStart;
    const nextHackathonEnd = req.body.hackathonEnd !== undefined
      ? (req.body.hackathonEnd ? new Date(req.body.hackathonEnd) : null)
      : hackathon.hackathonEnd;

    // Reject locked stages modifying dates
    if (hackathon.lifecycleStage === "completed") {
      return res.status(400).json({
        success: false,
        message: "Cannot edit dates: hackathon is already completed.",
      });
    }

    if (["evaluation", "results"].includes(hackathon.lifecycleStage) && (req.body.registrationStartAt || req.body.registrationDeadline)) {
      return res.status(400).json({
        success: false,
        message: `Cannot edit registration dates: hackathon is already in "${hackathon.lifecycleStage.replace(/_/g, " ")}" stage.`,
      });
    }

    const isRegAlreadyClosed =
      hackathon.registrationStatus === "closed" ||
      hackathon.registrationOverride === "closed_early" ||
      !["draft", "registration_open"].includes(hackathon.lifecycleStage);

    const isExplicitlyUpdatingRegDeadline = req.body.registrationDeadline !== undefined;

    if (nextRegStart && nextRegDeadline && nextRegStart >= nextRegDeadline) {
      return res.status(400).json({
        success: false,
        message: "Registration start must be before the registration deadline",
      });
    }

    // Registration deadline must be on or before hackathon start.
    // If the organizer is updating upcoming stage scheduling (hackathonStart) without explicitly
    // changing registration deadline, or if registration is already closed, harmonize the persisted
    // registration deadline so it does not block the new start time.
    if (nextRegDeadline && nextHackathonStart) {
      if (nextRegDeadline > nextHackathonStart) {
        if (!isExplicitlyUpdatingRegDeadline || isRegAlreadyClosed) {
          req.body.registrationDeadline = nextHackathonStart;
          nextRegDeadline = nextHackathonStart;
          if (nextRegStart && nextRegStart > nextRegDeadline) {
            req.body.registrationStartAt = nextRegDeadline;
            nextRegStart = nextRegDeadline;
          }
        } else {
          return res.status(400).json({
            success: false,
            message: "Registration deadline must be on or before the hackathon start date and time",
          });
        }
      }
    }

    if (nextHackathonStart && nextHackathonEnd && nextHackathonStart >= nextHackathonEnd) {
      return res.status(400).json({
        success: false,
        message: "Hackathon start must be before hackathon end",
      });
    }

    // ------------------------------------------
    // Prevent overwriting fields managed elsewhere
    // ------------------------------------------
    delete req.body.organizer;
    delete req.body.assignedJudges;
    delete req.body.registrationCount;
    delete req.body.registrationStatus;
    delete req.body.registrationOverride;
    delete req.body.lifecycleStage;
    delete req.body.lifecycleStageEnteredAt;
    delete req.body.problemAllocationStatus;
    delete req.body.status;
    delete req.body.teamsFormed;
    delete req.body.currentReviewRound;
    delete req.body.reviewRoundsCreated;
    delete req.body.submissionStatus;

    // ------------------------------------------
    // Audit trail for deadline/schedule changes
    // ------------------------------------------
    const changedDeadlineFields = deadlineFields.filter((f) => {
      if (req.body[f] === undefined) return false;
      const oldTime = hackathon[f] ? new Date(hackathon[f]).getTime() : null;
      const newTime = req.body[f] ? new Date(req.body[f]).getTime() : null;
      return oldTime !== newTime;
    });

    const reason = req.body.reason || "Schedule updated by organizer";
    delete req.body.reason; // not a schema field — don't pass it to findByIdAndUpdate

    if (req.body.submissionConfig && typeof req.body.submissionConfig === "object") {
      const cfg = req.body.submissionConfig;
      const validTypes = Array.isArray(cfg.allowedFileTypes)
        ? cfg.allowedFileTypes.filter((t) => ["ppt", "pptx", "pdf"].includes(String(t).toLowerCase()))
        : hackathon.submissionConfig?.allowedFileTypes || ["ppt", "pptx", "pdf"];
      if (validTypes.length === 0) {
        return res.status(400).json({
          success: false,
          message: "At least one presentation file type (PPT, PPTX, or PDF) must be allowed.",
        });
      }
      const hasExplicitMaxFileSize =
        cfg.maxFileSizeMb !== undefined &&
        cfg.maxFileSizeMb !== null &&
        cfg.maxFileSizeMb !== "";
      const parsedMaxFileSizeMb = hasExplicitMaxFileSize
        ? Number(cfg.maxFileSizeMb)
        : Math.min(20, Math.max(1, Number(hackathon.submissionConfig?.maxFileSizeMb || 20)));
      if (
        hasExplicitMaxFileSize &&
        (!Number.isFinite(parsedMaxFileSizeMb) || parsedMaxFileSizeMb < 1 || parsedMaxFileSizeMb > 20)
      ) {
        return res.status(400).json({
          success: false,
          message: "Maximum presentation file size must be between 1 and 20 MB.",
        });
      }
      req.body.submissionConfig = {
        maxTitleLength: Math.min(300, Math.max(20, Number(cfg.maxTitleLength || hackathon.submissionConfig?.maxTitleLength || 120))),
        maxFileSizeMb: parsedMaxFileSizeMb,
        allowedFileTypes: [...new Set(validTypes.map((t) => String(t).toLowerCase()))],
        maxSupportingFiles: Math.min(20, Math.max(1, Number(cfg.maxSupportingFiles || hackathon.submissionConfig?.maxSupportingFiles || 5))),
        maxSupportingFileSizeMb: Math.min(50, Math.max(1, Number(cfg.maxSupportingFileSizeMb || hackathon.submissionConfig?.maxSupportingFileSizeMb || 15))),
      };
    }

    if (req.body.timezone !== undefined) {
      req.body.timezone = resolveTimeZone(req.body.timezone);
    }

    const updatedHackathon = await Hackathon.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    )
      .populate("organizer", "name email")
      .populate("assignedJudges", "name email");

    // Propagate authoritative hackathon timezone to all ReviewRound documents without altering UTC instants
    if (req.body.timezone !== undefined && updatedHackathon) {
      const { syncDerivedScheduleFields } = require("../services/reviewRoundService");
      const roundsToSync = await ReviewRound.find({ hackathon: updatedHackathon._id });
      for (const rnd of roundsToSync) {
        rnd.timezone = updatedHackathon.timezone;
        syncDerivedScheduleFields(rnd, updatedHackathon, updatedHackathon.timezone);
        await rnd.save();
      }
    }

    if (changedDeadlineFields.length > 0) {
      const LifecycleEvent = require("../models/LifecycleEvent");
      await Promise.all(
        changedDeadlineFields.map((field) =>
          LifecycleEvent.create({
            hackathon: hackathon._id,
            actor: req.user._id,
            eventType: "deadline_extended",
            deadlineField: field,
            previousDeadline: hackathon[field] || null,
            newDeadline: updatedHackathon[field],
            reason,
          })
        )
      );
    }

    await syncRegistrationStatus(updatedHackathon);
    const { autoSyncLifecycleStage } = require("../services/lifecycleService");
    await autoSyncLifecycleStage(updatedHackathon);

    res.status(200).json({
      success: true,
      message: "Hackathon updated successfully",
      serverTime: new Date().toISOString(),
      hackathon: updatedHackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Delete a hackathon
// @route   DELETE /api/hackathons/:id
// @access  Private — Organizer only (must be the owner)
// =============================================
const deleteHackathon = async (req, res, next) => {
  try {
    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // Ownership check
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can delete it.",
      });
    }

    // Safety check: cannot delete an active/completed hackathon.
    // Deleting would leave orphaned teams, submissions, and reports.
    if (["ongoing", "reviewing", "completed"].includes(hackathon.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete a hackathon with status "${hackathon.status}". Only "upcoming" or "open" hackathons can be deleted.`,
      });
    }

    await hackathon.deleteOne();

    res.status(200).json({
      success: true,
      message: "Hackathon deleted successfully",
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Update hackathon lifecycle status
// @route   PATCH /api/hackathons/:id/status
// @access  Private — Organizer only (must be the owner)
// =============================================
// Status flows ONLY forward:
//   upcoming → open → ongoing → reviewing → completed
const updateHackathonStatus = async (req, res, next) => {
  const { status } = req.body;

  const allowedStatuses = ["upcoming", "open", "ongoing", "reviewing", "completed"];
  const validTransitions = {
    upcoming:  ["open"],
    open:      ["ongoing"],
    ongoing:   ["reviewing"],
    reviewing: ["completed"],
    completed: [],
  };

  try {
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${allowedStatuses.join(", ")}`,
      });
    }

    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // Ownership check
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can change its status.",
      });
    }

    // Validate the transition is legal
    const allowedNext = validTransitions[hackathon.status];
    if (!allowedNext.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot change status from "${hackathon.status}" to "${status}". Allowed next: ${allowedNext.length > 0 ? allowedNext.join(", ") : "none (already completed)"}`,
      });
    }

    hackathon.status = status;
    await hackathon.save();

    res.status(200).json({
      success: true,
      message: `Hackathon status updated to "${status}"`,
      hackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Close registration early, or reopen it
// @route   PATCH /api/hackathons/:id/registration-status
// @access  Private — Organizer only (must be the owner)
// =============================================
// Registration status is normally schedule-driven (see
// utils/registrationTiming.js) — the organizer no longer
// has to manually "open" registration; it opens itself
// at registrationStartAt. This endpoint is now only for
// the two manual OVERRIDE actions the organizer retains:
//
//   registrationStatus: "closed" → force-close early,
//     even though the schedule window is still open
//   registrationStatus: "open"   → clear that override
//     ("reopen"). This can only ever bring status back
//     to whatever the schedule says — it can NEVER force
//     registration open before registrationStartAt or
//     after registrationDeadline. If the organizer wants
//     to extend the window itself, they should update
//     registrationDeadline via PUT /api/hackathons/:id
//     instead (logged to the lifecycle audit trail).
const updateRegistrationStatus = async (req, res, next) => {
  const { registrationStatus } = req.body;

  try {
    if (!registrationStatus || !["open", "closed"].includes(registrationStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid registrationStatus. Allowed values: "open" or "closed"',
      });
    }

    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // Ownership check
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can manage registration.",
      });
    }

    // ------------------------------------------
    // Guard: Block reopening after teams are formed
    // ------------------------------------------
    // Once the AI has formed teams, every registered
    // student has been assigned to a team. If
    // registration were reopened, new students could
    // register but would have no team — breaking team
    // integrity for all downstream modules.
    if (hackathon.teamsFormed && registrationStatus === "open") {
      return res.status(400).json({
        success: false,
        message:
          "Registration cannot be reopened after teams have been formed. Team integrity must be preserved.",
      });
    }

    const nextOverride = registrationStatus === "closed" ? "closed_early" : "none";
    hackathon.registrationOverride = nextOverride;
    // Preserve the configured registrationDeadline so clearing an early-close
    // override restores the true schedule-driven status instead of collapsing
    // the deadline to the moment the organizer clicked "Close Early".
    await Hackathon.updateOne(
      { _id: hackathon._id },
      { $set: { registrationOverride: nextOverride } }
    );
    await syncRegistrationStatus(hackathon);
    const { autoSyncLifecycleStage } = require("../services/lifecycleService");
    await autoSyncLifecycleStage(hackathon);

    res.status(200).json({
      success: true,
      serverTime: new Date().toISOString(),
      message:
        registrationStatus === "closed"
          ? "Registration closed early."
          : `Early-close override cleared. Registration status is now "${hackathon.registrationStatus}" based on the configured schedule.`,
      hackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Assign judges to a hackathon
// @route   POST /api/hackathons/:id/assign-judges
// @access  Private — Organizer only (must be the owner)
// =============================================
// The Organizer selects existing Judge accounts
// (created by Admin) and assigns them to this hackathon.
// Judges in assignedJudges can then create review rounds
// and evaluate submissions for this hackathon only.
const assignJudges = async (req, res, next) => {
  // judgeIds is an array of User _id strings
  // sent by the Organizer: { judgeIds: ["64f...", "65a..."] }
  const { judgeIds } = req.body;

  try {
    if (!judgeIds || !Array.isArray(judgeIds)) {
      return res.status(400).json({
        success: false,
        message: "Please provide an array of judgeIds",
      });
    }

    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // Ownership check
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can assign judges.",
      });
    }

    if (judgeIds.length === 0) {
      hackathon.assignedJudges = [];
      await hackathon.save();
      const updatedHackathon = await Hackathon.findById(req.params.id)
        .populate("organizer", "name email")
        .populate("assignedJudges", "name email");
      return res.status(200).json({
        success: true,
        message: "Judges updated successfully",
        data: updatedHackathon,
      });
    }

    // ------------------------------------------
    // Verify all provided IDs actually belong to
    // users with role "judge".
    // ------------------------------------------
    // We look up all users whose _id is in judgeIds
    // AND whose role is "judge".
    // If the count doesn't match judgeIds.length,
    // some IDs were invalid or belonged to non-judges.
    const judges = await User.find({
      _id: { $in: judgeIds },
      role: "judge",
    });

    if (judges.length !== judgeIds.length) {
      return res.status(400).json({
        success: false,
        message:
          "One or more provided IDs do not belong to users with the role 'judge'. Only existing Judge accounts can be assigned.",
      });
    }

    // ------------------------------------------
    // Assign the judges
    // ------------------------------------------
    // We replace the entire assignedJudges array.
    // If the Organizer wants to add more judges later,
    // they send the full updated list.
    hackathon.assignedJudges = judgeIds;
    await hackathon.save();

    // Populate the updated hackathon to show judge names
    const updatedHackathon = await Hackathon.findById(req.params.id)
      .populate("organizer", "name email")
      .populate("assignedJudges", "name email");

    res.status(200).json({
      success: true,
      message: `${judges.length} judge(s) assigned successfully`,
      hackathon: updatedHackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get hackathons assigned to logged-in Judge
// @route   GET /api/hackathons/assigned
// @access  Private — Judge only
// =============================================
// A Judge can only see and work on hackathons
// where their _id appears in assignedJudges.
// This ensures Judges are scoped to their assignments.
const getAssignedHackathons = async (req, res, next) => {
  try {
    let query = Hackathon.find({
      assignedJudges: { $in: [req.user._id] },
    })
      .populate("organizer", "name email")
      .populate("assignedJudges", "name email")
      .sort({ createdAt: -1 });
    if (typeof query.lean === "function") {
      query = query.lean();
    }
    const hackathons = await query;

    const hackathonsWithStats = await Promise.all(
      hackathons.map(async (h) => {
        const hObj = typeof h.toObject === "function" ? h.toObject() : { ...h };
        try {
          const [
            assignedJudgeCount,
            totalTeamsCount,
            completedEvaluationsCount,
            draftEvaluationsCount,
          ] = await Promise.all([
            JudgeAssignment.countDocuments({
              hackathon: h._id,
              judge: req.user._id,
            }),
            Team.countDocuments({
              hackathon: h._id,
              status: { $ne: "eliminated" },
            }),
            Judgment.countDocuments({
              hackathon: h._id,
              decidedBy: req.user._id,
              status: "finalized",
            }),
            Judgment.countDocuments({
              hackathon: h._id,
              decidedBy: req.user._id,
              status: "draft",
            }),
          ]);
          const assignedTeamsCount = assignedJudgeCount > 0 ? assignedJudgeCount : totalTeamsCount;

          const pendingEvaluationsCount = Math.max(0, assignedTeamsCount - completedEvaluationsCount);
          const progressPercentage = assignedTeamsCount > 0
            ? Math.round((completedEvaluationsCount / assignedTeamsCount) * 100)
            : 0;

          hObj.evaluationStats = {
            assignedTeamsCount,
            completedEvaluationsCount,
            draftEvaluationsCount,
            pendingEvaluationsCount,
            progressPercentage,
          };
        } catch (e) {
          hObj.evaluationStats = {
            assignedTeamsCount: 0,
            completedEvaluationsCount: 0,
            draftEvaluationsCount: 0,
            pendingEvaluationsCount: 0,
            progressPercentage: 0,
          };
        }
        return hObj;
      })
    );

    res.status(200).json({
      success: true,
      count: hackathonsWithStats.length,
      hackathons: hackathonsWithStats,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Open or close the submission portal
// @route   PATCH /api/hackathons/:id/submission-status
// @access  Private — Organizer only (must be the owner)
// =============================================
// submissionStatus is a sub-phase of "ongoing".
// The Organizer explicitly opens submissions AFTER
// verifying teams, and closes them when the deadline
// arrives or when they want to move to reviewing.
//
// Lifecycle position:
//   ongoing → teamsFormed → submissionStatus:open
//           → teams submit → submissionStatus:closed
//           → hackathon status moves to "reviewing"
//
// Allowed values: "open" or "closed"
// "open" requires:
//   - teamsFormed === true     (teams must exist first)
//   - status === "ongoing"     (only valid in ongoing phase)
// "closed" requires:
//   - status NOT "reviewing" or "completed" (nothing to close)
// Cannot reopen after moving to "reviewing" or "completed".
const updateSubmissionStatus = async (req, res, next) => {
  const { submissionStatus } = req.body;

  try {
    // ------------------------------------------
    // Step 1: Validate input value
    // ------------------------------------------
    // Only "open" and "closed" are valid values.
    // The system never auto-sets submissionStatus
    // (unlike registrationStatus which auto-sets "full").
    if (!submissionStatus || !["open", "closed"].includes(submissionStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid submissionStatus. Allowed values: "open" or "closed"',
      });
    }

    // ------------------------------------------
    // Step 2: Hackathon must exist
    // ------------------------------------------
    const hackathon = await Hackathon.findById(req.params.id);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // Step 3: Ownership check
    // ------------------------------------------
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the Organizer who created this hackathon can manage submission status.",
      });
    }

    // ------------------------------------------
    // Step 4: Guards for opening submissions
    // ------------------------------------------
    if (submissionStatus === "open") {
      // Guard 4a: Teams must be formed first.
      // Without teams, there is no one to submit.
      // Organizer must trigger team formation before
      // opening the submission portal.
      if (!hackathon.teamsFormed) {
        return res.status(400).json({
          success: false,
          message:
            "Cannot open submissions before teams are formed. " +
            "Trigger AI team formation first via POST /api/teams/form/:hackathonId.",
        });
      }

      // Guard 4b: Hackathon must be "ongoing" or "reviewing" (active round submission portal control).
      if (!["ongoing", "reviewing"].includes(hackathon.status)) {
        return res.status(400).json({
          success: false,
          message:
            `Cannot open submissions when hackathon status is "${hackathon.status}". ` +
            `Hackathon must be in "ongoing" or "reviewing" status.`,
        });
      }

      const evalGate = lifecycleService.canEnterEvaluationStage(hackathon, { isAuto: false });
      if (!evalGate.allowed) {
        return res.status(409).json({
          success: false,
          code: evalGate.code,
          message: evalGate.reason,
        });
      }
    }

    // ------------------------------------------
    // Step 5: Guard for closing submissions
    // ------------------------------------------
    if (
      submissionStatus === "closed" &&
      hackathon.status === "completed"
    ) {
      return res.status(400).json({
        success: false,
        message:
          `Submissions are already permanently closed. ` +
          `Hackathon status is "${hackathon.status}".`,
      });
    }

    // ------------------------------------------
    // Step 6: Apply the update & sync active round
    // ------------------------------------------
    hackathon.submissionStatus = submissionStatus;
    if (submissionStatus === "open" && hackathon.status === "reviewing" && hackathon.lifecycleStage !== "results") {
      hackathon.status = "ongoing";
    }
    await hackathon.save();

    // Synchronize the target/active ReviewRound so global portal status never drifts from Round 1
    try {
      const ReviewRound = require("../models/ReviewRound");
      const { formatDateInTimezone, formatTimeInTimezone } = require("../services/reviewRoundService");
      let activeRound = hackathon.currentReviewRound
        ? await ReviewRound.findById(hackathon.currentReviewRound)
        : await ReviewRound.findOne({ hackathon: hackathon._id, status: { $ne: "completed" } }).sort({ roundNumber: 1 });
      if (activeRound && activeRound.status !== "completed") {
        const now = new Date();
        if (submissionStatus === "open") {
          const tz = activeRound.timezone || hackathon.timezone || "Asia/Kolkata";
          if (!activeRound.startAt || new Date(activeRound.startAt).getTime() > now.getTime()) {
            activeRound.startAt = now;
            activeRound.startDate = formatDateInTimezone(now, tz);
            activeRound.startTime = formatTimeInTimezone(now, tz);
          }
          const durMin = Number(activeRound.durationMinutes) || (Number(activeRound.durationHours) ? Math.round(Number(activeRound.durationHours) * 60) : 2880);
          const endMs = (activeRound.endAt || activeRound.deadline) ? new Date(activeRound.endAt || activeRound.deadline).getTime() : 0;
          if (!endMs || endMs <= now.getTime()) {
            const computedEnd = new Date(now.getTime() + durMin * 60000);
            activeRound.endAt = computedEnd;
            activeRound.deadline = computedEnd;
            activeRound.endDate = formatDateInTimezone(computedEnd, tz);
            activeRound.endTime = formatTimeInTimezone(computedEnd, tz);
          }
          activeRound.status = "active";
          activeRound.activatedAt = activeRound.activatedAt || now;
          activeRound.submissionStatus = "open";
          activeRound.scheduleState = "open";
          activeRound.manualOpenOverride = true;
          activeRound.manualClosedOverride = false;
          activeRound.autoOpenOnSchedule = false;
          await activeRound.save();
          if (!hackathon.currentReviewRound) {
            hackathon.currentReviewRound = activeRound._id;
            await hackathon.save();
          }
        } else {
          activeRound.submissionStatus = "closed";
          activeRound.scheduleState = "closed";
          activeRound.manualClosedOverride = true;
          activeRound.manualOpenOverride = false;
          activeRound.autoOpenOnSchedule = false;
          await activeRound.save();
        }
      }
    } catch (syncErr) {
      console.warn("[hackathonController] Round sync note:", syncErr.message);
    }

    const action = submissionStatus === "open" ? "opened" : "closed";

    res.status(200).json({
      success: true,
      message: `Submission portal ${action} successfully.`,
      submissionStatus: hackathon.submissionStatus,
      hackathon,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get server-authoritative timer data
// @route   GET /api/hackathons/:id/timer
// @access  Public
// =============================================
// Spec Part G: countdowns must be driven by the server
// clock, not the browser's, and must survive refresh —
// this endpoint returns everything the frontend needs
// (serverTime + target timestamps) to render an accurate,
// tamper-proof countdown without polling every second.
const getTimer = async (req, res, next) => {
  try {
    const hackathon = await Hackathon.findById(req.params.id);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    await syncRegistrationStatus(hackathon);
    await lifecycleService.autoSyncLifecycleStage(hackathon);
    const reviewRounds = await ReviewRound.find({ hackathon: hackathon._id })
      .sort({ roundNumber: 1 })
      .lean();

    res.status(200).json({
      success: true,
      timer: lifecycleService.getTimer(hackathon, new Date(), reviewRounds),
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Manually transition the hackathon lifecycle
// @route   POST /api/hackathons/:id/lifecycle/transition
// @access  Private — Organizer only (must be the owner)
// =============================================
const transitionLifecycle = async (req, res, next) => {
  try {
    const { targetStage, reason, allowEarlyStart } = req.body;
    const result = await lifecycleService.transitionLifecycle(
      req.params.id,
      req.user._id,
      targetStage,
      reason,
      { allowEarlyStart: !!allowEarlyStart }
    );
    const updatedHackathon = result.hackathon || result;
    res.status(200).json({
      success: true,
      message: `Moved to "${updatedHackathon.lifecycleStage}".`,
      hackathon: updatedHackathon,
      currentStage: result.currentStage || updatedHackathon.lifecycleStage,
      allowedNextStages: result.allowedNextStages,
      nextStage: result.nextStage,
      isEarlyStart: result.isEarlyStart || false,
      actualStartedAt: result.actualStartedAt || updatedHackathon.actualStartedAt,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Get canonical lifecycle stages & allowed transitions
// @route   GET /api/hackathons/:id/lifecycle/stages
// @access  Private — Organizer only (must be the owner)
// =============================================
const getLifecycleStages = async (req, res, next) => {
  try {
    const data = await lifecycleService.getLifecycleStages(req.params.id, req.user._id);
    res.status(200).json({ success: true, ...data });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Get the lifecycle audit trail
// @route   GET /api/hackathons/:id/lifecycle/history
// @access  Private — Organizer only (must be the owner)
// =============================================
const getLifecycleHistory = async (req, res, next) => {
  try {
    const hackathon = await Hackathon.findById(req.params.id);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized." });
    }
    const events = await lifecycleService.getHistory(req.params.id);
    res.status(200).json({ success: true, count: events.length, events });
  } catch (error) {
    next(error);
  }
};

// Export all controller functions
module.exports = {
  createHackathon,
  getAllHackathons,
  getHackathonById,
  updateHackathon,
  deleteHackathon,
  updateHackathonStatus,
  updateRegistrationStatus,
  updateSubmissionStatus,
  assignJudges,
  getAssignedHackathons,
  getTimer,
  transitionLifecycle,
  getLifecycleStages,
  getLifecycleHistory,
};
