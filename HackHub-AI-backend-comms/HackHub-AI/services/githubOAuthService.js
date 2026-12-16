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

function getTokenEncryptionKey() {
  const raw = process.env.GITHUB_TOKEN_ENCRYPTION_KEY || getJwtSecret();
  return crypto.createHash("sha256").update(String(raw)).digest();
}

function encryptGithubToken(plainToken) {
  if (!plainToken) return "";
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainToken), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptGithubToken(payload) {
  if (!payload || typeof payload !== "string") return "";
  const parts = payload.split(":");
  if (parts.length !== 3) return "";
  try {
    const key = getTokenEncryptionKey();
    const iv = Buffer.from(parts[0], "hex");
    const tag = Buffer.from(parts[1], "hex");
    const enc = Buffer.from(parts[2], "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch (_) {
    return "";
  }
}

/**
 * Generate GitHub OAuth Authorization URL with signed CSRF state.
 */
function getAuthorizationUrl({ intent = "register", redirectUri = "", userId = null } = {}) {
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
      userId: userId ? String(userId) : null,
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

  const scope = intent === "repo_access" ? "read:user user:email repo" : "read:user user:email";
  const params = new URLSearchParams({
    client_id: clientId,
    scope,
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
  const targetUserId = decodedState.userId || null;
  let githubUser = null;
  let capturedRepoAccessToken = "";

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
      if (intent === "repo_access" && accessToken) {
        capturedRepoAccessToken = accessToken;
      }
    } finally {
      // Standard registration/login never persists accessToken; repo_access stores encrypted server-side token only.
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

  if (intent === "repo_access" && targetUserId && capturedRepoAccessToken) {
    await User.findByIdAndUpdate(targetUserId, {
      $set: {
        githubAccessTokenEncrypted: encryptGithubToken(capturedRepoAccessToken),
        githubTokenScope: "repo",
        githubTokenUpdatedAt: new Date(),
      },
    });
  }

  return {
    success: true,
    verificationTicket,
    hasRepoAccessToken: !!(intent === "repo_access" && capturedRepoAccessToken),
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
 * Retrieves decrypted GitHub OAuth repo token for an authorized user ID (never returned in API responses).
 */
async function getDecryptedGithubToken(userId) {
  if (!userId) return "";
  const u = await User.findById(userId).select("+githubAccessTokenEncrypted githubTokenScope").lean();
  if (!u || !u.githubAccessTokenEncrypted) return "";
  return decryptGithubToken(u.githubAccessTokenEncrypted);
}

/**
 * Resolves the best available OAuth token among team leader + members + requesting actor.
 */
async function resolveTeamGithubToken({ actorUserId = null, team = null } = {}) {
  const candidates = [];
  if (actorUserId) candidates.push(String(actorUserId));
  if (team?.leader) candidates.push(String(team.leader._id || team.leader));
  for (const m of team?.members || []) {
    candidates.push(String(m._id || m));
  }
  const uniqueIds = Array.from(new Set(candidates.filter(Boolean)));
  if (uniqueIds.length === 0) return "";
  const users = await User.find({
    _id: { $in: uniqueIds },
    githubAccessTokenEncrypted: { $exists: true, $ne: "" },
  }).select("+githubAccessTokenEncrypted").lean();
  for (const uid of uniqueIds) {
    const match = users.find((u) => String(u._id) === uid);
    if (match?.githubAccessTokenEncrypted) {
      const dec = decryptGithubToken(match.githubAccessTokenEncrypted);
      if (dec) return dec;
    }
  }
  return "";
}

async function getRepoAccessStatus(userId) {
  const u = await User.findById(userId).select("+githubAccessTokenEncrypted githubUsername githubVerified githubTokenScope githubTokenUpdatedAt").lean();
  return {
    githubVerified: Boolean(u?.githubVerified),
    githubUsername: u?.githubUsername || "",
    hasPrivateRepoAccess: Boolean(u?.githubAccessTokenEncrypted),
    scope: u?.githubTokenScope || "",
    updatedAt: u?.githubTokenUpdatedAt || null,
  };
}

async function disconnectGithubRepoAccess(userId) {
  await User.findByIdAndUpdate(userId, {
    $set: {
      githubAccessTokenEncrypted: "",
      githubTokenScope: "",
      githubTokenUpdatedAt: null,
    },
  });
  return { success: true };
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
  encryptGithubToken,
  decryptGithubToken,
  getDecryptedGithubToken,
  resolveTeamGithubToken,
  getRepoAccessStatus,
  disconnectGithubRepoAccess,
};
