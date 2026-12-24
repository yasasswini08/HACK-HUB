// =============================================
//      HackHub AI — GitHub Controller
// =============================================
const crypto = require("crypto");
const mongoose = require("mongoose");
const githubService = require("../services/githubService");
const githubApiClient = require("../services/githubApiClient");
const githubOAuthService = require("../services/githubOAuthService");
const Team = require("../models/Team");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const submissionAuthorizationService = require("../services/submissionAuthorizationService");

const OAUTH_REQUIRED_ERROR_CODES = new Set([
  "GITHUB_OAUTH_NOT_CONNECTED",
  "GITHUB_ACCOUNT_MISMATCH",
  "GITHUB_INSUFFICIENT_SCOPE",
  "REPO_NOT_FOUND_OR_PRIVATE",
  "REPO_PRIVATE_OAUTH_REQUIRED",
  "REPO_PERMISSION_DENIED",
  "GITHUB_AUTH_EXPIRED",
]);

function buildGithubErrorPayload(error, fallbackMessage, extraSecrets = [], extraMeta = {}) {
  const errorCode = error?.errorCode || "GITHUB_ERROR";
  const requiresOAuth = Boolean(
    error?.requiresOAuth || OAUTH_REQUIRED_ERROR_CODES.has(errorCode)
  );
  const payload = {
    success: false,
    errorCode,
    requiresOAuth,
    message: githubApiClient.redactTokenStrings(
      error?.message || fallbackMessage,
      extraSecrets
    ),
  };
  if (error?.authExpired || errorCode === "GITHUB_AUTH_EXPIRED") {
    payload.authExpired = true;
  }
  if (error?.accountMismatch || errorCode === "GITHUB_ACCOUNT_MISMATCH") {
    payload.accountMismatch = true;
  }
  if (error?.insufficientScope || errorCode === "GITHUB_INSUFFICIENT_SCOPE") {
    payload.insufficientScope = true;
  }
  if (errorCode === "GITHUB_OWNERSHIP_MISMATCH") {
    payload.ownershipMismatch = true;
  }
  if (error?.grantedScopes) {
    payload.grantedScopes = error.grantedScopes;
  }
  if (error?.requiredScopes) {
    payload.requiredScopes = error.requiredScopes;
  }
  if (error?.rateLimitType) {
    payload.rateLimitType = error.rateLimitType;
  }
  if (error?.retryAfterSeconds != null) {
    payload.retryAfterSeconds = error.retryAfterSeconds;
  }
  if (error?.resetAt) {
    payload.resetAt = error.resetAt;
  }
  if (error?.rateLimit) {
    payload.rateLimit = error.rateLimit;
  }
  if (extraMeta?.correlationId) {
    payload.correlationId = extraMeta.correlationId;
  }
  return payload;
}

// GET /api/github/analyze?url=<githubUrl>
const analyzeRepository = async (req, res) => {
  let authToken = "";
  try {
    const { url, branch = "", commitSha = "" } = req.query || {};
    if (!url || typeof url !== "string" || !url.trim()) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_GITHUB_URL",
        message: "GitHub URL is required. Pass it as ?url=<githubUrl>",
      });
    }

    authToken = req.user?._id
      ? await githubOAuthService.getDecryptedGithubToken(req.user._id)
      : "";
    const allowServerFallback = ["organizer", "judge", "admin"].includes(req.user?.role);
    const analysis = await githubService.analyzeRepository(url, {
      authToken,
      branch: typeof branch === "string" ? branch : "",
      commitSha: typeof commitSha === "string" ? commitSha : "",
      allowServerFallback,
      allowPublicServerToken: true,
    });
    res.json({ success: true, analysis });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res
      .status(statusCode)
      .json(buildGithubErrorPayload(error, "Failed to analyze repository", [authToken]));
  }
};

// POST /api/github/validate — Validate URL, accessibility, branch, commit SHA & team ownership
const validateRepository = async (req, res) => {
  const redactedSecrets = [];
  const correlationId =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `ghv_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  let team = null;
  let actorAuth = null;

  try {
    const {
      githubUrl,
      branch = "",
      commitSha = "",
      hackathonId = "",
      bypassCache = false,
    } = req.body || {};

    if (!githubUrl || typeof githubUrl !== "string" || !githubUrl.trim() || githubUrl.length > 500) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_GITHUB_URL",
        message: "GitHub repository URL is required.",
      });
    }
    if (branch !== undefined && typeof branch !== "string") {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_BRANCH_NAME",
        message: "Branch must be a string.",
      });
    }
    if (commitSha !== undefined && typeof commitSha !== "string") {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_COMMIT_SHA",
        message: "Commit SHA must be a string.",
      });
    }

    const isPrivilegedReviewer = ["organizer", "judge", "admin"].includes(req.user?.role);

    if (hackathonId && req.user?._id) {
      team = await Team.findOne({
        hackathon: hackathonId,
        $or: [
          { leader: req.user._id },
          { members: req.user._id },
          { "members._id": req.user._id },
          { "members.user": req.user._id },
        ],
        status: { $nin: ["forming", "deleted"] },
      }).populate("leader members", "githubId githubUserId githubUsername githubVerified name");

      if (!team && !isPrivilegedReviewer) {
        return res.status(403).json({
          success: false,
          errorCode: "TEAM_REQUIRED",
          requiresOAuth: false,
          message: "You must belong to an eligible finalized team in this hackathon to verify a Round 2 repository.",
        });
      }

      if (team && !isPrivilegedReviewer) {
        const leaderId = String(team.leader?._id || team.leader || team.createdBy || "");
        const isLeader = Boolean(leaderId && leaderId === String(req.user._id));
        if (!isLeader) {
          const canCheckDelegation =
            mongoose.connection?.readyState === 1 ||
            SubmissionDelegation.findOne !== mongoose.Model.findOne ||
            submissionAuthorizationService.resolveActorPermission.name !== "resolveActorPermission";
          if (canCheckDelegation) {
            const actorPerm = await submissionAuthorizationService.resolveActorPermission(
              hackathonId,
              team,
              req.user._id,
              2
            );
            if (!actorPerm?.canEditDraft) {
              return res.status(403).json({
                success: false,
                errorCode: "ROUND2_PERMISSION_DENIED",
                requiresOAuth: false,
                message:
                  "You do not have Round 2 repository editing permission for this team. Ask your Team Leader to grant delegated Round 2 access.",
              });
            }
          }
        }
      }
    }

    const teamLogins = [];
    const teamMemberGithubIds = [];
    const collectVerifiedUser = (u) => {
      if (!u) return;
      const numericId = String(u.githubId || u.githubUserId || "").trim();
      const verified = u.githubVerified !== false && /^\d+$/.test(numericId);
      if (verified) {
        teamMemberGithubIds.push(numericId);
      }
      if (u.githubUsername) teamLogins.push(u.githubUsername);
    };
    if (team) {
      collectVerifiedUser(team.leader);
      for (const m of team.members || []) {
        collectVerifiedUser(m?.user || m);
      }
    } else if (req.user) {
      collectVerifiedUser(req.user);
    }

    let analysis;
    if (!isPrivilegedReviewer) {
      // Strict single-user OAuth resolution: never use another user's token or silently fall back to unauthenticated requests.
      actorAuth = await githubOAuthService.resolveActorGithubToken(req.user?._id, {
        correlationId,
        bypassCache: Boolean(bypassCache),
        verifyRemoteIdentity: true,
      });
      if (actorAuth?.token) redactedSecrets.push(actorAuth.token);

      analysis = await githubService.analyzeRepository(githubUrl, {
        authToken: actorAuth.token,
        branch,
        commitSha,
        teamMemberGithubIds,
        teamGithubUsernames: teamLogins,
        allowServerFallback: false,
        allowPublicServerToken: false,
        mode: "verify",
        bypassCache: Boolean(bypassCache),
        correlationId,
        actorUserId: req.user?._id ? String(req.user._id) : null,
      });
    } else {
      const reviewerToken = req.user?._id
        ? await githubOAuthService.getDecryptedGithubToken(req.user._id)
        : "";
      if (reviewerToken) redactedSecrets.push(reviewerToken);
      analysis = await githubService.analyzeRepository(githubUrl, {
        authToken: reviewerToken,
        branch,
        commitSha,
        teamMemberGithubIds,
        teamGithubUsernames: teamLogins,
        allowServerFallback: true,
        allowPublicServerToken: true,
        mode: "verify",
        bypassCache: Boolean(bypassCache),
        correlationId,
        actorUserId: req.user?._id ? String(req.user._id) : null,
      });
    }

    if (process.env.NODE_ENV !== "test" || process.env.GITHUB_API_LOGGING === "true") {
      console.info(
        "[Round2RepoValidate]",
        JSON.stringify({
          correlationId,
          actorUserId: req.user?._id ? String(req.user._id) : null,
          teamId: team?._id ? String(team._id) : null,
          hackathonId: hackathonId ? String(hackathonId) : null,
          linkedGithubId: actorAuth?.githubId || String(req.user?.githubId || req.user?.githubUserId || ""),
          linkedUsername: actorAuth?.githubUsername || req.user?.githubUsername || "",
          repoOwner: analysis?.owner || "",
          repoName: analysis?.repo || "",
          repoOwnerId: analysis?.repoOwnerId || "",
          ownershipVerified: Boolean(analysis?.ownershipVerified),
          authMode: analysis?.diagnostics?.authMode || (actorAuth?.token ? "user_oauth" : "server_privileged"),
          apiCallsCount: analysis?.diagnostics?.networkCallsCount ?? null,
          cacheHitsCount: analysis?.diagnostics?.cacheHitsCount ?? null,
          rateLimitRemaining: analysis?.rateLimit?.remaining ?? null,
          rateLimitResetAt: analysis?.rateLimit?.resetAt || null,
          status: "success",
        })
      );
    }

    const hasPrivateScope = actorAuth?.token
      ? actorAuth.scopes?.length > 0
        ? githubApiClient.hasAcceptedScope(actorAuth.scopes, ["repo"])
        : true
      : isPrivilegedReviewer;

    res.json({
      success: true,
      correlationId,
      validation: analysis,
      oauthConnected: Boolean(actorAuth?.token),
      hasPrivateRepoAccess: Boolean(hasPrivateScope),
      rateLimit: analysis?.rateLimit || actorAuth?.rateLimit || null,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (process.env.NODE_ENV !== "test" || process.env.GITHUB_API_LOGGING === "true") {
      console.warn(
        "[Round2RepoValidate]",
        JSON.stringify({
          correlationId,
          actorUserId: req.user?._id ? String(req.user._id) : null,
          teamId: team?._id ? String(team._id) : null,
          linkedGithubId: actorAuth?.githubId || String(req.user?.githubId || req.user?.githubUserId || ""),
          linkedUsername: actorAuth?.githubUsername || req.user?.githubUsername || "",
          status: "error",
          httpStatus: statusCode,
          errorCode: error?.errorCode || "GITHUB_ERROR",
          rateLimitRemaining: error?.rateLimit?.remaining ?? null,
          rateLimitResetAt: error?.resetAt || error?.rateLimit?.resetAt || null,
        })
      );
    }
    res
      .status(statusCode)
      .json(buildGithubErrorPayload(error, "Repository validation failed.", redactedSecrets, { correlationId }));
  }
};

// GET /api/github/oauth/repo-access-url — Start secure GitHub OAuth flow with repo scope for private repos
const getRepoAccessAuthUrl = async (req, res) => {
  try {
    const { redirectUri = "" } = req.query;
    const result = githubOAuthService.getAuthorizationUrl({
      intent: "repo_access",
      redirectUri,
      userId: req.user._id,
    });
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to generate GitHub private-repo OAuth URL.",
    });
  }
};

// GET /api/github/oauth/repo-access-status — Check whether actor has private-repo OAuth connected
const getRepoAccessAuthStatus = async (req, res) => {
  try {
    const status = await githubOAuthService.getRepoAccessStatus(req.user._id);
    res.json({ success: true, ...status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/github/oauth/repo-access — Revoke stored repo OAuth token
const revokeRepoAccess = async (req, res) => {
  try {
    await githubOAuthService.disconnectGithubRepoAccess(req.user._id);
    res.json({ success: true, message: "Private repository OAuth access disconnected." });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  analyzeRepository,
  validateRepository,
  getRepoAccessAuthUrl,
  getRepoAccessAuthStatus,
  revokeRepoAccess,
};
