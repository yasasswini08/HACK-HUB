// =============================================
//      HackHub AI — AI Evaluation Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Parse the HTTP request (params, user)
//   2. Call the correct service function
//   3. Return a clean HTTP response
//   4. Forward errors to the global error handler
//
// ALL business logic, guard checks, AI calls,
// prompt assembly, and scoring live in:
//   services/aiEvaluationService.js
//
// Functions:
//   1. generateAIReport     → Evaluate one team
//   2. generateAllAIReports → Evaluate all teams in active round
//   3. regenerateAIReport   → Rerun evaluation (explicit intent)
//   4. getAIReport          → Retrieve an existing report
//   5. getLeaderboard       → Ranked results by totalScore
//
// Access: All routes are Judge-only.
// Authorization is enforced in routes via
// protect → authorize("judge") middleware.
// The service additionally verifies the Judge is
// assigned to the specific hackathon.
// =============================================

const aiEvaluationService = require("../services/aiEvaluationService");


// =============================================
// @desc    Generate AI evaluation for one team
// @route   POST /api/ai-reports/:hackathonId/team/:teamId
// @access  Private — Judge only (must be assigned)
// =============================================
// Triggers the AI evaluation pipeline for a single
// team's submitted submission in the active round.
// Guards (team exists, submission submitted, no
// duplicate report) are enforced in the service.
const generateAIReport = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { roundId, roundNumber, force, regenerate } = { ...req.query, ...req.body };
    const options = {};
    if (roundId) options.roundId = roundId;
    if (roundNumber) options.roundNumber = Number(roundNumber);
    if (force === true || force === "true") options.force = true;
    if (regenerate === true || regenerate === "true") options.regenerate = true;

    const report = await aiEvaluationService.generateAIReport(
      hackathonId,
      teamId,
      req.user,
      options
    );

    res.status(201).json({
      success: true,
      message: "AI evaluation report generated successfully.",
      report,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Batch evaluate all teams in the active round
// @route   POST /api/ai-reports/:hackathonId/generate-all
// @access  Private — Judge only (must be assigned)
// =============================================
// Runs AI evaluation sequentially for every active
// team that does not yet have a completed report.
// Returns a summary (evaluated, skipped, failed)
// rather than all reports — individual reports are
// fetched via GET /:hackathonId/team/:teamId.
const generateAllAIReports = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber } = { ...req.query, ...req.body };
    const options = {};
    if (roundId) options.roundId = roundId;
    if (roundNumber) options.roundNumber = Number(roundNumber);

    const summary = await aiEvaluationService.generateAllAIReports(
      hackathonId,
      req.user,
      options
    );

    res.status(200).json({
      success: true,
      message: "Batch AI evaluation complete.",
      summary,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Regenerate AI evaluation for one team
// @route   POST /api/ai-reports/:hackathonId/team/:teamId/regenerate
// @access  Private — Judge only (must be assigned)
// =============================================
// Intentionally re-evaluates a team, overwriting
// any existing report (including completed ones).
//
// Use when:
//   - The AI prompt template was improved
//   - The AI model was upgraded
//   - The original report is incorrect or incomplete
//
// Unlike generateAIReport, this does NOT block on
// existing completed reports — overwriting is the
// explicit purpose of this endpoint.
const regenerateAIReport = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { roundId, roundNumber, force, regenerate } = { ...req.query, ...req.body };
    const options = {};
    if (roundId) options.roundId = roundId;
    if (roundNumber) options.roundNumber = Number(roundNumber);
    if (force === true || force === "true") options.force = true;
    if (regenerate === true || regenerate === "true") options.regenerate = true;

    const report = await aiEvaluationService.regenerateAIReport(
      hackathonId,
      teamId,
      req.user,
      options
    );

    res.status(200).json({
      success: true,
      message: "AI evaluation report regenerated successfully.",
      report,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve an existing AI report for a team
// @route   GET /api/ai-reports/:hackathonId/team/:teamId
// @access  Private — Judge only (must be assigned)
// =============================================
// Returns the AI report for the given team in
// the current active round, with all relationships
// populated (reviewRound, team, submission).
//
// Returns 200 + { report: null } if no report exists
// (not 404 — absence is a valid state before eval runs).
const getAIReport = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { roundId, roundNumber } = req.query;
    const options = {};
    if (roundId) options.roundId = roundId;
    if (roundNumber) options.roundNumber = Number(roundNumber);

    const report = await aiEvaluationService.getAIReport(
      hackathonId,
      teamId,
      req.user,
      options
    );

    // Report not yet generated — valid pre-evaluation state
    if (!report) {
      return res.status(200).json({
        success: true,
        message: "No AI report has been generated for this team yet.",
        report: null,
      });
    }

    res.status(200).json({
      success: true,
      report,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get leaderboard for the active review round
// @route   GET /api/ai-reports/:hackathonId/leaderboard
// @access  Private — Judge only (must be assigned)
// =============================================
// Returns all completed AI reports for the current
// active round, ranked by totalScore descending.
//
// Only "completed" reports appear in the leaderboard
// — pending and failed reports are excluded.
//
// Response includes rank, team, submission, totalScore,
// recommendation, and per-criterion scores.
const getLeaderboard = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { roundId, roundNumber } = req.query;
    const options = {};
    if (roundId) options.roundId = roundId;
    if (roundNumber) options.roundNumber = Number(roundNumber);

    const leaderboard = await aiEvaluationService.getLeaderboard(
      hackathonId,
      req.user,
      options
    );

    res.status(200).json({
      success: true,
      reviewRound: leaderboard.reviewRound,
      totalRanked: leaderboard.totalRanked,
      rankings: leaderboard.rankings,
    });
  } catch (error) {
    next(error);
  }
};


// Export all five controller functions
module.exports = {
  generateAIReport,
  generateAllAIReports,
  regenerateAIReport,
  getAIReport,
  getLeaderboard,
};
