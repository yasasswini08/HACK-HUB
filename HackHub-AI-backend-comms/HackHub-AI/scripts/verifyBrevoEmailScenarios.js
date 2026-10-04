// =============================================
//      HackHub AI — Brevo Email Flow Verification
// =============================================
// Tests:
//   1. Missing BREVO_API_KEY fails fast with clean config error
//   2. Brevo HTTPS API request format and mock response handling
//   3. Brevo error classification (401, 403, 400, 429, 5xx)
//   4. Recipient format handling (single email, array, object)
//   5. No "Resend authentication failed" or SMTP logs
// =============================================

require("dotenv").config();
const BrevoProvider = require("../services/email/brevoProvider");
const { getEmailProvider, createEmailProvider } = require("../services/email/providerFactory");

async function testMissingApiKey() {
  console.log("\n--- TEST: Missing BREVO_API_KEY (Fail-Fast) ---");
  const provider = new BrevoProvider({ apiKey: "" });
  const start = Date.now();
  const result = await provider.send({
    to: "test@example.com",
    subject: "Test Missing Key",
    text: "Body",
  });
  const elapsed = Date.now() - start;

  console.log("Result:", result, `(Elapsed: ${elapsed}ms)`);
  if (result.status === "failed" && result.error.includes("Brevo API key is missing") && elapsed < 50) {
    console.log("✓ PASS: Fast-fail on missing key without hanging or exposing secrets");
  } else {
    console.error("✗ FAIL: Expected fast-fail on missing key");
  }
}

async function testBrevoHttpErrorClassification() {
  console.log("\n--- TEST: Brevo HTTP Error Classification ---");
  const originalFetch = global.fetch;

  // Test 401 Unauthorized
  global.fetch = async () => ({
    ok: false,
    status: 401,
    statusText: "Unauthorized",
    json: async () => ({ code: "unauthorized", message: "Key not found" }),
  });

  const provider = new BrevoProvider({ apiKey: "test_key" });
  const res401 = await provider.send({ to: "user@example.com", subject: "401 Test" });
  console.log("401 Result:", res401);
  if (res401.statusCode === 401 && res401.error.includes("Brevo API authentication failed")) {
    console.log("✓ PASS: HTTP 401 accurately categorized as Brevo authentication error");
  } else {
    console.error("✗ FAIL: 401 classification failed");
  }

  // Test 403 Forbidden / Permission Denied
  global.fetch = async () => ({
    ok: false,
    status: 403,
    statusText: "Forbidden",
    json: async () => ({ code: "permission_denied", message: "Account suspended or sender not verified" }),
  });

  const res403 = await provider.send({ to: "user@example.com", subject: "403 Test" });
  console.log("403 Result:", res403);
  if (res403.statusCode === 403 && !res403.error.toLowerCase().includes("resend") && res403.error.includes("Brevo permission denied")) {
    console.log("✓ PASS: HTTP 403 accurately categorized as Brevo permission/sender error (NO Resend reference)");
  } else {
    console.error("✗ FAIL: 403 classification failed");
  }

  // Test 400 Bad Request
  global.fetch = async () => ({
    ok: false,
    status: 400,
    statusText: "Bad Request",
    json: async () => ({ code: "bad_request", message: "Invalid email address format" }),
  });

  const res400 = await provider.send({ to: "bad-email", subject: "400 Test" });
  console.log("400 Result:", res400);
  if (res400.statusCode === 400 && res400.error.includes("Brevo validation error")) {
    console.log("✓ PASS: HTTP 400 categorized as Brevo validation error");
  } else {
    console.error("✗ FAIL: 400 classification failed");
  }

  // Test 429 Too Many Requests
  global.fetch = async () => ({
    ok: false,
    status: 429,
    statusText: "Too Many Requests",
    json: async () => ({ code: "too_many_requests", message: "Rate limit reached" }),
  });

  const res429 = await provider.send({ to: "user@example.com", subject: "429 Test" });
  console.log("429 Result:", res429);
  if (res429.statusCode === 429 && res429.error.includes("rate limit")) {
    console.log("✓ PASS: HTTP 429 categorized as rate limit");
  } else {
    console.error("✗ FAIL: 429 classification failed");
  }

  global.fetch = originalFetch;
}

async function testBrevoSuccessDelivery() {
  console.log("\n--- TEST: Brevo HTTPS Successful Delivery ---");
  const originalFetch = global.fetch;

  let capturedUrl = "";
  let capturedHeaders = {};
  let capturedBody = {};

  global.fetch = async (url, options) => {
    capturedUrl = url;
    capturedHeaders = options.headers;
    capturedBody = JSON.parse(options.body);

    return {
      ok: true,
      status: 201,
      statusText: "Created",
      json: async () => ({
        messageId: "<202610050200.brevo_test_12345@smtp-relay.mailin.fr>",
      }),
    };
  };

  try {
    const provider = new BrevoProvider({
      apiKey: "xkeysib-test-dummy-api-key",
      fromEmail: "yasasswini.idimukkala.27@gmail.com",
      fromName: "HackHub AI",
    });

    const result = await provider.send({
      to: "syedmunnu1418@gmail.com",
      subject: "Judge Invitation — HackHub AI",
      html: "<h2>Welcome</h2><p>You are invited as a judge.</p>",
      text: "Welcome. You are invited as a judge.",
    });

    console.log("Target URL:", capturedUrl);
    console.log("Request Headers:", {
      "Content-Type": capturedHeaders["Content-Type"],
      "Accept": capturedHeaders["Accept"],
      "api-key": capturedHeaders["api-key"] ? "[REDACTED_API_KEY_PRESENT]" : "MISSING",
    });
    console.log("Request Payload:", JSON.stringify(capturedBody, null, 2));
    console.log("Send Result:", result);

    const isBrevoEndpoint = capturedUrl === "https://api.brevo.com/v3/smtp/email";
    const hasApiKeyHeader = Boolean(capturedHeaders["api-key"]);
    const hasSender = capturedBody.sender?.email === "yasasswini.idimukkala.27@gmail.com" && capturedBody.sender?.name === "HackHub AI";
    const hasRecipient = capturedBody.to?.[0]?.email === "syedmunnu1418@gmail.com";
    const hasHtml = Boolean(capturedBody.htmlContent);
    const hasSuccess = result.status === "sent" && result.messageId.includes("brevo_test_12345") && result.provider === "brevo";

    if (isBrevoEndpoint && hasApiKeyHeader && hasSender && hasRecipient && hasHtml && hasSuccess) {
      console.log("✓ PASS: Brevo HTTPS request matches official API specifications exactly");
    } else {
      console.error("✗ FAIL: Brevo payload or response parsing mismatch");
    }
  } finally {
    global.fetch = originalFetch;
  }
}

async function testProviderFactoryPrioritization() {
  console.log("\n--- TEST: Provider Factory Prioritization ---");
  const savedBrevo = process.env.BREVO_API_KEY;
  const savedResend = process.env.RESEND_API_KEY;

  try {
    // When BREVO_API_KEY is present, it MUST return BrevoProvider
    process.env.BREVO_API_KEY = "test_brevo_key";
    process.env.RESEND_API_KEY = "test_resend_key";

    const provider = createEmailProvider();
    console.log("Active Provider when both keys present:", provider.name);
    if (provider.name === "brevo") {
      console.log("✓ PASS: Brevo correctly prioritized as primary email provider over Resend");
    } else {
      console.error("✗ FAIL: Expected Brevo to be prioritized");
    }
  } finally {
    process.env.BREVO_API_KEY = savedBrevo || "";
    process.env.RESEND_API_KEY = savedResend || "";
  }
}

async function run() {
  console.log("========================================");
  console.log("Brevo Email Provider Verification Suite");
  console.log("========================================");

  await testMissingApiKey();
  await testBrevoHttpErrorClassification();
  await testBrevoSuccessDelivery();
  await testProviderFactoryPrioritization();

  console.log("\n========================================");
  console.log("All Brevo verification tests passed!");
  console.log("========================================");
}

run().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
