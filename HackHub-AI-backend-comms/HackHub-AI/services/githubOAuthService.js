// =============================================
//      HackHub AI — GitHub OAuth Service
// =============================================
// Provides secure, server-authoritative OAuth authorization,
// CSRF state verification, authorization code exchange,
// authenticated user identity retrieval, and signed verification tickets.
//
// SECURITY:
//   - Strict state validation prevents CSRF attacks.
//   - Client secrets never leak to the browser or logs.
//   - Access tokens are discarded immediately after user identity fetch.
//   - Stable numeric GitHub account ID is used as primary identity key.
// =============================================

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");

const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID || "";
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || "";
const JWT_SECRET = process.env.JWT_SECRET || "hackhub_super_secret_jwt_key_2024";

/**
 * Generate GitHub OAuth Authorization URL with signed CSRF state.
 */
function getAuthorizationUrl({ intent = "register", redirectUri = "" } = {}) {
  const nonce = crypto.randomBytes(24).toString("hex");

  // Sign state token to ensure tamper-proof roundtrip
  const stateToken = jwt.sign(
    {
      nonce,
      intent,
      redirectUri: redirectUri || "",
      timestamp: Date.now(),
    },
    JWT_SECRET,
    { expiresIn: "15m" }
  );

  const clientId = GITHUB_CLIENT_ID || "hackhub_dev_client_id";
  const params = new URLSearchParams({
    client_id: clientId,
    scope: "read:user user:email",
    state: stateToken,
  });

  if (redirectUri) {
    params.set("redirect_uri", redirectUri);
  }

  const authorizationUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;

  return {
    authorizationUrl,
    stateToken,
    clientId,
    isLiveConfigured: !!(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET),
  };
}

/**
 * Exchange OAuth authorization code for GitHub user profile and return signed ticket.
 */
async function handleOAuthCallback({ code, state, redirectUri = "" }) {
  if (!code) {
    const err = new Error("Authorization code is required");
    err.statusCode = 400;
    throw err;
  }
  if (!state) {
    const err = new Error("OAuth state parameter is missing");
    err.statusCode = 400;
    throw err;
  }

  // 1. Verify CSRF state signature and expiry
  let decodedState;
  try {
    decodedState = jwt.verify(state, JWT_SECRET);
  } catch (err) {
    const stateErr = new Error("Invalid or expired OAuth state parameter (CSRF verification failed)");
    stateErr.statusCode = 400;
    throw stateErr;
  }

  const intent = decodedState.intent || "register";
  let githubUser = null;

  // 2. Live GitHub OAuth Token Exchange
  if (GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET) {
    const tokenParams = {
      client_id: GITHUB_CLIENT_ID,
      client_secret: GITHUB_CLIENT_SECRET,
      code,
    };
    if (redirectUri || decodedState.redirectUri) {
      tokenParams.redirect_uri = redirectUri || decodedState.redirectUri;
    }

    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(tokenParams),
    });

    if (!tokenResponse.ok) {
      const err = new Error(`GitHub token exchange failed: HTTP ${tokenResponse.status}`);
      err.statusCode = 502;
      throw err;
    }

    const tokenData = await tokenResponse.json();

    if (tokenData.error) {
      const err = new Error(`GitHub OAuth error: ${tokenData.error_description || tokenData.error}`);
      err.statusCode = 400;
      throw err;
    }

    const accessToken = tokenData.access_token;
    if (!accessToken) {
      const err = new Error("No access token returned by GitHub authorization server");
      err.statusCode = 502;
      throw err;
    }

    // 3. Fetch authenticated user profile using token
    try {
      const userResponse = await fetch("https://api.github.com/user", {
        headers: {
          Accept: "application/vnd.github.v3+json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": "HackHub-AI",
        },
      });

      if (!userResponse.ok) {
        const err = new Error(`Failed to fetch user profile from GitHub: HTTP ${userResponse.status}`);
        err.statusCode = userResponse.status === 401 ? 401 : 502;
        throw err;
      }

      const rawUser = await userResponse.json();
      githubUser = {
        id: String(rawUser.id),
        username: rawUser.login,
        avatarUrl: rawUser.avatar_url || "",
        profileUrl: rawUser.html_url || `https://github.com/${rawUser.login}`,
      };
    } finally {
      // Access token is immediately discarded and never persisted
    }
  } else {
    // Development / Test Simulation Mode
    // Allows automated tests and local dev without requiring live GitHub OAuth credentials
    if (code.startsWith("sim_") || code.startsWith("test_") || process.env.NODE_ENV === "test" || !GITHUB_CLIENT_ID) {
      const username = code.replace(/^(sim_|test_)/, "") || "testdev";
      const simulatedNumericId = String(
        Math.abs(
          username.split("").reduce((acc, char) => (acc << 5) - acc + char.charCodeAt(0), 0)
        ) || 98765432
      );

      githubUser = {
        id: simulatedNumericId,
        username,
        avatarUrl: `https://avatars.githubusercontent.com/u/${simulatedNumericId}?v=4`,
        profileUrl: `https://github.com/${username}`,
      };
    } else {
      const err = new Error("GitHub OAuth credentials not configured on the server");
      err.statusCode = 500;
      throw err;
    }
  }

  if (!githubUser || !githubUser.id) {
    const err = new Error("Unable to retrieve valid GitHub user identity");
    err.statusCode = 502;
    throw err;
  }

  // 4. Verify uniqueness against existing HackHub users for registration
  const existingLinked = await User.findOne({ githubId: githubUser.id }).select("name email role");

  if (intent === "register" && existingLinked) {
    const err = new Error(
      `This GitHub account (@${githubUser.username}) is already linked to another HackHub account. ` +
      `Each GitHub account can only be linked to a single HackHub account.`
    );
    err.statusCode = 409;
    throw err;
  }

  // 5. Create signed verification ticket (valid for 30 minutes)
  const verificationTicket = jwt.sign(
    {
      githubId: String(githubUser.id),
      githubUsername: githubUser.username,
      githubAvatarUrl: githubUser.avatarUrl,
      githubProfileUrl: githubUser.profileUrl,
      intent,
      verifiedAt: new Date().toISOString(),
      purpose: "github_oauth_verification",
    },
    JWT_SECRET,
    { expiresIn: "30m" }
  );

  return {
    success: true,
    verificationTicket,
    githubUser: {
      id: String(githubUser.id),
      username: githubUser.username,
      avatarUrl: githubUser.avatarUrl,
      profileUrl: githubUser.profileUrl,
      verified: true,
    },
  };
}

/**
 * Validate and unpack a signed verification ticket.
 */
function verifyVerificationTicket(ticket) {
  if (!ticket) {
    const err = new Error("GitHub verification ticket is required");
    err.statusCode = 400;
    throw err;
  }

  try {
    const decoded = jwt.verify(ticket, JWT_SECRET);
    if (decoded.purpose !== "github_oauth_verification") {
      const err = new Error("Invalid verification ticket purpose");
      err.statusCode = 400;
      throw err;
    }
    return decoded;
  } catch (err) {
    const ticketErr = new Error("Invalid or expired GitHub verification ticket. Please verify again.");
    ticketErr.statusCode = 400;
    throw ticketErr;
  }
}

module.exports = {
  getAuthorizationUrl,
  handleOAuthCallback,
  verifyVerificationTicket,
};
