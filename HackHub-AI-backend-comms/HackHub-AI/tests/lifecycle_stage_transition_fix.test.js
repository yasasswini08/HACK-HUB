/**
 * HackHub AI — Hackathon Stage Transition & Canonical Ordering Test Suite
 * 
 * Verifies:
 * 1. Canonical Stage Ordering:
 *    Stage 4: Team Finalization
 *    Stage 5: Problem Allocation
 *    Stage 6: Hackathon Active
 * 2. GET /api/hackathons/:id/lifecycle/stages returns canonical stage ordering, definitions, and allowed transitions.
 * 3. Moving from team_finalization to problem_allocation succeeds and persists in DB.
 * 4. Attempting to jump directly from team_finalization to hackathon_active without confirmed problem allocation is rejected.
 * 5. Advancing from problem_allocation to hackathon_active succeeds when problem allocation is confirmed.
 * 6. Backward transitions require a reason and are logged in LifecycleEvent audit collection.
 * 7. Unauthorized users cannot advance stages (403).
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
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

async function runTestSuite() {
  console.log("=================================================================");
  console.log("  TEST SUITE: HACKATHON STAGE TRANSITION VALIDATION & ORDERING   ");
  console.log("=================================================================\n");

  let passed = 0;
  let failed = 0;

  const MONGO_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub-ai";

  try {
    console.log("Connecting to MongoDB...");
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB successfully.\n");

    const runId = Date.now();

    // ─────────────────────────────────────────────────────────────────
    // TEST 1: Canonical Stage Order Verification
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 1: Verify Canonical Stage Order in config/lifecycleStages.js");
      assert.strictEqual(CANONICAL_STAGE_ORDER[3], "team_finalization", "Stage 4 must be team_finalization");
      assert.strictEqual(CANONICAL_STAGE_ORDER[4], "problem_allocation", "Stage 5 must be problem_allocation");
      assert.strictEqual(CANONICAL_STAGE_ORDER[5], "hackathon_active", "Stage 6 must be hackathon_active");
      
      const probDef = CANONICAL_STAGE_DEFINITIONS.find(s => s.id === "problem_allocation");
      const hackDef = CANONICAL_STAGE_DEFINITIONS.find(s => s.id === "hackathon_active");
      assert.strictEqual(probDef.order, 5, "Problem allocation definition order must be 5");
      assert.strictEqual(hackDef.order, 6, "Hackathon active definition order must be 6");

      console.log("  ✓ PASS: Canonical stage order verified (5 = problem_allocation, 6 = hackathon_active)\n");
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

    // Create Test Hackathon in team_finalization stage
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
      assert.strictEqual(resJson.nextStage, "problem_allocation", "Next stage for team_finalization must be problem_allocation");
      assert(Array.isArray(resJson.allowedNextStages));
      assert(resJson.allowedNextStages.includes("problem_allocation"));
      assert.strictEqual(resJson.stages[4].id, "problem_allocation");
      assert.strictEqual(resJson.stages[5].id, "hackathon_active");

      console.log("  ✓ PASS: GET /api/hackathons/:id/lifecycle/stages verified\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 2:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 3: Rejection of invalid jump team_finalization -> hackathon_active
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 3: Rejection of invalid skip team_finalization -> hackathon_active without confirmed problems");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 400, "Should reject transition with 400 Bad Request");
      const data = getData();
      assert.strictEqual(data.success, false);
      assert(data.message.includes("Cannot move from \"team_finalization\" to \"hackathon_active\""), "Error message should identify invalid transition");

      console.log("  ✓ PASS: Premature transition to hackathon_active correctly rejected\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 3:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 4: Advance from team_finalization to problem_allocation
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 4: Advance stage from team_finalization to problem_allocation");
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
      assert.strictEqual(resJson.nextStage, "hackathon_active");

      // Verify DB persistence
      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "problem_allocation", "DB lifecycleStage must be problem_allocation");

      // Verify LifecycleEvent audit record
      const auditEvt = await LifecycleEvent.findOne({
        hackathon: hackathon._id,
        newStage: "problem_allocation",
      });
      assert(auditEvt, "LifecycleEvent audit log entry must be created");
      assert.strictEqual(auditEvt.previousStage, "team_finalization");

      console.log("  ✓ PASS: Advance to problem_allocation succeeded, persisted in DB, and logged in audit trail\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 4:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 5: Guard blocks problem_allocation -> hackathon_active if not confirmed
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 5: Guard check blocks problem_allocation -> hackathon_active if problems unconfirmed");
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 400, "Should reject transition with 400");
      const data = getData();
      assert(data.message.includes("allocation"), "Error should explain problem allocation guard");

      console.log("  ✓ PASS: Guard successfully prevented active hackathon before problem allocation\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 5:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 6: Successful transition to hackathon_active when confirmed
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 6: Advance from problem_allocation to hackathon_active once problem allocation confirmed");
      await Hackathon.findByIdAndUpdate(hackathon._id, { problemAllocationStatus: "confirmed" });

      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "hackathon_active" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(getStatus(), 200, "Should return 200 OK");
      const resJson = getData();
      assert.strictEqual(resJson.success, true);
      assert.strictEqual(resJson.currentStage, "hackathon_active");

      const reloaded = await Hackathon.findById(hackathon._id);
      assert.strictEqual(reloaded.lifecycleStage, "hackathon_active");

      console.log("  ✓ PASS: Successfully transitioned to hackathon_active with confirmed problems\n");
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
      // Set hackathon back to problem_allocation to test backward transition to team_finalization
      await Hackathon.findByIdAndUpdate(hackathon._id, { lifecycleStage: "problem_allocation" });

      // Attempt backward jump without reason (problem_allocation -> team_finalization)
      const { req: reqNoReason, res: resNoReason, next: nextNoReason, getStatus: getStatusNoReason, getData: getDataNoReason } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "team_finalization" }, // backward from problem_allocation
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
          reason: "Need to reassign domain problems for team 3",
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

    // Clean up test data
    await Hackathon.deleteMany({ _id: hackathon._id });
    await User.deleteMany({ _id: { $in: [organizer._id, unauthorizedUser._id] } });
    await LifecycleEvent.deleteMany({ hackathonId: hackathon._id });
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
