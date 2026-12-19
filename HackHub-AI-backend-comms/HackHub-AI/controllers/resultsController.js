// =============================================
//      HackHub AI — Results Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Parse the HTTP request (params, user)
//   2. Call the correct service function
//   3. Return a clean HTTP response
//   4. Forward errors to the global error handler
//
// ALL business logic, ranking, versioning, statistics
// computation, and transactions live in:
//   services/resultsService.js
//
// Functions:
//   1. publishResults    → Run full publish pipeline
//   2. getLatestResults  → Retrieve current published results
//   3. getResultHistory  → All versions of results for a round
//   4. getTeamResult     → One team's entry from the leaderboard
//
// Access:
//   publishResults    → Organizer only
//   getLatestResults  → Organizer + Judge
//   getResultHistory  → Organizer only
//   getTeamResult     → Student (own team) + Judge + Organizer
//
// Authorization by role is enforced in routes via
// protect → authorize(role) middleware.
// Ownership (e.g., organizer owns hackathon) is
// enforced inside the service.
// =============================================

const resultsService = require("../services/resultsService");


// =============================================
// @desc    Publish results for the current review round
// @route   POST /api/results/:hackathonId/publish
// @access  Private — Organizer only (must own hackathon)
// =============================================
// Triggers the full publish pipeline:
//   1. Verify organizer owns hackathon
//   2. Verify a review round exists
//   3. Verify ALL team judgments are finalized
//   4. Compute leaderboard + statistics
//   5. Archive the previous version (if any)
//   6. Save a new published RoundResult
//
// Returns 201 with the newly published RoundResult.
// Returns 400 if any team still has a draft judgment.
// Returns 403 if the caller is not the organizer.
const publishResults = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const result = await resultsService.publishResults(
      hackathonId,
      req.user._id
    );

    res.status(201).json({
      success: true,
      message: `Results published successfully (version ${result.version}).`,
      result,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve the latest published results
// @route   GET /api/results/:hackathonId
// @access  Private — Organizer + Judge
// =============================================
// Returns the isLatest: true, status: "published"
// RoundResult for the current or most recent round.
//
// Returns 200 + { result: null } with a message if
// no results have been published yet — not a 404,
// because no results is a valid pre-publish state.
//
// Students should use getTeamResult instead —
// this endpoint returns the full leaderboard.
const getLatestResults = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const roundId = req.query.roundId || null;

    const result = await resultsService.getLatestResults(
      hackathonId,
      req.user._id,
      roundId
    );

    if (!result) {
      return res.status(200).json({
        success: true,
        message: "No results have been published for this hackathon yet.",
        result: null,
      });
    }

    res.status(200).json({
      success: true,
      result,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve all result versions for a round
// @route   GET /api/results/:hackathonId/history
// @access  Private — Organizer only
// =============================================
// Returns the full version history (published + archived)
// for the current or most recent review round.
//
// Useful when an organizer needs to audit the
// results timeline:
//   "Version 1 published at 09:00, Version 2 at 14:30"
//
// Only lightweight metadata is returned per version
// (no full leaderboard) — the full content is
// available via getLatestResults.
//
// Response includes:
//   {
//     reviewRound,
//     totalVersions,
//     history: [{ version, isLatest, status, statistics,
//                 publishedBy, publishedAt, createdAt }]
//   }
const getResultHistory = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const history = await resultsService.getResultHistory(
      hackathonId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      reviewRound: history.reviewRound,
      totalVersions: history.totalVersions,
      history: history.history,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve one team's result entry
// @route   GET /api/results/:hackathonId/team/:teamId
// @access  Private — Student (own team) + Judge + Organizer
// =============================================
// Returns a single team's leaderboard entry from
// the latest published results.
//
// Student-safe: only exposes public fields.
//   rank, displayRank, decision, totalScore, notes,
//   overridden, totalTeams, publishedAt, roundTitle
//
// Does NOT expose:
//   internalComments (private — excluded from leaderboard schema)
//
// Frontend example usage:
//   "Your team is Rank 3 of 12 — Advanced 🎉"
//   "Pending Review — of 12 teams"
//
// Returns 200 + { entry: null } if:
//   - No results published yet
//   - Team has no entry in the leaderboard
const getTeamResult = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;

    const entry = await resultsService.getTeamResult(
      hackathonId,
      teamId,
      req.user
    );

    if (!entry) {
      return res.status(200).json({
        success: true,
        message: "No results have been published for this team yet.",
        entry: null,
      });
    }

    res.status(200).json({
      success: true,
      entry,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve the authenticated student's own result
// @route   GET /api/results/my/:hackathonId
// @access  Private — Student only
// =============================================
// Safer student-facing alternative to GET /team/:teamId.
// The server resolves: req.user → Registration → Team → result.
// The frontend never needs to supply or know any teamId.
//
// This prevents students from viewing other teams' results
// by guessing or manipulating a teamId in the URL.
//
// Returns 200 + { entry: null } if:
//   - No results published yet
//   - Student is not yet on a team
//
// Returns 403 if the student is not an approved participant.
const getMyResult = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const entry = await resultsService.getMyResult(
      hackathonId,
      req.user._id
    );

    if (!entry) {
      return res.status(200).json({
        success: true,
        message: "No results have been published for your team yet.",
        entry: null,
      });
    }

    res.status(200).json({
      success: true,
      entry,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve full results overview for a round
// @route   GET /api/results/:hackathonId/round/:roundId
// @access  Private — Organizer + Judge
// =============================================
const getRoundOverview = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const data = await resultsService.getRoundResultsOverview(
      hackathonId,
      roundId,
      req.user._id
    );
    res.status(200).json({
      success: true,
      ...data,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Set organizer qualification or disqualification decision
// @route   POST /api/results/:hackathonId/round/:roundId/decision
// @access  Private — Organizer only
// =============================================
const setTeamDecision = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const { teamId, decision, reason, disqualificationDetails } = req.body;
    const result = await resultsService.setTeamRoundDecision(
      hackathonId,
      roundId,
      req.user,
      { teamId, decision, reason, disqualificationDetails }
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Publish results for a specific round
// @route   POST /api/results/:hackathonId/round/:roundId/publish
// @access  Private — Organizer only
// =============================================
const publishRoundResults = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const result = await resultsService.publishRoundResults(
      hackathonId,
      roundId,
      req.user._id
    );
    res.status(201).json({
      success: true,
      message: `Results published successfully for Round ${result.reviewRound?.roundNumber || ""} (version ${result.version}).`,
      result,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Retrieve student round-by-round results history
// @route   GET /api/results/my/:hackathonId/rounds
// @access  Private — Student only
// =============================================
const getStudentRoundResults = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const data = await resultsService.getStudentRoundResults(
      hackathonId,
      req.user._id
    );
    res.status(200).json({
      success: true,
      ...data,
    });
  } catch (error) {
    next(error);
  }
};


// Export all controller functions
module.exports = {
  publishResults,
  getLatestResults,
  getResultHistory,
  getTeamResult,
  getMyResult,
  getRoundOverview,
  setTeamDecision,
  publishRoundResults,
  getStudentRoundResults,
};
