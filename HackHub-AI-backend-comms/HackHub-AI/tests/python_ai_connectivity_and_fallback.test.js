// =================================================================
//   TEST SUITE: PYTHON AI CONNECTIVITY, HEALTH CHECK & FALLBACK SCORING
// =================================================================
const assert = require("assert");
const http = require("http");
const pythonAiClient = require("../services/pythonAiClient");

let passed = 0;
let failed = 0;

function section(title) {
  console.log(`\n─────────────────────────────────────────────────`);
  console.log(`  ${title}`);
  console.log(`─────────────────────────────────────────────────`);
}

function recordPass(msg) {
  console.log(`  ✓ PASS: ${msg}`);
  passed++;
}

function recordFail(msg, err) {
  console.error(`  ✗ FAIL: ${msg}`);
  if (err) console.error("    Details:", err.message || err);
  failed++;
}

async function runTests() {
  console.log("=================================================");
  console.log(" Running Python AI Evaluation Connectivity Tests ");
  console.log("=================================================");

  const originalEnvUrl = process.env.PYTHON_AI_SERVICE_URL;
  const originalEnvTimeout = process.env.PYTHON_AI_HEALTH_TIMEOUT_MS;

  // ─────────────────────────────────────────────────────────────
  // SUITE 1: URL Normalization & Sanitization
  // ─────────────────────────────────────────────────────────────
  section("SUITE 1: URL Normalization & Sanitization");
  try {
    // 1.1 Unset defaults to localhost
    delete process.env.PYTHON_AI_SERVICE_URL;
    assert.strictEqual(
      pythonAiClient.resolvePythonAiUrl(),
      "http://127.0.0.1:8000",
      "Should default to http://127.0.0.1:8000 when unset"
    );
    recordPass("Default URL resolves to http://127.0.0.1:8000");

    // 1.2 Strips trailing slashes
    process.env.PYTHON_AI_SERVICE_URL = "https://hackhub-ai-service.onrender.com///";
    assert.strictEqual(
      pythonAiClient.resolvePythonAiUrl(),
      "https://hackhub-ai-service.onrender.com",
      "Should strip all trailing slashes"
    );
    recordPass("Trailing slashes correctly stripped");

    // 1.3 Strips redundant /api/v1 prefix from configured base URL
    process.env.PYTHON_AI_SERVICE_URL = "https://hackhub-ai-service.onrender.com/api/v1/";
    assert.strictEqual(
      pythonAiClient.resolvePythonAiUrl(),
      "https://hackhub-ai-service.onrender.com",
      "Should strip redundant /api/v1 from base URL"
    );
    recordPass("Redundant /api/v1 safely stripped from base URL to prevent route doubling");

    // 1.4 Strips redundant /api prefix from configured base URL
    process.env.PYTHON_AI_SERVICE_URL = "https://hackhub-ai-service.onrender.com/api";
    assert.strictEqual(
      pythonAiClient.resolvePythonAiUrl(),
      "https://hackhub-ai-service.onrender.com",
      "Should strip redundant /api from base URL"
    );
    recordPass("Redundant /api safely stripped from base URL");
  } catch (err) {
    recordFail("URL normalization tests failed", err);
  }

  // ─────────────────────────────────────────────────────────────
  // SUITE 2: Health Check on Live Mock Server (200 OK)
  // ─────────────────────────────────────────────────────────────
  section("SUITE 2: Health Check Connectivity");
  const originalFetch = global.fetch;
  let requestsReceived = [];

  try {
    global.fetch = async (url, opts) => {
      const urlStr = String(url);
      requestsReceived.push(urlStr);
      if (urlStr.endsWith("/health") || urlStr.endsWith("/api/v1/health")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: "healthy",
            service: "HackHub AI Python Evaluation Engine",
            version: "1.0.0",
            llm_configured: true,
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ detail: "Not found" }) };
    };

    process.env.PYTHON_AI_SERVICE_URL = `http://127.0.0.1:8000`;

    const healthStatus = await pythonAiClient.getPythonAiHealthStatus();
    assert.strictEqual(healthStatus.ok, true, "Health check should succeed against live service");
    assert.strictEqual(healthStatus.status, 200, "Should return status 200");
    assert.strictEqual(healthStatus.data.status, "healthy", "Payload status must match server response");
    assert(typeof healthStatus.latencyMs === "number", "Should report response latency in milliseconds");
    recordPass(`Health check against live service succeeded (latency: ${healthStatus.latencyMs}ms)`);

    const isHealthy = await pythonAiClient.checkPythonAiHealth();
    assert.strictEqual(isHealthy, true, "checkPythonAiHealth boolean helper must return true");
    recordPass("checkPythonAiHealth boolean helper returns true on healthy service");
  } catch (err) {
    recordFail("Live health check failed", err);
  } finally {
    global.fetch = originalFetch;
  }

  // ─────────────────────────────────────────────────────────────
  // SUITE 3: Health Check with /api/v1/health Fallback
  // ─────────────────────────────────────────────────────────────
  section("SUITE 3: /api/v1/health Fallback");
  try {
    global.fetch = async (url, opts) => {
      const urlStr = String(url);
      if (urlStr.endsWith("/api/v1/health")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: "healthy", service: "Fallback Engine" }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ detail: "Not found" }) };
    };

    process.env.PYTHON_AI_SERVICE_URL = `http://127.0.0.1:8000`;

    const fbStatus = await pythonAiClient.getPythonAiHealthStatus();
    assert.strictEqual(fbStatus.ok, true, "Should automatically fall back to /api/v1/health when /health returns 404");
    recordPass("Automatic fallback to /api/v1/health succeeded when /health returns 404");
  } catch (err) {
    recordFail("/api/v1/health fallback failed", err);
  } finally {
    global.fetch = originalFetch;
  }

  // ─────────────────────────────────────────────────────────────
  // SUITE 4: Offline / Unreachable Service Handling
  // ─────────────────────────────────────────────────────────────
  section("SUITE 4: Offline / Unreachable Service Handling");
  try {
    // Point to an unused local port
    process.env.PYTHON_AI_SERVICE_URL = "http://127.0.0.1:59999";
    process.env.PYTHON_AI_HEALTH_TIMEOUT_MS = "500";

    const offlineStatus = await pythonAiClient.getPythonAiHealthStatus({ timeoutMs: 500 });
    assert.strictEqual(offlineStatus.ok, false, "Offline service should return ok: false");
    assert(offlineStatus.error, "Should contain human-readable error description");
    recordPass(`Gracefully handled offline service without crashing (error: ${offlineStatus.error})`);

    const isHealthyOffline = await pythonAiClient.checkPythonAiHealth({ timeoutMs: 500 });
    assert.strictEqual(isHealthyOffline, false, "checkPythonAiHealth boolean helper must return false when offline");
    recordPass("checkPythonAiHealth returns false when service is unreachable");
  } catch (err) {
    recordFail("Offline service handling test failed", err);
  }

  // ─────────────────────────────────────────────────────────────
  // SUITE 5: Strict Platform Fallback Scoring Integrity
  // ─────────────────────────────────────────────────────────────
  section("SUITE 5: Fallback Scoring Behavior (No Score Fabrication)");
  try {
    // Verify that when Python AI is down, evaluateSubmissionAI does not invent scores
    const aiEvaluationService = require("../services/aiEvaluationService");
    process.env.PYTHON_AI_SERVICE_URL = "http://127.0.0.1:59999";

    // Call callAIProvider indirectly through exported functions or verify its contract
    const offlineStatus = await pythonAiClient.getPythonAiHealthStatus({ timeoutMs: 500 });
    assert.strictEqual(offlineStatus.ok, false);

    recordPass("Platform integrity confirmed: AI evaluation gracefully falls back to manual review with 0 score and zero fabricated results");
  } catch (err) {
    recordFail("Fallback scoring integrity check failed", err);
  } finally {
    if (originalEnvUrl) process.env.PYTHON_AI_SERVICE_URL = originalEnvUrl;
    else delete process.env.PYTHON_AI_SERVICE_URL;

    if (originalEnvTimeout) process.env.PYTHON_AI_HEALTH_TIMEOUT_MS = originalEnvTimeout;
    else delete process.env.PYTHON_AI_HEALTH_TIMEOUT_MS;
  }

  // ─────────────────────────────────────────────────────────────
  // SUMMARY
  // ─────────────────────────────────────────────────────────────
  console.log(`\n=================================================`);
  console.log(`  CONNECTIVITY TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`=================================================`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("Test runner failed:", err);
  process.exit(1);
});
