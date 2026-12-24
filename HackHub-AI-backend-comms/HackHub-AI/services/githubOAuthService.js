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

function decryptGithubTokenResult(payload) {
  if (!payload || typeof payload !== "string") {
    return { ok: false, token: "", reason: "missing_token" };
  }
  const parts = payload.split(":");
  if (parts.length !== 3) {
    return { ok: false, token: "", reason: "malformed_token" };
  }
  let key;
  try {
    key = getTokenEncryptionKey();
  } catch (configErr) {
    return { ok: false, token: "", reason: "missing_encryption_key", error: configErr };
  }
  try {
    const iv = Buffer.from(parts[0], "hex");
    const tag = Buffer.from(parts[1], "hex");
    const enc = Buffer.from(parts[2], "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const token = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    if (!token) {
      return { ok: false, token: "", reason: "empty_decrypted_token" };
    }
    return { ok: true, token, reason: null };
  } catch (_) {
    return { ok: false, token: "", reason: "decryption_failed" };
  }
}

function decryptGithubToken(payload) {
  const res = decryptGithubTokenResult(payload);
  return res.ok ? res.token : "";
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
          githubTokenOwnerId: numericIdStr,
          githubTokenOwnerUsername: githubUser.username || "",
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
  const u = await User.findById(userId)
    .select("+githubAccessTokenEncrypted githubId githubUserId githubTokenScope githubTokenOwnerId")
    .lean();
  if (!u || !u.githubAccessTokenEncrypted) return "";
  const linkedId = String(u.githubId || u.githubUserId || "").trim();
  const ownerId = String(u.githubTokenOwnerId || "").trim();
  if (ownerId && linkedId && ownerId !== linkedId) return "";
  return decryptGithubToken(u.githubAccessTokenEncrypted);
}

/**
 * Strictly resolves ONLY the requesting actor's own GitHub OAuth token, verifies it decrypts cleanly,
 * verifies owner binding against linked GitHub ID (DB + cached GET /user), and validates OAuth scopes.
 * Never falls back to another HackHub user's token or anonymous requests.
 */
async function resolveActorGithubToken(
  actorUserId,
  {
    correlationId = null,
    bypassCache = false,
    requirePrivateRepo = false,
    verifyRemoteIdentity = true,
  } = {}
) {
  if (!actorUserId) {
    const err = new Error("Authentication required. Please log in and connect GitHub OAuth.");
    err.statusCode = 401;
    err.errorCode = "GITHUB_OAUTH_NOT_CONNECTED";
    err.requiresOAuth = true;
    throw err;
  }

  const u = await User.findById(actorUserId)
    .select(
      "+githubAccessTokenEncrypted githubId githubUserId githubUsername githubVerified githubTokenScope githubTokenUpdatedAt githubTokenOwnerId githubTokenOwnerUsername"
    )
    .lean();

  if (!u) {
    const err = new Error("User account not found. Please log in again.");
    err.statusCode = 401;
    err.errorCode = "GITHUB_OAUTH_NOT_CONNECTED";
    err.requiresOAuth = true;
    throw err;
  }

  const linkedGithubId = String(u.githubId || u.githubUserId || "").trim();
  const linkedUsername = String(u.githubUsername || "").trim();

  if (!u.githubAccessTokenEncrypted) {
    const msg = linkedGithubId
      ? `Your GitHub identity (@${linkedUsername || linkedGithubId}) is linked, but GitHub OAuth is not connected yet. Connect GitHub OAuth to verify repositories using your personal 5,000 req/hr quota.`
      : "GitHub OAuth is not connected for your account. Connect GitHub OAuth to verify repositories using your personal 5,000 req/hr quota.";
    const err = new Error(msg);
    err.statusCode = 401;
    err.errorCode = "GITHUB_OAUTH_NOT_CONNECTED";
    err.requiresOAuth = true;
    throw err;
  }

  const dec = decryptGithubTokenResult(u.githubAccessTokenEncrypted);
  if (!dec.ok) {
    if (dec.reason === "missing_encryption_key" && dec.error) {
      throw dec.error;
    }
    const err = new Error(
      "Your stored GitHub OAuth token could not be decrypted or has expired. Please reconnect GitHub OAuth."
    );
    err.statusCode = 401;
    err.errorCode = "GITHUB_AUTH_EXPIRED";
    err.authExpired = true;
    err.requiresOAuth = true;
    throw err;
  }

  const storedOwnerId = String(u.githubTokenOwnerId || "").trim();
  if (storedOwnerId && linkedGithubId && storedOwnerId !== linkedGithubId) {
    const err = new Error(
      `Stored GitHub OAuth session belongs to a different GitHub account than your linked identity${linkedUsername ? ` (@${linkedUsername})` : ""}. Please reconnect GitHub OAuth.`
    );
    err.statusCode = 403;
    err.errorCode = "GITHUB_ACCOUNT_MISMATCH";
    err.accountMismatch = true;
    err.requiresOAuth = true;
    throw err;
  }

  const githubApiClient = require("./githubApiClient");
  let remoteCheck = null;
  if (verifyRemoteIdentity !== false) {
    remoteCheck = await githubApiClient.verifyTokenIdentity({
      token: dec.token,
      expectedGithubId: linkedGithubId,
      expectedUsername: linkedUsername,
      correlationId,
      actorUserId: String(u._id),
      bypassCache,
    });

    if (
      !storedOwnerId &&
      remoteCheck?.verified &&
      !remoteCheck?.skippedMockUserEndpoint &&
      remoteCheck?.githubId &&
      (!linkedGithubId || remoteCheck.githubId === linkedGithubId)
    ) {
      User.findByIdAndUpdate(actorUserId, {
        $set: {
          githubTokenOwnerId: remoteCheck.githubId,
          githubTokenOwnerUsername: remoteCheck.username || linkedUsername || "",
        },
      }).catch(() => {});
    }
  }

  const dbScopes = String(u.githubTokenScope || "")
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const remoteScopes = remoteCheck?.oauthScopes;
  const effectiveScopes =
    remoteScopes !== null && remoteScopes !== undefined
      ? remoteScopes
      : dbScopes.length > 0
        ? dbScopes
        : null;

  if (effectiveScopes !== null) {
    const requiredScopes = requirePrivateRepo ? ["repo"] : ["repo", "public_repo"];
    if (!githubApiClient.hasAcceptedScope(effectiveScopes, requiredScopes)) {
      const scopeErr = new Error(
        "Your connected GitHub OAuth token does not have sufficient repository verification scope. Reconnect GitHub OAuth to authorize repository access."
      );
      scopeErr.statusCode = 403;
      scopeErr.errorCode = "GITHUB_INSUFFICIENT_SCOPE";
      scopeErr.requiresOAuth = true;
      scopeErr.insufficientScope = true;
      scopeErr.grantedScopes = effectiveScopes;
      scopeErr.requiredScopes = requiredScopes;
      throw scopeErr;
    }
  }

  return {
    token: dec.token,
    userId: String(u._id),
    githubId: remoteCheck?.githubId || linkedGithubId || storedOwnerId || "",
    githubUsername: remoteCheck?.username || linkedUsername || "",
    scopes: effectiveScopes || [],
    rateLimit: remoteCheck?.rateLimit || null,
  };
}

/**
 * Resolves valid OAuth tokens among team leader + members + requesting actor.
 * Intended strictly for post-submission / isolated execution worker cloning flows,
 * NOT as a silent fallback for another user during submission-time verification.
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
  }).select("+githubAccessTokenEncrypted githubId githubUserId githubVerified githubTokenOwnerId").lean();
  const tokens = [];
  for (const uid of uniqueIds) {
    const match = users.find((u) => String(u._id) === uid);
    if (match?.githubVerified === false) continue;
    const linkedId = String(match?.githubId || match?.githubUserId || "").trim();
    const ownerId = String(match?.githubTokenOwnerId || "").trim();
    if (ownerId && linkedId && ownerId !== linkedId) continue;
    if (match?.githubAccessTokenEncrypted) {
      const dec = decryptGithubToken(match.githubAccessTokenEncrypted);
      if (dec) {
        tokens.push({
          userId: uid,
          githubId: linkedId || undefined,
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
    .select(
      "+githubAccessTokenEncrypted githubId githubUserId githubUsername githubVerified githubTokenScope githubTokenUpdatedAt githubTokenOwnerId githubTokenOwnerUsername"
    )
    .lean();
  const numericGithubId = String(u?.githubId || u?.githubUserId || "").trim();
  const hasEncrypted = Boolean(u?.githubAccessTokenEncrypted);
  const dec = hasEncrypted ? decryptGithubTokenResult(u.githubAccessTokenEncrypted) : { ok: false, reason: "missing_token" };
  const ownerId = String(u?.githubTokenOwnerId || "").trim();
  const ownerMismatch = Boolean(ownerId && numericGithubId && ownerId !== numericGithubId);
  const scopeList = String(u?.githubTokenScope || "")
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const hasRepoScope = scopeList.includes("repo");
  const hasPublicRepoScope = hasRepoScope || scopeList.includes("public_repo");
  const hasValidToken = Boolean(hasEncrypted && dec.ok && !ownerMismatch);

  let authStatus = "not_connected";
  if (hasEncrypted) {
    if (dec.reason === "missing_encryption_key") authStatus = "server_misconfigured";
    else if (!dec.ok) authStatus = "needs_reconnect";
    else if (ownerMismatch) authStatus = "account_mismatch";
    else if (scopeList.length > 0 && !hasPublicRepoScope) authStatus = "insufficient_scope";
    else authStatus = "connected";
  }

  return {
    githubId: numericGithubId,
    githubVerified: Boolean(u?.githubVerified && numericGithubId),
    githubUsername: u?.githubUsername || "",
    oauthConnected: hasValidToken,
    hasPrivateRepoAccess: Boolean(hasValidToken && (scopeList.length === 0 || hasRepoScope)),
    hasUsableOAuthToken: Boolean(hasValidToken && (scopeList.length === 0 || hasPublicRepoScope)),
    tokenNeedsReconnect: Boolean(hasEncrypted && (!dec.ok || ownerMismatch || (scopeList.length > 0 && !hasPublicRepoScope))),
    authStatus,
    scope: u?.githubTokenScope || "",
    scopes: scopeList,
    tokenOwnerId: ownerId,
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
      githubTokenOwnerId: "",
      githubTokenOwnerUsername: "",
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
  decryptGithubTokenResult,
  getDecryptedGithubToken,
  resolveActorGithubToken,
  resolveTeamGithubToken,
  resolveTeamGithubTokens,
  getRepoAccessStatus,
  disconnectGithubRepoAccess,
  validateFrontendRedirect,
};
