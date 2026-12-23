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

const { getFrontendUrl } = require("../utils/frontendUrl");
const { isHardenedEnv } = require("../config/env");

// Bounded in-memory nonce replay cache (TTL 20 min)
const usedStateNonces = new Map();
function consumeStateNonce(nonce) {
  if (!nonce || typeof nonce !== "string") return false;
  const now = Date.now();
  for (const [k, exp] of usedStateNonces.entries()) {
    if (exp < now) usedStateNonces.delete(k);
  }
  if (usedStateNonces.has(nonce)) return false;
  if (usedStateNonces.size > 5000) {
    const oldest = usedStateNonces.keys().next().value;
    if (oldest) usedStateNonces.delete(oldest);
  }
  usedStateNonces.set(nonce, now + 20 * 60 * 1000);
  return true;
}

function getJwtSecret() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (!secret) {
    const err = new Error("Server misconfiguration: JWT_SECRET environment variable is required.");
    err.statusCode = 503;
    throw err;
  }
  return secret;
}

function getTokenEncryptionKey() {
  const raw = String(process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!raw || raw.length < 16) {
    const err = new Error(
      "Server misconfiguration: GITHUB_TOKEN_ENCRYPTION_KEY (>= 16 chars, distinct from JWT_SECRET) is required for private repository token encryption."
    );
    err.statusCode = 503;
    throw err;
  }
  if (process.env.JWT_SECRET && raw === String(process.env.JWT_SECRET).trim()) {
    const err = new Error("Server misconfiguration: GITHUB_TOKEN_ENCRYPTION_KEY must be distinct from JWT_SECRET.");
    err.statusCode = 503;
    throw err;
  }
  return crypto.createHash("sha256").update(raw).digest();
}

function getAllowedRedirectOrigins() {
  const origins = new Set();
  try {
    const fe = getFrontendUrl();
    if (fe) origins.add(new URL(fe).origin);
  } catch (_) {}
  for (const rawList of [
    process.env.ALLOWED_OAUTH_REDIRECT_ORIGINS || "",
    process.env.CORS_ORIGIN || "",
    process.env.ALLOWED_ORIGINS || "",
  ]) {
    for (const item of rawList.split(",")) {
      const trimmed = item.trim();
      if (!trimmed || trimmed === "*") continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch (_) {}
    }
  }
  if (!isHardenedEnv()) {
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
    origins.add("http://localhost:5174");
    origins.add("http://127.0.0.1:5174");
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

function validateFrontendRedirect(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
  const allowed = getAllowedRedirectOrigins();
  if (!allowed.has(parsed.origin)) return "";
  return parsed.toString();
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
  const clientId = String(process.env.GITHUB_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.GITHUB_CLIENT_SECRET || "").trim();
  const configuredCallback = String(process.env.GITHUB_CALLBACK_URL || "").trim();
  const isHardened = isHardenedEnv();
  const safeFrontendRedirect = redirectUri ? validateFrontendRedirect(redirectUri) : "";
  if (redirectUri && !safeFrontendRedirect) {
    const err = new Error("Redirect URI is not in the allowed HackHub frontend origins list.");
    err.statusCode = 400;
    throw err;
  }

  // Always prioritize configuredCallback (GITHUB_CALLBACK_URL) because that is the registered
  // Authorization callback URL configured in the GitHub OAuth App settings.
  const effectiveCallback = configuredCallback || safeFrontendRedirect;

  const nonce = crypto.randomBytes(24).toString("hex");

  // Sign state token to ensure tamper-proof roundtrip
  const stateToken = jwt.sign(
    {
      nonce,
      intent,
      userId: userId ? String(userId) : null,
      redirectUri: effectiveCallback,
      frontendRedirect: safeFrontendRedirect || "",
      timestamp: Date.now(),
    },
    getJwtSecret(),
    { expiresIn: "15m" }
  );

  // If GITHUB_CLIENT_ID is not configured, do not output a bogus client_id that causes GitHub to 404
  if (!clientId) {
    if (isHardened) {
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
  const clientId = String(process.env.GITHUB_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.GITHUB_CLIENT_SECRET || "").trim();
  const configuredCallback = String(process.env.GITHUB_CALLBACK_URL || "").trim();
  const isHardened = isHardenedEnv();
  const isTest = process.env.NODE_ENV === "test";
  const allowDevSimulation =
    !isHardened &&
    (process.env.ALLOW_DEV_SIMULATION === "true" || isTest || !clientId || process.env.NODE_ENV === "development");

  // 1. Verify CSRF state signature, expiry, and one-time nonce replay
  let decodedState;
  try {
    decodedState = jwt.verify(state, jwtSecret);
  } catch (err) {
    const stateErr = new Error("Invalid or expired OAuth state parameter (CSRF verification failed)");
    stateErr.statusCode = 400;
    throw stateErr;
  }
  if (!decodedState.nonce || !consumeStateNonce(decodedState.nonce)) {
    const replayErr = new Error("OAuth state token has already been used or is invalid (replay rejected).");
    replayErr.statusCode = 400;
    throw replayErr;
  }

  const intent = decodedState.intent || "register";
  const targetUserId = decodedState.userId || null;
  let githubUser = null;
  let capturedRepoAccessToken = "";
  let grantedScopes = "";

  // Strict check: Simulation must NEVER run in hardened envs (staging or production)
  if (isHardened && (code.startsWith("sim_") || code.startsWith("test_"))) {
    const err = new Error("Development simulation is strictly forbidden in staging and production. Real GitHub OAuth authorization is required.");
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
    const effectiveRedirectUri = configuredCallback || decodedState.redirectUri || String(redirectUri || "").trim();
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
    grantedScopes = String(tokenData.scope || "").trim();
    if (!accessToken) {
      const err = new Error("No access token returned by GitHub authorization server");
      err.statusCode = 502;
      throw err;
    }

    // 3. Fetch authenticated user profile using token (bounded timeout + standard GitHub API headers)
    try {
      const apiBase = String(process.env.GITHUB_API_BASE_URL || "https://api.github.com").trim().replace(/\/+$/, "");
      const abortCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), 10000) : null;
      let userResponse;
      try {
        userResponse = await fetch(`${apiBase}/user`, {
          headers: {
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": "HackHub-AI",
          },
          ...(abortCtrl ? { signal: abortCtrl.signal } : {}),
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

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
          const emailCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          const emailTimer = emailCtrl ? setTimeout(() => emailCtrl.abort(), 10000) : null;
          let emailsResponse;
          try {
            emailsResponse = await fetch(`${apiBase}/user/emails`, {
              headers: {
                Accept: "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                Authorization: `Bearer ${accessToken}`,
                "User-Agent": "HackHub-AI",
              },
              ...(emailCtrl ? { signal: emailCtrl.signal } : {}),
            });
          } finally {
            if (emailTimer) clearTimeout(emailTimer);
          }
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
    if (isHardened) {
      const err = new Error("GitHub OAuth is not configured on the server. Real OAuth is required in staging and production.");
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

  if (intent === "repo_access" && targetUserId) {
    const existingUser = await User.findById(targetUserId).select("githubId githubUserId githubUsername githubVerified").lean();
    if (!existingUser) {
      const userErr = new Error("Authenticated user account was not found.");
      userErr.statusCode = 404;
      throw userErr;
    }
    const linkedId = String(existingUser?.githubId || existingUser?.githubUserId || "").trim();
    const numericIdStr = String(githubUser.id).trim();
    if (linkedId && linkedId !== numericIdStr) {
      const mismatchErr = new Error(
        `GitHub account mismatch: authorized @${githubUser.username} (ID #${numericIdStr}), but your HackHub account is linked to GitHub ID #${linkedId}.`
      );
      mismatchErr.statusCode = 403;
      throw mismatchErr;
    }
    if (!linkedId && existingLinked && String(existingLinked._id) !== String(targetUserId)) {
      const conflictErr = new Error(
        `This GitHub account (@${githubUser.username}) is already linked to another HackHub account.`
      );
      conflictErr.statusCode = 409;
      throw conflictErr;
    }

    const identityUpdate = {
      githubId: numericIdStr,
      githubUserId: numericIdStr,
      githubUsername: githubUser.username,
      githubProfileUrl: githubUser.profileUrl || `https://github.com/${githubUser.username}`,
      githubAvatarUrl: githubUser.avatarUrl || existingUser?.githubAvatarUrl || "",
      githubVerified: true,
      githubVerifiedAt: existingUser?.githubVerified ? undefined : new Date(),
    };
    if (!identityUpdate.githubVerifiedAt) delete identityUpdate.githubVerifiedAt;

    if (capturedRepoAccessToken) {
      const scopeTokens = grantedScopes.split(/[\s,]+/).filter(Boolean);
      const hasRepoScope = scopeTokens.includes("repo");
      if (!hasRepoScope) {
        const scopeErr = new Error(
          `GitHub did not grant the required 'repo' scope for private repository access (granted: '${grantedScopes || "none"}').`
        );
        scopeErr.statusCode = 400;
        throw scopeErr;
      }
      await User.findByIdAndUpdate(targetUserId, {
        $set: {
          ...identityUpdate,
          githubAccessTokenEncrypted: encryptGithubToken(capturedRepoAccessToken),
          githubTokenScope: grantedScopes,
          githubTokenUpdatedAt: new Date(),
        },
      });
    } else if (!linkedId || !existingUser.githubVerified) {
      await User.findByIdAndUpdate(targetUserId, {
        $set: identityUpdate,
      });
    }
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
async function resolveTeamGithubTokens({ actorUserId = null, team = null } = {}) {
  const candidates = [];
  if (actorUserId) candidates.push(String(actorUserId));
  if (team?.leader) candidates.push(String(team.leader._id || team.leader));
  for (const m of team?.members || []) {
    candidates.push(String(m.user?._id || m.user || m._id || m));
  }
  const uniqueIds = Array.from(new Set(candidates.filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  const users = await User.find({
    _id: { $in: uniqueIds },
    githubAccessTokenEncrypted: { $exists: true, $ne: "" },
  }).select("+githubAccessTokenEncrypted githubId githubUserId githubVerified").lean();
  const tokens = [];
  for (const uid of uniqueIds) {
    const match = users.find((u) => String(u._id) === uid);
    if (match?.githubVerified === false) continue;
    if (match?.githubAccessTokenEncrypted) {
      const dec = decryptGithubToken(match.githubAccessTokenEncrypted);
      if (dec) {
        tokens.push({
          userId: uid,
          githubId: String(match.githubId || match.githubUserId || "").trim() || undefined,
          token: dec,
        });
      }
    }
  }
  return tokens;
}

async function resolveTeamGithubToken(opts = {}) {
  const tokens = await resolveTeamGithubTokens(opts);
  return tokens[0]?.token || "";
}

async function getRepoAccessStatus(userId) {
  const u = await User.findById(userId)
    .select("+githubAccessTokenEncrypted githubId githubUserId githubUsername githubVerified githubTokenScope githubTokenUpdatedAt")
    .lean();
  const numericGithubId = String(u?.githubId || u?.githubUserId || "").trim();
  return {
    githubId: numericGithubId,
    githubVerified: Boolean(u?.githubVerified && numericGithubId),
    githubUsername: u?.githubUsername || "",
    hasPrivateRepoAccess: Boolean(u?.githubAccessTokenEncrypted),
    scope: u?.githubTokenScope || "",
    updatedAt: u?.githubTokenUpdatedAt || null,
  };
}

async function disconnectGithubRepoAccess(userId) {
  let revokedOnGithub = false;
  const clientId = String(process.env.GITHUB_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.GITHUB_CLIENT_SECRET || "").trim();
  if (clientId && clientSecret) {
    try {
      const plainToken = await getDecryptedGithubToken(userId);
      if (plainToken) {
        const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
        const revRes = await fetch(`https://api.github.com/applications/${clientId}/grant`, {
          method: "DELETE",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Basic ${basic}`,
            "Content-Type": "application/json",
            "User-Agent": "HackHub-AI",
          },
          body: JSON.stringify({ access_token: plainToken }),
        });
        revokedOnGithub = revRes.status === 204 || revRes.ok;
      }
    } catch (_) {}
  }
  await User.findByIdAndUpdate(userId, {
    $set: {
      githubAccessTokenEncrypted: "",
      githubTokenScope: "",
      githubTokenUpdatedAt: null,
    },
  });
  return { success: true, revokedOnGithub };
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
  resolveTeamGithubTokens,
  getRepoAccessStatus,
  disconnectGithubRepoAccess,
  validateFrontendRedirect,
};
