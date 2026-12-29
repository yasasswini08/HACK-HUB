// =============================================
//         HackHub AI — Entry Point
// =============================================
// This is the FIRST file Node.js runs.
// It sets up the entire Express application:
//   1. Loads environment variables
//   2. Connects to MongoDB
//   3. Configures middleware
//   4. Registers all routes
//   5. Starts the server
// =============================================


// ---------------------------------------------
// STEP 1: Load Environment Variables
// ---------------------------------------------
// This MUST be the very first line.
// It reads the .env file and loads all variables
// into process.env so every other file can
// access them (e.g., process.env.PORT).
const { loadBackendEnv, isHardenedEnv, assertSafeStagingConfig } = require("./config/env");
loadBackendEnv();


// ---------------------------------------------
// STEP 2: Import Required Packages
// ---------------------------------------------

// Express is the web framework that handles
// incoming HTTP requests and sends responses.
const express = require("express");

// cors allows our React frontend (running on a
// different port like 3000) to communicate with
// this backend (running on port 5000).
const cors = require("cors");
const httpCompression = require("./middleware/httpCompression");

// Our custom database connection function
// from config/db.js
const connectDB = require("./config/db");
const { validateEnvironment, getFrontendUrl, CANONICAL_PRODUCTION_FRONTEND } = require("./utils/frontendUrl");


// ---------------------------------------------
// STEP 3: Import Route Files
// ---------------------------------------------
// Each route file handles a specific feature area.
// We import them here and register them below
// under their respective URL prefixes.

// Auth routes → handles /api/auth/*
// (register, login, get profile)
const authRoutes = require("./routes/authRoutes");

// Hackathon routes → handles /api/hackathons/*
// (create, read, update, delete, change status)
const hackathonRoutes = require("./routes/hackathonRoutes");

// Registration routes → handles /api/registrations/*
// (register, withdraw, view registrations)
const registrationRoutes = require("./routes/registrationRoutes");

// Registration Wizard routes → handles /api/registration-wizard/*
// (multi-step registration: team choice, team details,
// members, skills, payment, finalize — see Phase 2)
const registrationWizardRoutes = require("./routes/registrationWizardRoutes");


// Team routes → handles /api/teams/*
// (trigger AI formation, view all teams, view my team)
const teamRoutes = require("./routes/teamRoutes");

// Submission routes → handles /api/submissions/*
// (save draft, submit project, view submission)
const submissionRoutes = require("./routes/submissionRoutes");

// Review Round routes → handles /api/review-rounds/*
// (create, activate, complete, view rounds)
const reviewRoundRoutes = require("./routes/reviewRoundRoutes");

// AI Evaluation routes → handles /api/ai-reports/*
// (generate, regenerate, retrieve reports, leaderboard)
const aiEvaluationRoutes = require("./routes/aiEvaluationRoutes");

// Judgment routes → handles /api/judgments/*
// (create draft, update draft, finalize, view judgments)
const judgmentRoutes = require("./routes/judgmentRoutes");

// Results routes → handles /api/results/*
// (publish results, leaderboard, version history, team result)
const resultsRoutes = require("./routes/resultsRoutes");

// Problem Bank routes → handles /api/problems/*
// (create/edit/enable-disable problem statements,
// associate them with hackathons — see Phase 4)
const problemRoutes = require("./routes/problemRoutes");

// Allocation routes → handles /api/allocations/*
// (preview/confirm team-to-problem allocation — Phase 4)
const allocationRoutes = require("./routes/allocationRoutes");

// Evaluation Score routes → handles /api/evaluation-scores/*
// (multi-judge independent per-criterion scoring — Part L)
const evaluationScoreRoutes = require("./routes/evaluationScoreRoutes");

// Qualification routes → handles /api/qualification/*
// (organizer-configured qualification rules — Part N)
const qualificationRoutes = require("./routes/qualificationRoutes");

// Conversation routes → handles /api/conversations/*
// (the real Communication Portal, replacing the "Coming
// Soon" placeholder)
const conversationRoutes = require("./routes/conversationRoutes");

// Notification routes → handles /api/notifications/*
const notificationRoutes = require("./routes/notificationRoutes");

// Evaluation Center routes → handles /api/evaluation-center/*
const evaluationCenterRoutes = require("./routes/evaluationCenterRoutes");

// Round 1 Mentorship routes → handles /api/mentorship/*
const mentorshipRoutes = require("./routes/mentorshipRoutes");

const { protect } = require("./middleware/authMiddleware");
const { authorize } = require("./middleware/roleMiddleware");
const {
  paymentRateLimit,
  githubRateLimit,
  evaluationRateLimit,
} = require("./middleware/rateLimitMiddleware");

// Future routes will be imported here as we
// build each module:
// const adminRoutes = require("./routes/adminRoutes");



// ---------------------------------------------
// STEP 4: MongoDB connection happens inside startServer()
//         BEFORE app.listen() and background schedulers.
// ---------------------------------------------


// ---------------------------------------------
// STEP 5: Create the Express Application
// ---------------------------------------------
// app is our Express application instance.
// All middleware and routes are registered on it.
const app = express();
app.disable("x-powered-by");
if (isHardenedEnv()) {
  app.set("trust proxy", 1);
}
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isHardenedEnv()) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});


// ---------------------------------------------
// STEP 6: Register Global Middleware
// ---------------------------------------------
// Middleware runs on EVERY request before it
// reaches any route handler.
// ORDER MATTERS: middleware runs top to bottom.

// ---------------------------------------------
// CORS Configuration
// Supports:
//   1. Local development (http://localhost:5173, http://localhost:3000)
//   2. Production Vercel deployment (https://hack-hub-gules.vercel.app)
//   3. Dynamic Vercel preview URLs (*.vercel.app)
//   4. Configurable origins via CORS_ORIGINS / FRONTEND_URL env vars
// ---------------------------------------------
const rawAllowed = [
  getFrontendUrl(),
  CANONICAL_PRODUCTION_FRONTEND,
  process.env.FRONTEND_URL,
  process.env.CORS_ORIGIN,
  ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(",") : []),
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
  "https://hack-hub-gules.vercel.app",

]
  .filter(Boolean)
  .map((s) => s.trim().replace(/\/+$/, ""));

const allowedOrigins = [...new Set(rawAllowed)];

const PREVIEW_ROUTE_RE = /^\/api\/(?:judge|submissions)\/executions\/[^/]+\/preview(?:\/|$)/;

const corsDelegate = function (req, callback) {
  const origin = req.headers?.origin;
  const reqPath = String(req.path || req.originalUrl || "").split("?")[0];

  // Sandboxed preview iframes (<iframe sandbox="allow-scripts allow-forms allow-modals">)
  // run under an opaque "null" origin and send Origin: null on <script type="module" crossorigin>.
  // Permit Origin: null strictly (without credentials) on the authenticated preview proxy routes only.
  if (origin === "null" && PREVIEW_ROUTE_RE.test(reqPath)) {
    return callback(null, {
      origin: "null",
      credentials: false,
      methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
      optionsSuccessStatus: 204,
      maxAge: 86400,
    });
  }

  // Non-browser requests (curl, server-to-server) where Origin is absent
  if (!origin) {
    return callback(null, {
      origin: true,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
      optionsSuccessStatus: 204,
      maxAge: 86400,
    });
  }

  const isAllowed =
    allowedOrigins.includes(origin) ||
    /^https:\/\/hack-hub(-[a-z0-9-]+)?\.vercel\.app$/.test(origin);

  if (isAllowed) {
    return callback(null, {
      origin: true,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
      optionsSuccessStatus: 204,
      maxAge: 86400,
    });
  }

  const err = new Error(`CORS blocked request from origin: ${origin}`);
  err.statusCode = 403;
  err.code = "CORS_ORIGIN_FORBIDDEN";
  return callback(err);
};

app.use(cors(corsDelegate));
app.options("*", cors(corsDelegate));
app.use(httpCompression());

// Allow larger JSON payloads strictly for internal execution worker completion webhooks
// (screenshots + bounded logs) while keeping public API endpoints on Express's strict 100kb default.
app.use("/api/internal/executions/complete", express.json({ limit: "25mb" }));

// Support raw/text/form payloads cleanly inside authenticated sandbox preview proxy routes
app.use(
  PREVIEW_ROUTE_RE,
  express.text({ limit: "2mb", type: ["text/plain", "application/*+json", "application/x-www-form-urlencoded"] })
);

// express.json() reads the request body and
// converts it from raw JSON text to a JavaScript
// object available as req.body.
app.use(
  express.json({
    limit: "100kb",
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);


// ---------------------------------------------
// STEP 7: Register Routes
// ---------------------------------------------
// app.use(prefix, routerFile) tells Express:
// "Any request whose URL starts with <prefix>
//  should be handled by <routerFile>."
//
// The prefix is REMOVED before passing to the
// router, so inside authRoutes.js we write
// "/register" not "/api/auth/register".

// Health check — GET http://localhost:5000/
// Confirms the server is running.
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "HackHub AI Backend is Running",
  });
});

app.get("/health", (req, res) => {
  const mongoose = require("mongoose");
  const { getStorageMode, getMissingTigrisKeys } = require("./services/objectStorageService");
  const dbReady = mongoose.connection.readyState === 1;
  const storageMode = getStorageMode();
  const storageConfigured =
    storageMode === "local" ? true : getMissingTigrisKeys().length === 0;
  res.status(dbReady ? 200 : 503).json({
    success: dbReady,
    status: dbReady ? "ok" : "degraded",
    dbConnected: dbReady,
    storageProvider: storageMode,
    storageConfigured,
  });
});

// Auth routes
// Full URLs: /api/auth/register, /api/auth/login, /api/auth/me
app.use("/api/auth", authRoutes);

// Hackathon routes
// Full URLs: /api/hackathons, /api/hackathons/:id, /api/hackathons/:id/status
app.use("/api/hackathons", hackathonRoutes);

// Registration routes
// Full URLs: /api/registrations/my, /api/registrations/:hackathonId
app.use("/api/registrations", registrationRoutes);

// Registration Wizard routes
// Full URLs:
//   POST   /api/registration-wizard/:hackathonId/start
//   GET    /api/registration-wizard/:hackathonId/state
//   PATCH  /api/registration-wizard/:hackathonId/team-choice
//   PATCH  /api/registration-wizard/:hackathonId/team-details
//   PATCH  /api/registration-wizard/:hackathonId/members
//   PATCH  /api/registration-wizard/:hackathonId/skills
//   POST   /api/registration-wizard/:hackathonId/payment/initiate
//   POST   /api/registration-wizard/:hackathonId/payment/submit
//   POST   /api/registration-wizard/:hackathonId/finalize
//   GET    /api/registration-wizard/:hackathonId/payments (organizer)
//   PATCH  /api/registration-wizard/:hackathonId/payments/:paymentId/verify (organizer)
app.use("/api/registration-wizard", registrationWizardRoutes);

// Team routes
// Full URLs: /api/teams/form/:id, /api/teams/:id, /api/teams/my/:id
app.use("/api/teams", teamRoutes);

// Submission routes
// Full URLs: /api/submissions/draft/:id, /api/submissions/submit/:id, /api/submissions/my/:id
app.use("/api/submissions", submissionRoutes);

// Review Round routes
// Full URLs:
//   GET   /api/review-rounds/:hackathonId/current
//   POST  /api/review-rounds/:hackathonId
//   GET   /api/review-rounds/:hackathonId
//   PATCH /api/review-rounds/:hackathonId/:roundId/activate
//   PATCH /api/review-rounds/:hackathonId/:roundId/complete
app.use("/api/review-rounds", reviewRoundRoutes);

// AI Evaluation routes
// Full URLs:
//   GET  /api/ai-reports/:hackathonId/leaderboard
//   POST /api/ai-reports/:hackathonId/generate-all
//   GET  /api/ai-reports/:hackathonId/team/:teamId
//   POST /api/ai-reports/:hackathonId/team/:teamId
//   POST /api/ai-reports/:hackathonId/team/:teamId/regenerate
app.post("/api/ai-reports/:hackathonId/generate-all", evaluationRateLimit);
app.post("/api/ai-reports/:hackathonId/team/:teamId", evaluationRateLimit);
app.post("/api/ai-reports/:hackathonId/team/:teamId/regenerate", evaluationRateLimit);
app.use("/api/ai-reports", aiEvaluationRoutes);

// Judgment routes
// Full URLs:
//   GET   /api/judgments/:hackathonId/team/:teamId
//   GET   /api/judgments/:hackathonId
//   POST  /api/judgments/:hackathonId
//   PUT   /api/judgments/:hackathonId/:judgmentId
//   PATCH /api/judgments/:hackathonId/:judgmentId/finalize
app.use("/api/judgments", judgmentRoutes);

// Results routes
// Full URLs:
//   GET  /api/results/my/:hackathonId
//   POST /api/results/:hackathonId/publish
//   GET  /api/results/:hackathonId/history
//   GET  /api/results/:hackathonId/team/:teamId
//   GET  /api/results/:hackathonId
app.use("/api/results", resultsRoutes);

// Problem Bank routes
// Full URLs:
//   POST   /api/problems
//   GET    /api/problems/mine
//   GET    /api/problems/hackathon/:hackathonId
//   PATCH  /api/problems/:id
//   PATCH  /api/problems/:id/status
//   POST   /api/problems/:id/hackathons/:hackathonId
//   DELETE /api/problems/:id/hackathons/:hackathonId
app.use("/api/problems", problemRoutes);

// Allocation routes
// Full URLs:
//   POST /api/allocations/:hackathonId/preview
//   POST /api/allocations/:hackathonId/:allocationId/confirm
//   GET  /api/allocations/:hackathonId
app.use("/api/allocations", allocationRoutes);

// Evaluation Score routes
// Full URLs:
//   PUT /api/evaluation-scores/:hackathonId/:roundId/:teamId
//   GET /api/evaluation-scores/:hackathonId/:roundId/:teamId/mine
//   GET /api/evaluation-scores/:hackathonId/:roundId/:teamId/aggregate
//   GET /api/evaluation-scores/:hackathonId/:roundId/aggregates
app.use("/api/evaluation-scores", evaluationScoreRoutes);

// Qualification routes
// Full URLs:
//   PUT  /api/qualification/:hackathonId/:roundId/rule
//   GET  /api/qualification/:hackathonId/:roundId/preview
//   POST /api/qualification/:hackathonId/:roundId/finalize
app.use("/api/qualification", qualificationRoutes);

// Evaluation Center routes → handles /api/evaluation-center/*
app.use("/api/evaluation-center", evaluationCenterRoutes);

// Round 1 Mentorship routes → handles /api/mentorship/*
app.use("/api/mentorship", mentorshipRoutes);

// Conversation routes
// Full URLs:
//   GET  /api/conversations
//   GET  /api/conversations/:conversationId/messages
//   POST /api/conversations/:conversationId/messages
//   POST /api/conversations/hackathons/:hackathonId/organizer-team/mine
//   POST /api/conversations/hackathons/:hackathonId/organizer-team/:teamId
//   POST /api/conversations/hackathons/:hackathonId/organizer-judge/:judgeId
//   POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/mine
//   POST /api/conversations/hackathons/:hackathonId/judge-team/:judgeId/:teamId
//   POST /api/conversations/hackathons/:hackathonId/announcements
app.use("/api/conversations", conversationRoutes);

// Notification routes
// Full URLs:
//   GET   /api/notifications
//   PATCH /api/notifications/:id/read
//   PATCH /api/notifications/read-all
app.use("/api/notifications", notificationRoutes);

// Judge account management (Organizer creates/manages judge accounts)
const judgeAccountRoutes = require("./routes/judgeAccountRoutes");
app.use("/api/judge-accounts", judgeAccountRoutes);

// Future routes will be registered here:
// app.use("/api/admin", adminRoutes);

// GitHub repository analysis
const githubRoutes = require("./routes/githubRoutes");
app.use("/api/github", githubRateLimit, githubRoutes);

// GitHub Account Change Requests (student requests, organizer review)
const githubChangeRequestRoutes = require("./routes/githubChangeRequestRoutes");
app.use("/api/github-change-requests", githubRateLimit, githubChangeRequestRoutes);

// Originality / plagiarism screening
const originalityRoutes = require("./routes/originalityRoutes");
app.use("/api/originality", originalityRoutes);

// Team advancement (organizer shortlisting)
const advancementRoutes = require("./routes/advancementRoutes");
app.use("/api/advancement", advancementRoutes);

// Payments (Razorpay & Online verification)
const paymentRoutes = require("./routes/paymentRoutes");
app.use("/api/payments", paymentRoutes);

// Razorpay Standard Web Checkout direct root endpoints (authenticated + rate-limited; amount derived server-side)
const { createStandardOrder, verifyStandardPayment } = require("./controllers/paymentController");
app.post("/api/create-order", paymentRateLimit, protect, authorize("student"), createStandardOrder);
app.post("/api/verify-payment", paymentRateLimit, protect, authorize("student"), verifyStandardPayment);

// Disqualifications (evidence-backed, audit-logged, appeals)
const disqualificationRoutes = require("./routes/disqualificationRoutes");
app.use("/api/disqualifications", disqualificationRoutes);

// Student Hackathon Workspace
const studentWorkspaceRoutes = require("./routes/studentWorkspaceRoutes");
app.use("/api/student-workspace", studentWorkspaceRoutes);

// Judge Code Execution Engine (Isolated Sandbox Runner & Advisory AI Evidence)
const executionRoutes = require("./routes/executionRoutes");
const internalExecutionRoutes = require("./routes/internalExecutionRoutes");
app.use("/api/judge", executionRoutes);
app.use("/api/internal/executions", internalExecutionRoutes);



// ---------------------------------------------
// STEP 8: 404 — Route Not Found Handler
// ---------------------------------------------
// This middleware runs only when NO route above
// matched the incoming request URL.
//
// In Express, any middleware defined AFTER all
// routes acts as a catch-all fallback.
//
// Example:
//   GET /api/unknown-endpoint
//   → No route matches
//   → Falls through to here
//   → Client receives a clean 404 JSON response
//
// Must be placed AFTER all routes and
// BEFORE the global error handler.
app.use((req, res, next) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});


// ---------------------------------------------
// STEP 9: Global Error Handler
// ---------------------------------------------
// This is Express's special 4-argument middleware.
// The first argument "err" is what makes Express
// recognize this as an error-handling middleware.
// It ONLY runs when next(err) is called from any
// upstream route or middleware.
//
// Why do we need this?
//   Without it, unhandled errors cause Express to
//   send a raw HTML error page — confusing for
//   API clients expecting JSON.
//
// Stack trace visibility:
//   Development → stack trace included (helps debugging)
//   Production  → stack trace hidden (security best practice)
//   Stack traces can reveal internal file paths,
//   library versions, and logic that attackers exploit.
//
// This MUST be the very last middleware registered.
// Express requires exactly 4 parameters (err, req, res, next)
// to identify this function as an error handler.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Log the full error to the server console.
  // This is visible only to developers — never sent to clients.
  console.error(`[ERROR] ${err.message}`);

  // Use the status code attached to the error object if set,
  // otherwise fall back to 500 Internal Server Error.
  // Example of setting a custom code upstream:
  //   const err = new Error("Not found");
  //   err.statusCode = 404;
  //   next(err);
  const statusCode = err.statusCode || 500;
  const isCorsForbidden = err.code === "CORS_ORIGIN_FORBIDDEN";

  res.status(statusCode).json({
    success: false,
    message: isCorsForbidden
      ? "CORS origin not allowed"
      : statusCode >= 500 && isHardenedEnv()
        ? "An unexpected server error occurred"
        : err.message || "An unexpected server error occurred",
    ...(err.code ? { code: err.code } : {}),
    ...(err.errorCode ? { errorCode: err.errorCode } : {}),
    ...(err.requiresConfirmation ? { requiresConfirmation: true } : {}),
    // Show stack trace in development, hide it in staging and production.
    // Set NODE_ENV=production (or staging) for deployment.
    stack: isHardenedEnv() ? undefined : err.stack,
  });
});


// ---------------------------------------------
// Read the PORT from .env (process.env.PORT).
// The server listens for incoming requests on
// this port. Once listening, we log a message.
const PORT = process.env.PORT || 5000;

async function startServer({ connect = connectDB, listen = true } = {}) {
  // Fail closed before connecting, binding HTTP port, or launching any background scheduler
  assertSafeStagingConfig();
  await connect();
  validateEnvironment();

  if (!listen) {
    return { app };
  }

  return new Promise((resolve) => {
    const server = app.listen(PORT, async () => {
      console.log(`🚀 Server is running on http://localhost:${PORT}`);

      // Restore active round timers that may have been lost on restart & start global lifecycle scheduler
      try {
        const { restoreActiveTimers, startGlobalLifecycleScheduler } = require("./services/roundTimerService");
        await restoreActiveTimers();
        startGlobalLifecycleScheduler(30000);
      } catch (err) {
        console.warn("⚠️  Round timer restoration skipped:", err.message);
      }

      // Initialize Phase 6: 10-Minute In-App Deadline Reminder Scheduler
      try {
        const { initDeadlineReminderScheduler } = require("./services/deadlineReminderService");
        initDeadlineReminderScheduler(30000);
      } catch (err) {
        console.warn("⚠️  Deadline reminder scheduler initialization skipped:", err.message);
      }

      // Resume any interrupted AI evaluation batches using persisted checkpoints
      try {
        const { resumePendingBatches } = require("./services/evaluationCenterService");
        if (typeof resumePendingBatches === "function") {
          await resumePendingBatches();
        }
      } catch (err) {
        console.warn("⚠️  Evaluation batch recovery skipped:", err.message);
      }

      // Check Tigris object storage configuration/connectivity (non-fatal, credential-safe)
      try {
        const objectStorage = require("./services/objectStorageService");
        const storageHealth = await objectStorage.checkStorageHealth();
        if (storageHealth.ok && storageHealth.provider === "tigris") {
          console.log("✅ Tigris object storage is configured and reachable");
        } else if (storageHealth.provider === "local") {
          console.log("ℹ️  Object storage mode: local disk (non-production)");
        } else {
          console.warn(
            `⚠️  Tigris object storage health check warning (configured=${storageHealth.configured}${storageHealth.code ? `, code=${storageHealth.code}` : ""})`
          );
        }
      } catch (_) {
        console.warn("⚠️  Object storage health check skipped");
      }

      // Check Python AI service connectivity
      try {
        const pythonAiClient = require("./services/pythonAiClient");
        const healthResult = await pythonAiClient.getPythonAiHealthStatus();
        if (healthResult.ok) {
          console.log(`✅ Python AI Evaluation Agent is connected and healthy (${healthResult.url}, ${healthResult.latencyMs}ms)`);
        } else {
          console.warn(`⚠️  Python AI Evaluation Agent is not reachable at ${healthResult.url || "<unconfigured>"} (${healthResult.error}) — AI evaluation will remain blocked (no fabricated scores)`);
          if (isHardenedEnv() && (healthResult.url.includes("127.0.0.1") || healthResult.url.includes("localhost"))) {
            console.warn("💡 Tip: On Render, configure the PYTHON_AI_SERVICE_URL environment variable to your deployed Python service URL (e.g. https://<service-name>.onrender.com or internal service URL).");
          }
        }
      } catch (err) {
        console.warn("⚠️  Python AI service check failed:", err.message);
      }

      // Check isolated execution worker connectivity & Docker verification
      try {
        const { getExecutionWorkerHealthStatus } = require("./services/executionService");
        const workerHealth = await getExecutionWorkerHealthStatus();
        if (workerHealth.ok) {
          console.log(`✅ Execution Worker is healthy (${workerHealth.url}, mode=${workerHealth.mode}, ${workerHealth.latencyMs}ms)`);
        } else {
          console.warn(`⚠️  Execution Worker status (${workerHealth.mode}): ${workerHealth.error || "unavailable"}`);
        }
      } catch (err) {
        console.warn("⚠️  Execution Worker health check failed:", err.message);
      }

      resolve(server);
    });
  });
}

function createGracefulShutdown({
  server = null,
  timeoutMs = 10000,
  disconnectDb = async () => {
    const mongoose = require("mongoose");
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  },
  stopSchedulers = () => {
    try {
      const { stopGlobalLifecycleScheduler, clearAllRoundTimers } = require("./services/roundTimerService");
      if (typeof stopGlobalLifecycleScheduler === "function") stopGlobalLifecycleScheduler();
      if (typeof clearAllRoundTimers === "function") clearAllRoundTimers();
    } catch (_) {}
    try {
      const { stopDeadlineReminderScheduler } = require("./services/deadlineReminderService");
      if (typeof stopDeadlineReminderScheduler === "function") stopDeadlineReminderScheduler();
    } catch (_) {}
  },
  onComplete = null,
} = {}) {
  let shutdownPromise = null;

  return function shutdown(signal = "SIGTERM") {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      const safeSignal = String(signal || "SIGTERM").replace(/[^A-Z0-9_]/gi, "").slice(0, 16) || "SIGTERM";
      console.log(`[Shutdown] Received ${safeSignal}; initiating graceful shutdown...`);
      let exitCode = 0;

      try {
        stopSchedulers();
      } catch (_) {
        exitCode = 1;
        console.warn("[Shutdown] Scheduler stop encountered an error.");
      }

      if (server && typeof server.close === "function") {
        let timedOut = false;
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            timedOut = true;
            exitCode = 1;
            console.warn(`[Shutdown] HTTP drain timed out after ${timeoutMs}ms; forcing socket close.`);
            if (typeof server.closeAllConnections === "function") {
              server.closeAllConnections();
            }
            resolve();
          }, Math.max(50, Number(timeoutMs) || 10000));

          try {
            if (typeof server.closeIdleConnections === "function") {
              server.closeIdleConnections();
            }
            server.close((err) => {
              clearTimeout(timer);
              if (err && err.code !== "ERR_SERVER_NOT_RUNNING") {
                exitCode = 1;
                console.warn("[Shutdown] HTTP server close error.");
              }
              if (!timedOut) resolve();
            });
          } catch (_) {
            clearTimeout(timer);
            exitCode = 1;
            resolve();
          }
        });
      }

      try {
        await disconnectDb();
        console.log("[Shutdown] Database connection closed.");
      } catch (_) {
        exitCode = 1;
        console.warn("[Shutdown] Database disconnect encountered an error.");
      }

      console.log(`[Shutdown] Graceful shutdown complete (signal=${safeSignal}, exitCode=${exitCode}).`);
      if (typeof onComplete === "function") {
        onComplete(exitCode);
      }
      return exitCode;
    })();

    return shutdownPromise;
  };
}

if (require.main === module) {
  startServer()
    .then((server) => {
      const shutdown = createGracefulShutdown({
        server,
        onComplete: (code) => process.exit(code),
      });
      process.once("SIGTERM", () => { shutdown("SIGTERM"); });
      process.once("SIGINT", () => { shutdown("SIGINT"); });
    })
    .catch((err) => {
      console.error(`❌ Server startup aborted: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { app, startServer, createGracefulShutdown };
