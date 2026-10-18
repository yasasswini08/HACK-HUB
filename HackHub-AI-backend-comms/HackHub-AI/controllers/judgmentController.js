// =============================================
//      HackHub AI — Judgment Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Parse the HTTP request (params, body, user)
//   2. Call the correct service function
//   3. Return a clean HTTP response
//   4. Forward errors to the global error handler
//
// ALL business logic, guard checks, draft/finalized
// lifecycle rules, override calculations, and
// transactions live in:
//   services/judgmentService.js
//
// Functions:
//   1. createDraftJudgment    → Create a new draft judgment
//   2. updateDraftJudgment    → Edit a draft before finalizing
//   3. finalizeJudgment       → Lock the judgment permanently
//   4. getJudgment            → Retrieve one team's judgment
//   5. getJudgmentsForRound   → All judgments for active round
//
// Access: All routes are Judge-only.
// Authorization is enforced in routes via
// protect → authorize("judge") middleware.
// The service additionally verifies the Judge is
// assigned to the specific hackathon.
// =============================================

const judgmentService = require("../services/judgmentService");


// =============================================
// @desc    Create a draft judgment for one team
// @route   POST /api/judgments/:hackathonId
// @access  Private — Judge only (must be assigned)
// =============================================
// The Judge provides:
//   teamId            → which team to judge (required)
//   decision          → "advance" | "hold" | "eliminate" (required)
//   notes             → public evaluation comments (optional)
//   internalComments  → private staff-only notes (optional)
//   decisionConfidence→ "high" | "medium" | "low" (optional, default "high")
//   overrideReason    → required at finalization if overriding AI
//
// The service snapshots aiRecommendationAtDecision
// from the current AIReport (if any) at creation time.
// overridden is NOT set until finalization.
const createDraftJudgment = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const judgment = await judgmentService.createDraftJudgment(
      hackathonId,
      req.body,
      req.user._id
    );

    res.status(201).json({
      success: true,
      message: "Draft judgment created successfully.",
      judgment,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Update a draft judgment
// @route   PUT /api/judgments/:hackathonId/:judgmentId
// @access  Private — Judge only (must be assigned)
// =============================================
// Allowed updates (via service whitelist):
//   decision, notes, internalComments,
//   decisionConfidence, overrideReason
//
// Protected fields (ignored by service):
//   team, reviewRound, hackathon, submission,
//   aiReport, aiRecommendationAtDecision,
//   status, decidedBy, finalizedAt, overridden
//
// Returns 403 if the judgment is already finalized.
const updateDraftJudgment = async (req, res, next) => {
  try {
    const { hackathonId, judgmentId } = req.params;

    const judgment = await judgmentService.updateDraftJudgment(
      hackathonId,
      judgmentId,
      req.body,
      req.user._id
    );

    res.status(200).json({
      success: true,
      message: "Draft judgment updated successfully.",
      judgment,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Finalize (lock) a draft judgment
// @route   PATCH /api/judgments/:hackathonId/:judgmentId/finalize
// @access  Private — Judge only (must be assigned)
// =============================================
// Permanently locks the judgment. After this:
//   - Judgment is immutable via normal API
//   - overridden is derived and stored
//   - decidedBy and finalizedAt are recorded
//   - Results module reads only finalized judgments
//
// Returns 403 if already finalized.
// Returns 400 if decision is missing or
// overrideReason is required but absent.
const finalizeJudgment = async (req, res, next) => {
  try {
    const { hackathonId, judgmentId } = req.params;

    const judgment = await judgmentService.finalizeJudgment(
      hackathonId,
      judgmentId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      message: "Judgment finalized and locked.",
      judgment,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve one team's judgment for the active round
// @route   GET /api/judgments/:hackathonId/team/:teamId
// @access  Private — Judge only (must be assigned)
// =============================================
// Returns the judgment for the given team in the
// currently active review round, with all
// relationships populated (team, submission, aiReport,
// decidedBy).
//
// Returns 200 + { judgment: null } with a friendly
// message if no judgment exists yet.
const getJudgment = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { roundId, roundNumber } = req.query;

    const judgment = await judgmentService.getJudgment(
      hackathonId,
      teamId,
      req.user._id,
      { roundId, roundNumber: roundNumber ? parseInt(roundNumber, 10) : undefined }
    );

    if (!judgment) {
      return res.status(200).json({
        success: true,
        message: "No judgment has been created for this team yet.",
        judgment: null,
      });
    }

    res.status(200).json({
      success: true,
      judgment,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get all judgments for the specified/active review round
// @route   GET /api/judgments/:hackathonId
// @access  Private — Judge only (must be assigned)
// =============================================
const getJudgmentsForRound = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber } = req.query;

    const result = await judgmentService.getJudgmentsForRound(
      hackathonId,
      req.user._id,
      { roundId, roundNumber: roundNumber ? parseInt(roundNumber, 10) : undefined }
    );

    res.status(200).json({
      success: true,
      reviewRound: result.reviewRound,
      roundNumber: result.roundNumber,
      roundTitle: result.roundTitle,
      summary: result.summary,
      judgments: result.judgments,
    });
  } catch (error) {
    next(error);
  }
};


// Export all five controller functions
module.exports = {
  createDraftJudgment,
  updateDraftJudgment,
  finalizeJudgment,
  getJudgment,
  getJudgmentsForRound,
};
