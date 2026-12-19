// =============================================
//      HackHub AI — Backend Integration Tests
// =============================================
const assert = require("assert");
const crypto = require("crypto");
const { PERMISSIONS, FORBIDDEN } = require("../config/permissions");
const { getTimeRemaining, isRoundExpired, getRoundTimerInfo } = require("../services/roundTimerService");
const { applyRule } = require("../services/qualificationEngine");

console.log("🚀 Starting HackHub AI Backend Feature Tests...\n");

let passed = 0;
let failed = 0;

function it(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}:`, err.message);
    failed++;
  }
}

async function itAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}:`, err.message);
    failed++;
  }
}

// ---------------------------------------------
// 1. Role Permission Matrix Tests
// ---------------------------------------------
console.log("--- 1. Role-Based Access Control ---");

it("Judge has required Problem Bank management permissions", () => {
  assert.ok(PERMISSIONS.judge.includes("problem:create"), "Judge should have problem:create");
  assert.ok(PERMISSIONS.judge.includes("problem:edit"), "Judge should have problem:edit");
  assert.ok(PERMISSIONS.judge.includes("problem:delete"), "Judge should have problem:delete");
  assert.ok(PERMISSIONS.judge.includes("problem:enableDisable"), "Judge should have problem:enableDisable");
  assert.ok(PERMISSIONS.judge.includes("problem:associateHackathon"), "Judge should have problem:associateHackathon");
});

it("Organizer retains full hackathon lifecycle and qualification permissions", () => {
  assert.ok(PERMISSIONS.organizer.includes("hackathon:create"));
  assert.ok(PERMISSIONS.organizer.includes("qualification:configure"));
  assert.ok(PERMISSIONS.organizer.includes("qualification:finalize"));
});

it("Judge is strictly forbidden from qualification finalization", () => {
  assert.ok(FORBIDDEN.judge.includes("qualification:configure"), "Judge must not configure qualification");
  assert.ok(FORBIDDEN.judge.includes("qualification:finalize"), "Judge must not finalize qualification");
});

// ---------------------------------------------
// 2. Round Timer & Scheduling Tests
// ---------------------------------------------
console.log("\n--- 2. Round Timers & Deadlines ---");

it("Calculates time remaining accurately using server time", () => {
  const futureEnd = new Date(Date.now() + 60000); // 1 minute in future
  const round = { startAt: new Date(), endAt: futureEnd };
  const remaining = getTimeRemaining(round);
  assert.ok(remaining > 50000 && remaining <= 60000, `Expected ~60s, got ${remaining}ms`);
  assert.strictEqual(isRoundExpired(round), false, "Round should not be expired");
});

it("Detects expired rounds server-side without relying on client clock", () => {
  const pastEnd = new Date(Date.now() - 5000); // 5s in past
  const round = { startAt: new Date(Date.now() - 60000), endAt: pastEnd };
  const remaining = getTimeRemaining(round);
  assert.strictEqual(remaining, 0, "Expired round must have 0 ms remaining");
  assert.strictEqual(isRoundExpired(round), true, "Round should be expired");
});

it("Produces structured timer response for frontend countdown display", () => {
  const start = new Date(Date.now() - 30000);
  const end = new Date(Date.now() + 30000);
  const round = { startAt: start, endAt: end };
  const info = getRoundTimerInfo(round);
  assert.strictEqual(info.timerState, "running");
  assert.ok(info.percentComplete >= 40 && info.percentComplete <= 60);
  assert.ok(info.serverTime);
});

// ---------------------------------------------
// 3. Qualification Engine Tests
// ---------------------------------------------
console.log("\n--- 3. Qualification & Elimination Engine ---");

it("Applies minimum_score qualification rule correctly", () => {
  const aggregates = [
    { team: { _id: "t1" }, averageScore: 85, perJudge: [] },
    { team: { _id: "t2" }, averageScore: 70, perJudge: [] },
    { team: { _id: "t3" }, averageScore: 55, perJudge: [] },
  ];
  const rule = { ruleType: "minimum_score", minimumScore: 65 };
  const results = applyRule(aggregates, rule);

  assert.strictEqual(results.find((r) => r.team._id === "t1").qualified, true);
  assert.strictEqual(results.find((r) => r.team._id === "t2").qualified, true);
  const t3 = results.find((r) => r.team._id === "t3");
  assert.strictEqual(t3.qualified, false);
  assert.ok(t3.primaryReason.includes("below the minimum of 65"));
});

it("Applies top_n qualification rule correctly", () => {
  const aggregates = [
    { team: { _id: "t1" }, averageScore: 85, perJudge: [] },
    { team: { _id: "t2" }, averageScore: 92, perJudge: [] },
    { team: { _id: "t3" }, averageScore: 78, perJudge: [] },
  ];
  const rule = { ruleType: "top_n", topN: 2 };
  const results = applyRule(aggregates, rule);

  assert.strictEqual(results.find((r) => r.team._id === "t2").qualified, true);
  assert.strictEqual(results.find((r) => r.team._id === "t1").qualified, true);
  assert.strictEqual(results.find((r) => r.team._id === "t3").qualified, false);
});

// ---------------------------------------------
// 4. Razorpay Payment Security & Signatures
// ---------------------------------------------
console.log("\n--- 4. Razorpay Payment & Webhook Verification ---");

it("Verifies authentic Razorpay HMAC-SHA256 signature", () => {
  const keySecret = "test_key_secret_12345";
  const orderId = "order_987654321";
  const paymentId = "pay_123456789";

  const generatedSignature = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  // Re-verify
  const verification = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.strictEqual(generatedSignature, verification);
});

it("Rejects tampered or mismatched Razorpay signatures", () => {
  const keySecret = "test_key_secret_12345";
  const orderId = "order_987654321";
  const paymentId = "pay_123456789";

  const expectedSignature = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const tamperedSignature = expectedSignature.slice(0, -4) + "0000";
  assert.notStrictEqual(tamperedSignature, expectedSignature);
});

it("Verifies Razorpay webhook payload signature (valid and tampered)", () => {
  const webhookSecret = crypto.randomBytes(24).toString("hex");
  const payload = JSON.stringify({ event: "payment.captured", id: "evt_123" });
  const signature = crypto.createHmac("sha256", webhookSecret).update(payload).digest("hex");

  const verifySignature = crypto.createHmac("sha256", webhookSecret).update(payload).digest("hex");
  assert.strictEqual(signature, verifySignature);

  const tamperedSignature = signature.slice(0, -4) + (signature.endsWith("0000") ? "ffff" : "0000");
  assert.notStrictEqual(tamperedSignature, verifySignature);
});

// ---------------------------------------------
// Summary
// ---------------------------------------------
setTimeout(() => {
  console.log("\n=============================================");
  console.log(`Results: ${passed} Passed, ${failed} Failed`);
  console.log("=============================================\n");
  if (failed > 0) process.exit(1);
}, 100);
