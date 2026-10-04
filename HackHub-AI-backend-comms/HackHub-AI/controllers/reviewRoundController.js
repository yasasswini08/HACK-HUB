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

    // When opening, the round must be active
    if (status === "open" && round.status !== "active") {
      return res.status(400).json({
        success: false,
        message: `Cannot open submissions for a round with status "${round.status}". Activate the round first.`,
      });
    }

    // Update round submission status
    round.submissionStatus = status;
    await round.save();

    // Sync global hackathon submission status for backward compat
    hackathon.submissionStatus = status;
    if (status === "open") {
      hackathon.currentReviewRound = round._id;
    }
    await hackathon.save();

    res.status(200).json({
      success: true,
      message: `Submissions for "${round.title}" are now ${status}.`,
      roundSubmissionStatus: round.submissionStatus,
      hackathonSubmissionStatus: hackathon.submissionStatus,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while updating round submission status",
    });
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
};
