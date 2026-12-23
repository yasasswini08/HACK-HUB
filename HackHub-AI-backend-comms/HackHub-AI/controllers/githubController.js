// =============================================
//      HackHub AI — GitHub Controller
// =============================================
const githubService = require("../services/githubService");
const githubApiClient = require("../services/githubApiClient");
const githubOAuthService = require("../services/githubOAuthService");
const Team = require("../models/Team");

const OAUTH_REQUIRED_ERROR_CODES = new Set([
  "REPO_NOT_FOUND_OR_PRIVATE",
  "REPO_PRIVATE_OAUTH_REQUIRED",
  "REPO_PERMISSION_DENIED",
  "GITHUB_AUTH_EXPIRED",
]);

function buildGithubErrorPayload(error, fallbackMessage, extraSecrets = []) {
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
  let candidateTokens = [];
  try {
    const { githubUrl, branch = "", commitSha = "", hackathonId = "" } = req.body || {};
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

    let team = null;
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
      }).populate("leader members", "githubId githubUserId githubUsername githubVerified");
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

    const rawCandidates = typeof githubOAuthService.resolveTeamGithubTokens === "function"
      ? await githubOAuthService.resolveTeamGithubTokens({ actorUserId: req.user?._id, team })
      : [await githubOAuthService.resolveTeamGithubToken({ actorUserId: req.user?._id, team })].filter(Boolean);

    // resolveTeamGithubTokens returns Array<{ userId, token }> — always unwrap to non-empty token strings.
    const actorUserIdStr = req.user?._id ? String(req.user._id) : "";
    const tokenEntries = [];
    const seenTokenValues = new Set();
    for (const entry of rawCandidates || []) {
      const tok = typeof entry === "string" ? entry.trim() : typeof entry?.token === "string" ? entry.token.trim() : "";
      if (!tok || seenTokenValues.has(tok)) continue;
      seenTokenValues.add(tok);
      const isActor = Boolean(actorUserIdStr && entry?.userId && String(entry.userId) === actorUserIdStr);
      tokenEntries.push({ token: tok, isActor });
    }
    candidateTokens = tokenEntries.map((e) => e.token);

    const allowServerFallback = ["organizer", "judge", "admin"].includes(req.user?.role);
    const tokensToTry = tokenEntries.length > 0 ? tokenEntries : [{ token: "", isActor: false }];

    const IMMEDIATE_FATAL_CODES = new Set([
      "INVALID_GITHUB_URL",
      "INVALID_BRANCH_NAME",
      "INVALID_COMMIT_SHA",
      "BRANCH_NOT_FOUND",
      "COMMIT_NOT_FOUND",
      "EMPTY_REPOSITORY",
    ]);

    let analysis = null;
    let lastError = null;
    let expiredError = null;
    let actorTokenExpired = false;
    let rateLimitError = null;
    let permissionError = null;
    let usedToken = "";

    for (const entry of tokensToTry) {
      try {
        analysis = await githubService.analyzeRepository(githubUrl, {
          authToken: entry.token,
          branch,
          commitSha,
          teamMemberGithubIds,
          teamGithubUsernames: teamLogins,
          allowServerFallback,
          allowPublicServerToken: true,
          mode: "verify",
        });
        usedToken = entry.token;
        break;
      } catch (err) {
        lastError = err;
        const code = err?.errorCode || "";
        if (IMMEDIATE_FATAL_CODES.has(code)) {
          throw err;
        }
        if (code === "GITHUB_AUTH_EXPIRED" || err?.statusCode === 401) {
          expiredError = err;
          if (entry.isActor) actorTokenExpired = true;
          continue;
        }
        if (code === "GITHUB_RATE_LIMIT" || err?.statusCode === 429) {
          rateLimitError = err;
          continue;
        }
        if (code === "REPO_PERMISSION_DENIED") {
          permissionError = err;
          continue;
        }
        if (!["REPO_NOT_FOUND_OR_PRIVATE", "REPO_NOT_FOUND", "REPO_PRIVATE_OAUTH_REQUIRED"].includes(code)) {
          throw err;
        }
      }
    }

    // If actor has NO token and only a teammate's stored token failed (401/403/429), retry once via public verification
    if (!analysis && tokenEntries.length > 0 && !actorTokenExpired && !tokenEntries.some((e) => e.isActor)) {
      try {
        analysis = await githubService.analyzeRepository(githubUrl, {
          authToken: "",
          branch,
          commitSha,
          teamMemberGithubIds,
          teamGithubUsernames: teamLogins,
          allowServerFallback,
          allowPublicServerToken: true,
          mode: "verify",
        });
      } catch (publicErr) {
        lastError = lastError || publicErr;
      }
    }

    if (!analysis) {
      if (actorTokenExpired && expiredError) throw expiredError;
      if (rateLimitError && !permissionError && !expiredError) throw rateLimitError;
      throw expiredError || permissionError || rateLimitError || lastError || new Error("Repository validation failed.");
    }

    res.json({
      success: true,
      validation: analysis,
      hasPrivateRepoAccess: Boolean(usedToken || candidateTokens.length > 0),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res
      .status(statusCode)
      .json(buildGithubErrorPayload(error, "Repository validation failed.", candidateTokens));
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
