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

const app = express();
const PORT = process.env.PORT || 5050;
const WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "";

app.use(cors());
app.use(express.json({ limit: "50mb" }));

// In-memory cache for recent job reports
const jobCache = new Map();

// Security token middleware
function verifyWorkerSecret(req, res, next) {
  if (!WORKER_SECRET) return next();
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
    version: "1.0.0",
    uptime: process.uptime(),
  });
});

// Start an isolated execution job
app.post("/execute", verifyWorkerSecret, async (req, res) => {
  const { jobId, callbackUrl } = req.body;

  if (!jobId) {
    return res.status(400).json({ success: false, error: "jobId is required." });
  }

  // Initial cached entry
  jobCache.set(jobId, { status: "PREPARING", progressPercent: 10, logs: [] });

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
        jobCache.set(jobId, cached);

        // Notify backend callback if configured
        if (callbackUrl) {
          try {
            await fetch(`${callbackUrl}/progress`, {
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

      jobCache.set(jobId, report);

      if (callbackUrl) {
        try {
          await fetch(`${callbackUrl}/complete`, {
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
  jobCache.set(jobId, data);

  res.json({ success: true, message: cancelled ? "Job processes terminated." : "Job was not actively executing." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 HackHub Isolated Execution Worker listening on port ${PORT}`);
});

module.exports = app;
