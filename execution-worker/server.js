// =============================================
//   HackHub AI Execution Worker — Server
// =============================================
// Independent microservice for executing untrusted code
// in isolated disposable sandboxes.

require("dotenv").config();
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const express = require("express");
const cors = require("cors");
const { executeSandboxJob } = require("./services/sandboxRunner");
const { cancelJobProcesses } = require("./security/processManager");
const {
  getPreviewSessionStatus,
  stopPreviewSession,
  stopAllPreviewSessions,
  forwardHttpToPreviewSession,
} = require("./services/previewSessionManager");
const { validateCallbackUrl, createPinnedLookup } = require("./security/ssrfValidator");
const { getIsolationCapabilities } = require("./security/isolationRuntime");

const app = express();
const PORT = process.env.PORT || 5050;
const WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "";
const MAX_CACHED_JOBS = 200;
const MAX_CONCURRENT_JOBS = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS) || 2);

const activeAbortFlags = new Map();
let runningJobCount = 0;

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
if (process.env.BACKEND_INTERNAL_URL) {
  try {
    allowedOrigins.push(new URL(process.env.BACKEND_INTERNAL_URL).origin);
  } catch (_) {}
}

app.use(
  cors({
    origin(origin, cb) {
      // Server-to-server requests send no Origin header
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      const err = new Error("CORS origin rejected by execution worker.");
      err.statusCode = 403;
      err.code = "CORS_ORIGIN_FORBIDDEN";
      return cb(err);
    },
  })
);
app.use(express.json({ limit: "25mb" }));

// Bounded in-memory cache for recent job reports
const jobCache = new Map();
function cacheJob(jobId, data) {
  if (!jobCache.has(jobId) && jobCache.size >= MAX_CACHED_JOBS) {
    const oldest = jobCache.keys().next().value;
    if (oldest) jobCache.delete(oldest);
  }
  jobCache.set(jobId, data);
}

// Security token middleware (fail-closed everywhere unless explicit local dev flag)
function verifyWorkerSecret(req, res, next) {
  const secret = process.env.EXECUTION_WORKER_SECRET || WORKER_SECRET;
  const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
  const isHardened = nodeEnv === "production" || nodeEnv === "staging";
  if (!secret) {
    if (!isHardened && process.env.ALLOW_UNAUTH_LOCAL_DEV === "true") {
      return next();
    }
    return res.status(503).json({ success: false, error: "Execution worker secret not configured." });
  }
  const token = req.headers["x-execution-secret"];
  if (!token || !timingSafeEqualStr(token, secret)) {
    return res.status(401).json({ success: false, error: "Unauthorized: Invalid or missing execution worker secret." });
  }
  next();
}

// Bounded sliding-window rate limiter for /execute
const EXECUTE_RATE_WINDOW_MS = 15 * 60 * 1000;
const EXECUTE_RATE_MAX = Math.max(5, Number(process.env.EXECUTE_RATE_MAX) || 30);
const executeRateHits = new Map();

function rateLimitExecute(req, res, next) {
  if (process.env.DISABLE_RATE_LIMIT === "true" && process.env.NODE_ENV === "test") {
    return next();
  }
  const now = Date.now();
  if (executeRateHits.size > 5000) {
    for (const [k, v] of executeRateHits.entries()) {
      if (v.resetAt <= now || executeRateHits.size > 4000) executeRateHits.delete(k);
    }
  }
  const rawIp = (req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress || "unknown");
  const key = String(rawIp).split(",")[0].trim();
  let entry = executeRateHits.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + EXECUTE_RATE_WINDOW_MS };
  }
  entry.count += 1;
  executeRateHits.set(key, entry);
  if (entry.count > EXECUTE_RATE_MAX) {
    return res.status(429).json({
      success: false,
      code: "RATE_LIMIT_EXCEEDED",
      error: "Too many execution requests. Please try again later.",
    });
  }
  return next();
}

function postJsonWithPinnedIp(urlObj, payloadStr, headers, { pinnedAddress = "", family = 4 } = {}) {
  return new Promise((resolve, reject) => {
    const transport = urlObj.protocol === "https:" ? https : http;
    const reqOpts = {
      protocol: urlObj.protocol,
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      method: "POST",
      headers: {
        ...headers,
        "Content-Length": Buffer.byteLength(payloadStr),
      },
      timeout: 15000,
    };
    if (pinnedAddress) {
      reqOpts.lookup = createPinnedLookup(pinnedAddress, family);
    }
    const req = transport.request(reqOpts, (res) => {
      res.resume();
      res.on("end", () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode || 0 }));
    });
    req.on("timeout", () => req.destroy(new Error("Callback HTTP timeout")));
    req.on("error", reject);
    req.write(payloadStr);
    req.end();
  });
}

async function postCallbackWithRetry(url, body, secret, maxAttempts = 3) {
  let lastErr = null;
  const payloadStr = JSON.stringify(body);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const cbCheck = await validateCallbackUrl(url);
      if (!cbCheck.valid || !cbCheck.parsedUrl) {
        throw new Error(`Blocked callback URL at delivery time: ${cbCheck.error || "invalid URL"}`);
      }
      const res = await postJsonWithPinnedIp(
        cbCheck.parsedUrl,
        payloadStr,
        {
          "Content-Type": "application/json",
          ...(secret ? { "X-Execution-Secret": secret } : {}),
        },
        {
          pinnedAddress: cbCheck.resolvedAddress || "",
          family: cbCheck.family || 4,
        }
      );
      if (res.ok) return true;
      lastErr = new Error(`Callback HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  let safeOrigin = "<invalid-url>";
  try {
    const u = new URL(url);
    safeOrigin = `${u.origin}${u.pathname}`;
  } catch (_) {}
  console.warn(`[ExecutionWorker] Callback delivery failed after ${maxAttempts} attempt(s) to ${safeOrigin}: ${lastErr?.message}`);
  return false;
}

// Health check with honest isolation capability attestation
app.get("/health", (req, res) => {
  const isolation = getIsolationCapabilities();
  res.json({
    status: isolation.canExecuteUntrustedCode ? "healthy" : "degraded_no_isolation",
    service: "hackhub-execution-worker",
    version: "2.1.0",
    uptime: process.uptime(),
    runningJobs: runningJobCount,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    isolation,
  });
});

// Start an isolated execution job (idempotent per active jobId)
app.post("/execute", rateLimitExecute, verifyWorkerSecret, async (req, res) => {
  const { jobId, callbackUrl } = req.body;

  if (!jobId) {
    return res.status(400).json({ success: false, error: "jobId is required." });
  }

  const isolation = getIsolationCapabilities();
  if (!isolation.canExecuteUntrustedCode) {
    return res.status(503).json({
      success: false,
      code: "ENVIRONMENT_UNAVAILABLE",
      errorCode: "ENVIRONMENT_UNAVAILABLE",
      error: isolation.reason || "Verified isolated execution environment unavailable.",
      isolation,
    });
  }

  if (callbackUrl) {
    const cbCheck = await validateCallbackUrl(callbackUrl);
    if (!cbCheck.valid) {
      return res.status(400).json({ success: false, error: `Invalid callbackUrl: ${cbCheck.error}` });
    }
  }

  const existing = jobCache.get(jobId);
  if (existing && !["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "TIMED_OUT", "CANCELLED", "UNSUPPORTED", "ENVIRONMENT_UNAVAILABLE", "SANDBOX_INITIALIZATION_FAILED", "SECURITY_BLOCKED"].includes(existing.status)) {
    return res.status(409).json({ success: false, error: `Job ${jobId} is already executing.`, status: existing.status });
  }

  if (runningJobCount >= MAX_CONCURRENT_JOBS) {
    return res.status(429).json({
      success: false,
      code: "WORKER_AT_CAPACITY",
      error: `Execution worker is at capacity (${runningJobCount}/${MAX_CONCURRENT_JOBS} jobs active). Retry shortly.`,
    });
  }

  const abortState = { aborted: false };
  activeAbortFlags.set(jobId, abortState);
  runningJobCount++;

  // Initial cached entry
  cacheJob(jobId, { status: "PREPARING", progressPercent: 10, logs: [], isolation });

  // Return 202 Accepted immediately to release the HTTP connection
  res.status(202).json({
    success: true,
    message: "Execution job accepted and dispatched to sandbox runner.",
    jobId,
    status: "PREPARING",
    isolation,
  });

  const secret = process.env.EXECUTION_WORKER_SECRET || WORKER_SECRET;

  // Run asynchronously in the background
  (async () => {
    try {
      const sanitizedBody = { ...(req.body || {}) };
      delete sanitizedBody._abortState;
      delete sanitizedBody._isolation;
      delete sanitizedBody._dockerSpawn;
      delete sanitizedBody._dockerExecFile;
      delete sanitizedBody._executionTimeoutMs;
      const report = await executeSandboxJob(
        { ...sanitizedBody, _abortState: abortState, _isolation: isolation },
        async (event) => {
          if (abortState.aborted) return;
          const cached = jobCache.get(jobId) || {};
          if (event.type === "stage") {
            cached.status = event.stage;
            cached.progressPercent = event.percent;
          } else if (event.type === "log") {
            if (!cached.logs) cached.logs = [];
            if (cached.logs.length < 500) cached.logs.push(event.log);
          }
          cacheJob(jobId, cached);

          if (callbackUrl) {
            await postCallbackWithRetry(`${callbackUrl.replace(/\/+$/, "")}/progress`, { jobId, event }, secret, 1);
          }
        }
      );

      if (abortState.aborted) {
        report.status = "CANCELLED";
        report.failureReason = "Job cancelled while executing.";
      }
      report.isolation = isolation;
      cacheJob(jobId, report);

      if (callbackUrl) {
        await postCallbackWithRetry(`${callbackUrl.replace(/\/+$/, "")}/complete`, { jobId, report }, secret, 3);
      }
    } catch (err) {
      console.error(`[ExecutionWorker] Unhandled error executing job ${jobId}:`, err.message);
      const errReport = {
        jobId,
        status: abortState.aborted ? "CANCELLED" : "FAILED",
        failureReason: `Execution worker error: ${err.message}`,
        isolation,
        logs: [],
        evidence: { screenshots: [], artifacts: [], limitations: [err.message] },
      };
      cacheJob(jobId, errReport);
      if (callbackUrl) {
        await postCallbackWithRetry(`${callbackUrl.replace(/\/+$/, "")}/complete`, { jobId, report: errReport }, secret, 3);
      }
    } finally {
      activeAbortFlags.delete(jobId);
      runningJobCount = Math.max(0, runningJobCount - 1);
    }
  })();
});

// Check status of an execution job
app.get("/status/:jobId", verifyWorkerSecret, (req, res) => {
  const { jobId } = req.params;
  const data = jobCache.get(jobId);
  if (!data) {
    return res.status(404).json({ success: false, error: "Job not found in worker cache." });
  }
  res.json({ success: true, report: data });
});

const WORKER_TERMINAL_STATUSES = new Set([
  "COMPLETED",
  "PARTIAL_SUCCESS",
  "FAILED",
  "TIMED_OUT",
  "CANCELLED",
  "UNSUPPORTED",
  "ENVIRONMENT_UNAVAILABLE",
  "SANDBOX_INITIALIZATION_FAILED",
  "SECURITY_BLOCKED",
]);

// Cancel a running execution job (sets abort flag AND kills process trees; never overwrites terminal jobs)
app.post("/cancel/:jobId", verifyWorkerSecret, async (req, res) => {
  const { jobId } = req.params;
  const stoppedPreview = await stopPreviewSession(jobId).catch(() => false);
  const existing = jobCache.get(jobId);
  if (existing && WORKER_TERMINAL_STATUSES.has(existing.status)) {
    if (stoppedPreview) {
      if (existing.runtimeResult) existing.runtimeResult.previewAvailable = false;
      cacheJob(jobId, existing);
      return res.json({ success: true, message: "Live preview session terminated." });
    }
    return res.status(409).json({
      success: false,
      error: `Job ${jobId} is already in terminal status '${existing.status}'.`,
      status: existing.status,
    });
  }
  const abortState = activeAbortFlags.get(jobId);
  if (abortState) abortState.aborted = true;
  const cancelled = cancelJobProcesses(jobId);
  const data = existing || {};
  data.status = "CANCELLED";
  cacheJob(jobId, data);

  res.json({ success: true, message: cancelled ? "Job processes terminated." : "Job cancellation recorded." });
});

// Live preview session endpoints (strictly authenticated via X-Execution-Secret)
app.get("/preview/:jobId/status", verifyWorkerSecret, (req, res) => {
  res.json({ success: true, ...getPreviewSessionStatus(req.params.jobId) });
});

app.post("/preview/:jobId/stop", verifyWorkerSecret, async (req, res) => {
  const { jobId } = req.params;
  const stopped = await stopPreviewSession(jobId);
  const cached = jobCache.get(jobId);
  if (cached && cached.runtimeResult) {
    cached.runtimeResult.previewAvailable = false;
    cacheJob(jobId, cached);
  }
  res.json({ success: true, stopped, active: false });
});

app.post("/preview/:jobId/request", verifyWorkerSecret, async (req, res) => {
  const { jobId } = req.params;
  const { method = "GET", forwardPath = "/", headers = {}, bodyBase64 = "" } = req.body || {};
  const result = await forwardHttpToPreviewSession(jobId, { method, forwardPath, headers, bodyBase64 });
  res.json(result);
});

// Centralized error handler (returns 403 for rejected CORS origins; masks 500s in hardened envs)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const statusCode = err?.statusCode || 500;
  const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
  const isHardened = nodeEnv === "production" || nodeEnv === "staging";
  if (err?.code === "CORS_ORIGIN_FORBIDDEN") {
    return res.status(403).json({
      success: false,
      code: "CORS_ORIGIN_FORBIDDEN",
      error: "CORS origin not allowed.",
    });
  }
  return res.status(statusCode).json({
    success: false,
    error: statusCode >= 500 && isHardened ? "Internal execution worker error." : (err?.message || "Internal execution worker error."),
  });
});

function gracefulShutdown(signal) {
  console.log(`[ExecutionWorker] Received ${signal}; cancelling ${activeAbortFlags.size} active job(s)...`);
  const hadActive = activeAbortFlags.size > 0;
  for (const [jid, st] of activeAbortFlags.entries()) {
    st.aborted = true;
    cancelJobProcesses(jid);
  }
  stopAllPreviewSessions().catch(() => {});
  if (hadActive) {
    const t = setTimeout(() => process.exit(0), 1600);
    if (typeof t.unref === "function") t.unref();
    return;
  }
  process.exit(0);
}

if (require.main === module) {
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  app.listen(PORT, "0.0.0.0", () => {
    const iso = getIsolationCapabilities();
    console.log(`HackHub Execution Worker listening on port ${PORT} (isolation=${iso.mode}, isolated=${iso.isolated})`);
  });
}

module.exports = app;
