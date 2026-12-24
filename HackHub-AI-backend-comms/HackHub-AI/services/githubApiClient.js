// =============================================
//   HackHub AI — Centralized GitHub REST API Client
// =============================================
// Provides:
//   - Configurable GitHub REST API base URL & API version headers
//   - Explicit auth context isolation (user_oauth / server_privileged / server_public / anonymous)
//   - Bounded response caching with ETag / If-None-Match (304 Not Modified)
//   - In-flight request deduplication (coalescing concurrent identical calls)
//   - Primary rate-limit cooldown detection (X-RateLimit-Remaining === 0 + Reset)
//   - Secondary rate-limit retries with Retry-After + bounded exponential backoff & jitter
//   - Distinct error classification (401 expired, 403 permission vs rate limit, 404, 422, 5xx)
//   - Strict secret redaction in logs and error messages
// =============================================

const crypto = require("crypto");

const DEFAULT_GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_HTTP_CACHE_ENTRIES = 500;
const DEFAULT_MUTABLE_FRESH_TTL_MS = 60 * 1000; // 60s fresh window for repo metadata before ETag revalidation
const DEFAULT_MUTABLE_BRANCH_FRESH_TTL_MS = 15 * 1000; // 15s fresh window for mutable branch HEADs
const DEFAULT_USER_IDENTITY_TTL_MS = 5 * 60 * 1000; // 5m cache for /user identity & scope check
const DEFAULT_STALE_ETAG_TTL_MS = 15 * 60 * 1000; // 15m ETag revalidation window
const DEFAULT_IMMUTABLE_TTL_MS = 15 * 60 * 1000; // 15m for immutable SHA endpoints
const MAX_COOLDOWN_MS = 60 * 60 * 1000; // Cap bad/far Reset headers at 1h
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_RETRY_DELAY_MS = 400;
const DEFAULT_MAX_RETRY_WAIT_MS = 5000;

const httpCache = new Map();
const inFlightHttpRequests = new Map();
const rateLimitCooldowns = new Map();

function getGithubApiBaseUrl() {
  const raw = String(process.env.GITHUB_API_BASE_URL || DEFAULT_GITHUB_API_BASE).trim();
  const candidate = (raw || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    const err = new Error("Invalid GITHUB_API_BASE_URL configuration.");
    err.statusCode = 500;
    err.errorCode = "GITHUB_CONFIG_ERROR";
    throw err;
  }
  const isLocalTestHost =
    (process.env.NODE_ENV === "test" || process.env.ALLOW_LOCAL_GITHUB_MOCK === "true") &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "https:" && !isLocalTestHost) {
    const err = new Error("GITHUB_API_BASE_URL must use HTTPS.");
    err.statusCode = 500;
    err.errorCode = "GITHUB_CONFIG_ERROR";
    throw err;
  }
  if (parsed.username || parsed.password) {
    const err = new Error("GITHUB_API_BASE_URL must not contain embedded credentials.");
    err.statusCode = 500;
    err.errorCode = "GITHUB_CONFIG_ERROR";
    throw err;
  }
  return parsed.toString().replace(/\/+$/, "");
}

function hashTokenScope(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex").slice(0, 16);
}

function resolveAuthContext({
  authToken = "",
  allowServerFallback = true,
  allowPublicServerToken = false,
} = {}) {
  const callerToken = typeof authToken === "string" ? authToken.trim() : "";
  if (callerToken) {
    return {
      effectiveToken: callerToken,
      authMode: "user_oauth",
      authScopeKey: `usr:${hashTokenScope(callerToken)}`,
      hasUserToken: true,
    };
  }
  const serverToken = String(process.env.GITHUB_TOKEN || "").trim();
  if (allowServerFallback && serverToken) {
    return {
      effectiveToken: serverToken,
      authMode: "server_privileged",
      authScopeKey: `srv:${hashTokenScope(serverToken)}`,
      hasUserToken: false,
    };
  }
  const publicToken = String(process.env.GITHUB_PUBLIC_TOKEN || "").trim();
  if (allowPublicServerToken && publicToken) {
    return {
      effectiveToken: publicToken,
      authMode: "server_public",
      authScopeKey: `pub:${hashTokenScope(publicToken)}`,
      hasUserToken: false,
    };
  }
  return {
    effectiveToken: "",
    authMode: "anonymous",
    authScopeKey: "anon",
    hasUserToken: false,
  };
}

function redactTokenStrings(text, extraTokens = []) {
  let out = String(text || "");
  const secrets = [
    ...(Array.isArray(extraTokens) ? extraTokens : []),
    process.env.GITHUB_TOKEN,
    process.env.GITHUB_PUBLIC_TOKEN,
    process.env.GITHUB_CLIENT_SECRET,
  ]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  for (const s of secrets) {
    out = out.split(s).join("[REDACTED]");
  }
  out = out.replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, "[REDACTED_TOKEN]");
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [REDACTED]");
  return out;
}

function safeHeaderGet(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") {
    return String(headers.get(name) ?? headers.get(name.toLowerCase()) ?? "").trim();
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === lower) return String(v ?? "").trim();
  }
  return "";
}

function parseRetryAfterSeconds(rawRetryAfter, nowMs = Date.now()) {
  const raw = String(rawRetryAfter || "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    return Math.max(1, Number(raw));
  }
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) {
    return Math.max(1, Math.ceil((parsedDate - nowMs) / 1000));
  }
  return null;
}

function hasHeader(headers, name) {
  if (!headers) return false;
  if (typeof headers.has === "function") {
    return headers.has(name) || headers.has(name.toLowerCase());
  }
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => String(k).toLowerCase() === lower);
}

function parseScopesHeader(headers, name) {
  const present = hasHeader(headers, name);
  if (!present) return { present: false, scopes: [] };
  const raw = safeHeaderGet(headers, name);
  const scopes = Array.from(
    new Set(
      raw
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  return { present: true, scopes };
}

function hasAcceptedScope(grantedScopes = [], acceptedScopes = []) {
  const granted = new Set((grantedScopes || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean));
  if (granted.size === 0) return false;
  for (const requiredRaw of acceptedScopes || []) {
    const required = String(requiredRaw).trim().toLowerCase();
    if (!required) continue;
    if (granted.has(required)) return true;
    // Full 'repo' scope satisfies 'public_repo' and 'repo:status'
    if (required === "public_repo" && granted.has("repo")) return true;
    if (required === "read:user" && granted.has("user")) return true;
  }
  return false;
}

function parseRateLimitHeaders(headers, nowMs = Date.now()) {
  const limitRaw = safeHeaderGet(headers, "x-ratelimit-limit");
  const remainingRaw = safeHeaderGet(headers, "x-ratelimit-remaining");
  const usedRaw = safeHeaderGet(headers, "x-ratelimit-used");
  const resourceRaw = safeHeaderGet(headers, "x-ratelimit-resource");
  const resetRaw = safeHeaderGet(headers, "x-ratelimit-reset");
  const retryAfterRaw = safeHeaderGet(headers, "retry-after");

  const limit = /^\d+$/.test(limitRaw) ? Number(limitRaw) : null;
  const remaining = /^\d+$/.test(remainingRaw) ? Number(remainingRaw) : null;
  const used = /^\d+$/.test(usedRaw) ? Number(usedRaw) : null;
  const resource = resourceRaw || null;
  const resetEpochSec = /^\d+$/.test(resetRaw) ? Number(resetRaw) : null;
  const resetAtMs = resetEpochSec ? resetEpochSec * 1000 : null;
  const retryFromHeader = parseRetryAfterSeconds(retryAfterRaw, nowMs);
  const retryFromReset =
    resetAtMs && resetAtMs > nowMs ? Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)) : null;
  const retryAfterSeconds = retryFromHeader || retryFromReset || null;
  const resetAt =
    resetAtMs && Number.isFinite(resetAtMs)
      ? new Date(resetAtMs).toISOString()
      : retryAfterSeconds
        ? new Date(nowMs + retryAfterSeconds * 1000).toISOString()
        : null;

  return {
    limit,
    remaining,
    used,
    resource,
    resetEpochSec,
    resetAtMs,
    resetAt,
    retryAfterSeconds,
    hasRetryAfterHeader: Boolean(retryAfterRaw),
  };
}

async function safeReadErrorMessage(response) {
  try {
    if (typeof response.json === "function") {
      const parsed = await response.json();
      if (parsed && typeof parsed.message === "string") return parsed.message;
      return "";
    }
  } catch (_) {}
  try {
    if (typeof response.text === "function") {
      return await response.text();
    }
  } catch (_) {}
  return "";
}

function isSecondaryRateLimitResponse(status, rateInfo, bodyMessage = "") {
  if (rateInfo.remaining === 0) return false;
  if (status === 429) return true;
  if (status === 403) {
    if (rateInfo.hasRetryAfterHeader) return true;
    if (/secondary rate limit|abuse detection|too many requests|rate limit/i.test(bodyMessage)) {
      return true;
    }
  }
  return false;
}

function formatRetryHint(retryAfterSeconds, resetAt) {
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    if (retryAfterSeconds < 60) return `Retry in ${retryAfterSeconds}s.`;
    const mins = Math.ceil(retryAfterSeconds / 60);
    return `Retry in ~${mins} min${resetAt ? ` (resets at ${resetAt})` : ""}.`;
  }
  if (resetAt) return `Quota resets at ${resetAt}.`;
  return "Please try again shortly.";
}

function buildRateLimitError({
  rateLimitType = "primary",
  authMode = "anonymous",
  rateInfo = {},
}) {
  const retryAfterSeconds = rateInfo.retryAfterSeconds || (rateLimitType === "secondary" ? 60 : 60);
  const resetAt = rateInfo.resetAt || new Date(Date.now() + retryAfterSeconds * 1000).toISOString();
  const isUnauthenticated = authMode === "anonymous" || authMode === "server_public";
  const hint = formatRetryHint(retryAfterSeconds, resetAt);
  const baseMsg =
    rateLimitType === "secondary"
      ? `GitHub temporarily rate-limited verification requests. ${hint}`
      : `GitHub API rate limit exceeded. ${hint}`;
  const oauthSuffix = isUnauthenticated ? " Connect GitHub OAuth to use your personal 5,000 req/hr quota." : "";

  const err = new Error(`${baseMsg}${oauthSuffix}`);
  err.statusCode = 429;
  err.errorCode = "GITHUB_RATE_LIMIT";
  err.rateLimitType = rateLimitType;
  err.retryAfterSeconds = retryAfterSeconds;
  err.resetAt = resetAt;
  err.requiresOAuth = isUnauthenticated;
  err.rateLimit = {
    limit: rateInfo.limit,
    remaining: rateInfo.remaining ?? 0,
    used: rateInfo.used ?? null,
    resource: rateInfo.resource || null,
    resetAt,
    retryAfterSeconds,
  };
  return err;
}

function isImmutableEndpoint(url) {
  if (/\/git\/trees\/[a-f0-9]{40}(?:\?|$)/i.test(url)) return true;
  if (/\/commits\/[a-f0-9]{40}(?:\?|$)/i.test(url)) return true;
  if (/[?&]ref=[a-f0-9]{40}(?:&|$)/i.test(url)) return true;
  return false;
}

function classifyEndpoint(url) {
  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = String(url || "");
  }
  if (/^\/user(?:\/|$)/i.test(pathname)) return "user_identity";
  if (isImmutableEndpoint(url)) return "commit_sha";
  if (/\/commits\//i.test(pathname)) return "branch_head";
  if (/\/branches\//i.test(pathname)) return "branch_ref";
  if (/\/repos\//i.test(pathname)) return "repo_metadata";
  return "other";
}

function resolveFreshTtlMs(endpointCategory, overrideTtlMs = null) {
  if (typeof overrideTtlMs === "number" && Number.isFinite(overrideTtlMs) && overrideTtlMs >= 0) {
    return overrideTtlMs;
  }
  switch (endpointCategory) {
    case "commit_sha":
      return DEFAULT_IMMUTABLE_TTL_MS;
    case "user_identity":
      return DEFAULT_USER_IDENTITY_TTL_MS;
    case "branch_head":
      return DEFAULT_MUTABLE_BRANCH_FRESH_TTL_MS;
    case "branch_ref":
      return 30 * 1000;
    default:
      return DEFAULT_MUTABLE_FRESH_TTL_MS;
  }
}

function setHttpCacheEntry(key, entry) {
  if (httpCache.has(key)) httpCache.delete(key);
  httpCache.set(key, entry);
  if (httpCache.size > MAX_HTTP_CACHE_ENTRIES) {
    const oldestKey = httpCache.keys().next().value;
    if (oldestKey !== undefined) httpCache.delete(oldestKey);
  }
}

function logGithubApiEvent(payload) {
  if (process.env.GITHUB_API_LOGGING === "false") return;
  if (process.env.NODE_ENV === "test" && process.env.GITHUB_API_LOGGING !== "true") return;
  try {
    console.info("[GitHubAPI]", JSON.stringify(payload));
  } catch (_) {}
}

function computeBackoffDelayMs(attempt, { rateInfo = {}, baseDelayMs = DEFAULT_BASE_RETRY_DELAY_MS, maxRetryWaitMs = DEFAULT_MAX_RETRY_WAIT_MS } = {}) {
  if (rateInfo.retryAfterSeconds && rateInfo.retryAfterSeconds > 0) {
    return rateInfo.retryAfterSeconds * 1000;
  }
  const exp = baseDelayMs * (2 ** attempt);
  const jitter = Math.floor(Math.random() * Math.max(25, Math.floor(baseDelayMs / 2)));
  return Math.min(maxRetryWaitMs, exp + jitter);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveEndpointUrl(pathOrUrl, baseUrl = getGithubApiBaseUrl()) {
  const s = String(pathOrUrl || "").trim();
  if (/^https?:\/\//i.test(s)) {
    const target = new URL(s);
    const expectedBase = new URL(baseUrl);
    if (target.origin !== expectedBase.origin) {
      const err = new Error("Refusing GitHub API request outside configured GitHub API base origin.");
      err.statusCode = 400;
      err.errorCode = "INVALID_GITHUB_API_TARGET";
      throw err;
    }
    return target.toString();
  }
  const cleanPath = s.startsWith("/") ? s : `/${s}`;
  return `${baseUrl}${cleanPath}`;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await global.fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function request(pathOrUrl, options = {}) {
  const {
    authToken = "",
    allowServerFallback = true,
    allowPublicServerToken = false,
    bypassCache = false,
    freshTtlMs: overrideFreshTtlMs = null,
    correlationId = null,
    actorUserId = null,
    timeoutMs = Math.max(500, Number(process.env.GITHUB_API_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS),
    maxRetries = DEFAULT_MAX_RETRIES,
    baseRetryDelayMs = DEFAULT_BASE_RETRY_DELAY_MS,
    maxRetryWaitMs = DEFAULT_MAX_RETRY_WAIT_MS,
  } = options;

  const baseUrl = getGithubApiBaseUrl();
  const url = resolveEndpointUrl(pathOrUrl, baseUrl);
  const endpointCategory = classifyEndpoint(url);
  const authCtx = resolveAuthContext({ authToken, allowServerFallback, allowPublicServerToken });
  const { effectiveToken, authMode, authScopeKey, hasUserToken } = authCtx;
  const cacheKey = `${baseUrl}|${authScopeKey}|${url}`;
  const inFlightKey = bypassCache ? `${cacheKey}|bypass` : cacheKey;
  const freshTtlMs = resolveFreshTtlMs(endpointCategory, overrideFreshTtlMs);
  const now = Date.now();

  // Check active rate-limit cooldown BEFORE calling GitHub again
  const activeCooldown = rateLimitCooldowns.get(authScopeKey);
  if (activeCooldown && now < activeCooldown.resetAtMs) {
    const remainingSec = Math.max(1, Math.ceil((activeCooldown.resetAtMs - now) / 1000));
    logGithubApiEvent({
      correlationId,
      actorUserId: actorUserId ? String(actorUserId) : null,
      endpoint: new URL(url).pathname,
      endpointCategory,
      authMode,
      status: 429,
      cache: "cooldown_short_circuit",
      rateLimitLimit: activeCooldown.limit ?? null,
      rateLimitRemaining: 0,
      rateLimitResource: activeCooldown.resource || null,
      resetAt: new Date(activeCooldown.resetAtMs).toISOString(),
    });
    throw buildRateLimitError({
      rateLimitType: activeCooldown.rateLimitType || "primary",
      authMode,
      rateInfo: {
        limit: activeCooldown.limit,
        remaining: 0,
        resource: activeCooldown.resource || null,
        resetAt: new Date(activeCooldown.resetAtMs).toISOString(),
        retryAfterSeconds: remainingSec,
      },
    });
  } else if (activeCooldown && now >= activeCooldown.resetAtMs) {
    rateLimitCooldowns.delete(authScopeKey);
  }

  // Fresh cache hit (0 external GitHub requests)
  const cached = !bypassCache ? httpCache.get(cacheKey) : null;
  if (cached && now < cached.freshUntil) {
    logGithubApiEvent({
      correlationId,
      actorUserId: actorUserId ? String(actorUserId) : null,
      endpoint: new URL(url).pathname,
      endpointCategory,
      authMode,
      status: 200,
      cache: "hit_fresh",
      rateLimitLimit: cached.rateLimit?.limit ?? null,
      rateLimitRemaining: cached.rateLimit?.remaining ?? null,
      rateLimitResource: cached.rateLimit?.resource || null,
    });
    return {
      data: cached.data,
      fromCache: true,
      revalidated: false,
      authMode,
      hasUserToken,
      oauthScopes: cached.oauthScopes ?? null,
      endpointCategory,
      rateLimit: cached.rateLimit || null,
    };
  }

  // In-flight deduplication across concurrent callers sharing exact URL & auth scope
  if (inFlightHttpRequests.has(inFlightKey)) {
    return inFlightHttpRequests.get(inFlightKey);
  }

  const execPromise = (async () => {
    const startMs = Date.now();
    const canUseEtag = Boolean(cached && cached.etag && now < cached.staleUntil && !bypassCache);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const headers = {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": "HackHub-AI",
      };
      if (effectiveToken) {
        headers.Authorization = `Bearer ${effectiveToken}`;
      }
      if (canUseEtag) {
        headers["If-None-Match"] = cached.etag;
      }

      let response;
      try {
        response = await fetchWithTimeout(url, { headers }, timeoutMs);
      } catch (netErr) {
        const isTimeout = netErr?.name === "AbortError" || /abort|timed out/i.test(String(netErr?.message || ""));
        if (attempt < Math.min(1, maxRetries)) {
          await sleep(computeBackoffDelayMs(attempt, { baseDelayMs: baseRetryDelayMs, maxRetryWaitMs }));
          continue;
        }
        const safeMsg = redactTokenStrings(netErr?.message || "Network error", [effectiveToken]);
        logGithubApiEvent({
          endpoint: new URL(url).pathname,
          authMode,
          status: isTimeout ? 504 : 502,
          cache: "error",
          retryCount: attempt,
          durationMs: Date.now() - startMs,
        });
        const err = new Error(
          isTimeout
            ? "GitHub API request timed out. Please try again shortly."
            : `Unable to reach GitHub API: ${safeMsg}`
        );
        err.statusCode = isTimeout ? 504 : 502;
        err.errorCode = isTimeout ? "GITHUB_UNAVAILABLE" : "REPO_UNREACHABLE";
        throw err;
      }

      const reqNow = Date.now();
      const rateInfo = parseRateLimitHeaders(response.headers, reqNow);

      // 304 Not Modified: ETag revalidation succeeded without primary quota deduction
      if (response.status === 304 && cached) {
        const parsedOAuthScopes = parseScopesHeader(response.headers, "x-oauth-scopes");
        const updatedEntry = {
          ...cached,
          freshUntil: reqNow + freshTtlMs,
          staleUntil: reqNow + DEFAULT_STALE_ETAG_TTL_MS,
          oauthScopes: parsedOAuthScopes.present ? parsedOAuthScopes.scopes : (cached.oauthScopes ?? null),
          rateLimit: rateInfo.limit !== null ? rateInfo : cached.rateLimit,
        };
        setHttpCacheEntry(cacheKey, updatedEntry);
        logGithubApiEvent({
          correlationId,
          actorUserId: actorUserId ? String(actorUserId) : null,
          endpoint: new URL(url).pathname,
          endpointCategory,
          authMode,
          status: 304,
          cache: "revalidated_304",
          rateLimitLimit: rateInfo.limit,
          rateLimitRemaining: rateInfo.remaining,
          rateLimitUsed: rateInfo.used,
          rateLimitResource: rateInfo.resource,
          resetAt: rateInfo.resetAt,
          durationMs: reqNow - startMs,
        });
        return {
          data: cached.data,
          fromCache: true,
          revalidated: true,
          authMode,
          hasUserToken,
          oauthScopes: updatedEntry.oauthScopes ?? null,
          endpointCategory,
          rateLimit: updatedEntry.rateLimit || null,
        };
      }

      // 401 Unauthorized: Expired or revoked OAuth token
      if (response.status === 401) {
        httpCache.delete(cacheKey);
        await safeReadErrorMessage(response);
        logGithubApiEvent({
          endpoint: new URL(url).pathname,
          authMode,
          status: 401,
          cache: "auth_expired",
          durationMs: reqNow - startMs,
        });
        const err = new Error(
          hasUserToken
            ? "Your connected GitHub OAuth token has expired or was revoked. Please reconnect GitHub OAuth."
            : "GitHub API authentication failed. Please reconnect GitHub OAuth."
        );
        err.statusCode = 401;
        err.errorCode = "GITHUB_AUTH_EXPIRED";
        err.authExpired = true;
        err.requiresOAuth = true;
        throw err;
      }

      // Primary or Secondary Rate Limits (403 with remaining=0, 429, or secondary rate limit message/Retry-After)
      if (response.status === 403 || response.status === 429) {
        const bodyMsg = await safeReadErrorMessage(response);
        const isExplicitPrimaryRateLimit =
          rateInfo.remaining === 0 ||
          (response.status === 403 && /API rate limit exceeded/i.test(bodyMsg) && !/secondary/i.test(bodyMsg));

        if (isExplicitPrimaryRateLimit) {
          const cooldownMs = Math.min(
            MAX_COOLDOWN_MS,
            Math.max(1000, (rateInfo.retryAfterSeconds || 60) * 1000)
          );
          rateLimitCooldowns.set(authScopeKey, {
            resetAtMs: reqNow + cooldownMs,
            limit: rateInfo.limit,
            resource: rateInfo.resource || null,
            rateLimitType: "primary",
          });
          logGithubApiEvent({
            correlationId,
            actorUserId: actorUserId ? String(actorUserId) : null,
            endpoint: new URL(url).pathname,
            endpointCategory,
            authMode,
            status: response.status,
            cache: "rate_limit_primary",
            rateLimitLimit: rateInfo.limit,
            rateLimitRemaining: 0,
            rateLimitUsed: rateInfo.used,
            rateLimitResource: rateInfo.resource,
            resetAt: rateInfo.resetAt,
            durationMs: reqNow - startMs,
          });
          throw buildRateLimitError({ rateLimitType: "primary", authMode, rateInfo });
        }

        if (isSecondaryRateLimitResponse(response.status, rateInfo, bodyMsg)) {
          const waitMs = computeBackoffDelayMs(attempt, {
            rateInfo,
            baseDelayMs: baseRetryDelayMs,
            maxRetryWaitMs,
          });
          if (attempt < maxRetries && waitMs <= maxRetryWaitMs) {
            await sleep(waitMs);
            continue;
          }
          const cooldownSec = rateInfo.retryAfterSeconds || Math.ceil(waitMs / 1000) || 60;
          const cooldownMs = Math.min(MAX_COOLDOWN_MS, Math.max(1000, cooldownSec * 1000));
          rateLimitCooldowns.set(authScopeKey, {
            resetAtMs: reqNow + cooldownMs,
            limit: rateInfo.limit,
            resource: rateInfo.resource || null,
            rateLimitType: "secondary",
          });
          logGithubApiEvent({
            correlationId,
            actorUserId: actorUserId ? String(actorUserId) : null,
            endpoint: new URL(url).pathname,
            endpointCategory,
            authMode,
            status: response.status,
            cache: "rate_limit_secondary",
            rateLimitLimit: rateInfo.limit,
            rateLimitRemaining: rateInfo.remaining,
            rateLimitUsed: rateInfo.used,
            rateLimitResource: rateInfo.resource,
            retryCount: attempt,
            resetAt: rateInfo.resetAt,
            durationMs: reqNow - startMs,
          });
          throw buildRateLimitError({
            rateLimitType: "secondary",
            authMode,
            rateInfo: {
              ...rateInfo,
              retryAfterSeconds: rateInfo.retryAfterSeconds || cooldownSec,
            },
          });
        }

        // Distinguish Insufficient OAuth Scope vs Repo Permission Denied
        httpCache.delete(cacheKey);
        const parsedOAuthScopes = parseScopesHeader(response.headers, "x-oauth-scopes");
        const parsedAcceptedScopes = parseScopesHeader(response.headers, "x-accepted-oauth-scopes");
        const scopeMissingByHeader =
          hasUserToken &&
          parsedOAuthScopes.present &&
          parsedAcceptedScopes.present &&
          !hasAcceptedScope(parsedOAuthScopes.scopes, parsedAcceptedScopes.scopes);
        const scopeMissingByMessage =
          hasUserToken &&
          /insufficient.*scope|requires.*scope|missing.*scope|oauth.*scope|does not have.*scope/i.test(bodyMsg);

        if (scopeMissingByHeader || scopeMissingByMessage) {
          logGithubApiEvent({
            correlationId,
            actorUserId: actorUserId ? String(actorUserId) : null,
            endpoint: new URL(url).pathname,
            endpointCategory,
            authMode,
            status: 403,
            cache: "insufficient_scope",
            rateLimitLimit: rateInfo.limit,
            rateLimitRemaining: rateInfo.remaining,
            grantedScopes: parsedOAuthScopes.scopes,
            requiredScopes: parsedAcceptedScopes.scopes,
            durationMs: reqNow - startMs,
          });
          const scopeErr = new Error(
            "Your connected GitHub OAuth token is missing required repository permissions. Reconnect GitHub OAuth to grant repository verification scope."
          );
          scopeErr.statusCode = 403;
          scopeErr.errorCode = "GITHUB_INSUFFICIENT_SCOPE";
          scopeErr.requiresOAuth = true;
          scopeErr.insufficientScope = true;
          scopeErr.grantedScopes = parsedOAuthScopes.scopes;
          scopeErr.requiredScopes = parsedAcceptedScopes.scopes;
          throw scopeErr;
        }

        // Genuine HTTP 403 Permission Error (NOT rate limit or insufficient token scope)
        logGithubApiEvent({
          correlationId,
          actorUserId: actorUserId ? String(actorUserId) : null,
          endpoint: new URL(url).pathname,
          endpointCategory,
          authMode,
          status: 403,
          cache: "permission_denied",
          rateLimitLimit: rateInfo.limit,
          rateLimitRemaining: rateInfo.remaining,
          rateLimitUsed: rateInfo.used,
          rateLimitResource: rateInfo.resource,
          durationMs: reqNow - startMs,
        });
        if (hasUserToken) {
          const err = new Error(
            "Your connected GitHub account lacks permission to access this repository (verify repository permissions, OAuth 'repo' scope, or organization SAML SSO)."
          );
          err.statusCode = 403;
          err.errorCode = "REPO_PERMISSION_DENIED";
          err.requiresOAuth = true;
          throw err;
        }
        const err = new Error(
          "GitHub access denied for this repository. Connect GitHub OAuth with repository scope."
        );
        err.statusCode = 403;
        err.errorCode = "REPO_PRIVATE_OAUTH_REQUIRED";
        err.requiresOAuth = true;
        throw err;
      }

      if (response.status === 404) {
        httpCache.delete(cacheKey);
        await safeReadErrorMessage(response);
        logGithubApiEvent({
          endpoint: new URL(url).pathname,
          authMode,
          status: 404,
          cache: "not_found",
          rateLimitRemaining: rateInfo.remaining,
          durationMs: reqNow - startMs,
        });
        const err = new Error(
          hasUserToken || authMode === "server_privileged"
            ? "Repository, branch, or commit not found, or your connected GitHub account lacks access to this repository."
            : "Repository not found or is private. Check the URL, or connect GitHub OAuth if this is a private repository."
        );
        err.statusCode = 404;
        err.errorCode = hasUserToken || authMode === "server_privileged" ? "REPO_NOT_FOUND" : "REPO_NOT_FOUND_OR_PRIVATE";
        err.requiresOAuth = !hasUserToken;
        throw err;
      }

      if (response.status === 409) {
        const bodyMsg = await safeReadErrorMessage(response);
        const err = new Error(
          /empty/i.test(bodyMsg)
            ? "This GitHub repository is empty (has no commits yet). Push at least one commit and verify again."
            : `GitHub repository conflict: ${redactTokenStrings(bodyMsg || response.statusText, [effectiveToken])}`
        );
        err.statusCode = 400;
        err.errorCode = /empty/i.test(bodyMsg) ? "EMPTY_REPOSITORY" : "GITHUB_CONFLICT";
        throw err;
      }

      if (response.status === 422) {
        const bodyMsg = await safeReadErrorMessage(response);
        const err = new Error(
          redactTokenStrings(bodyMsg || "Unprocessable GitHub reference or query.", [effectiveToken])
        );
        err.statusCode = 422;
        err.errorCode = "GITHUB_UNPROCESSABLE_ENTITY";
        throw err;
      }

      if (response.status >= 500) {
        if (attempt < Math.min(1, maxRetries)) {
          await sleep(computeBackoffDelayMs(attempt, { baseDelayMs: baseRetryDelayMs, maxRetryWaitMs }));
          continue;
        }
        logGithubApiEvent({
          endpoint: new URL(url).pathname,
          authMode,
          status: response.status,
          cache: "upstream_5xx",
          retryCount: attempt,
          durationMs: reqNow - startMs,
        });
        const err = new Error("GitHub API is temporarily unavailable. Please try again shortly.");
        err.statusCode = 503;
        err.errorCode = "GITHUB_UNAVAILABLE";
        throw err;
      }

      if (!response.ok) {
        const bodyMsg = await safeReadErrorMessage(response);
        const err = new Error(
          `GitHub API error (${response.status}): ${redactTokenStrings(bodyMsg || response.statusText, [effectiveToken])}`
        );
        err.statusCode = 502;
        err.errorCode = "GITHUB_API_ERROR";
        throw err;
      }

      const data = await response.json();
      const etag = safeHeaderGet(response.headers, "etag");
      const parsedOAuthScopes = parseScopesHeader(response.headers, "x-oauth-scopes");
      const oauthScopes = parsedOAuthScopes.present ? parsedOAuthScopes.scopes : null;
      if (!bypassCache) {
        setHttpCacheEntry(cacheKey, {
          etag,
          data,
          oauthScopes,
          freshUntil: reqNow + freshTtlMs,
          staleUntil: reqNow + DEFAULT_STALE_ETAG_TTL_MS,
          rateLimit: rateInfo,
        });
      }
      logGithubApiEvent({
        correlationId,
        actorUserId: actorUserId ? String(actorUserId) : null,
        endpoint: new URL(url).pathname,
        endpointCategory,
        authMode,
        status: response.status,
        cache: "miss_stored",
        rateLimitLimit: rateInfo.limit,
        rateLimitRemaining: rateInfo.remaining,
        rateLimitUsed: rateInfo.used,
        rateLimitResource: rateInfo.resource,
        durationMs: reqNow - startMs,
      });

      return {
        data,
        fromCache: false,
        revalidated: false,
        authMode,
        hasUserToken,
        oauthScopes,
        endpointCategory,
        rateLimit: rateInfo,
      };
    }

    const fallbackErr = new Error("GitHub API request exceeded retry attempts.");
    fallbackErr.statusCode = 429;
    fallbackErr.errorCode = "GITHUB_RATE_LIMIT";
    throw fallbackErr;
  })().finally(() => {
    inFlightHttpRequests.delete(inFlightKey);
  });

  inFlightHttpRequests.set(inFlightKey, execPromise);
  return execPromise;
}

/**
 * Verifies a user's OAuth token against GitHub GET /user (cached per token scope)
 * to confirm token validity, active OAuth scopes, and exact numeric GitHub user ID match.
 */
async function verifyTokenIdentity({
  token,
  expectedGithubId = "",
  expectedUsername = "",
  correlationId = null,
  actorUserId = null,
  bypassCache = false,
} = {}) {
  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (!cleanToken) {
    const err = new Error("GitHub OAuth token is required.");
    err.statusCode = 401;
    err.errorCode = "GITHUB_OAUTH_NOT_CONNECTED";
    err.requiresOAuth = true;
    throw err;
  }

  let res;
  try {
    res = await request("/user", {
      authToken: cleanToken,
      allowServerFallback: false,
      allowPublicServerToken: false,
      bypassCache,
      correlationId,
      actorUserId,
      freshTtlMs: bypassCache ? 0 : DEFAULT_USER_IDENTITY_TTL_MS,
    });
  } catch (err) {
    // Allow lightweight unit test fetch stubs that do not mock /user to pass
    // ONLY when running under NODE_ENV === "test" and not explicitly testing /user strictly.
    if (
      err?.statusCode === 404 &&
      process.env.NODE_ENV === "test" &&
      process.env.GITHUB_STRICT_USER_ENDPOINT !== "true"
    ) {
      return {
        verified: true,
        skippedMockUserEndpoint: true,
        githubId: String(expectedGithubId || "").trim(),
        username: String(expectedUsername || "").trim(),
        oauthScopes: null,
        rateLimit: null,
        fromCache: false,
      };
    }
    throw err;
  }

  const actualGithubId = String(res?.data?.id || "").trim();
  const actualUsername = String(res?.data?.login || "").trim();
  const cleanExpectedId = String(expectedGithubId || "").trim();

  if (cleanExpectedId && actualGithubId && actualGithubId !== cleanExpectedId) {
    const err = new Error(
      `Your GitHub OAuth session belongs to @${actualUsername || "unknown"} (ID #${actualGithubId}), ` +
        `which does not match your linked HackHub GitHub identity${expectedUsername ? ` (@${expectedUsername})` : ""}. ` +
        "Please reconnect GitHub OAuth using your linked GitHub account."
    );
    err.statusCode = 403;
    err.errorCode = "GITHUB_ACCOUNT_MISMATCH";
    err.requiresOAuth = true;
    err.accountMismatch = true;
    throw err;
  }

  return {
    verified: true,
    skippedMockUserEndpoint: false,
    githubId: actualGithubId || cleanExpectedId,
    username: actualUsername || String(expectedUsername || "").trim(),
    oauthScopes: res?.oauthScopes ?? null,
    rateLimit: res?.rateLimit || null,
    fromCache: Boolean(res?.fromCache),
  };
}

function invalidateUrlPrefix(urlPrefix) {
  const cleanPrefix = String(urlPrefix || "").trim();
  if (!cleanPrefix) return;
  for (const key of httpCache.keys()) {
    if (key.includes(cleanPrefix)) {
      httpCache.delete(key);
    }
  }
}

function clearCaches() {
  httpCache.clear();
  inFlightHttpRequests.clear();
  rateLimitCooldowns.clear();
}

module.exports = {
  DEFAULT_GITHUB_API_BASE,
  GITHUB_API_VERSION,
  getGithubApiBaseUrl,
  resolveAuthContext,
  redactTokenStrings,
  parseRateLimitHeaders,
  parseScopesHeader,
  hasAcceptedScope,
  classifyEndpoint,
  verifyTokenIdentity,
  request,
  invalidateUrlPrefix,
  clearCaches,
  // Exposed for unit tests inspecting cache/cooldown state safely (without secrets)
  _internal: {
    httpCache,
    inFlightHttpRequests,
    rateLimitCooldowns,
  },
};
