// =============================================
//   HackHub AI Execution Worker — Server
// =============================================
// Independent microservice for executing untrusted code
// in isolated disposable sandboxes.

require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { executeSandboxJob } = require("./services/sandboxRunner");
const { cancelJobProcesses } = require("./security/processManager");
const { validateCallbackUrl } = require("./security/ssrfValidator");

const app = express();
const PORT = process.env.PORT || 5050;
const WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "";
const MAX_CACHED_JOBS = 200;

app.use(cors());
app.use(express.json({ limit: "50mb" }));

// Bounded in-memory cache for recent job reports
const jobCache = new Map();
function cacheJob(jobId, data) {
  if (!jobCache.has(jobId) && jobCache.size >= MAX_CACHED_JOBS) {
    const oldest = jobCache.keys().next().value;
    if (oldest) jobCache.delete(oldest);
  }
  jobCache.set(jobId, data);
}

// Security token middleware (fail-closed in production when secret is missing)
function verifyWorkerSecret(req, res, next) {
  if (!WORKER_SECRET) {
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({ success: false, error: "Execution worker secret not configured in production." });
    }
    return next();
  }
  const token = req.headers["x-execution-secret"];
  if (!token || token !== WORKER_SECRET) {
    return res.status(401).json({ success: false, error: "Unauthorized: Invalid or missing execution worker secret." });
  }
  next();
}

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "healthy",
    service: "hackhub-execution-worker",
    version: "2.0.0",
    uptime: process.uptime(),
  });
});

// Start an isolated execution job (idempotent per active jobId)
app.post("/execute", verifyWorkerSecret, async (req, res) => {
  const { jobId, callbackUrl } = req.body;

  if (!jobId) {
    return res.status(400).json({ success: false, error: "jobId is required." });
  }

  if (callbackUrl) {
    const cbCheck = await validateCallbackUrl(callbackUrl);
    if (!cbCheck.valid) {
      return res.status(400).json({ success: false, error: `Invalid callbackUrl: ${cbCheck.error}` });
    }
  }

  const existing = jobCache.get(jobId);
  if (existing && !["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "CANCELLED", "UNSUPPORTED"].includes(existing.status)) {
    return res.status(409).json({ success: false, error: `Job ${jobId} is already executing.`, status: existing.status });
  }

  // Initial cached entry
  cacheJob(jobId, { status: "PREPARING", progressPercent: 10, logs: [] });

  // Return 202 Accepted immediately to release the HTTP connection
  res.status(202).json({
    success: true,
    message: "Execution job accepted and dispatched to sandbox runner.",
    jobId,
    status: "PREPARING",
  });

  // Run asynchronously in the background
  (async () => {
    try {
      const report = await executeSandboxJob(req.body, async (event) => {
        const cached = jobCache.get(jobId) || {};
        if (event.type === "stage") {
          cached.status = event.stage;
          cached.progressPercent = event.percent;
        } else if (event.type === "log") {
          if (!cached.logs) cached.logs = [];
          cached.logs.push(event.log);
        }
        cacheJob(jobId, cached);

        // Notify backend callback if configured
        if (callbackUrl) {
          try {
            await fetch(`${callbackUrl.replace(/\/+$/, "")}/progress`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(WORKER_SECRET ? { "X-Execution-Secret": WORKER_SECRET } : {}),
              },
              body: JSON.stringify({ jobId, event }),
            });
          } catch (e) {}
        }
      });

      cacheJob(jobId, report);

      if (callbackUrl) {
        try {
          await fetch(`${callbackUrl.replace(/\/+$/, "")}/complete`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(WORKER_SECRET ? { "X-Execution-Secret": WORKER_SECRET } : {}),
            },
            body: JSON.stringify({ jobId, report }),
          });
        } catch (e) {}
      }
    } catch (err) {
      console.error(`Error executing job ${jobId}:`, err);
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

// Cancel a running execution job
app.post("/cancel/:jobId", verifyWorkerSecret, (req, res) => {
  const { jobId } = req.params;
  const cancelled = cancelJobProcesses(jobId);
  const data = jobCache.get(jobId) || {};
  data.status = "CANCELLED";
  cacheJob(jobId, data);

  res.json({ success: true, message: cancelled ? "Job processes terminated." : "Job was not actively executing." });
});

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 HackHub Isolated Execution Worker listening on port ${PORT}`);
  });
}

module.exports = app;
