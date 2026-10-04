// =============================================
//      HackHub AI — Submission Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Parse the HTTP request
//   2. Call the correct service function
//   3. Return a clean HTTP response
//
// ALL business logic, validation gates, and
// database operations live in:
//   services/submissionService.js
//
// Functions:
//   1. saveDraft        → Student saves/updates their project draft
//   2. submitProject    → Student locks in the final submission
//   3. getMySubmission  → Student views their team's submission
// =============================================

const submissionService = require("../services/submissionService");


// =============================================
// @desc    Save or update a project draft
// @route   POST /api/submissions/:hackathonId
// @access  Private — Student only
// =============================================
// Students can call this repeatedly to save progress.
// Each call either creates a draft (first time) or
// updates the existing one (subsequent calls).
// The version number increments on every successful save.
const saveDraft = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    // Pass the request body directly to the service.
    // The service picks out only the fields it recognises
    // and applies partial updates — so the client does
    // not need to send every field on every call.
    const result = await submissionService.createOrUpdateDraft(
      hackathonId,
      req.user._id,
      req.body
    );

    // "created" on first save, "updated" on subsequent saves
    const statusCode = result.action === "created" ? 201 : 200;
    const message =
      result.action === "created"
        ? "Draft created successfully"
        : "Draft updated successfully";

    res.status(statusCode).json({
      success: true,
      message,
      action: result.action,        // "created" or "updated"
      version: result.submission.version,
      status: result.submission.status,
      submission: result.submission,
    });
  } catch (error) {
    // The service attaches .statusCode to every thrown error.
    // If it is missing, default to 500.
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while saving draft",
    });
  }
};


// =============================================
// @desc    Officially submit the project
// @route   PATCH /api/submissions/:hackathonId/submit
// @access  Private — Student only
// =============================================
// Transitions the submission from "draft" to "submitted".
// After this, the submission is immutable.
// The AI engine and Judge will evaluate this content.
const submitProject = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    // No request body needed — the service reads the
    // existing draft and promotes it to "submitted".
    const submission = await submissionService.submitProject(
      hackathonId,
      req.user._id
    );

    res.status(200).json({
      success: true,
      message: "Project submitted successfully. Your submission is now locked.",
      status: submission.status,          // "submitted"
      version: submission.version,        // Final version number
      submittedAt: submission.submittedAt, // Exact timestamp
      submission,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while submitting project",
    });
  }
};


// =============================================
// @desc    Get the student's team submission
// @route   GET /api/submissions/:hackathonId/my
// @access  Private — Student only
// =============================================
// Returns the submission for the student's team.
// If the team has not yet created a draft, returns
// a friendly message with submission: null instead
// of a confusing 404.
const getMySubmission = async (req, res) => {
  try {
    const { hackathonId } = req.params;

    const submission = await submissionService.getSubmission(
      hackathonId,
      req.user._id
    );

    // No submission yet — return a helpful message
    // rather than a 404, because "not found" here
    // is expected and normal (team hasn't started yet).
    if (!submission) {
      return res.status(200).json({
        success: true,
        message: "Your team has not created a submission yet.",
        submission: null,
      });
    }

    res.status(200).json({
      success: true,
      submission,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Server error while fetching submission",
    });
  }
};


// =============================================
// @desc    Get a team's submission
// @route   GET /api/submissions/:hackathonId/team/:teamId
// @access  Private — Organizer, Judge, or Team members
// =============================================
const getTeamSubmission = async (req, res) => {
  try {
    const { hackathonId, teamId } = req.params;
    const Submission = require("../models/Submission");
    const submission = await Submission.findOne({
      hackathon: hackathonId,
      team: teamId,
    }).populate("submittedBy", "name email");

    res.status(200).json({
      success: true,
      submission: submission || null,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to fetch team submission",
    });
  }
};

// =============================================
// @desc    Get all submissions for a hackathon
// @route   GET /api/submissions/:hackathonId
// @access  Private — Organizer, Judge, Admin
// =============================================
const getHackathonSubmissions = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const Submission = require("../models/Submission");
    const submissions = await Submission.find({
      hackathon: hackathonId,
    })
      .populate("team", "teamName teamNumber status")
      .populate("submittedBy", "name email");

    res.status(200).json({
      success: true,
      count: submissions.length,
      submissions,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to fetch submissions",
    });
  }
};

// =============================================
// @desc    Get version history of a team's submission
// @route   GET /api/submissions/:hackathonId/history/:teamId
// @access  Private — Student (own team), Organizer, Judge
// =============================================
const getSubmissionHistory = async (req, res) => {
  try {
    const { hackathonId, teamId } = req.params;
    const history = await submissionService.getSubmissionHistory(hackathonId, teamId);
    res.status(200).json({
      success: true,
      count: history.length,
      history,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to fetch submission history",
    });
  }
};

// Export all controller functions
module.exports = {
  saveDraft,
  submitProject,
  getMySubmission,
  getTeamSubmission,
  getHackathonSubmissions,
  getSubmissionHistory,
};

