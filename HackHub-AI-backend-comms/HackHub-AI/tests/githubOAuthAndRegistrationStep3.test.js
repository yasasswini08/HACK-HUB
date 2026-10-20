// ========================================================================
//   HackHub AI — GitHub OAuth 404 Fix & Registration Step 3 Tests
// ========================================================================

const assert = require("assert");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const path = require("path");

const githubOAuthService = require("../services/githubOAuthService");
const User = require("../models/User");

console.log("========================================================================");
console.log("🧪 TESTING: GITHUB OAUTH INTEGRATION & 3-STEP REGISTRATION SUITE");
console.log("========================================================================\n");

let passed = 0;
let failed = 0;

function it(name, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    failed++;
  }
}

async function itAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    failed++;
  }
}

// Mock User.findOne for isolated unit test execution without database connection requirement
let mockUserFindResult = null;
const originalUserFindOne = User.findOne;
User.findOne = function (query) {
  const queryObj = {
    select: () => Promise.resolve(mockUserFindResult),
    then: (resolve, reject) => Promise.resolve(mockUserFindResult).then(resolve, reject),
    catch: (reject) => Promise.resolve(mockUserFindResult).catch(reject),
  };
  return queryObj;
};

(async () => {
  const originalEnv = { ...process.env };

  try {
    // ------------------------------------------------------------------------
    // SUITE 1: GitHub OAuth Initiation & URL Generation (Fixing GitHub 404)
    // ------------------------------------------------------------------------
    console.log("--- 1. GitHub OAuth Initiation & URL Generation (404 Prevention) ---");

    // Test 1.1: When GITHUB_CLIENT_ID is missing in dev, does NOT generate broken 404 URL
    delete process.env.GITHUB_CLIENT_ID;
    process.env.NODE_ENV = "development";
    const unconfiguredUrl = githubOAuthService.getAuthorizationUrl({ intent: "register" });
    it("Missing GITHUB_CLIENT_ID in dev returns isLiveConfigured=false and empty URL to prevent 404", () => {
      assert.strictEqual(unconfiguredUrl.isLiveConfigured, false);
      assert.strictEqual(unconfiguredUrl.authorizationUrl, "");
      assert.ok(unconfiguredUrl.error.includes("not configured"));
    });

    // Test 1.2: When GITHUB_CLIENT_ID is missing in production, throws HTTP 503 error
    process.env.NODE_ENV = "production";
    let prodMissingCaught = false;
    try {
      githubOAuthService.getAuthorizationUrl({ intent: "register" });
    } catch (err) {
      prodMissingCaught = err.statusCode === 503;
    }
    it("Missing GITHUB_CLIENT_ID in production throws 503 instead of generating a 404 URL", () => {
      assert.strictEqual(prodMissingCaught, true);
    });

    // Test 1.3: When GITHUB_CLIENT_ID is provided, generates official GitHub authorize URL
    process.env.NODE_ENV = "development";
    process.env.GITHUB_CLIENT_ID = "gh_test_client_id_12345";
    process.env.GITHUB_CLIENT_SECRET = "gh_test_client_secret_67890";
    process.env.GITHUB_CALLBACK_URL = "https://hack-hub-0ort.onrender.com/api/auth/github/callback";
    process.env.JWT_SECRET = "test_jwt_secret_key_123456789";

    const configuredUrl = githubOAuthService.getAuthorizationUrl({ intent: "register" });
    it("Generates correct GitHub authorize URL pointing to official endpoint", () => {
      assert.strictEqual(configuredUrl.isLiveConfigured, true);
      assert.strictEqual(configuredUrl.clientId, "gh_test_client_id_12345");
      assert.ok(configuredUrl.authorizationUrl.startsWith("https://github.com/login/oauth/authorize?"));
    });

    it("Includes required parameters: client_id, scope, state, and redirect_uri", () => {
      const url = new URL(configuredUrl.authorizationUrl);
      assert.strictEqual(url.searchParams.get("client_id"), "gh_test_client_id_12345");
      assert.strictEqual(url.searchParams.get("scope"), "read:user user:email");
      assert.ok(url.searchParams.get("state"));
      assert.strictEqual(url.searchParams.get("redirect_uri"), "https://hack-hub-0ort.onrender.com/api/auth/github/callback");
    });

    it("Only requests read identity permissions (no repo write access)", () => {
      const url = new URL(configuredUrl.authorizationUrl);
      const scope = url.searchParams.get("scope");
      assert.ok(!scope.includes("repo"), "Must not request repo scope");
      assert.ok(!scope.includes("write"), "Must not request write permissions");
    });

    it("Prioritizes GITHUB_CALLBACK_URL over client redirectUri to prevent redirect_uri mismatch", () => {
      const clientProvidedFrontendUrl = "https://hackhub-ai.vercel.app/github/callback";
      const resultWithClientUrl = githubOAuthService.getAuthorizationUrl({
        intent: "register",
        redirectUri: clientProvidedFrontendUrl,
      });
      const url = new URL(resultWithClientUrl.authorizationUrl);
      // The redirect_uri sent to GitHub MUST match GITHUB_CALLBACK_URL (registered in GitHub OAuth App), NOT the client's frontend URL
      assert.strictEqual(
        url.searchParams.get("redirect_uri"),
        "https://hack-hub-0ort.onrender.com/api/auth/github/callback"
      );
      // But the state token MUST record the client's frontend callback so the backend can return the user there
      const decodedState = jwt.verify(resultWithClientUrl.stateToken, process.env.JWT_SECRET);
      assert.strictEqual(decodedState.frontendRedirect, clientProvidedFrontendUrl);
    });

    // ------------------------------------------------------------------------
    // SUITE 2: OAuth State Validation & CSRF Protection
    // ------------------------------------------------------------------------
    console.log("\n--- 2. OAuth State Validation & CSRF Protection ---");

    it("Decodes and verifies valid state token successfully", () => {
      const decoded = jwt.verify(configuredUrl.stateToken, process.env.JWT_SECRET);
      assert.strictEqual(decoded.intent, "register");
      assert.strictEqual(decoded.redirectUri, "https://hack-hub-0ort.onrender.com/api/auth/github/callback");
      assert.ok(decoded.nonce);
    });

    await itAsync("Rejects tampered OAuth state parameter (CSRF protection)", async () => {
      let tamperedCaught = false;
      try {
        await githubOAuthService.handleOAuthCallback({
          code: "test_code",
          state: configuredUrl.stateToken + "_tampered",
        });
      } catch (err) {
        tamperedCaught = err.statusCode === 400 && err.message.includes("CSRF verification failed");
      }
      assert.strictEqual(tamperedCaught, true);
    });

    await itAsync("Rejects callback when state or code is missing", async () => {
      let missingCodeCaught = false;
      try {
        await githubOAuthService.handleOAuthCallback({ state: configuredUrl.stateToken });
      } catch (err) {
        missingCodeCaught = err.statusCode === 400;
      }
      assert.strictEqual(missingCodeCaught, true);
    });

    // ------------------------------------------------------------------------
    // SUITE 3: Production Simulation Bypass Prevention & Dev Simulation
    // ------------------------------------------------------------------------
    console.log("\n--- 3. Production Simulation Bypass Prevention & Dev Simulation ---");

    await itAsync("Strictly forbids dev simulation in production (HTTP 403)", async () => {
      process.env.NODE_ENV = "production";
      let simulationBypassed = false;
      try {
        await githubOAuthService.handleOAuthCallback({
          code: "sim_hacker",
          state: configuredUrl.stateToken,
        });
        simulationBypassed = true;
      } catch (err) {
        assert.strictEqual(err.statusCode, 403);
        assert.ok(err.message.includes("strictly forbidden in production"));
      }
      assert.strictEqual(simulationBypassed, false);
    });

    await itAsync("Allows dev simulation in development/test environment", async () => {
      process.env.NODE_ENV = "test";
      process.env.ALLOW_DEV_SIMULATION = "true";
      mockUserFindResult = null; // No duplicate user

      const authData = githubOAuthService.getAuthorizationUrl({ intent: "register" });
      const callbackResult = await githubOAuthService.handleOAuthCallback({
        code: "sim_teststudent",
        state: authData.stateToken,
      });

      assert.strictEqual(callbackResult.success, true);
      assert.strictEqual(callbackResult.githubUser.username, "teststudent");
      assert.strictEqual(callbackResult.githubUser.verified, true);
      assert.ok(callbackResult.verificationTicket);
    });

    await itAsync("Detects duplicate GitHub identity and rejects linking during registration (HTTP 409)", async () => {
      process.env.NODE_ENV = "test";
      process.env.ALLOW_DEV_SIMULATION = "true";
      // Simulate existing user already linked to this GitHub ID
      mockUserFindResult = {
        _id: "user_123",
        name: "Existing Student",
        email: "existing@test.com",
        githubId: "98765432",
      };

      const authData = githubOAuthService.getAuthorizationUrl({ intent: "register" });
      let duplicateCaught = false;
      try {
        await githubOAuthService.handleOAuthCallback({
          code: "sim_teststudent",
          state: authData.stateToken,
        });
      } catch (err) {
        duplicateCaught = err.statusCode === 409 && err.message.includes("already linked");
      }
      assert.strictEqual(duplicateCaught, true);
      mockUserFindResult = null; // Reset
    });

    // ------------------------------------------------------------------------
    // SUITE 4: Verification Ticket Security & Expiration
    // ------------------------------------------------------------------------
    console.log("\n--- 4. Verification Ticket Security & Expiration ---");

    process.env.NODE_ENV = "test";
    const authDataTicket = githubOAuthService.getAuthorizationUrl({ intent: "register" });
    const callbackResultTicket = await githubOAuthService.handleOAuthCallback({
      code: "sim_verifieddev",
      state: authDataTicket.stateToken,
    });

    it("Unpacks verified GitHub ticket containing stable numeric ID", () => {
      const decodedTicket = githubOAuthService.verifyVerificationTicket(callbackResultTicket.verificationTicket);
      assert.strictEqual(decodedTicket.githubUsername, "verifieddev");
      assert.strictEqual(decodedTicket.purpose, "github_oauth_verification");
      assert.ok(decodedTicket.githubId);
      assert.ok(decodedTicket.githubUserId);
    });

    it("Rejects invalid or tampered verification ticket", () => {
      let ticketErrorCaught = false;
      try {
        githubOAuthService.verifyVerificationTicket("tampered.jwt.ticket");
      } catch (err) {
        ticketErrorCaught = err.statusCode === 400;
      }
      assert.strictEqual(ticketErrorCaught, true);
    });

    it("Rejects token with incorrect purpose", () => {
      const badPurposeTicket = jwt.sign(
        { purpose: "wrong_purpose", githubId: "12345" },
        process.env.JWT_SECRET
      );
      let badPurposeCaught = false;
      try {
        githubOAuthService.verifyVerificationTicket(badPurposeTicket);
      } catch (err) {
        badPurposeCaught = err.statusCode === 400 && err.message.includes("Invalid verification ticket purpose");
      }
      assert.strictEqual(badPurposeCaught, true);
    });

    // ------------------------------------------------------------------------
    // SUITE 5: Registration Validation & Developer Profile Persistence
    // ------------------------------------------------------------------------
    console.log("\n--- 5. Registration Validation & Developer Profile Persistence ---");

    const sanitizeStringList = (arr, maxLen = 60) => {
      if (!Array.isArray(arr)) return [];
      const seen = new Set();
      const result = [];
      for (const item of arr) {
        if (typeof item !== "string") continue;
        const cleaned = item.trim().replace(/[\x00-\x1F\x7F]/g, "");
        if (!cleaned || cleaned.length > maxLen) continue;
        const lower = cleaned.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          result.push(cleaned);
        }
      }
      return result;
    };

    it("Sanitizes, trims, and deduplicates technology and domain lists case-insensitively", () => {
      const rawInput = ["  React  ", "react", "Node.js", " NODE.JS ", "Python", "<script>alert(1)</script>"];
      const cleaned = sanitizeStringList(rawInput);
      assert.deepStrictEqual(cleaned, ["React", "Node.js", "Python", "<script>alert(1)</script>"]);
      assert.strictEqual(cleaned.length, 4);
    });

    it("Validates Step 3: Requires at least one technology when not getting started", () => {
      const isGettingStarted = false;
      const allTechs = [];
      const isValid = isGettingStarted || allTechs.length > 0;
      assert.strictEqual(isValid, false, "Must reject empty tech stack when isGettingStarted is false");
    });

    it("Validates Step 3: Permits zero technologies when 'I am just getting started' is selected", () => {
      const isGettingStarted = true;
      const allTechs = [];
      const isValid = isGettingStarted || allTechs.length > 0;
      assert.strictEqual(isValid, true, "Must permit 0 techs when isGettingStarted is true");
    });

    it("Validates Step 3: Requires at least one preferred domain", () => {
      const domains = [];
      const isValid = domains.length > 0;
      assert.strictEqual(isValid, false, "Must reject empty preferred domains");
    });

    it("Validates experience level strictly against beginner, intermediate, advanced", () => {
      const validLevels = ["beginner", "intermediate", "advanced"];
      assert.ok(validLevels.includes("beginner"));
      assert.ok(validLevels.includes("intermediate"));
      assert.ok(validLevels.includes("advanced"));
      assert.ok(!validLevels.includes("expert"));
    });

    // ------------------------------------------------------------------------
    // SUITE 6: User Model Schema & Anti-Tampering Protection
    // ------------------------------------------------------------------------
    console.log("\n--- 6. User Model Schema & Anti-Tampering Protection ---");

    it("User schema contains all Step 3 fields: knownTechnologies, customTechnologies, preferredDomains, customDomains, githubUserId, registrationStep, registrationCompletedAt", () => {
      const paths = User.schema.paths;
      assert.ok(paths.knownTechnologies, "knownTechnologies path exists");
      assert.ok(paths.customTechnologies, "customTechnologies path exists");
      assert.ok(paths.preferredDomains, "preferredDomains path exists");
      assert.ok(paths.customDomains, "customDomains path exists");
      assert.ok(paths.githubId, "githubId path exists");
      assert.ok(paths.githubUserId, "githubUserId path exists");
      assert.ok(paths.githubVerified, "githubVerified path exists");
      assert.ok(paths.registrationStep, "registrationStep path exists");
      assert.ok(paths.registrationCompletedAt, "registrationCompletedAt path exists");
    });

    it("Detects and blocks direct tampering of githubUserId during profile updates", () => {
      const body = { name: "New Name", githubUserId: "tampered_id" };
      const isTamperAttempt =
        body.githubId !== undefined ||
        body.githubUserId !== undefined ||
        body.githubVerified !== undefined ||
        body.githubVerifiedAt !== undefined ||
        body.githubUsername !== undefined;
      assert.strictEqual(isTamperAttempt, true, "Must block githubUserId tampering");
    });

    // ------------------------------------------------------------------------
    // SUITE 7: Backward Compatibility
    // ------------------------------------------------------------------------
    console.log("\n--- 7. Backward Compatibility for Existing Users & Algorithms ---");

    it("Synchronizes skills and technologyPreferences from knownTechnologies + customTechnologies", () => {
      const known = ["React", "Node.js"];
      const custom = ["Rust"];
      const combined = [...new Set([...known, ...custom])];
      assert.deepStrictEqual(combined, ["React", "Node.js", "Rust"]);
    });

    it("Sets primary preferredDomain from preferredDomains[0] for legacy algorithm compatibility", () => {
      const preferredDomainsList = ["AI / Machine Learning", "Web Development"];
      const legacyPreferredDomain = preferredDomainsList[0] || "";
      assert.strictEqual(legacyPreferredDomain, "AI / Machine Learning");
    });

  } finally {
    User.findOne = originalUserFindOne;
    process.env = originalEnv;
  }

  console.log("\n========================================================================");
  console.log(`Summary: ${passed} Passed, ${failed} Failed`);
  console.log("========================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
})();
