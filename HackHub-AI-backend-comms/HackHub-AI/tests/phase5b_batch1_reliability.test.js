// =============================================
//   HackHub Phase 5B Batch 1 — Reliability & Security Tests
// =============================================
// Pure unit/in-memory regression suite (zero DB, zero Tigris,
// zero external HTTP, zero Docker containers, zero secrets).

const assert = require("assert");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const path = require("path");
const jwt = require("jsonwebtoken");

const BACKEND = path.resolve(__dirname, "..");
const WORKER = path.resolve(__dirname, "..", "..", "..", "execution-worker");

function makeMockReq(method, url, headers = {}, body = undefined, rawBody = undefined) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.originalUrl = url;
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  req.body = body;
  req.rawBody = rawBody;
  req.socket = { remoteAddress: "127.0.0.1" };
  req.connection = req.socket;
  return req;
}

function makeMockRes() {
  const resHeaders = {};
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  let body = "";
  const res = new EventEmitter();
  res.statusCode = 200;
  res.setHeader = (k, v) => { resHeaders[String(k).toLowerCase()] = v; };
  res.getHeader = (k) => resHeaders[String(k).toLowerCase()];
  res.getHeaders = () => ({ ...resHeaders });
  res.removeHeader = (k) => { delete resHeaders[String(k).toLowerCase()]; };
  res.writeHead = (code, hdrs) => {
    res.statusCode = code;
    if (hdrs) for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
  };
  res.write = (chunk) => { body += chunk ? chunk.toString() : ""; return true; };
  res.end = (chunk) => {
    if (chunk) body += chunk.toString();
    resolveDone({ status: res.statusCode, headers: resHeaders, body });
  };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(obj));
    return res;
  };
  return { res, done };
}

function dispatchExpress(app, req) {
  const { res, done } = makeMockRes();
  app.handle(req, res, () => {
    res.statusCode = 404;
    res.end();
  });
  return done;
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

async function runAll() {
  console.log("=== PHASE 5B BATCH 1 RELIABILITY & SECURITY TESTS ===");
  const prevEnv = { ...process.env };
  const restoreEnv = () => {
    for (const k of Object.keys(process.env)) {
      if (!(k in prevEnv)) delete process.env[k];
    }
    Object.assign(process.env, prevEnv);
  };

  // 1. GitHub OAuth staging & production callback regression (no ReferenceError, no simulation)
  await test("1. GitHub OAuth handleOAuthCallback blocks simulation & missing creds in staging and production", async () => {
    const ghPath = path.join(BACKEND, "services/githubOAuthService.js");
    const gh = require(ghPath);
    const origFetch = global.fetch;
    global.fetch = async () => { throw new Error("NETWORK_MUST_NOT_BE_CALLED"); };
    try {
      for (const mode of ["staging", "production"]) {
        process.env.NODE_ENV = mode;
        process.env.JWT_SECRET = "synthetic-unit-secret-key-not-real-0001";
        process.env.GITHUB_CLIENT_ID = "";
        process.env.GITHUB_CLIENT_SECRET = "";
        process.env.ALLOW_DEV_SIMULATION = "true";

        // Generate valid state token via getAuthorizationUrl with temp clientId, then clear clientId for callback
        process.env.GITHUB_CLIENT_ID = "temp_id_for_state_only";
        const { stateToken } = gh.getAuthorizationUrl({ intent: "register" });
        process.env.GITHUB_CLIENT_ID = "";

        // 1a. sim_ code strictly rejected with 403 (never ReferenceError)
        await assert.rejects(
          () => gh.handleOAuthCallback({ code: "sim_alice", state: stateToken }),
          (err) => err && !(err instanceof ReferenceError) && err.statusCode === 403
        );

        // 1b. Non-sim code with unconfigured creds throws 500 misconfigured (never ReferenceError or simulation)
        process.env.GITHUB_CLIENT_ID = "temp_id_for_state_only";
        const { stateToken: state2 } = gh.getAuthorizationUrl({ intent: "register" });
        process.env.GITHUB_CLIENT_ID = "";
        await assert.rejects(
          () => gh.handleOAuthCallback({ code: "real_code_placeholder", state: state2 }),
          (err) => err && !(err instanceof ReferenceError) && err.statusCode === 500 && /Real OAuth is required/i.test(err.message)
        );
      }
    } finally {
      global.fetch = origFetch;
      restoreEnv();
    }
  });

  // 2. Backend graceful shutdown
  await test("2. Backend createGracefulShutdown stops schedulers, closes HTTP, disconnects DB, and deduplicates", async () => {
    const serverModPath = path.join(BACKEND, "server.js");
    delete require.cache[serverModPath];
    process.env.NODE_ENV = "production";
    try {
      const { createGracefulShutdown } = require(serverModPath);
      let schedStops = 0;
      let dbCloses = 0;
      let httpCloses = 0;
      let idleCloses = 0;
      let completedCode = null;
      const fakeServer = {
        closeIdleConnections() { idleCloses++; },
        closeAllConnections() {},
        close(cb) { httpCloses++; setTimeout(() => cb(), 10); },
      };
      const shutdown = createGracefulShutdown({
        server: fakeServer,
        timeoutMs: 500,
        stopSchedulers: () => { schedStops++; },
        disconnectDb: async () => { dbCloses++; },
        onComplete: (code) => { completedCode = code; },
      });
      const [c1, c2] = await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);
      assert.strictEqual(c1, 0);
      assert.strictEqual(c2, 0);
      assert.strictEqual(schedStops, 1);
      assert.strictEqual(httpCloses, 1);
      assert.strictEqual(idleCloses, 1);
      assert.strictEqual(dbCloses, 1);
      assert.strictEqual(completedCode, 0);
    } finally {
      delete require.cache[serverModPath];
      restoreEnv();
    }
  });

  await test("2b. Backend createGracefulShutdown enforces bounded HTTP drain timeout", async () => {
    const serverModPath = path.join(BACKEND, "server.js");
    delete require.cache[serverModPath];
    process.env.NODE_ENV = "production";
    try {
      const { createGracefulShutdown } = require(serverModPath);
      let forcedClose = false;
      let dbClosed = false;
      const hungServer = {
        closeIdleConnections() {},
        closeAllConnections() { forcedClose = true; },
        close() { /* intentionally never calls callback */ },
      };
      const shutdown = createGracefulShutdown({
        server: hungServer,
        timeoutMs: 60,
        stopSchedulers: () => {},
        disconnectDb: async () => { dbClosed = true; },
      });
      const code = await shutdown("SIGTERM");
      assert.strictEqual(code, 1);
      assert.strictEqual(forcedClose, true);
      assert.strictEqual(dbClosed, true);
    } finally {
      delete require.cache[serverModPath];
      restoreEnv();
    }
  });

  // 3. Execution worker CORS 403 & staging unauth bypass block
  await test("3. Execution worker returns 403 on disallowed CORS and blocks ALLOW_UNAUTH_LOCAL_DEV in staging & production", async () => {
    const workerPath = path.join(WORKER, "server.js");
    for (const mode of ["staging", "production"]) {
      delete require.cache[workerPath];
      process.env.NODE_ENV = mode;
      process.env.EXECUTION_WORKER_SECRET = "";
      process.env.ALLOW_UNAUTH_LOCAL_DEV = "true";
      process.env.ALLOWED_ORIGINS = "https://allowed.example.com";
      try {
        const workerApp = require(workerPath);

        const corsRes = await dispatchExpress(workerApp, makeMockReq("OPTIONS", "/health", {
          origin: "https://evil.example.com",
          "access-control-request-method": "GET",
        }));
        assert.strictEqual(corsRes.status, 403);
        const corsJson = JSON.parse(corsRes.body);
        assert.strictEqual(corsJson.code, "CORS_ORIGIN_FORBIDDEN");
        assert.strictEqual(corsRes.headers["access-control-allow-origin"], undefined);

        const authRes = await dispatchExpress(workerApp, makeMockReq("GET", "/status/job-123"));
        assert.strictEqual(authRes.status, 503);
      } finally {
        delete require.cache[workerPath];
        restoreEnv();
      }
    }
  });

  // 4. Payment webhook missing secret -> 503 and masked unexpected 500
  await test("4. Payment webhook returns 503 when secret missing & masks unexpected 500 in hardened envs", async () => {
    const { handleWebhook } = require(path.join(BACKEND, "controllers/paymentController"));
    const Payment = require(path.join(BACKEND, "models/Payment"));
    const origFindOne = Payment.findOne;
    try {
      process.env.NODE_ENV = "staging";
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
      const r1 = makeMockRes();
      await handleWebhook(makeMockReq("POST", "/api/payments/webhook", {}, {}), r1.res);
      const out1 = await r1.done;
      assert.strictEqual(out1.status, 503);

      // Valid HMAC signature + simulated DB failure -> masked 500 (never leaks internal DB string)
      const secret = "unit-test-webhook-secret-only";
      process.env.RAZORPAY_WEBHOOK_SECRET = secret;
      const payload = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { order_id: "order_1", id: "pay_1", amount: 10000, currency: "INR" } } } });
      const sig = crypto.createHmac("sha256", secret).update(Buffer.from(payload)).digest("hex");
      Payment.findOne = async () => { throw new Error("RAW_INTERNAL_MONGO_DETAIL_SECRET"); };

      const r2 = makeMockRes();
      await handleWebhook(
        makeMockReq("POST", "/api/payments/webhook", { "x-razorpay-signature": sig }, JSON.parse(payload), Buffer.from(payload)),
        r2.res
      );
      const out2 = await r2.done;
      assert.strictEqual(out2.status, 500);
      assert.strictEqual(out2.body.includes("RAW_INTERNAL_MONGO_DETAIL_SECRET"), false);
      assert.strictEqual(JSON.parse(out2.body).message, "An unexpected webhook processing error occurred");
    } finally {
      Payment.findOne = origFindOne;
      restoreEnv();
    }
  });

  // 5. Email PII masking in hardened NullEmailProvider
  await test("5. NullEmailProvider masks recipient email & subject in hardened mode", async () => {
    const NullEmailProvider = require(path.join(BACKEND, "services/email/nullProvider"));
    const origErr = console.error;
    let logged = "";
    console.error = (...args) => { logged += args.join(" "); };
    try {
      const provider = new NullEmailProvider({ isProduction: true });
      const res = await provider.send({
        to: "student.private@example.com",
        subject: "Sensitive Invite Token 12345",
        text: "Confidential body",
      });
      assert.strictEqual(res.status, "failed");
      assert.strictEqual(res.provider, "unconfigured");
      assert.strictEqual(logged.includes("student.private@example.com"), false);
      assert.strictEqual(logged.includes("Sensitive Invite Token 12345"), false);
      assert.strictEqual(logged.includes("***@example.com#"), true);
      assert.strictEqual(logged.includes("<redacted len="), true);
    } finally {
      console.error = origErr;
    }
  });

  // 6. Python AI health check short-circuits when base URL is empty
  await test("6. pythonAiClient.getPythonAiHealthStatus short-circuits without calling fetch when URL empty", async () => {
    const origFetch = global.fetch;
    let fetchCalls = 0;
    global.fetch = async () => { fetchCalls++; throw new Error("FETCH_SHOULD_NOT_RUN"); };
    try {
      process.env.NODE_ENV = "staging";
      process.env.PYTHON_AI_SERVICE_URL = "";
      const pyPath = path.join(BACKEND, "services/pythonAiClient.js");
      delete require.cache[pyPath];
      const py = require(pyPath);
      const health = await py.getPythonAiHealthStatus();
      assert.strictEqual(fetchCalls, 0);
      assert.strictEqual(health.ok, false);
      assert.strictEqual(health.status, 0);
      assert.strictEqual(health.url, "");
      assert.match(health.error, /not configured/i);
    } finally {
      global.fetch = origFetch;
      restoreEnv();
    }
  });

  console.log(`\nPhase 5B Batch 1 Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
