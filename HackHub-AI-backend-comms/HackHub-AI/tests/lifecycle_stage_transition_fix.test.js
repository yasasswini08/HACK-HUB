/**
 * HackHub AI — Hackathon Stage Transition & Canonical Ordering Test Suite
 * 
 * Verifies:
 * 1. Canonical Stage Ordering:
 *    Stage 4: Team Finalization
 *    Stage 5: Hackathon Active
 *    Stage 6: Problem Allocation
 * 2. GET /api/hackathons/:id/lifecycle/stages returns canonical stage ordering, definitions, and allowed transitions.
 * 3. Moving from team_finalization to hackathon_active succeeds and persists in DB.
 * 4. Advancing from hackathon_active to problem_allocation succeeds.
 * 5. Advancing from problem_allocation to evaluation succeeds.
 * 6. Invalid arbitrary jumps (e.g. team_finalization -> completed) are rejected (400).
 * 7. Backward transitions require a reason and are logged in LifecycleEvent audit collection.
 * 8. Unauthorized users cannot advance stages (403).
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const LifecycleEvent = require("../models/LifecycleEvent");
const {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  getAllowedNextStages,
  getCanonicalNextStage,
} = require("../config/lifecycleStages");
const {
  transitionLifecycle,
  getLifecycleStages,
} = require("../controllers/hackathonController");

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
      statusCode = err.statusCode || 500;
      responseData = {
        success: false,
        message: err.message,
        code: err.code,
        requiresConfirmation: err.requiresConfirmation,
      };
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

async function runTestSuite() {
  console.log("=================================================================");
  console.log("  TEST SUITE: HACKATHON STAGE TRANSITION VALIDATION & ORDERING   ");
  console.log("=================================================================\n");

  let passed = 0;
  let failed = 0;

  const MONGO_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub-ai";

  try {
    console.log("Connecting to MongoDB...");
    await connectSafeTestDB(mongoose, { purpose: "tests/lifecycle_stage_transition_fix.test.js" });
    console.log("Connected to MongoDB successfully.\n");

    const runId = Date.now();

    // ─────────────────────────────────────────────────────────────────
    // TEST 1: Canonical Stage Order Verification
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 1: Verify Canonical Stage Order in config/lifecycleStages.js");
      assert.strictEqual(CANONICAL_STAGE_ORDER[3], "team_finalization", "Stage 4 must be team_finalization");
      assert.strictEqual(CANONICAL_STAGE_ORDER[4], "hackathon_active", "Stage 5 must be hackathon_active");
      assert.strictEqual(CANONICAL_STAGE_ORDER[5], "problem_allocation", "Stage 6 must be problem_allocation");
      
      const hackDef = CANONICAL_STAGE_DEFINITIONS.find(s => s.id === "hackathon_active");
      const probDef = CANONICAL_STAGE_DEFINITIONS.find(s => s.id === "problem_allocation");
      assert.strictEqual(hackDef.order, 5, "Hackathon active definition order must be 5");
      assert.strictEqual(probDef.order, 6, "Problem allocation definition order must be 6");

      console.log("  ✓ PASS: Canonical stage order verified (5 = hackathon_active, 6 = problem_allocation)\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 1:", err.message, "\n");
      failed++;
    }

    // Create Test Organizer
    const organizer = await User.create({
      name: `Organizer Test ${runId}`,
      email: `organizer_${runId}@test.com`,
      passwordHash: "hash12345",
      role: "organizer",
    });

    const unauthorizedUser = await User.create({
      name: `Unauthorized User ${runId}`,
      email: `unauth_${runId}@test.com`,
      passwordHash: "hash12345",
      role: "student",
    });

    // Create Test Hackathon in team_finalization stage (matching production hackathon state)
    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Stage Test Hackathon ${runId}`,
      tagline: "Testing Stage Transitions",
      description: "Verifying canonical lifecycle progression",
      organizer: organizer._id,
      maxRegistrations: 100,
      registrationCount: 10,
      lifecycleStage: "team_finalization",
      status: "ongoing",
      registrationStartAt: new Date(now.getTime() - 7 * 86400000),
      registrationDeadline: new Date(now.getTime() - 1 * 86400000),
      hackathonStart: new Date(now.getTime() + 1 * 86400000),
      hackathonEnd: new Date(now.getTime() + 3 * 86400000),
      teamsFormed: true,
      problemAllocationStatus: "not_started",
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST 2: GET /api/hackathons/:id/lifecycle/stages endpoint
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 2: GET /api/hackathons/:id/lifecycle/stages returns canonical stage structure");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
      });

      await getLifecycleStages(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert(resJson.success, "Response should be success: true");
      assert.strictEqual(resJson.currentStage, "team_finalization");
      assert.strictEqual(resJson.nextStage, "hackathon_active", "Next stage for team_finalization must be hackathon_active");
      assert(Array.isArray(resJson.allowedNextStages));
      assert(resJson.allowedNextStages.includes("hackathon_active"));
      assert.strictEqual(resJson.stages[4].id, "hackathon_active");
      assert.strictEqual(resJson.stages[5].id, "problem_allocation");

      console.log("  ✓ PASS: GET /api/hackathons/:id/lifecycle/stages verified\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 2:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 3: Advance stage from team_finalization to hackathon_active
    // (Verifies schedule confirmation guard & early activation override)
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 3a: Advance to hackathon_active without allowEarlyStart rejects when start is in future");
      const earlyAttempt = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active" },
      });

      await transitionLifecycle(earlyAttempt.req, earlyAttempt.res, earlyAttempt.next);
      assert.strictEqual(earlyAttempt.getStatus(), 400, "Should return 400 when start is in the future");
      const earlyData = earlyAttempt.getData();
      assert.strictEqual(earlyData.code, "EARLY_ACTIVATION_CONFIRMATION_REQUIRED", "Error code must indicate confirmation required");
      assert.strictEqual(earlyData.requiresConfirmation, true);
      console.log("  ✓ PASS: Early activation correctly rejected without explicit confirmation\n");

      console.log("Test 3b: Advance to hackathon_active with allowEarlyStart: true succeeds");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active", allowEarlyStart: true },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "hackathon_active");
      assert.strictEqual(resJson.nextStage, "problem_allocation");
      assert.strictEqual(resJson.isEarlyStart, true, "isEarlyStart flag should be true");

      // Verify DB persistence
      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "hackathon_active", "DB lifecycleStage must be hackathon_active");
      assert.strictEqual(reloaded.status, "ongoing", "DB status must be ongoing");
      assert(reloaded.actualStartedAt instanceof Date, "actualStartedAt must be populated in DB");

      // Verify LifecycleEvent audit record
      const auditEvt = await LifecycleEvent.findOne({
        hackathon: hackathon._id,
        newStage: "hackathon_active",
      });
      assert(auditEvt, "LifecycleEvent audit log entry must be created");
      assert.strictEqual(auditEvt.previousStage, "team_finalization");
      assert(auditEvt.reason.includes("Early activation confirmed"), "Audit reason must record early activation");

      console.log("  ✓ PASS: Advance to hackathon_active with early start confirmed succeeded, actualStartedAt persisted, and logged in audit trail\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 3:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 4: Advance from hackathon_active to problem_allocation
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 4: Advance from hackathon_active to problem_allocation");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "problem_allocation" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "problem_allocation");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "problem_allocation");

      console.log("  ✓ PASS: Successfully transitioned to problem_allocation\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 4:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 5: Advance from problem_allocation to evaluation
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 5: Advance from problem_allocation to evaluation");
      // Satisfy allocation prerequisite
      await Hackathon.findByIdAndUpdate(hackathon._id, { problemAllocationStatus: "confirmed" });
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "evaluation" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "evaluation");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "evaluation");

      console.log("  ✓ PASS: Successfully transitioned to evaluation\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 5:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 6: Arbitrary invalid jump is rejected
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 6: Reject arbitrary invalid jump (evaluation -> draft)");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "draft" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 400, "Should reject with 400 Bad Request");
      const resJson = getData();
      assert.strictEqual(resJson.success, false);
      assert(resJson.message.includes("Cannot move from"), "Error should explain invalid move");

      console.log("  ✓ PASS: Invalid arbitrary jump rejected with 400\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 6:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 7: Backward undo transition requires a reason
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 7: Backward undo transition requires reason");
      // Set hackathon to hackathon_active to test backward jump to team_finalization
      await Hackathon.findByIdAndUpdate(hackathon._id, { lifecycleStage: "hackathon_active" });

      // Attempt backward jump without reason (hackathon_active -> team_finalization)
      const { req: reqNoReason, res: resNoReason, next: nextNoReason, getStatus: getStatusNoReason, getData: getDataNoReason } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "team_finalization" }, // backward from hackathon_active
      });

      await transitionLifecycle(reqNoReason, resNoReason, nextNoReason);
      assert.strictEqual(getStatusNoReason(), 400, "Should reject without reason");
      assert(getDataNoReason().message.includes("reason"), "Should require reason");

      // Attempt backward jump with reason
      const { req: reqWithReason, res: resWithReason, next: nextWithReason, getStatus: getStatusWithReason, getData: getDataWithReason } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: {
          targetStage: "team_finalization",
          reason: "Need to reassign teams before hackathon goes live",
        },
      });

      await transitionLifecycle(reqWithReason, resWithReason, nextWithReason);
      assert.strictEqual(getStatusWithReason(), 200, "Should succeed with reason");
      assert.strictEqual(getDataWithReason().currentStage, "team_finalization");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "team_finalization");

      console.log("  ✓ PASS: Backward transition reason requirement enforced\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 7:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 8: Unauthorized access is rejected (403)
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 8: Unauthorized student user cannot transition hackathon lifecycle");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: unauthorizedUser._id, role: "student" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 403, "Should return 403 Forbidden");
      assert.strictEqual(getData().success, false);

      console.log("  ✓ PASS: Unauthorized transition blocked with 403\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 8:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 9: Idempotent self-transition (registration_closed -> registration_closed)
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 9: Idempotent self-transition (registration_closed -> registration_closed) succeeds without error");
      await Hackathon.findByIdAndUpdate(hackathon._id, {
        lifecycleStage: "registration_closed",
        registrationStatus: "closed",
      });

      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "registration_closed" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Idempotent self-transition should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "registration_closed");

      console.log("  ✓ PASS: Idempotent self-transition safely handled without error\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 9:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 10: Manual transition from registration_open to registration_closed
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 10: Manual transition from registration_open to registration_closed");
      await Hackathon.findByIdAndUpdate(hackathon._id, {
        lifecycleStage: "registration_open",
        registrationStatus: "open",
        registrationStartAt: new Date(Date.now() - 1 * 86400000),
        registrationDeadline: new Date(Date.now() + 7 * 86400000),
        registrationOverride: "none",
      });

      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "registration_closed" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "registration_closed");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "registration_closed");
      assert.strictEqual(reloaded.registrationStatus, "closed");
      assert.strictEqual(reloaded.registrationOverride, "closed_early");

      console.log("  ✓ PASS: Successfully moved from registration_open to registration_closed and marked closed_early\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 10:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 11: Advance from results to completed
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 11: Advance from results to completed");
      await Hackathon.findByIdAndUpdate(hackathon._id, {
        lifecycleStage: "results",
      });

      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "completed" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "completed");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "completed");
      assert.strictEqual(reloaded.status, "completed");

      console.log("  ✓ PASS: Successfully transitioned to terminal completed stage\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 11:", err.message, "\n");
      failed++;
    }

    // Clean up test data
    await Hackathon.deleteMany({ _id: hackathon._id });
    await User.deleteMany({ _id: { $in: [organizer._id, unauthorizedUser._id] } });
    await LifecycleEvent.deleteMany({ hackathon: hackathon._id });
    console.log("Test data cleanup completed.\n");

  } catch (err) {
    console.error("Fatal test error:", err);
    failed++;
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }

  console.log("\n=================================================================");
  console.log(`  FINAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=================================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite();
