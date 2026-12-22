// =============================================
//      HackHub AI — GitHub Controller
// =============================================
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");
const Team = require("../models/Team");

// GET /api/github/analyze?url=<githubUrl>
const analyzeRepository = async (req, res) => {
  try {
    const { url, branch, commitSha } = req.query;
    if (!url) {
      return res.status(400).json({
        success: false,
        message: "GitHub URL is required. Pass it as ?url=<githubUrl>",
      });
    }

    const authToken = req.user?._id
      ? await githubOAuthService.getDecryptedGithubToken(req.user._id)
      : "";
    const allowServerFallback = ["organizer", "judge", "admin"].includes(req.user?.role);
    const analysis = await githubService.analyzeRepository(url, {
      authToken,
      branch,
      commitSha,
      allowServerFallback,
    });
    res.json({ success: true, analysis });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      errorCode: error.errorCode || "GITHUB_ERROR",
      requiresOAuth: ["REPO_NOT_FOUND_OR_PRIVATE", "REPO_PRIVATE_OAUTH_REQUIRED"].includes(error.errorCode),
      message: error.message || "Failed to analyze repository",
    });
  }
};

// POST /api/github/validate — Validate URL, accessibility, branch, commit SHA & team ownership
const validateRepository = async (req, res) => {
  try {
    const { githubUrl, branch = "", commitSha = "", hackathonId = "" } = req.body || {};
    if (!githubUrl) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_GITHUB_URL",
        message: "GitHub repository URL is required.",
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
    const candidateTokens = Array.from(
      new Set(
        (rawCandidates || [])
          .map((entry) => (typeof entry === "string" ? entry.trim() : typeof entry?.token === "string" ? entry.token.trim() : ""))
          .filter(Boolean)
      )
    );

    const allowServerFallback = ["organizer", "judge", "admin"].includes(req.user?.role);
    const tokensToTry = candidateTokens.length > 0 ? candidateTokens : [""];
    let analysis = null;
    let lastError = null;
    let usedToken = "";
    for (const tok of tokensToTry) {
      try {
        analysis = await githubService.analyzeRepository(githubUrl, {
          authToken: tok,
          branch,
          commitSha,
          teamMemberGithubIds,
          teamGithubUsernames: teamLogins,
          allowServerFallback,
        });
        usedToken = tok;
        break;
      } catch (err) {
        lastError = err;
        if (!["REPO_NOT_FOUND_OR_PRIVATE", "REPO_NOT_FOUND", "REPO_PRIVATE_OAUTH_REQUIRED"].includes(err.errorCode)) {
          throw err;
        }
      }
    }
    if (!analysis) throw lastError || new Error("Repository validation failed.");

    res.json({
      success: true,
      validation: analysis,
      hasPrivateRepoAccess: Boolean(usedToken || candidateTokens.length > 0),
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      errorCode: error.errorCode || "GITHUB_VALIDATION_FAILED",
      requiresOAuth: ["REPO_NOT_FOUND_OR_PRIVATE", "REPO_PRIVATE_OAUTH_REQUIRED"].includes(error.errorCode),
      message: error.message || "Repository validation failed.",
    });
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
