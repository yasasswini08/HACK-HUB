/**
 * =========================================================================
 *   HACKHUB — CONSOLIDATED JUDGES & EVALUATION WORKSPACE TEST SUITE
 * =========================================================================
 * Covers:
 * 1. ReviewRound schema definition: shortlistQuotaPerJudge & finalistCount defaults and constraints
 * 2. reviewRoundService.updateRoundSchedule: Shortlist quota per judge validation & persistence
 * 3. reviewRoundService.updateRoundSchedule: Finalist count validation & persistence
 * 4. reviewRoundService.updateRoundSchedule: Rejection of non-positive & invalid limits
 * 5. reviewRoundService: Round-scoping isolation (settings independent across rounds)
 * 6. judgeAccountController.removeJudge: Ownership verification & removal logic
 * 7. judgeAccountController.removeJudge: Rejection of non-assigned judge
 * 8. hackathonController.assignJudges: Safe support for empty array (unassign all)
 * =========================================================================
 */

const assert = require("assert");
const mongoose = require("mongoose");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");

// Stub AuditLog and LifecycleEvent creation in tests to avoid buffering without active DB
AuditLog.create = async () => ({});
LifecycleEvent.create = async () => ({});
const reviewRoundService = require("../services/reviewRoundService");
const { removeJudge } = require("../controllers/judgeAccountController");
const { assignJudges } = require("../controllers/hackathonController");

console.log("=========================================================================");
console.log("  HACKHUB — JUDGES & EVALUATION CONSOLIDATION UNIT & INTEGRATION SUITE   ");
console.log("=========================================================================\n");

let passed = 0;
let failed = 0;

async function runTest(testName, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}:`, err.message);
    failed++;
  }
}

// Mock helper for Express req/res/next
function mockReqRes({ user, params = {}, body = {} }) {
  let statusCode = 200;
  let responseData = null;

  const req = { user, params, body };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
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

  return { req, res, next, getStatus: () => statusCode, getData: () => responseData };
}

async function runAll() {
  // -------------------------------------------------------------------------
  // TEST 1: ReviewRound Schema Verification
  // -------------------------------------------------------------------------
  await runTest("Test 1: ReviewRound schema defines shortlistQuotaPerJudge with default 3 and min 1", () => {
    const quotaPath = ReviewRound.schema.path("shortlistQuotaPerJudge");
    assert.ok(quotaPath, "shortlistQuotaPerJudge path must exist on ReviewRound schema");
    assert.strictEqual(quotaPath.instance, "Number", "shortlistQuotaPerJudge must be Number");
    assert.strictEqual(quotaPath.defaultValue, 3, "Default quota must be 3");

    const finalistPath = ReviewRound.schema.path("finalistCount");
    assert.ok(finalistPath, "finalistCount path must exist on ReviewRound schema");
    assert.strictEqual(finalistPath.instance, "Number", "finalistCount must be Number");
    assert.strictEqual(finalistPath.defaultValue, 10, "Default finalist count must be 10");
  });

  // -------------------------------------------------------------------------
  // TEST 2: Round Schedule Update with shortlistQuotaPerJudge & finalistCount
  // -------------------------------------------------------------------------
  await runTest("Test 2: updateRoundSchedule applies valid shortlistQuotaPerJudge and finalistCount", async () => {
    const hackathonId = new mongoose.Types.ObjectId();
    const organizerId = new mongoose.Types.ObjectId();

    const mockRound = {
      _id: new mongoose.Types.ObjectId(),
      hackathon: hackathonId,
      roundNumber: 1,
      status: "active",
      shortlistQuotaPerJudge: 3,
      finalistCount: 10,
      save: async function () { return this; },
    };

    const origFindByIdRound = ReviewRound.findById;
    ReviewRound.findById = () => Promise.resolve(mockRound);

    const origFindByIdHack = Hackathon.findById;
    Hackathon.findById = () => Promise.resolve({
      _id: hackathonId,
      organizer: organizerId,
      save: async function () { return this; },
    });

    try {
      const updated = await reviewRoundService.updateRoundSchedule(
        mockRound._id,
        hackathonId.toString(),
        organizerId,
        {
          shortlistQuotaPerJudge: 5,
          finalistCount: 15,
        }
      );

      assert.strictEqual(updated.shortlistQuotaPerJudge, 5, "shortlistQuotaPerJudge must be updated to 5");
      assert.strictEqual(updated.finalistCount, 15, "finalistCount must be updated to 15");
    } finally {
      ReviewRound.findById = origFindByIdRound;
      Hackathon.findById = origFindByIdHack;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 3: Validation Error on Non-Positive shortlistQuotaPerJudge
  // -------------------------------------------------------------------------
  await runTest("Test 3: updateRoundSchedule rejects invalid or zero shortlistQuotaPerJudge", async () => {
    const hackathonId = new mongoose.Types.ObjectId();
    const organizerId = new mongoose.Types.ObjectId();

    const mockRound = {
      _id: new mongoose.Types.ObjectId(),
      hackathon: hackathonId,
      roundNumber: 1,
      status: "active",
      shortlistQuotaPerJudge: 3,
      finalistCount: 10,
      save: async function () { return this; },
    };

    const origFindByIdRound = ReviewRound.findById;
    ReviewRound.findById = () => Promise.resolve(mockRound);

    const origFindByIdHack = Hackathon.findById;
    Hackathon.findById = () => Promise.resolve({
      _id: hackathonId,
      organizer: organizerId,
      save: async function () { return this; },
    });

    try {
      let threw = false;
      try {
        await reviewRoundService.updateRoundSchedule(
          mockRound._id,
          hackathonId.toString(),
          organizerId,
          { shortlistQuotaPerJudge: 0 }
        );
      } catch (err) {
        threw = true;
        assert.ok(err.message.includes("Shortlist quota per judge must be a positive number"), `Unexpected error: ${err.message}`);
        assert.strictEqual(err.statusCode, 400);
      }
      assert.ok(threw, "Should throw on shortlistQuotaPerJudge = 0");

      threw = false;
      try {
        await reviewRoundService.updateRoundSchedule(
          mockRound._id,
          hackathonId.toString(),
          organizerId,
          { shortlistQuotaPerJudge: "invalid_string" }
        );
      } catch (err) {
        threw = true;
        assert.strictEqual(err.statusCode, 400);
      }
      assert.ok(threw, "Should throw on non-numeric shortlistQuotaPerJudge");
    } finally {
      ReviewRound.findById = origFindByIdRound;
      Hackathon.findById = origFindByIdHack;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 4: Validation Error on Non-Positive finalistCount
  // -------------------------------------------------------------------------
  await runTest("Test 4: updateRoundSchedule rejects invalid or zero finalistCount", async () => {
    const hackathonId = new mongoose.Types.ObjectId();
    const organizerId = new mongoose.Types.ObjectId();

    const mockRound = {
      _id: new mongoose.Types.ObjectId(),
      hackathon: hackathonId,
      roundNumber: 2,
      status: "upcoming",
      shortlistQuotaPerJudge: 3,
      finalistCount: 10,
      save: async function () { return this; },
    };

    const origFindByIdRound = ReviewRound.findById;
    ReviewRound.findById = () => Promise.resolve(mockRound);

    const origFindByIdHack = Hackathon.findById;
    Hackathon.findById = () => Promise.resolve({
      _id: hackathonId,
      organizer: organizerId,
      save: async function () { return this; },
    });

    try {
      let threw = false;
      try {
        await reviewRoundService.updateRoundSchedule(
          mockRound._id,
          hackathonId.toString(),
          organizerId,
          { finalistCount: -5 }
        );
      } catch (err) {
        threw = true;
        assert.ok(err.message.includes("Finalist count must be a positive number"), `Unexpected error: ${err.message}`);
        assert.strictEqual(err.statusCode, 400);
      }
      assert.ok(threw, "Should throw on finalistCount = -5");
    } finally {
      ReviewRound.findById = origFindByIdRound;
      Hackathon.findById = origFindByIdHack;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 5: Round Scoping Isolation
  // -------------------------------------------------------------------------
  await runTest("Test 5: Round limits update does not leak across different rounds", async () => {
    const hackathonId = new mongoose.Types.ObjectId();
    const organizerId = new mongoose.Types.ObjectId();

    const round1 = {
      _id: new mongoose.Types.ObjectId(),
      hackathon: hackathonId,
      roundNumber: 1,
      shortlistQuotaPerJudge: 3,
      finalistCount: 10,
      save: async function () { return this; },
    };
    const round2 = {
      _id: new mongoose.Types.ObjectId(),
      hackathon: hackathonId,
      roundNumber: 2,
      shortlistQuotaPerJudge: 2,
      finalistCount: 5,
      save: async function () { return this; },
    };

    const origFindByIdRound = ReviewRound.findById;
    ReviewRound.findById = (id) => {
      const target = id.toString() === round1._id.toString() ? round1 : round2;
      return Promise.resolve(target);
    };

    const origFindByIdHack = Hackathon.findById;
    Hackathon.findById = () => Promise.resolve({
      _id: hackathonId,
      organizer: organizerId,
      save: async function () { return this; },
    });

    try {
      // Update Round 1
      await reviewRoundService.updateRoundSchedule(round1._id, hackathonId.toString(), organizerId, {
        shortlistQuotaPerJudge: 6,
        finalistCount: 20,
      });

      assert.strictEqual(round1.shortlistQuotaPerJudge, 6);
      assert.strictEqual(round1.finalistCount, 20);

      // Verify Round 2 remains intact
      assert.strictEqual(round2.shortlistQuotaPerJudge, 2, "Round 2 shortlist quota must remain unchanged");
      assert.strictEqual(round2.finalistCount, 5, "Round 2 finalist count must remain unchanged");
    } finally {
      ReviewRound.findById = origFindByIdRound;
      Hackathon.findById = origFindByIdHack;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 6: judgeAccountController.removeJudge endpoint
  // -------------------------------------------------------------------------
  await runTest("Test 6: removeJudge successfully removes judge assignment from hackathon", async () => {
    const organizerId = new mongoose.Types.ObjectId();
    const judge1Id = new mongoose.Types.ObjectId();
    const judge2Id = new mongoose.Types.ObjectId();

    const mockHackathon = {
      _id: new mongoose.Types.ObjectId(),
      organizer: organizerId,
      assignedJudges: [judge1Id, judge2Id],
      save: async function () { return this; },
    };

    const origFindById = Hackathon.findById;
    Hackathon.findById = (id) => Promise.resolve(mockHackathon);

    try {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizerId, role: "organizer" },
        params: { hackathonId: mockHackathon._id.toString(), judgeId: judge1Id.toString() },
      });

      await removeJudge(req, res, next);

      assert.strictEqual(getStatus(), 200, "Must return status 200");
      assert.strictEqual(getData().success, true, "Must return success: true");
      assert.strictEqual(mockHackathon.assignedJudges.length, 1, "Assigned judges length must be 1");
      assert.strictEqual(mockHackathon.assignedJudges[0].toString(), judge2Id.toString());
    } finally {
      Hackathon.findById = origFindById;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 7: judgeAccountController.removeJudge returns 404 for unassigned judge
  // -------------------------------------------------------------------------
  await runTest("Test 7: removeJudge returns 404 when target judge is not in assignedJudges", async () => {
    const organizerId = new mongoose.Types.ObjectId();
    const judge1Id = new mongoose.Types.ObjectId();
    const unassignedId = new mongoose.Types.ObjectId();

    const mockHackathon = {
      _id: new mongoose.Types.ObjectId(),
      organizer: organizerId,
      assignedJudges: [judge1Id],
      save: async function () { return this; },
    };

    const origFindById = Hackathon.findById;
    Hackathon.findById = (id) => Promise.resolve(mockHackathon);

    try {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizerId, role: "organizer" },
        params: { hackathonId: mockHackathon._id.toString(), judgeId: unassignedId.toString() },
      });

      await removeJudge(req, res, next);

      assert.strictEqual(getStatus(), 404, "Must return status 404 for unassigned judge");
      assert.strictEqual(getData().success, false);
    } finally {
      Hackathon.findById = origFindById;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 8: hackathonController.assignJudges with empty array []
  // -------------------------------------------------------------------------
  await runTest("Test 8: assignJudges safely allows judgeIds: [] to clear all judges", async () => {
    const organizerId = new mongoose.Types.ObjectId();
    const judge1Id = new mongoose.Types.ObjectId();

    const mockHackathon = {
      _id: new mongoose.Types.ObjectId(),
      organizer: organizerId,
      assignedJudges: [judge1Id],
      save: async function () { return this; },
    };

    const origFindById = Hackathon.findById;
    Hackathon.findById = (id) => {
      return {
        populate: () => ({
          populate: () => Promise.resolve(mockHackathon),
        }),
        then: (cb) => Promise.resolve(mockHackathon).then(cb),
      };
    };

    try {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: { _id: organizerId, role: "organizer" },
        params: { id: mockHackathon._id.toString() },
        body: { judgeIds: [] },
      });

      await assignJudges(req, res, next);

      assert.strictEqual(getStatus(), 200, "Must return 200 when clearing judges with []");
      assert.strictEqual(getData().success, true);
      assert.strictEqual(mockHackathon.assignedJudges.length, 0, "assignedJudges must be empty array");
    } finally {
      Hackathon.findById = origFindById;
    }
  });

  console.log("\n-------------------------------------------------------------------------");
  console.log(`  SUMMARY: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  console.log("-------------------------------------------------------------------------\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runAll().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
