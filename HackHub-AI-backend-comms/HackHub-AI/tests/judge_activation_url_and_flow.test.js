// =================================================================
// HackHub AI — Judge Activation URL & Flow Test Suite
// =================================================================
// Covers:
// 1. Centralized production frontend URL resolution:
//    - Canonical production domain: https://hack-hub-gules.vercel.app
//    - Automatic interception & correction of invalid domain hackhub-ai.vercel.app
//    - Trailing slash stripping & HTTPS enforcement in production
// 2. Activation URL generation with token encoding
// 3. Environment validation at startup without secret leakage
// 4. Token validation endpoint (missing, invalid, expired, and valid tokens)
// 5. Query parameter vs path parameter token extraction
// 6. Account activation with password validation & single-use enforcement
// 7. Atomic database update (clears token, sets status to active)
// 8. Subsequent login with newly set password
// 9. Already-activated accounts receive understandable responses
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");

const {
  CANONICAL_PRODUCTION_FRONTEND,
  getFrontendUrl,
  buildJudgeActivationUrl,
  buildJudgeWorkspaceUrl,
  validateEnvironment,
} = require("../utils/frontendUrl");

const {
  validateActivationToken,
  activateAccount,
  login,
} = require("../controllers/authController");

const {
  createJudge,
} = require("../controllers/judgeAccountController");

// Helper: Mock Express req, res, next
function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  const req = { user, params, body, query };
  let statusCode = 200;
  let responseData = null;

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    },
    send(data) {
      responseData = data;
      return this;
    },
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || err.status || 500;
      responseData = { success: false, message: err.message };
    }
  };

  return {
    req,
    res,
    next,
    getStatus: () => statusCode,
    getData: () => responseData,
  };
}

let passed = 0;
let failed = 0;

function testAssert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

async function runTestSuite() {
  console.log("\n=================================================================");
  console.log("   STARTING JUDGE ACTIVATION URL & FLOW VERIFICATION TESTS");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("MONGODB_URI is missing from .env");
    process.exit(1);
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/judge_activation_url_and_flow.test.js" });
  console.log("Connected to MongoDB.\n");

  const cleanupUserIds = [];
  const cleanupHackathonIds = [];

  try {
    // -------------------------------------------------------------
    // TEST 1: Frontend URL Resolver & Dead Domain Interception
    // -------------------------------------------------------------
    console.log("[TEST 1] Centralized Frontend URL Resolution");
    const originalEnv = { ...process.env };

    // Case 1A: Canonical fallback when FRONTEND_URL is unset in production
    process.env.FRONTEND_URL = "";
    process.env.NODE_ENV = "production";
    testAssert(
      getFrontendUrl() === CANONICAL_PRODUCTION_FRONTEND,
      `Unset FRONTEND_URL in production falls back to ${CANONICAL_PRODUCTION_FRONTEND}`
    );

    // Case 1B: Intercept dead domain hackhub-ai.vercel.app (cause of 404 DEPLOYMENT_NOT_FOUND)
    process.env.FRONTEND_URL = "https://hackhub-ai.vercel.app";
    testAssert(
      getFrontendUrl() === CANONICAL_PRODUCTION_FRONTEND,
      `Configured dead domain 'hackhub-ai.vercel.app' auto-resolves to canonical '${CANONICAL_PRODUCTION_FRONTEND}'`
    );

    // Case 1C: Intercept dead domain without protocol and with trailing slashes
    process.env.FRONTEND_URL = "hackhub-ai.vercel.app/some/path///";
    testAssert(
      getFrontendUrl() === CANONICAL_PRODUCTION_FRONTEND,
      `Interception works for raw hostname 'hackhub-ai.vercel.app'`
    );

    // Case 1D: Valid custom frontend URL is preserved
    process.env.FRONTEND_URL = "https://custom-hackhub-domain.com/";
    testAssert(
      getFrontendUrl() === "https://custom-hackhub-domain.com",
      "Valid custom FRONTEND_URL is preserved and stripped of trailing slashes"
    );

    // Case 1E: In production, HTTP is upgraded to HTTPS
    process.env.FRONTEND_URL = "http://my-live-portal.org";
    process.env.NODE_ENV = "production";
    testAssert(
      getFrontendUrl().startsWith("https://"),
      "Production configuration enforces HTTPS on non-localhost URLs"
    );

    // Restore environment
    process.env.FRONTEND_URL = originalEnv.FRONTEND_URL || "";
    process.env.NODE_ENV = originalEnv.NODE_ENV || "development";

    // -------------------------------------------------------------
    // TEST 2: Activation URL Construction & Parameter Encoding
    // -------------------------------------------------------------
    console.log("\n[TEST 2] Activation URL Generation & Token Encoding");
    const sampleToken = "a1b2c3d4e5f67890abcdef1234567890abcdef1234567890abcdef1234567890";
    const generatedUrl = buildJudgeActivationUrl(sampleToken);

    testAssert(
      generatedUrl.includes("/judge/activate?token="),
      "Generated activation URL targets /judge/activate with query parameter"
    );
    testAssert(
      generatedUrl.includes(sampleToken),
      "Generated URL embeds the token"
    );
    testAssert(
      !generatedUrl.includes("hackhub-ai.vercel.app"),
      "Generated URL does NOT contain the nonexistent domain 'hackhub-ai.vercel.app'"
    );

    // Token with special characters must be URL-encoded
    const specialToken = "abc+def/123==";
    const specialUrl = buildJudgeActivationUrl(specialToken);
    testAssert(
      specialUrl.includes("abc%2Bdef%2F123%3D%3D"),
      "Special characters in token are safely URL-encoded"
    );

    // Throws if token is missing
    let threwOnEmpty = false;
    try {
      buildJudgeActivationUrl("");
    } catch (_) {
      threwOnEmpty = true;
    }
    testAssert(threwOnEmpty, "buildJudgeActivationUrl throws an error if rawToken is empty");

    // -------------------------------------------------------------
    // TEST 3: Startup Environment Validation (No Secret Leakage)
    // -------------------------------------------------------------
    console.log("\n[TEST 3] Startup Environment Validation");
    let loggedOutput = "";
    const originalLog = console.log;
    const originalWarn = console.warn;
    console.log = (msg, ...args) => { loggedOutput += `${msg} ${args.join(" ")}\n`; };
    console.warn = (msg, ...args) => { loggedOutput += `${msg} ${args.join(" ")}\n`; };

    validateEnvironment();

    console.log = originalLog;
    console.warn = originalWarn;

    testAssert(
      loggedOutput.toLowerCase().includes("frontend url"),
      "validateEnvironment logs frontend URL configuration status"
    );
    testAssert(
      !loggedOutput.includes(process.env.JWT_SECRET || "SUPER_SECRET"),
      "validateEnvironment does NOT log secrets or sensitive variables"
    );

    // -------------------------------------------------------------
    // TEST 4: Backend Token Validation Endpoint
    // -------------------------------------------------------------
    console.log("\n[TEST 4] Token Validation Endpoint (/api/auth/activate/:token & query)");

    const timestamp = Date.now();
    const rawActiveToken = crypto.randomBytes(32).toString("hex");
    const hashedActiveToken = crypto.createHash("sha256").update(rawActiveToken).digest("hex");

    const rawExpiredToken = crypto.randomBytes(32).toString("hex");
    const hashedExpiredToken = crypto.createHash("sha256").update(rawExpiredToken).digest("hex");

    // Create a pending judge with valid token
    const pendingJudge = await User.create({
      name: `Test Judge ${timestamp}`,
      email: `judge_flow_${timestamp}@test.com`,
      role: "judge",
      accountStatus: "pending_activation",
      activationToken: hashedActiveToken,
      activationTokenExpires: new Date(Date.now() + 72 * 60 * 60 * 1000), // 72 hours in future
    });
    cleanupUserIds.push(pendingJudge._id);

    // Create a judge with expired token
    const expiredJudge = await User.create({
      name: `Expired Judge ${timestamp}`,
      email: `expired_judge_${timestamp}@test.com`,
      role: "judge",
      accountStatus: "pending_activation",
      activationToken: hashedExpiredToken,
      activationTokenExpires: new Date(Date.now() - 1000 * 60), // 1 minute in the past
    });
    cleanupUserIds.push(expiredJudge._id);

    // 4A: Missing token
    let mock = mockReqRes({ params: {}, query: {} });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Missing token returns 400");
    testAssert(mock.getData()?.message.includes("required"), "Missing token returns required message");

    // 4B: Completely invalid / non-existent token
    mock = mockReqRes({ params: { token: "badtoken1234567890badtoken1234567890" } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Invalid token returns 400");
    testAssert(mock.getData()?.isInvalidOrUsed === true, "Flags isInvalidOrUsed: true");

    // 4C: Expired token
    mock = mockReqRes({ params: { token: rawExpiredToken } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Expired token returns 400");
    testAssert(mock.getData()?.isExpired === true, "Flags isExpired: true");
    testAssert(mock.getData()?.message.includes("expired"), "Returns clear expired message");

    // 4D: Valid token via route param
    mock = mockReqRes({ params: { token: rawActiveToken } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Valid token via route parameter returns 200");
    testAssert(mock.getData()?.user?.name === pendingJudge.name, "Returns judge name");
    testAssert(mock.getData()?.user?.email === pendingJudge.email, "Returns judge email");
    testAssert(mock.getData()?.user?.role === "judge", "Returns judge role");

    // 4E: Valid token via query param (e.g. /judge/activate?token=...)
    mock = mockReqRes({ query: { token: rawActiveToken } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Valid token via query parameter returns 200");
    testAssert(mock.getData()?.user?.email === pendingJudge.email, "Query parameter token returns correct judge");

    // -------------------------------------------------------------
    // TEST 5: Account Activation & Password Setup
    // -------------------------------------------------------------
    console.log("\n[TEST 5] Account Activation & Password Setup");

    // 5A: Password mismatch
    mock = mockReqRes({
      params: { token: rawActiveToken },
      body: { password: "Password123!", confirmPassword: "DifferentPassword123!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Password mismatch rejected with 400");

    // 5B: Short password (<6 chars)
    mock = mockReqRes({
      params: { token: rawActiveToken },
      body: { password: "123", confirmPassword: "123" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Short password (<6 chars) rejected with 400");

    // 5C: Successful activation with query param token
    mock = mockReqRes({
      query: { token: rawActiveToken },
      body: { password: "SecureJudgePass2026!", confirmPassword: "SecureJudgePass2026!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Successful activation returns 200");
    testAssert(mock.getData()?.success === true, "Response reports success: true");
    testAssert(Boolean(mock.getData()?.token), "Auto-login JWT token is returned");
    testAssert(mock.getData()?.user?.role === "judge", "User role returned is 'judge'");

    // 5D: Check database persistence and token clearing (atomic single-use)
    const activatedJudgeInDb = await User.findById(pendingJudge._id);
    testAssert(activatedJudgeInDb.accountStatus === "active", "Judge accountStatus updated to 'active' in DB");
    testAssert(activatedJudgeInDb.activationToken === undefined, "activationToken is completely cleared from DB");
    testAssert(activatedJudgeInDb.activationTokenExpires === undefined, "activationTokenExpires is cleared from DB");

    // 5E: Enforce strictly single-use token (second attempt with same token must fail)
    mock = mockReqRes({
      query: { token: rawActiveToken },
      body: { password: "AnotherPassword123!", confirmPassword: "AnotherPassword123!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Reused activation token rejected with 400 (single-use enforced)");
    testAssert(mock.getData()?.isInvalidOrUsed === true, "Indicates token is invalid or already used");

    // -------------------------------------------------------------
    // TEST 6: Subsequent Login with Newly Created Credentials
    // -------------------------------------------------------------
    console.log("\n[TEST 6] Subsequent Login with Newly Created Credentials");
    mock = mockReqRes({
      body: {
        email: pendingJudge.email,
        password: "SecureJudgePass2026!",
      },
    });
    await login(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Judge can log in successfully with newly set password");
    testAssert(Boolean(mock.getData()?.token), "Login returns valid authentication token");
    testAssert(mock.getData()?.user?.role === "judge", "Logged in user has role 'judge'");

    // -------------------------------------------------------------
    // SUMMARY
    // -------------------------------------------------------------
    console.log("\n=================================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");

    if (failed > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error("Test execution failed with error:", error);
    process.exit(1);
  } finally {
    try {
      if (cleanupUserIds.length > 0) {
        await User.deleteMany({ _id: { $in: cleanupUserIds } });
      }
      if (cleanupHackathonIds.length > 0) {
        await Hackathon.deleteMany({ _id: { $in: cleanupHackathonIds } });
      }
    } catch (_) {}
    await mongoose.disconnect();
  }
}

runTestSuite();
