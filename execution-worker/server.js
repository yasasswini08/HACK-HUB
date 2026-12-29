// =============================================
//   HackHub AI Execution Worker — Server
// =============================================
// Independent microservice for executing untrusted code
// in isolated disposable sandboxes.

require("dotenv").config();
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const os = require("os");
const express = require("express");
const cors = require("cors");
const { executeSandboxJob } = require("./services/sandboxRunner");
const { cancelJobProcessesAsync } = require("./security/processManager");
const { redactSecretValues } = require("./security/envSanitizer");
const {
  getPreviewSessionStatus,
  getPreviewResourceSummary,
  stopPreviewSession,
  stopAllPreviewSessions,
  forwardHttpToPreviewSession,
  activePreviews,
} = require("./services/previewSessionManager");
const { validateCallbackUrl, createPinnedLookup } = require("./security/ssrfValidator");
const { getIsolationCapabilities } = require("./security/isolationRuntime");
const {
  buildWorkerCapabilityReport,
  validateSandboxImageSelection,
  signWorkerRequestHeaders,
  resolveWorkerId,
  resolveWorkerPoolType,
} = require("./services/workerCapabilities");
const {
  cleanupOrphanedSandboxResources,
  registerWorkerInstanceRecord,
  unregisterWorkerInstanceRecord,
} = require("./security/isolationProvider");

const app = express();
const PORT = process.env.PORT || 5050;
const WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "";
const MAX_CACHED_JOBS = 200;
const MAX_CONCURRENT_JOBS = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS) || 2);

const activeAbortFlags = new Map();
const activeJobPromises = new Map();
const activeJobResources = new Map();
const reservedJobTokens = new Map();
const cancelledReservedTokens = new Set();
const inFlightWebhookDeliveries = new Map();
let runningJobCount = 0;
let isShuttingDown = false;
let shutdownPromise = null;
let httpServer = null;
let heartbeatTimer = null;

function computeAdmissionSnapshot(effectiveMaxConcurrentJobs = MAX_CONCURRENT_JOBS) {
  const hostTotalMemoryMb = Math.floor(os.totalmem() / (1024 * 1024));
  const hostFreeMemoryMb = Math.floor(os.freemem() / (1024 * 1024));
  const defaultReserveMb = Math.max(256, Math.round(Number(process.env.DEFAULT_JOB_MEMORY_RESERVE_MB) || 1024));
  const envBudgetMb = Number(process.env.MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB);
  const maxContainerMemoryMb =
    envBudgetMb > 0
      ? Math.max(512, Math.floor(envBudgetMb))
      : Math.max(1536, hostTotalMemoryMb - Math.max(896, Math.floor(hostTotalMemoryMb * 0.27)));
  const envMaxContainers = Number(process.env.MAX_TOTAL_CONTAINERS);
  const maxTotalContainers =
    envMaxContainers > 0
      ? Math.max(effectiveMaxConcurrentJobs, Math.floor(envMaxContainers))
      : Math.max(effectiveMaxConcurrentJobs, hostTotalMemoryMb <= 4608 ? 3 : 4);

  let reservedJobMemoryMb = 0;
  for (const res of activeJobResources.values()) {
    reservedJobMemoryMb += Math.max(0, Number(res?.reservedMemoryMb) || defaultReserveMb);
  }
  const previewSummary = getPreviewResourceSummary();
  const reservedPreviewMemoryMb = previewSummary.reservedPreviewMemoryMb;
  const totalReservedContainerMemoryMb = reservedJobMemoryMb + reservedPreviewMemoryMb;

  return {
    runningJobs: runningJobCount,
    maxConcurrentJobs: effectiveMaxConcurrentJobs,
    activePreviews: previewSummary.activePreviewCount,
    maxActivePreviews: previewSummary.maxActivePreviews,
    totalActiveContainers: runningJobCount + previewSummary.activePreviewCount,
    maxTotalContainers,
    newJobReserveMb: defaultReserveMb,
    reserved: {
      jobMemoryMb: reservedJobMemoryMb,
      previewMemoryMb: reservedPreviewMemoryMb,
      totalContainerMemoryMb: totalReservedContainerMemoryMb,
      maxContainerMemoryMb,
      previewTmpfsMb: previewSummary.reservedPreviewTmpfsMb,
    },
    host: {
      totalMemoryMb: hostTotalMemoryMb,
      freeMemoryMb: hostFreeMemoryMb,
    },
  };
}

function redactWorkerError(message, extraSecrets = []) {
  const configuredSecret = process.env.EXECUTION_WORKER_SECRET || WORKER_SECRET;
  const secrets = [...(extraSecrets || [])];
  if (configuredSecret) secrets.push(configuredSecret);
  return redactSecretValues(String(message || ""), secrets);
}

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
  const effectiveMaxConcurrent = isolation.mode === "container_self" ? 1 : MAX_CONCURRENT_JOBS;
  const capacity = computeAdmissionSnapshot(effectiveMaxConcurrent);
  const capabilities = buildWorkerCapabilityReport({
    port: PORT,
    capacitySnapshot: capacity,
    isolation,
  });
  res.json({
    status: isolation.canExecuteUntrustedCode ? "healthy" : "degraded_no_isolation",
    service: "hackhub-execution-worker",
    version: "2.2.0",
    workerId: capabilities.workerId,
    poolType: capabilities.poolType,
    uptime: process.uptime(),
    runningJobs: capacity.runningJobs,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    activePreviews: capacity.activePreviews,
    previewMemoryMb: capacity.reserved.previewMemoryMb,
    reservedContainerMemoryMb: capacity.reserved.totalContainerMemoryMb,
    maxContainerMemoryMb: capacity.reserved.maxContainerMemoryMb,
    resources: {
      reserved: capacity.reserved,
      host: capacity.host,
    },
    capabilities,
    isolation,
  });
});

// Start an isolated execution job (atomic per-job reservation before any async await)
app.post("/execute", rateLimitExecute, verifyWorkerSecret, async (req, res) => {
  const { jobId, callbackUrl } = req.body || {};

  if (!jobId) {
    return res.status(400).json({ success: false, error: "jobId is required." });
  }

  if (isShuttingDown) {
    return res.status(503).json({
      success: false,
      code: "WORKER_SHUTTING_DOWN",
      error: "Execution worker is shutting down and cannot accept new jobs.",
    });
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

  // Validate sandbox image against worker allowlist / SHA-256 digest pin (never trust unverified image names)
  const imageValidation = validateSandboxImageSelection(req.body?.sandboxImage || "", isolation);
  if (!imageValidation.allowed) {
    return res.status(400).json({
      success: false,
      code: "ISOLATION_FAILURE",
      errorCode: "ISOLATION_FAILURE",
      error: imageValidation.error,
    });
  }

  const effectiveMaxConcurrentJobs = isolation.mode === "container_self" ? 1 : MAX_CONCURRENT_JOBS;
  const existing = jobCache.get(jobId);
  if (
    reservedJobTokens.has(jobId) ||
    activeJobPromises.has(jobId) ||
    (existing && !WORKER_TERMINAL_STATUSES.has(existing.status))
  ) {
    return res.status(409).json({
      success: false,
      error: `Job ${jobId} is already executing.`,
      status: existing?.status || "PREPARING",
    });
  }

  const admission = computeAdmissionSnapshot(effectiveMaxConcurrentJobs);
  const jobConcurrencyFull = admission.runningJobs >= effectiveMaxConcurrentJobs;
  const containerCountFull = admission.totalActiveContainers >= admission.maxTotalContainers;
  const memoryBudgetFull =
    admission.reserved.totalContainerMemoryMb + admission.newJobReserveMb > admission.reserved.maxContainerMemoryMb;

  if (jobConcurrencyFull || containerCountFull || memoryBudgetFull) {
    res.setHeader("Retry-After", "15");
    return res.status(429).json({
      success: false,
      code: "WORKER_AT_CAPACITY",
      error: memoryBudgetFull
        ? `Execution worker reserved container memory (${admission.reserved.totalContainerMemoryMb} + ${admission.newJobReserveMb} MB > ${admission.reserved.maxContainerMemoryMb} MB limit) reached capacity with ${admission.runningJobs} active job(s) and ${admission.activePreviews} active preview(s). Stop an idle preview or retry shortly.`
        : containerCountFull
        ? `Execution worker total active container capacity (${admission.totalActiveContainers}/${admission.maxTotalContainers}: ${admission.runningJobs} running, ${admission.activePreviews} previews) reached. Stop an idle preview or retry shortly.`
        : `Execution worker is at capacity (${runningJobCount}/${effectiveMaxConcurrentJobs} jobs active). Retry shortly.`,
      capacity: {
        runningJobs: admission.runningJobs,
        maxConcurrentJobs: admission.maxConcurrentJobs,
        activePreviews: admission.activePreviews,
        maxActivePreviews: admission.maxActivePreviews,
        totalActiveContainers: admission.totalActiveContainers,
        maxTotalContainers: admission.maxTotalContainers,
        reserved: admission.reserved,
        host: admission.host,
      },
    });
  }

  // Reserve jobId and concurrency slot atomically BEFORE any async await (eliminates TOCTOU race)
  const jobToken = crypto.randomBytes(8).toString("hex");
  reservedJobTokens.set(jobId, jobToken);
  activeJobResources.set(jobId, { token: jobToken, reservedMemoryMb: admission.newJobReserveMb });
  runningJobCount += 1;

  const releaseReservation = () => {
    if (reservedJobTokens.get(jobId) === jobToken) {
      reservedJobTokens.delete(jobId);
      runningJobCount = Math.max(0, runningJobCount - 1);
    }
    if (activeJobResources.get(jobId)?.token === jobToken) {
      activeJobResources.delete(jobId);
    }
    cancelledReservedTokens.delete(jobToken);
  };

  if (callbackUrl) {
    try {
      const cbCheck = await validateCallbackUrl(callbackUrl);
      if (!cbCheck.valid) {
        releaseReservation();
        return res.status(400).json({ success: false, error: `Invalid callbackUrl: ${cbCheck.error}` });
      }
    } catch (cbErr) {
      releaseReservation();
      return res.status(400).json({
        success: false,
        error: `Invalid callbackUrl: ${redactWorkerError(cbErr?.message || "validation failed")}`,
      });
    }
  }

  if (cancelledReservedTokens.has(jobToken) || isShuttingDown) {
    releaseReservation();
    const abortReport = {
      jobId,
      status: "CANCELLED",
      failureReason: isShuttingDown ? "Execution worker shutting down." : "Job cancelled before execution started.",
      isolation,
      logs: [],
      evidence: { screenshots: [], artifacts: [], limitations: [] },
    };
    cacheJob(jobId, abortReport);
    return res.status(isShuttingDown ? 503 : 409).json({
      success: false,
      error: abortReport.failureReason,
      status: "CANCELLED",
    });
  }

  const abortState = { aborted: false };
  activeAbortFlags.set(jobId, abortState);
  reservedJobTokens.delete(jobId);

  // Initial cached entry
  cacheJob(jobId, { status: "PREPARING", progressPercent: 10, logs: [], isolation });

  const secret = process.env.EXECUTION_WORKER_SECRET || WORKER_SECRET;
  const sanitizedBody = { ...(req.body || {}) };
  delete sanitizedBody._abortState;
  delete sanitizedBody._isolation;
  delete sanitizedBody._dockerSpawn;
  delete sanitizedBody._dockerExecFile;
  delete sanitizedBody._executionTimeoutMs;
  delete sanitizedBody._verifiedSciEnv;
  delete sanitizedBody.sandboxImage;
  delete sanitizedBody.enableGpu;
  delete sanitizedBody.gpuDevices;
  delete sanitizedBody.poolType;
  delete sanitizedBody.workerPool;
  delete sanitizedBody.workerId;
  delete sanitizedBody.selectedWorkerPool;
  sanitizedBody.approvedSandboxImage = imageValidation.image;
  sanitizedBody.workerId = resolveWorkerId(PORT);
  sanitizedBody.selectedWorkerPool = resolveWorkerPoolType();

  const extraSecrets = sanitizedBody.ephemeralAuthToken ? [sanitizedBody.ephemeralAuthToken] : [];
  const cleanCallbackBase = callbackUrl ? String(callbackUrl).replace(/\/+$/, "") : "";

  const entry = {
    token: jobToken,
    abortState,
    cleanedUp: false,
    sandboxPromise: null,
    callbackPromise: null,
  };
  activeJobPromises.set(jobId, entry);

  // Throttled / coalesced single-log progress emitter (preserves backend's { type: "log", log } contract)
  let pendingLogItems = [];
  let flushTimer = null;
  let progressChain = Promise.resolve();
  const enqueueProgressCallback = (eventPayload) => {
    if (!cleanCallbackBase) return;
    progressChain = progressChain
      .then(() =>
        postCallbackWithRetry(`${cleanCallbackBase}/progress`, { jobId, event: eventPayload }, secret, 1)
      )
      .catch(() => {});
  };
  const flushBufferedLogs = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pendingLogItems.length === 0) return;
    const batch = pendingLogItems;
    pendingLogItems = [];
    if (abortState.aborted || !cleanCallbackBase) return;
    const last = batch[batch.length - 1];
    const hasError = batch.some((item) => item.level === "error");
    const hasWarn = batch.some((item) => item.level === "warn");
    const combinedMessage = batch.map((item) => item.message).filter(Boolean).join("\n").slice(0, 3500);
    enqueueProgressCallback({
      type: "log",
      log: {
        timestamp: last.timestamp || new Date(),
        stage: last.stage || "GENERAL",
        level: hasError ? "error" : hasWarn ? "warn" : last.level || "info",
        message: combinedMessage,
      },
    });
  };
  const clearFlushTimer = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pendingLogItems = [];
  };

  // Run sandbox lifecycle separately from final webhook retry delivery
  const sandboxPromise = (async () => {
    try {
      const report = await executeSandboxJob(
        { ...sanitizedBody, _abortState: abortState, _isolation: isolation },
        (event) => {
          if (abortState.aborted) return;
          const cached = jobCache.get(jobId) || {};
          if (event.type === "limits") {
            const allocMem = Number(event.limits?.memoryMb);
            if (allocMem > 0 && activeJobResources.get(jobId)?.token === jobToken) {
              activeJobResources.set(jobId, { token: jobToken, reservedMemoryMb: allocMem });
            }
            return;
          }
          if (event.type === "event" && event.event) {
            if (!Array.isArray(cached.executionEvents)) cached.executionEvents = [];
            if (cached.executionEvents.length < 100) cached.executionEvents.push(event.event);
            cacheJob(jobId, cached);
            enqueueProgressCallback(event);
          } else if (event.type === "stage") {
            // The complete report is cached after executeSandboxJob resolves.
            // Do not publish a terminal status with an incomplete report.
            if (!WORKER_TERMINAL_STATUSES.has(String(event.stage || "").toUpperCase())) {
              cached.status = event.stage;
              cached.progressPercent = event.percent;
              cacheJob(jobId, cached);
            }
            flushBufferedLogs();
            enqueueProgressCallback(event);
          } else if (event.type === "log") {
            if (!cached.logs) cached.logs = [];
            if (cached.logs.length < 500) cached.logs.push(event.log);
            cacheJob(jobId, cached);
            if (cleanCallbackBase) {
              pendingLogItems.push(event.log);
              if (pendingLogItems.length >= 25) {
                flushBufferedLogs();
              } else if (!flushTimer) {
                flushTimer = setTimeout(flushBufferedLogs, 250);
                if (typeof flushTimer.unref === "function") flushTimer.unref();
              }
            }
          }
        }
      );

      flushBufferedLogs();
      if (abortState.aborted) {
        report.status = "CANCELLED";
        report.failureReason = "Job cancelled while executing.";
      }
      report.isolation = { ...isolation, ...(report.isolation || {}) };
      cacheJob(jobId, report);
      return report;
    } catch (err) {
      const safeErrMsg = redactWorkerError(err?.message || "Unknown execution error", extraSecrets);
      console.error(`[ExecutionWorker] Unhandled error executing job ${jobId}:`, safeErrMsg);
      const errReport = {
        jobId,
        status: abortState.aborted ? "CANCELLED" : "FAILED",
        failureReason: `Execution worker error: ${safeErrMsg}`,
        isolation,
        logs: [],
        evidence: { screenshots: [], artifacts: [], limitations: [safeErrMsg] },
      };
      cacheJob(jobId, errReport);
      return errReport;
    } finally {
      clearFlushTimer();
      entry.cleanedUp = true;
      if (activeJobPromises.get(jobId)?.token === jobToken) {
        activeJobPromises.delete(jobId);
      }
      if (activeJobResources.get(jobId)?.token === jobToken) {
        activeJobResources.delete(jobId);
      }
      if (activeAbortFlags.get(jobId) === abortState) {
        activeAbortFlags.delete(jobId);
      }
      runningJobCount = Math.max(0, runningJobCount - 1);
    }
  })();

  entry.sandboxPromise = sandboxPromise;

  if (cleanCallbackBase) {
    const callbackPromise = sandboxPromise
      .then(async (finalReport) => {
        if (!finalReport) return;
        await progressChain.catch(() => {});
        await postCallbackWithRetry(`${cleanCallbackBase}/complete`, { jobId, report: finalReport }, secret, 3);
      })
      .catch(() => {})
      .finally(() => {
        inFlightWebhookDeliveries.delete(jobToken);
      });
    entry.callbackPromise = callbackPromise;
    inFlightWebhookDeliveries.set(jobToken, callbackPromise);
  }

  // Return 202 Accepted immediately to release the HTTP connection
  res.status(202).json({
    success: true,
    message: "Execution job accepted and dispatched to sandbox runner.",
    jobId,
    status: "PREPARING",
    isolation,
  });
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
  const reservedTok = reservedJobTokens.get(jobId);
  if (reservedTok) {
    cancelledReservedTokens.add(reservedTok);
  }
  const activeEntry = activeJobPromises.get(jobId);
  const abortState = activeAbortFlags.get(jobId) || activeEntry?.abortState;
  if (abortState) abortState.aborted = true;

  const cancelled = await cancelJobProcessesAsync(jobId);
  const cancelWaitMs = Math.max(50, Number(process.env.CANCEL_CLEANUP_TIMEOUT_MS) || 8000);
  if (activeEntry?.sandboxPromise) {
    await Promise.race([
      activeEntry.sandboxPromise.catch(() => {}),
      new Promise((r) => setTimeout(r, cancelWaitMs)),
    ]);
  }

  // Only mark job terminal CANCELLED once sandbox resources and cleanup have actually completed
  const stillRunningSameEntry = Boolean(activeEntry && (!activeEntry.cleanedUp || activeJobPromises.get(jobId)?.token === activeEntry.token));
  const latest = jobCache.get(jobId);
  if (stillRunningSameEntry) {
    if (!latest || !WORKER_TERMINAL_STATUSES.has(latest.status)) {
      const data = latest || { jobId };
      data.status = "CANCELLING";
      cacheJob(jobId, data);
    }
    return res.status(202).json({
      success: true,
      pendingCleanup: true,
      status: "CANCELLING",
      message: "Job cancellation initiated; resource cleanup still in progress.",
    });
  }

  if (!latest || !WORKER_TERMINAL_STATUSES.has(latest.status)) {
    const data = latest || { jobId };
    data.status = "CANCELLED";
    cacheJob(jobId, data);
  }

  res.json({ success: true, status: jobCache.get(jobId)?.status || "CANCELLED", message: cancelled ? "Job processes terminated." : "Job cancellation recorded." });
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
  const safeErrMsg = redactWorkerError(err?.message || "Internal execution worker error.");
  return res.status(statusCode).json({
    success: false,
    error: statusCode >= 500 && isHardened ? "Internal execution worker error." : safeErrMsg,
  });
});

function gracefulShutdown(signal, { exitProcess = true, timeoutMs = 8000 } = {}) {
  if (shutdownPromise) return shutdownPromise;
  isShuttingDown = true;
  shutdownPromise = (async () => {
    console.log(`[ExecutionWorker] Received ${signal}; cancelling ${activeAbortFlags.size} active job(s)...`);
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const tok of reservedJobTokens.values()) {
      cancelledReservedTokens.add(tok);
    }
    const activeIds = new Set([...activeAbortFlags.keys(), ...activeJobPromises.keys()]);
    for (const jid of activeIds) {
      const st = activeAbortFlags.get(jid);
      if (st) st.aborted = true;
    }
    const pendingCleanups = [
      ...Array.from(activeIds).map((jid) => cancelJobProcessesAsync(jid).catch(() => {})),
      ...Array.from(activeJobPromises.values()).map((entry) => entry?.sandboxPromise?.catch(() => {})).filter(Boolean),
      stopAllPreviewSessions().catch(() => {}),
      unregisterWorkerInstanceRecord().catch(() => {}),
    ];
    if (httpServer && typeof httpServer.close === "function") {
      try {
        httpServer.close();
      } catch (_) {}
    }
    if (pendingCleanups.length > 0) {
      await Promise.race([
        Promise.allSettled(pendingCleanups),
        new Promise((r) => setTimeout(r, timeoutMs)),
      ]);
    }
    if (exitProcess) {
      process.exit(0);
    }
  })();
  return shutdownPromise;
}

app.gracefulShutdown = gracefulShutdown;
app.getWorkerRuntimeState = () => ({
  runningJobCount,
  activeJobs: activeJobPromises.size,
  reservedJobs: reservedJobTokens.size,
  activeJobResources: activeJobResources.size,
  activePreviews: getPreviewResourceSummary().activePreviewCount,
  reservedPreviewMemoryMb: getPreviewResourceSummary().reservedPreviewMemoryMb,
  activeAbortFlags: activeAbortFlags.size,
  inFlightWebhooks: inFlightWebhookDeliveries.size,
  isShuttingDown,
});
app._resetWorkerStateForTests = () => {
  activeAbortFlags.clear();
  activeJobPromises.clear();
  activeJobResources.clear();
  reservedJobTokens.clear();
  cancelledReservedTokens.clear();
  inFlightWebhookDeliveries.clear();
  jobCache.clear();
  for (const [, pEntry] of activePreviews.entries()) {
    if (pEntry?.timer) clearTimeout(pEntry.timer);
  }
  activePreviews.clear();
  runningJobCount = 0;
  isShuttingDown = false;
  shutdownPromise = null;
};

async function notifyBackendWorkerRegistry(endpointPath = "/workers/heartbeat") {
  const baseUrl = String(process.env.BACKEND_INTERNAL_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) return { sent: false, reason: "BACKEND_INTERNAL_URL not configured" };
  const secret = process.env.EXECUTION_WORKER_SECRET || WORKER_SECRET;
  const iso = getIsolationCapabilities();
  const capSnapshot = computeAdmissionSnapshot(iso.mode === "container_self" ? 1 : MAX_CONCURRENT_JOBS);
  const payload = buildWorkerCapabilityReport({ port: PORT, capacitySnapshot: capSnapshot, isolation: iso });
  const { headers, bodyStr } = signWorkerRequestHeaders(payload, secret);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}${endpointPath}`, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: ctrl.signal,
    });
    return { sent: true, status: res.status, ok: res.ok };
  } catch (err) {
    return { sent: false, reason: redactWorkerError(err?.message || "heartbeat failed") };
  } finally {
    clearTimeout(timer);
  }
}

app.notifyBackendWorkerRegistry = notifyBackendWorkerRegistry;

if (require.main === module) {
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  (async () => {
    const iso = getIsolationCapabilities();
    await registerWorkerInstanceRecord().catch(() => {});
    await cleanupOrphanedSandboxResources({ isolation: iso }).catch((err) => {
      console.warn("[ExecutionWorker] Startup orphan cleanup warning:", redactWorkerError(err?.message || err));
    });
    httpServer = app.listen(PORT, "0.0.0.0", () => {
      console.log(`HackHub Execution Worker listening on port ${PORT} (isolation=${iso.mode}, isolated=${iso.isolated}, pool=${resolveWorkerPoolType()})`);
      if (process.env.ENABLE_WORKER_HEARTBEAT === "true" && process.env.BACKEND_INTERNAL_URL) {
        notifyBackendWorkerRegistry("/workers/register").catch(() => {});
        const intervalMs = Math.max(5000, Number(process.env.WORKER_HEARTBEAT_INTERVAL_MS) || 15000);
        heartbeatTimer = setInterval(() => {
          notifyBackendWorkerRegistry("/workers/heartbeat").catch(() => {});
        }, intervalMs);
        if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();
      }
    });
  })();
}

module.exports = app;
