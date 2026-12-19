// =============================================
//   HackHub AI — Lightweight Bounded Rate Limiter
// =============================================
// Pure-Node sliding/fixed-window rate limiting middleware with
// bounded memory, standard RateLimit-* / Retry-After headers,
// and configurable key extraction (IP + user ID).
// =============================================

const stores = [];

function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 60,
  keyPrefix = "rl",
  keyGenerator = null,
  message = "Too many requests. Please try again later.",
  maxEntries = 10000,
} = {}) {
  const hits = new Map();
  stores.push(hits);

  return function rateLimitMiddleware(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === "true" && process.env.NODE_ENV === "test") {
      return next();
    }

    const now = Date.now();
    // Periodic opportunistic sweep to prevent unbounded growth
    if (hits.size > maxEntries) {
      for (const [k, entry] of hits.entries()) {
        if (entry.resetAt <= now || hits.size > maxEntries) {
          hits.delete(k);
          if (hits.size <= Math.floor(maxEntries * 0.8)) break;
        }
      }
    }

    const ip =
      req.ip ||
      req.socket?.remoteAddress ||
      req.connection?.remoteAddress ||
      "unknown";
    const clientIp = String(ip).trim();
    const userPart = req.user?._id ? String(req.user._id) : "anon";
    const rawKey = typeof keyGenerator === "function"
      ? String(keyGenerator(req) || `${clientIp}:${userPart}`)
      : `${keyPrefix}:${clientIp}:${userPart}`;

    let entry = hits.get(rawKey);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
    }
    entry.count += 1;
    hits.set(rawKey, entry);

    const remaining = Math.max(0, max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    if (typeof res.setHeader === "function") {
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(remaining));
      res.setHeader("X-RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));
    }

    if (entry.count > max) {
      if (typeof res.setHeader === "function") {
        res.setHeader("Retry-After", String(retryAfterSec));
      }
      return res.status(429).json({
        success: false,
        errorCode: "RATE_LIMIT_EXCEEDED",
        message,
        retryAfterSeconds: retryAfterSec,
      });
    }

    return next();
  };
}

function resetRateLimitStores() {
  for (const store of stores) {
    store.clear();
  }
}

const authRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: "auth",
  message: "Too many authentication attempts. Please try again in a few minutes.",
});

const paymentRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: "pay",
  message: "Too many payment requests. Please wait before retrying.",
});

const webhookRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: "webhook",
  message: "Webhook rate limit exceeded.",
});

const githubRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyPrefix: "github",
  message: "Too many GitHub API requests. Please wait before retrying.",
});

const evaluationRateLimit = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 40,
  keyPrefix: "ai_eval",
  message: "Too many evaluation requests. Please wait before triggering another evaluation.",
});

const executionRateLimit = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 30,
  keyPrefix: "exec",
  message: "Too many code execution requests. Please wait before queuing more runs.",
});

module.exports = {
  createRateLimiter,
  resetRateLimitStores,
  authRateLimit,
  paymentRateLimit,
  webhookRateLimit,
  githubRateLimit,
  evaluationRateLimit,
  executionRateLimit,
};
