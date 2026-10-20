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
//   - Simulation mode is strictly forbidden in production.
// =============================================

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");

const getJwtSecret = () => process.env.JWT_SECRET || "hackhub_super_secret_jwt_key_2024";

/**
 * Generate GitHub OAuth Authorization URL with signed CSRF state.
 */
function getAuthorizationUrl({ intent = "register", redirectUri = "" } = {}) {
  const clientId = process.env.GITHUB_CLIENT_ID || "";
  const clientSecret = process.env.GITHUB_CLIENT_SECRET || "";
  const configuredCallback = process.env.GITHUB_CALLBACK_URL || "";
  const isProduction = process.env.NODE_ENV === "production";

  // Always prioritize configuredCallback (GITHUB_CALLBACK_URL) because that is the registered
  // Authorization callback URL configured in the GitHub OAuth App settings.
  // Using a client-provided redirectUri here causes GitHub to reject with:
  // "The redirect_uri is not associated with this application."
  // Fall back to client redirectUri only if GITHUB_CALLBACK_URL is not configured.
  const effectiveCallback = configuredCallback || redirectUri;

  const nonce = crypto.randomBytes(24).toString("hex");

  // Sign state token to ensure tamper-proof roundtrip
  // Store frontendRedirect so the backend GET callback knows which frontend URL to redirect back to
  const stateToken = jwt.sign(
    {
      nonce,
      intent,
      redirectUri: effectiveCallback,
      frontendRedirect: redirectUri || "",
      timestamp: Date.now(),
    },
    getJwtSecret(),
    { expiresIn: "15m" }
  );

  // If GITHUB_CLIENT_ID is not configured, do not output a bogus client_id that causes GitHub to 404
  if (!clientId) {
    if (isProduction) {
      const err = new Error("GitHub OAuth is not configured on the server. GITHUB_CLIENT_ID is missing.");
      err.statusCode = 503;
      throw err;
    }
    return {
      authorizationUrl: "",
      stateToken: "",
      clientId: "",
      isLiveConfigured: false,
      error: "GitHub OAuth client ID is not configured on the server.",
    };
  }

  const params = new URLSearchParams({
    client_id: clientId,
    scope: "read:user user:email",
    state: stateToken,
  });

  if (effectiveCallback) {
    params.set("redirect_uri", effectiveCallback);
  }

  const authorizationUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;

  return {
    authorizationUrl,
    stateToken,
    clientId,
    isLiveConfigured: !!(clientId && clientSecret),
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

  const jwtSecret = getJwtSecret();
  const clientId = process.env.GITHUB_CLIENT_ID || "";
  const clientSecret = process.env.GITHUB_CLIENT_SECRET || "";
  const configuredCallback = process.env.GITHUB_CALLBACK_URL || "";
  const isProduction = process.env.NODE_ENV === "production";
  const isTest = process.env.NODE_ENV === "test";
  const allowDevSimulation =
    !isProduction &&
    (process.env.ALLOW_DEV_SIMULATION === "true" || isTest || !clientId || process.env.NODE_ENV === "development");

  // 1. Verify CSRF state signature and expiry
  let decodedState;
  try {
    decodedState = jwt.verify(state, jwtSecret);
  } catch (err) {
    const stateErr = new Error("Invalid or expired OAuth state parameter (CSRF verification failed)");
    stateErr.statusCode = 400;
    throw stateErr;
  }

  const intent = decodedState.intent || "register";
  let githubUser = null;

  // Strict check: Simulation must NEVER run in production
  if (isProduction && (code.startsWith("sim_") || code.startsWith("test_"))) {
    const err = new Error("Development simulation is strictly forbidden in production. Real GitHub OAuth authorization is required.");
    err.statusCode = 403;
    throw err;
  }

  // 2. Live GitHub OAuth Token Exchange
  if (clientId && clientSecret && !code.startsWith("sim_") && !code.startsWith("test_")) {
    const tokenParams = {
      client_id: clientId,
      client_secret: clientSecret,
      code,
    };
    const effectiveRedirectUri = configuredCallback || decodedState.redirectUri || redirectUri;
    if (effectiveRedirectUri) {
      tokenParams.redirect_uri = effectiveRedirectUri;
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
      let primaryEmail = rawUser.email || "";

      // If email is private on GitHub profile, query the verified emails endpoint
      if (!primaryEmail) {
        try {
          const emailsResponse = await fetch("https://api.github.com/user/emails", {
            headers: {
              Accept: "application/vnd.github.v3+json",
              Authorization: `Bearer ${accessToken}`,
              "User-Agent": "HackHub-AI",
            },
          });
          if (emailsResponse.ok) {
            const emails = await emailsResponse.json();
            if (Array.isArray(emails)) {
              const primaryVerified = emails.find((e) => e.primary && e.verified);
              const anyVerified = emails.find((e) => e.verified);
              primaryEmail = (primaryVerified || anyVerified || emails[0] || {}).email || "";
            }
          }
        } catch (emailErr) {
          // Non-blocking email retrieval failure fallback
        }
      }

      githubUser = {
        id: String(rawUser.id),
        username: rawUser.login,
        avatarUrl: rawUser.avatar_url || "",
        profileUrl: rawUser.html_url || `https://github.com/${rawUser.login}`,
        email: primaryEmail || `${rawUser.id}+${rawUser.login}@users.noreply.github.com`,
      };
    } finally {
      // Access token is immediately discarded and never persisted or returned
    }
  } else if ((code.startsWith("sim_") || code.startsWith("test_")) && allowDevSimulation) {
    // Permitted local development / test simulation mode ONLY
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
      email: `${username}@dev.local`,
    };
  } else {
    if (isProduction) {
      const err = new Error("GitHub OAuth is not configured on the production server. Real OAuth is required.");
      err.statusCode = 500;
      throw err;
    }
    const err = new Error("GitHub OAuth credentials not configured on the server. Please configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET or use permitted local dev simulation.");
    err.statusCode = 500;
    throw err;
  }

  if (!githubUser || !githubUser.id) {
    const err = new Error("Unable to retrieve valid GitHub user identity");
    err.statusCode = 502;
    throw err;
  }

  // 4. Verify uniqueness against existing HackHub users for registration
  const existingLinked = await User.findOne({
    $or: [{ githubId: githubUser.id }, { githubUserId: githubUser.id }],
  }).select("name email role");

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
      githubUserId: String(githubUser.id),
      githubUsername: githubUser.username,
      githubAvatarUrl: githubUser.avatarUrl,
      githubProfileUrl: githubUser.profileUrl,
      githubEmail: githubUser.email || "",
      intent,
      verifiedAt: new Date().toISOString(),
      purpose: "github_oauth_verification",
    },
    jwtSecret,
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
      email: githubUser.email || "",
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

  let decoded;
  try {
    decoded = jwt.verify(ticket, getJwtSecret());
  } catch (err) {
    const ticketErr = new Error("Invalid or expired GitHub verification ticket. Please verify again.");
    ticketErr.statusCode = 400;
    throw ticketErr;
  }

  if (decoded.purpose !== "github_oauth_verification") {
    const err = new Error("Invalid verification ticket purpose");
    err.statusCode = 400;
    throw err;
  }
  return decoded;
}

module.exports = {
  getAuthorizationUrl,
  handleOAuthCallback,
  verifyVerificationTicket,
};
