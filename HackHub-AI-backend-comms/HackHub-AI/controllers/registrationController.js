// =============================================
//      HackHub AI — Registration Controller
// =============================================
// This file handles all business logic for
// student registrations in hackathons.
//
// Functions:
//   1. registerForHackathon    → Student registers for a hackathon
//   2. withdrawRegistration    → Student withdraws their registration
//   3. getMyRegistrations      → Student views their own registrations
//   4. getHackathonRegistrations → Organizer views all registrations for a hackathon
//
// Access Rules (enforced here AND in routes):
//   registerForHackathon     → Student only
//   withdrawRegistration     → Student only (must be the one who registered)
//   getMyRegistrations       → Student only
//   getHackathonRegistrations → Organizer only (must own the hackathon)
// =============================================

const Registration = require("../models/Registration");
const Hackathon = require("../models/Hackathon");
const { assertRegistrationOpen, syncRegistrationStatus } = require("../utils/registrationTiming");
const { autoSyncLifecycleStage } = require("../services/lifecycleService");


// =============================================
// @desc    Register a student for a hackathon
// @route   POST /api/registrations/:hackathonId
// @access  Private — Student only
// =============================================
const registerForHackathon = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // GUARD 1: Role check
    // ------------------------------------------
    // Even though the route uses authorize("student"),
    // we double-check here as a safety net.
    // This is defensive programming — the controller
    // should never assume the route middleware is
    // the only protection.
    if (req.user.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Only students can register for hackathons",
      });
    }

    // ------------------------------------------
    // GUARD 2: Hackathon must exist
    // ------------------------------------------
    const hackathon = await Hackathon.findById(hackathonId);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // GUARD 3+4: Registration must be open, per the
    // server-computed schedule (registrationStartAt /
    // registrationDeadline / registrationOverride /
    // capacity) — never a cached field or the client's
    // clock (spec Part D). Shared with the wizard flow
    // via utils/registrationTiming.js so there's exactly
    // one place this logic lives.
    // ------------------------------------------
    await syncRegistrationStatus(hackathon);
    await autoSyncLifecycleStage(hackathon);
    try {
      assertRegistrationOpen(hackathon);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }

    // Paid hackathons MUST go through the registration wizard + verified payment flow
    if (Number(hackathon.registrationFee || 0) > 0) {
      return res.status(400).json({
        success: false,
        message: "This hackathon requires registration fee payment. Complete the registration wizard checkout to register.",
      });
    }

    // ------------------------------------------
    // GUARD 5: Registration count must not have
    // already reached max (belt-and-suspenders check)
    // ------------------------------------------
    // registrationStatus "open" should guarantee this,
    // but we check again at the exact moment of registration
    // to handle rare race conditions (two students registering
    // at the exact same millisecond when only 1 seat remains).
    if (hackathon.registrationCount >= hackathon.maxRegistrations) {
      return res.status(400).json({
        success: false,
        message: "This hackathon has reached its maximum registration capacity",
      });
    }

    // ------------------------------------------
    // GUARD 6: Prevent duplicate registrations
    // ------------------------------------------
    // We check if a registration already exists
    // for this (student, hackathon) combination.
    // The compound unique index in the schema would
    // also catch this, but checking here first gives
    // a cleaner, more readable error message instead
    // of a raw MongoDB duplicate key error.
    const existingRegistration = await Registration.findOne({
      student: req.user._id,
      hackathon: hackathonId,
    });

    if (existingRegistration) {
      // Handle both active and withdrawn cases
      if (existingRegistration.status === "registered") {
        return res.status(400).json({
          success: false,
          message: "You are already registered for this hackathon",
        });
      }

      if (existingRegistration.status === "withdrawn") {
        return res.status(400).json({
          success: false,
          message:
            "You previously withdrew from this hackathon. Re-registration is not allowed.",
        });
      }
    }

    // ------------------------------------------
    // ALL GUARDS PASSED — Create the registration
    // ------------------------------------------

    // Step 1: Create the registration document
    const registration = await Registration.create({
      student: req.user._id,
      hackathon: hackathonId,
      // NOTE: Registration.status now defaults to "draft"
      // to support the multi-step registration wizard
      // (Phase 2). This legacy one-step endpoint still
      // creates an immediately-confirmed registration by
      // setting status explicitly, preserving current
      // behavior until it is replaced by the wizard flow.
      status: "registered",
      currentStep: "done",
      // registeredAt defaults to Date.now (set in schema)
    });

    // Step 2: Increment registrationCount atomically
    // ------------------------------------------
    // We use $inc (increment) operator directly in
    // the MongoDB update query instead of:
    //   hackathon.registrationCount++;
    //   await hackathon.save();
    //
    // Why? Because $inc is an ATOMIC operation.
    // If two students register at the same moment,
    // $inc guarantees both increments are applied
    // correctly without either being lost.
    // The non-atomic approach can cause a "lost update"
    // bug where registrationCount only goes up by 1
    // instead of 2.
    const updatedHackathon = await Hackathon.findByIdAndUpdate(
      hackathonId,
      { $inc: { registrationCount: 1 } },
      { new: true } // Return the updated document
    );

    // Step 3: Auto-set registrationStatus to "full"
    // if the new count has reached the maximum
    if (updatedHackathon.registrationCount >= updatedHackathon.maxRegistrations) {
      await Hackathon.findByIdAndUpdate(hackathonId, {
        registrationStatus: "full",
      });
    }

    // Step 4: Return success response
    res.status(201).json({
      success: true,
      message: "Successfully registered for the hackathon",
      registration,
      seatsRemaining:
        updatedHackathon.maxRegistrations - updatedHackathon.registrationCount,
    });
  } catch (error) {
    // Handle MongoDB duplicate key error (code 11000)
    // as a fallback in case the findOne check above was
    // bypassed by a concurrent request
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "You are already registered for this hackathon",
      });
    }

    next(error);
  }
};


// =============================================
// @desc    Withdraw a student's registration
// @route   DELETE /api/registrations/:hackathonId
// @access  Private — Student only (must be the registrant)
// =============================================
const withdrawRegistration = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // Step 1: Find the student's registration
    // for this hackathon
    // ------------------------------------------
    const registration = await Registration.findOne({
      student: req.user._id,
      hackathon: hackathonId,
    });

    if (!registration) {
      return res.status(404).json({
        success: false,
        message: "You are not registered for this hackathon",
      });
    }

    // ------------------------------------------
    // Step 2: Can only withdraw an active registration
    // ------------------------------------------
    if (registration.status === "withdrawn") {
      return res.status(400).json({
        success: false,
        message: "You have already withdrawn from this hackathon",
      });
    }

    // ------------------------------------------
    // Step 3: Block withdrawal after teams are formed
    // ------------------------------------------
    // Fetch the hackathon to check teamsFormed
    // (we need it for the deadline check too).
    const hackathon = await Hackathon.findById(hackathonId);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // Once the AI has formed teams, this student is
    // an active member of a Team document.
    // Allowing withdrawal would leave a ghost member
    // in Team.members with no matching Registration —
    // corrupting team composition for:
    //   - Submission module (team-based submissions)
    //   - AI evaluation (wrong team member count)
    //   - Judge decisions (inconsistent team records)
    //
    // Withdrawal is permanently blocked after this point.
    if (hackathon.teamsFormed) {
      return res.status(400).json({
        success: false,
        message:
          "Cannot withdraw after teams have been formed. Your team depends on your participation.",
      });
    }

    // ------------------------------------------
    // Step 4: Withdrawal only before deadline
    // ------------------------------------------
    const now = new Date();

    if (now > hackathon.registrationDeadline) {
      return res.status(400).json({
        success: false,
        message: "Registration deadline has passed. Withdrawal is no longer allowed.",
      });
    }

    // ------------------------------------------
    // Step 5: Mark registration as withdrawn
    // ------------------------------------------
    // We update the status and record the withdrawal time.
    // The document is kept for audit trail purposes —
    // we never hard-delete registrations.
    registration.status = "withdrawn";
    registration.withdrawnAt = new Date();
    await registration.save();

    // ------------------------------------------
    // Step 6: Decrement registrationCount atomically
    // ------------------------------------------
    // Same atomic reasoning as in registerForHackathon.
    // $inc: { registrationCount: -1 } decrements by 1.
    const updatedHackathon = await Hackathon.findByIdAndUpdate(
      hackathonId,
      { $inc: { registrationCount: -1 } },
      { new: true }
    );

    // ------------------------------------------
    // Step 7: If the hackathon was "full" and a
    // seat has just opened up, revert to "open"
    // ------------------------------------------
    // BOTH conditions must be true to reopen:
    //   1. registrationStatus was "full"
    //   2. Current time is BEFORE registrationDeadline
    //
    // Why check the deadline again here?
    // Even though we already blocked withdrawals
    // after the deadline (Step 4), the deadline
    // check here is intentionally explicit and
    // independent. This makes the reopen logic
    // self-contained and safe to read in isolation —
    // a future developer can understand it without
    // tracing back to Step 4.
    //
    // If a student withdraws after the deadline
    // (which Step 4 prevents, but this covers the
    // logic clearly regardless), the hackathon
    // should NOT reopen registrations because no
    // new students can register anyway.
    if (
      hackathon.registrationStatus === "full" &&
      new Date() < hackathon.registrationDeadline
    ) {
      await Hackathon.findByIdAndUpdate(hackathonId, {
        registrationStatus: "open",
      });
    }

    res.status(200).json({
      success: true,
      message: "Successfully withdrawn from the hackathon",
      registration,
      seatsAvailable:
        updatedHackathon.maxRegistrations - updatedHackathon.registrationCount,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get the logged-in student's registrations
// @route   GET /api/registrations/my
// @access  Private — Student only
// =============================================
const getMyRegistrations = async (req, res, next) => {
  try {
    // Find all registrations for this student
    // across ALL hackathons (including withdrawn ones)
    // .populate("hackathon") replaces the hackathon ObjectId
    // with the actual hackathon document fields we select.
    const registrations = await Registration.find({
      student: req.user._id,
    })
      .populate(
        "hackathon",
        "title problemStatement status registrationStatus registrationDeadline submissionDeadline lifecycleStage"
      )
      .populate("team", "teamName teamNumber status")
      .sort({ registeredAt: -1 }); // Most recent first

    res.status(200).json({
      success: true,
      count: registrations.length,
      registrations,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get all registrations for a hackathon
// @route   GET /api/registrations/:hackathonId
// @access  Private — Organizer only (must own the hackathon)
// =============================================
const getHackathonRegistrations = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // Step 1: Verify the hackathon exists
    // ------------------------------------------
    const hackathon = await Hackathon.findById(hackathonId);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // Step 2: Ownership check
    // ------------------------------------------
    // Only the Organizer who owns this hackathon
    // can view its registrations. Other organizers
    // cannot view each other's data.
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. You can only view registrations for hackathons you own.",
      });
    }

    // ------------------------------------------
    // Step 3: Fetch all registrations
    // ------------------------------------------
    // We also support optional filtering by status
    // via query param: GET /api/registrations/:id?status=registered
    const filter = { hackathon: hackathonId };

    // If the Organizer wants only active or withdrawn
    // registrations, they can filter via ?status=registered
    // or ?status=withdrawn
    if (
      req.query.status &&
      ["registered", "withdrawn"].includes(req.query.status)
    ) {
      filter.status = req.query.status;
    }

    const registrations = await Registration.find(filter)
      .populate("student", "name email skills interests preferredDomain experienceLevel")
      .sort({ registeredAt: 1 }); // Oldest first (registration order)

    res.status(200).json({
      success: true,
      hackathon: {
        title: hackathon.title,
        registrationCount: hackathon.registrationCount,
        maxRegistrations: hackathon.maxRegistrations,
        registrationStatus: hackathon.registrationStatus,
        seatsRemaining: hackathon.maxRegistrations - hackathon.registrationCount,
      },
      count: registrations.length,
      registrations,
    });
  } catch (error) {
    next(error);
  }
};


// Export all four controller functions
module.exports = {
  registerForHackathon,
  withdrawRegistration,
  getMyRegistrations,
  getHackathonRegistrations,
};
