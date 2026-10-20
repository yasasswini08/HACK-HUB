// =============================================
//  HackHub AI — GitHub Change Request Controller
// =============================================

const jwt = require("jsonwebtoken");
const githubOAuthService = require("../services/githubOAuthService");
const githubChangeRequestService = require("../services/githubChangeRequestService");

const getGithubAuthUrl = async (req, res, next) => {
  try {
    const { intent, redirectUri } = req.query;
    const result = githubOAuthService.getAuthorizationUrl({ intent, redirectUri });
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to generate GitHub authorization URL",
    });
  }
};

const handleGithubCallback = async (req, res, next) => {
  try {
    const { code, state, redirectUri } = req.body;
    const result = await githubOAuthService.handleOAuthCallback({ code, state, redirectUri });
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "GitHub authentication failed",
    });
  }
};

const handleGithubGetCallback = async (req, res, next) => {
  const { code, state, error, error_description } = req.query;

  // Resolve target frontend callback URL (prefer cryptographically sealed frontendRedirect from state token)
  let targetFrontend = "";
  if (state) {
    try {
      const decoded = jwt.verify(
        state,
        process.env.JWT_SECRET || "hackhub_super_secret_jwt_key_2024"
      );
      if (decoded.frontendRedirect) {
        targetFrontend = decoded.frontendRedirect;
      }
    } catch (_) {}
  }
  if (!targetFrontend) {
    const base =
      process.env.FRONTEND_URL ||
      (process.env.NODE_ENV === "production"
        ? "https://hackhub-ai.vercel.app"
        : "http://localhost:5173");
    targetFrontend = base.replace(/\/+$/, "") + "/github/callback";
  }

  if (error) {
    const errorMsg = error_description || error || "GitHub authorization was cancelled or denied";
    return res.redirect(
      `${targetFrontend}?error=${encodeURIComponent(error)}&error_description=${encodeURIComponent(errorMsg)}`
    );
  }

  try {
    if (!code || !state) {
      return res.redirect(
        `${targetFrontend}?error=missing_parameters&error_description=${encodeURIComponent("Missing authorization code or state token")}`
      );
    }

    const result = await githubOAuthService.handleOAuthCallback({ code, state });
    const redirectParams = new URLSearchParams({
      success: "true",
      ticket: result.verificationTicket,
      username: result.githubUser.username,
      id: result.githubUser.id,
      avatarUrl: result.githubUser.avatarUrl || "",
    });

    return res.redirect(`${targetFrontend}?${redirectParams.toString()}`);
  } catch (err) {
    const errorMsg = err.message || "GitHub authentication failed";
    return res.redirect(
      `${targetFrontend}?error=verification_failed&error_description=${encodeURIComponent(errorMsg)}`
    );
  }
};

const createChangeRequest = async (req, res, next) => {
  try {
    const { proposedTicket, reason } = req.body;
    const request = await githubChangeRequestService.createChangeRequest(req.user._id, {
      proposedTicket,
      reason,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    });
    res.status(201).json({
      success: true,
      message: "GitHub account change request submitted for organizer review.",
      request,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to submit change request",
    });
  }
};

const getMyChangeRequests = async (req, res, next) => {
  try {
    const requests = await githubChangeRequestService.getStudentRequests(req.user._id);
    res.status(200).json({ success: true, requests });
  } catch (error) {
    next(error);
  }
};

const cancelMyChangeRequest = async (req, res, next) => {
  try {
    const request = await githubChangeRequestService.cancelStudentRequest(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      message: "Change request cancelled successfully.",
      request,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to cancel change request",
    });
  }
};

const getOrganizerChangeRequests = async (req, res, next) => {
  try {
    const { status, search, page, limit } = req.query;
    const result = await githubChangeRequestService.getOrganizerRequests({
      status,
      search,
      page: Number(page) || 1,
      limit: Number(limit) || 50,
    });
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

const reviewChangeRequest = async (req, res, next) => {
  try {
    const { decision, reason } = req.body;
    const result = await githubChangeRequestService.reviewChangeRequest(
      req.params.id,
      req.user._id,
      { decision, decisionReason: reason }
    );
    res.status(200).json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to process review decision",
    });
  }
};

module.exports = {
  getGithubAuthUrl,
  handleGithubCallback,
  handleGithubGetCallback,
  createChangeRequest,
  getMyChangeRequests,
  cancelMyChangeRequest,
  getOrganizerChangeRequests,
  reviewChangeRequest,
};
