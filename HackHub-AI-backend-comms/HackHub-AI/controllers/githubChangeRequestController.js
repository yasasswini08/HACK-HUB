// =============================================
//  HackHub AI — GitHub Change Request Controller
// =============================================

const jwt = require("jsonwebtoken");
const githubOAuthService = require("../services/githubOAuthService");
const githubChangeRequestService = require("../services/githubChangeRequestService");
const { getFrontendUrl } = require("../utils/frontendUrl");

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

  // Resolve target frontend callback URL (strictly allowlisted via validateFrontendRedirect!)
  let targetFrontend = "";
  let intent = "register";
  const jwtSecret = String(process.env.JWT_SECRET || "").trim();
  if (state && jwtSecret) {
    try {
      const decoded = jwt.verify(state, jwtSecret);
      intent = decoded.intent || "register";
      if (decoded.frontendRedirect) {
        targetFrontend = githubOAuthService.validateFrontendRedirect(decoded.frontendRedirect);
      }
    } catch (_) {}
  }
  if (!targetFrontend) {
    targetFrontend = `${getFrontendUrl()}/github/callback`;
  }

  const appendParams = (baseUrl, paramsObj) => {
    try {
      const u = new URL(baseUrl);
      for (const [k, v] of Object.entries(paramsObj)) {
        if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
      }
      return u.toString();
    } catch {
      const sep = baseUrl.includes("?") ? "&" : "?";
      return `${baseUrl}${sep}${new URLSearchParams(paramsObj).toString()}`;
    }
  };

  if (error) {
    const errorMsg = error_description || error || "GitHub authorization was cancelled or denied";
    return res.redirect(
      appendParams(targetFrontend, {
        githubOAuth: "error",
        error: String(error),
        error_description: String(errorMsg),
      })
    );
  }

  try {
    if (!code || !state) {
      return res.redirect(
        appendParams(targetFrontend, {
          githubOAuth: "error",
          error: "missing_parameters",
          error_description: "Missing authorization code or state token",
        })
      );
    }

    const result = await githubOAuthService.handleOAuthCallback({ code, state });
    if (intent === "repo_access") {
      // Never leak verificationTicket into browser URL on repo_access connect flow!
      return res.redirect(
        appendParams(targetFrontend, {
          githubOAuth: "connected",
          intent: "repo_access",
          hasRepoAccessToken: result.hasRepoAccessToken ? "true" : "false",
          username: result.githubUser.username,
        })
      );
    }

    return res.redirect(
      appendParams(targetFrontend, {
        success: "true",
        intent,
        ticket: result.verificationTicket,
        username: result.githubUser.username,
        id: result.githubUser.id,
        avatarUrl: result.githubUser.avatarUrl || "",
      })
    );
  } catch (err) {
    const errorMsg = err.message || "GitHub authentication failed";
    return res.redirect(
      appendParams(targetFrontend, {
        githubOAuth: "error",
        error: "verification_failed",
        error_description: errorMsg,
      })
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
      organizerUser: req.user,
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
      req.user,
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
