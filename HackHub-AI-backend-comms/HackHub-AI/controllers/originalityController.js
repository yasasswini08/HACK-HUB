// =============================================
//      HackHub AI — Originality Controller
// =============================================
const originalityService = require("../services/originalityService");

// POST /api/originality/:hackathonId/screen/:teamId
const screenSubmission = async (req, res) => {
  try {
    const report = await originalityService.screenSubmission(
      req.params.hackathonId,
      req.params.teamId,
      req.user
    );
    res.json({
      success: true,
      message: "Originality screening completed",
      report,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Screening failed",
    });
  }
};

// POST /api/originality/:hackathonId/screen-all
const screenAllSubmissions = async (req, res) => {
  try {
    const results = await originalityService.screenAllSubmissions(
      req.params.hackathonId,
      req.user
    );
    res.json({
      success: true,
      message: `Screened ${results.screened} submissions`,
      results,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Batch screening failed",
    });
  }
};

// GET /api/originality/:hackathonId/:teamId
const getReport = async (req, res) => {
  try {
    const report = await originalityService.getOriginalityReport(
      req.params.hackathonId,
      req.params.teamId,
      req.user
    );
    if (!report) {
      return res.status(404).json({
        success: false,
        message: "No originality report found for this team. Run screening first.",
      });
    }
    res.json({ success: true, report });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message,
    });
  }
};

// GET /api/originality/:hackathonId
const getAllReports = async (req, res) => {
  try {
    const reports = await originalityService.getAllOriginalityReports(
      req.params.hackathonId,
      req.user
    );
    res.json({
      success: true,
      count: reports.length,
      reports,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message,
    });
  }
};

// PATCH /api/originality/:hackathonId/:teamId/decision
const updateDecision = async (req, res) => {
  try {
    const { decision, notes } = req.body;
    const report = await originalityService.updateOrganizerDecision(
      req.params.hackathonId,
      req.params.teamId,
      decision,
      notes,
      req.user
    );
    res.json({
      success: true,
      message: "Decision updated",
      report,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to update decision",
    });
  }
};

// POST /api/originality/:hackathonId/precheck
const runPreCheck = async (req, res) => {
  try {
    const preCheck = await originalityService.runStudentPreCheck(
      req.params.hackathonId,
      req.user.id,
      req.body
    );
    res.json({
      success: true,
      message: "Originality pre-check completed successfully",
      preCheck,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Pre-check failed",
    });
  }
};

// GET /api/originality/:hackathonId/my-team
const getMyTeamReport = async (req, res) => {
  try {
    const Team = require("../models/Team");
    const team = await Team.findOne({
      hackathon: req.params.hackathonId,
      members: req.user.id,
    });
    if (!team) {
      return res.status(404).json({
        success: false,
        message: "You are not in a team for this hackathon.",
      });
    }

    const report = await originalityService.getOriginalityReport(
      req.params.hackathonId,
      team._id
    );
    res.json({ success: true, report });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message,
    });
  }
};

// GET /api/originality/:hackathonId/precheck/history
const getPreCheckHistory = async (req, res) => {
  try {
    const history = await originalityService.getStudentPreCheckHistory(
      req.params.hackathonId,
      req.user.id
    );
    res.json({
      success: true,
      count: history.length,
      history,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to fetch pre-check history",
    });
  }
};

module.exports = {
  screenSubmission,
  screenAllSubmissions,
  getReport,
  getAllReports,
  updateDecision,
  runPreCheck,
  getPreCheckHistory,
  getMyTeamReport,
};


