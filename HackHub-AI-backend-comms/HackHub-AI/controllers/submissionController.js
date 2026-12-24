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
const authService = require("../services/submissionAuthorizationService");
const { sanitizeInternalFileMeta } = require("../utils/submissionFileStorage");
const Team = require("../models/Team");
const Hackathon = require("../models/Hackathon");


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
      submission: submissionService.sanitizeSubmissionForClient(result.submission),
    });
  } catch (error) {
    // The service attaches .statusCode to every thrown error.
    // If it is missing, default to 500.
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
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

    const submission = await submissionService.submitProject(
      hackathonId,
      req.user._id,
      req.body
    );

    res.status(200).json({
      success: true,
      message: "Project submitted successfully. Your submission is now locked.",
      status: submission.status,          // "submitted"
      version: submission.version,        // Final version number
      referenceId: submission.referenceId || "",
      submittedAt: submission.submittedAt, // Exact timestamp
      submission: submissionService.sanitizeSubmissionForClient(submission),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
      ...(error.reason ? { reason: error.reason } : {}),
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
      submission: submissionService.sanitizeSubmissionForClient(submission),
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
const uploadPresentation = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { roundNumber, roundId, title } = req.body || {};
    const result = await submissionService.uploadPresentationFile(
      hackathonId,
      req.user._id,
      req.uploadedFile,
      { roundNumber, roundId, title }
    );
    res.status(200).json({
      success: true,
      message: "Idea presentation uploaded and validated successfully.",
      presentationFile: sanitizeInternalFileMeta(result.presentationFile),
      submission: submissionService.sanitizeSubmissionForClient(result.submission),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to upload presentation file",
    });
  }
};

const removePresentation = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { roundNumber, roundId } = req.query || {};
    const submission = await submissionService.removePresentationFile(
      hackathonId,
      req.user._id,
      { roundNumber, roundId }
    );
    res.status(200).json({
      success: true,
      message: "Presentation file removed successfully.",
      submission: submissionService.sanitizeSubmissionForClient(submission),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to remove presentation file",
    });
  }
};

const uploadSupportingDoc = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { roundNumber, roundId, category, title } = req.body || {};
    const result = await submissionService.uploadSupportingDocument(
      hackathonId,
      req.user._id,
      req.uploadedFile,
      { roundNumber, roundId, category, title }
    );
    res.status(200).json({
      success: true,
      message: "Supporting document uploaded successfully.",
      document: sanitizeInternalFileMeta(result.document),
      submission: submissionService.sanitizeSubmissionForClient(result.submission),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to upload supporting document",
    });
  }
};

const removeSupportingDoc = async (req, res) => {
  try {
    const { hackathonId, fileId } = req.params;
    const { roundNumber, roundId } = req.query || {};
    const submission = await submissionService.removeSupportingDocument(
      hackathonId,
      req.user._id,
      fileId,
      { roundNumber, roundId }
    );
    res.status(200).json({
      success: true,
      message: "Supporting document removed successfully.",
      submission: submissionService.sanitizeSubmissionForClient(submission),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to remove supporting document",
    });
  }
};

const pipeFileStream = (res, stream, fallbackMessage = "Failed to stream file content.") =>
  new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    res.on("close", () => {
      if (!res.writableEnded && typeof stream.destroy === "function") {
        stream.destroy();
      }
      done();
    });
    res.on("finish", done);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: fallbackMessage });
      } else if (!res.writableEnded) {
        res.destroy();
      }
      done();
    });
    res.status(200);
    stream.pipe(res);
  });

const downloadSubmissionFile = async (req, res) => {
  try {
    const { hackathonId, fileId } = req.params;
    const mode = req.query.mode === "preview" ? "inline" : "attachment";
    const fileData = await submissionService.getAuthorizedSubmissionFileStream(
      hackathonId,
      fileId,
      req.user
    );

    const safeFilename = encodeURIComponent(fileData.originalName || "submission-file");
    res.setHeader("Content-Type", fileData.mimeType || "application/octet-stream");
    if (fileData.sizeBytes && fileData.sizeBytes > 0) {
      res.setHeader("Content-Length", String(fileData.sizeBytes));
    }
    res.setHeader("Content-Disposition", `${mode}; filename*=UTF-8''${safeFilename}`);
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    if (fileData.sha256) {
      res.setHeader("ETag", `"${fileData.sha256}"`);
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    await pipeFileStream(res, fileData.stream, "Failed to stream submission file.");
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to retrieve submission file",
    });
  }
};

const getSubmissionFilePreview = async (req, res) => {
  try {
    const { hackathonId, fileId } = req.params;
    const preview = await submissionService.getSubmissionFilePreviewManifest(
      hackathonId,
      fileId,
      req.user
    );
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.status(200).json({
      success: true,
      preview,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to load presentation preview",
    });
  }
};

const getSubmissionFilePreviewSlide = async (req, res) => {
  try {
    const { hackathonId, fileId, slideNumber } = req.params;
    const asset = await submissionService.getSubmissionFilePreviewSlideStream(
      hackathonId,
      fileId,
      slideNumber,
      req.user
    );
    res.setHeader("Content-Type", asset.mimeType);
    if (asset.sizeBytes && asset.sizeBytes > 0) {
      res.setHeader("Content-Length", String(asset.sizeBytes));
    }
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    if (asset.sha256) {
      res.setHeader("ETag", `"${asset.sha256}-${slideNumber}"`);
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (String(asset.mimeType || "").startsWith("image/svg+xml")) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:;"
      );
    } else {
      res.setHeader("Content-Security-Policy", "sandbox");
    }
    await pipeFileStream(res, asset.stream, "Failed to stream presentation preview slide.");
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to load presentation preview slide",
    });
  }
};

const getAccessRoster = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const roundNumber = Number(req.query.roundNumber || 1);
    const data = await authService.getTeamAccessRoster(
      hackathonId,
      req.user._id,
      roundNumber
    );
    res.status(200).json({ success: true, ...data });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to load team submission access roster",
    });
  }
};

const grantAccess = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { memberId, roundNumber = 1, permissionScope } = req.body || {};
    const delegation = await authService.grantDelegatedAccess({
      hackathonId,
      memberId,
      actorId: req.user._id,
      roundNumber,
      permissionScope,
    });
    res.status(200).json({
      success: true,
      message: "Delegated submission access granted.",
      delegation,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
      message: error.message || "Failed to grant submission access",
    });
  }
};

const revokeAccess = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { memberId, roundNumber = 1, reason = "" } = req.body || {};
    const delegation = await authService.revokeDelegatedAccess({
      hackathonId,
      memberId,
      actorId: req.user._id,
      roundNumber,
      reason,
    });
    res.status(200).json({
      success: true,
      message: "Delegated submission access revoked.",
      delegation,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to revoke submission access",
    });
  }
};

const getApprovalRequests = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const roundNumber = Number(req.query.roundNumber || 1);
    const data = await authService.listApprovalRequests(
      hackathonId,
      req.user._id,
      roundNumber
    );
    res.status(200).json({ success: true, ...data });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to load approval requests",
    });
  }
};

const requestApproval = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const roundNumber = Number(req.body?.roundNumber || 1);
    const requestDoc = await authService.createApprovalRequest({
      hackathonId,
      actorId: req.user._id,
      roundNumber,
      runWindowCheckFn: submissionService.evaluateSubmissionAvailability,
    });
    res.status(201).json({
      success: true,
      message: "Approval request sent to your Team Leader.",
      approvalRequest: requestDoc,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
      message: error.message || "Failed to request approval",
    });
  }
};

const approveApprovalRequest = async (req, res) => {
  try {
    const { hackathonId, requestId } = req.params;
    const approvalRequest = await authService.reviewApprovalRequest({
      hackathonId,
      requestId,
      actorId: req.user._id,
      decision: "approve",
      runWindowCheckFn: submissionService.evaluateSubmissionAvailability,
    });
    res.status(200).json({
      success: true,
      message: "Submission version approved. The delegated member may now submit.",
      approvalRequest,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
      message: error.message || "Failed to approve submission request",
    });
  }
};

const rejectApprovalRequest = async (req, res) => {
  try {
    const { hackathonId, requestId } = req.params;
    const { reason } = req.body || {};
    const approvalRequest = await authService.reviewApprovalRequest({
      hackathonId,
      requestId,
      actorId: req.user._id,
      decision: "reject",
      reason,
      runWindowCheckFn: submissionService.evaluateSubmissionAvailability,
    });
    res.status(200).json({
      success: true,
      message: "Submission approval request rejected with feedback.",
      approvalRequest,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      ...(error.errorCode || error.code ? { errorCode: error.errorCode || error.code } : {}),
      message: error.message || "Failed to reject submission request",
    });
  }
};

const getAuditTrail = async (req, res) => {
  try {
    const { hackathonId, teamId } = req.params;
    const roundNumber = req.query.roundNumber ? Number(req.query.roundNumber) : null;
    const logs = await authService.getSubmissionAuditTrail(
      hackathonId,
      teamId,
      req.user,
      roundNumber
    );
    res.status(200).json({
      success: true,
      count: logs.length,
      logs,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to load submission audit trail",
    });
  }
};

const getTeamSubmission = async (req, res) => {
  try {
    const { hackathonId, teamId } = req.params;
    await submissionService.authorizeTeamSubmissionRead(hackathonId, teamId, req.user, {
      roundId: req.query?.roundId || null,
      roundNumber: req.query?.roundNumber ? Number(req.query.roundNumber) : null,
    });

    const Submission = require("../models/Submission");
    const submission = await Submission.findOne({
      hackathon: hackathonId,
      team: teamId,
    }).populate("submittedBy", "name email");

    res.status(200).json({
      success: true,
      submission: submissionService.sanitizeSubmissionForClient(submission),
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
// @access  Private — Organizer, Assigned Judge/Mentor, Admin
// =============================================
const getHackathonSubmissions = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const submissions = await submissionService.getHackathonSubmissionsForUser(
      hackathonId,
      req.user
    );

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
// @access  Private — Student (own team), Organizer, Assigned Judge/Mentor
// =============================================
const getSubmissionHistory = async (req, res) => {
  try {
    const { hackathonId, teamId } = req.params;
    await submissionService.authorizeTeamSubmissionRead(hackathonId, teamId, req.user);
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
  uploadPresentation,
  removePresentation,
  uploadSupportingDoc,
  removeSupportingDoc,
  downloadSubmissionFile,
  getSubmissionFilePreview,
  getSubmissionFilePreviewSlide,
  getAccessRoster,
  grantAccess,
  revokeAccess,
  getApprovalRequests,
  requestApproval,
  approveApprovalRequest,
  rejectApprovalRequest,
  getAuditTrail,
};

