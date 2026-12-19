/**
 * HackHub AI — Complete Lifecycle Command Center & Dynamic Next Stage Editor Test Suite
 * 
 * Tests:
 * A. Dynamic Next Stage Determination
 * B. Stage Schedule Editing & Validation
 * C. Lifecycle Transitions & Prerequisites
 * D. Submission Window Integration & Audit Logging
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");

const {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  getAllowedNextStages,
  getCanonicalNextStage,
} = require("../config/lifecycleStages");

const reviewRoundService = require("../services/reviewRoundService");
const lifecycleService = require("../services/lifecycleService");
const { updateRoundSchedule, updateRoundSubmissionStatus, activateReviewRound, completeReviewRound } = require("../controllers/reviewRoundController");
const { transitionLifecycle, updateHackathon } = require("../controllers/hackathonController");

function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  const req = { user, params, body, query };
  let statusCode = 200;
  let responseData = null;

  const res = {
    statusCode: 200,
    data: null,
    status(code) {
      statusCode = code;
      this.statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      this.data = data;
      return this;
    },
    send(data) {
      responseData = data;
      this.data = data;
      return this;
    },
    getStatus() {
      return statusCode;
    },
    getData() {
      return responseData;
    },
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || 500;
      responseData = {
        success: false,
        message: err.message,
        code: err.code,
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
  console.log("=========================================================================");
  console.log("  TEST SUITE: COMPLETE LIFECYCLE & DYNAMIC NEXT STAGE COMMAND CENTER    ");
  console.log("=========================================================================\n");

  let passed = 0;
  let failed = 0;

  const MONGO_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub-ai";

  try {
    console.log("Connecting to MongoDB...");
    await connectSafeTestDB(mongoose, { purpose: "tests/complete_lifecycle_and_dynamic_next_stage.test.js" });
    console.log("Connected to MongoDB successfully.\n");

    const runId = Date.now();

    // ─────────────────────────────────────────────────────────────────
    // SETUP TEST FIXTURES
    // ─────────────────────────────────────────────────────────────────
    const organizer = await User.create({
      name: `Organizer Lifecycle ${runId}`,
      email: `organizer_lifecycle_${runId}@test.com`,
      passwordHash: "hash12345",
      role: "organizer",
    });

    const unauthorizedUser = await User.create({
      name: `Student Intruder ${runId}`,
      email: `student_intruder_${runId}@test.com`,
      passwordHash: "hash12345",
      role: "student",
    });

    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Lifecycle Test Hackathon ${runId}`,
      description: "Testing dynamic next stage editor and lifecycle management",
      organizer: organizer._id,
      hackathonType: "full_stack",
      maxRegistrations: 100,
      deliveryMode: "online",
      numberOfRounds: 2,
      registrationStartAt: new Date(now.getTime() - 86400000 * 3),
      registrationDeadline: new Date(now.getTime() - 86400000 * 2),
      hackathonStart: new Date(now.getTime() - 86400000),
      hackathonEnd: new Date(now.getTime() + 86400000 * 5),
      lifecycleStage: "problem_allocation",
      status: "ongoing",
      teamsFormed: true,
      problemAllocationStatus: "confirmed",
    });

    // Create Round 1 & Round 2
    const round1 = await ReviewRound.create({
      hackathon: hackathon._id,
      roundNumber: 1,
      reviewOrder: 1,
      title: "Round 1 — Idea Screening",
      purpose: "Preliminary concept evaluation",
      roundType: "preliminary",
      submissionType: "github",
      evaluatorType: "ai",
      roundMode: "online",
      status: "upcoming",
      submissionStatus: "closed",
      startAt: new Date(hackathon.hackathonStart.getTime() + 3600000),
      endAt: new Date(hackathon.hackathonStart.getTime() + 86400000),
      deadline: new Date(hackathon.hackathonStart.getTime() + 86400000),
      durationHours: 24,
      durationMinutes: 1440,
      startDate: "2026-10-22",
      startTime: "09:00",
      endDate: "2026-10-23",
      endTime: "09:00",
      evaluationCriteria: [
        {
          key: "innovation",
          name: "Innovation",
          maxScore: 100,
          weight: 100,
          aiPrompt: "Evaluate innovation",
        },
      ],
      createdBy: organizer._id,
    });

    const round2 = await ReviewRound.create({
      hackathon: hackathon._id,
      roundNumber: 2,
      reviewOrder: 2,
      title: "Round 2 — Prototype & Architecture",
      purpose: "In-depth code review",
      roundType: "code",
      submissionType: "github",
      evaluatorType: "hybrid",
      roundMode: "online",
      finalistCount: 10,
      status: "upcoming",
      submissionStatus: "closed",
      startAt: new Date(round1.endAt.getTime() + 3600000),
      endAt: new Date(round1.endAt.getTime() + 86400000 * 2),
      deadline: new Date(round1.endAt.getTime() + 86400000 * 2),
      durationHours: 48,
      durationMinutes: 2880,
      startDate: "2026-10-23",
      startTime: "10:00",
      endDate: "2026-10-25",
      endTime: "10:00",
      evaluationCriteria: [
        {
          key: "architecture",
          name: "Architecture & Code Quality",
          maxScore: 100,
          weight: 100,
          aiPrompt: "Evaluate code quality",
        },
      ],
      createdBy: organizer._id,
    });

    // ─────────────────────────────────────────────────────────────────
    // SECTION A: DYNAMIC NEXT STAGE DETERMINATION
    // ─────────────────────────────────────────────────────────────────

    // Test 1: Problem Allocation -> Canonical Next Stage is Evaluation / Round 1
    try {
      console.log("Test 1: Problem Allocation identifies Round 1 / Evaluation as next stage");
      const next = getCanonicalNextStage("problem_allocation", hackathon);
      assert.strictEqual(next, "evaluation", "Canonical next stage after problem_allocation must be evaluation");
      const allowed = getAllowedNextStages(hackathon);
      assert(allowed.includes("evaluation") || allowed.includes("round_1"), "Allowed stages must include evaluation");
      console.log("  ✓ PASS: Correct next stage resolved for Problem Allocation\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 1:", err.message, "\n");
      failed++;
    }

    // Test 2: Terminal Lifecycle State displays no next stage
    try {
      console.log("Test 2: Terminal 'completed' state returns null next stage");
      const terminalNext = getCanonicalNextStage("completed", hackathon);
      assert.strictEqual(terminalNext, null, "Completed stage must have null next stage");
      console.log("  ✓ PASS: Terminal state correctly returns null next stage\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 2:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // SECTION B: SCHEDULE EDITING & VALIDATION
    // ─────────────────────────────────────────────────────────────────

    // Test 3: Edit Round 2 Schedule persists updated timestamps, duration, and settings
    try {
      console.log("Test 3: Edit Round 2 Schedule saves valid timestamps and round parameters");
      const newStart = new Date(round1.endAt.getTime() + 7200000).toISOString();
      const newEnd = new Date(round1.endAt.getTime() + 86400000 * 3).toISOString();

      const { req, res, next } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round2._id.toString() },
        body: {
          startAt: newStart,
          endAt: newEnd,
          title: "Round 2 — Technical Architecture & Live Demo",
          purpose: "Refined evaluation of system architecture",
          submissionType: "demo",
          evaluatorType: "hybrid",
          finalistCount: 15,
        },
      });

      await updateRoundSchedule(req, res, next);
      assert.strictEqual(res.getStatus(), 200, "Schedule update must return 200");
      const updatedRound = await ReviewRound.findById(round2._id);
      assert.strictEqual(updatedRound.title, "Round 2 — Technical Architecture & Live Demo", "Title must be updated");
      assert.strictEqual(updatedRound.submissionType, "demo", "Submission type must update to demo");
      assert.strictEqual(updatedRound.evaluatorType, "hybrid", "Evaluator type must be hybrid");
      assert.strictEqual(updatedRound.finalistCount, 15, "Finalist count must update to 15");
      assert.strictEqual(new Date(updatedRound.startAt).getTime(), new Date(newStart).getTime(), "Start timestamp must match");
      assert.strictEqual(new Date(updatedRound.endAt).getTime(), new Date(newEnd).getTime(), "End timestamp must match");

      console.log("  ✓ PASS: Round 2 schedule and round settings persisted authoritatively\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 3:", err.message, "\n");
      failed++;
    }

    // Test 4: Editing Round 2 does NOT modify current stage or Round 1
    try {
      console.log("Test 4: Editing Round 2 does not alter Round 1 or Hackathon current stage");
      const r1After = await ReviewRound.findById(round1._id);
      const hAfter = await Hackathon.findById(hackathon._id);

      assert.strictEqual(r1After.title, "Round 1 — Idea Screening", "Round 1 title must remain unchanged");
      assert.strictEqual(r1After.submissionType, "github", "Round 1 submissionType must remain github");
      assert.strictEqual(hAfter.lifecycleStage, "problem_allocation", "Hackathon stage must remain problem_allocation");

      console.log("  ✓ PASS: Stage isolation verified — modifying Next Stage does not mutate other stages\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 4:", err.message, "\n");
      failed++;
    }

    // Test 5: Reject invalid schedule where endAt <= startAt
    try {
      console.log("Test 5: Reject invalid schedule where endAt <= startAt");
      const invalidStart = new Date("2026-10-25T12:00:00Z").toISOString();
      const invalidEnd = new Date("2026-10-24T12:00:00Z").toISOString(); // Earlier than start

      const { req, res, next } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round2._id.toString() },
        body: {
          startAt: invalidStart,
          endAt: invalidEnd,
        },
      });

      await updateRoundSchedule(req, res, next);
      assert.strictEqual(res.getStatus(), 400, "Must return 400 when endAt <= startAt");
      console.log("  ✓ PASS: Invalid reversed schedule correctly rejected with 400\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 5:", err.message, "\n");
      failed++;
    }

    // Test 6: Reject unauthorized user modifying round schedule
    try {
      console.log("Test 6: Reject unauthorized user modifying round schedule");
      const { req, res, next } = mockReqRes({
        user: unauthorizedUser,
        params: { hackathonId: hackathon._id.toString(), roundId: round2._id.toString() },
        body: {
          title: "Malicious Schedule Change",
        },
      });

      await updateRoundSchedule(req, res, next);
      assert.strictEqual(res.getStatus(), 403, "Unauthorized user must be blocked with 403");
      console.log("  ✓ PASS: Unauthorized schedule editing blocked with 403\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 6:", err.message, "\n");
      failed++;
    }

    // Test 7: Stale edit conflict detection
    try {
      console.log("Test 7: Stale edit detection prevents overwriting newer modifications");
      const r2Latest = await ReviewRound.findById(round2._id);
      const staleTimestamp = new Date(r2Latest.updatedAt.getTime() - 100000).toISOString();

      const { req, res, next } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round2._id.toString() },
        body: {
          title: "Stale Overwrite Attempt",
          lastUpdatedAt: staleTimestamp,
        },
      });

      await updateRoundSchedule(req, res, next);
      assert.strictEqual(res.getStatus(), 409, "Stale edit must return 409 Conflict");
      console.log("  ✓ PASS: Stale edit conflict detected and rejected with 409\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 7:", err.message, "\n");
      failed++;
    }

    // Test 8: Editing schedule does NOT activate the stage
    try {
      console.log("Test 8: Editing schedule preserves upcoming status (does NOT activate)");
      const r2Check = await ReviewRound.findById(round2._id);
      assert.strictEqual(r2Check.status, "upcoming", "Round 2 status must remain upcoming");
      assert.strictEqual(r2Check.submissionStatus, "closed", "Submissions must remain closed");
      console.log("  ✓ PASS: Schedule editing does not accidentally activate the stage\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 8:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // SECTION C: SUBMISSION PORTAL INTEGRATION & AUDIT LOGGING
    // ─────────────────────────────────────────────────────────────────

    // Test 9: Submissions cannot be opened for an unactivated round
    try {
      console.log("Test 9: Opening submissions for unactivated round is rejected");
      const { req, res, next } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round2._id.toString() },
        body: { status: "open" },
      });

      await updateRoundSubmissionStatus(req, res, next);
      assert.strictEqual(res.getStatus(), 400, "Cannot open submissions for upcoming round");
      console.log("  ✓ PASS: Round activation requirement enforced before opening submissions\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 9:", err.message, "\n");
      failed++;
    }

    // Test 10: Advancing stage to evaluation enables activating Round 1
    try {
      console.log("Test 10: Advancing to evaluation and activating Round 1");
      const { req, res, next } = mockReqRes({
        user: organizer,
        params: { id: hackathon._id.toString() },
        body: { targetStage: "evaluation" },
      });

      await transitionLifecycle(req, res, next);
      assert.strictEqual(res.getStatus(), 200, "Transition to evaluation must succeed");

      const hEval = await Hackathon.findById(hackathon._id);
      assert.strictEqual(hEval.lifecycleStage, "evaluation", "Lifecycle must be evaluation");
      assert.strictEqual(hEval.status, "reviewing", "Hackathon status must be reviewing");

      // Activate Round 1
      const { req: actReq, res: actRes, next: actNext } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round1._id.toString() },
      });
      await activateReviewRound(actReq, actRes, actNext);
      assert.strictEqual(actRes.getStatus(), 200, "Round 1 activation must succeed");

      const r1Active = await ReviewRound.findById(round1._id);
      assert.strictEqual(r1Active.status, "active", "Round 1 status must be active");
      assert.strictEqual(r1Active.submissionStatus, "open", "Round 1 submissions must be open");

      console.log("  ✓ PASS: Evaluation stage reached and Round 1 activated with open submissions\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 10:", err.message, "\n");
      failed++;
    }

    // Test 11: Audit trail recorded ROUND_SCHEDULE_UPDATED and schedule_updated
    try {
      console.log("Test 11: Verify AuditLog and LifecycleEvent recorded schedule updates");
      const audit = await AuditLog.findOne({
        hackathon: hackathon._id,
        round: round2._id,
        action: "ROUND_SCHEDULE_UPDATED",
      });
      assert(audit !== null, "AuditLog must contain ROUND_SCHEDULE_UPDATED");
      assert.strictEqual(audit.details.title, "Round 2 — Technical Architecture & Live Demo");

      const lcEvent = await LifecycleEvent.findOne({
        hackathon: hackathon._id,
        eventType: "schedule_updated",
        previousStage: "round_2",
      });
      assert(lcEvent !== null, "LifecycleEvent must record schedule_updated event");
      console.log("  ✓ PASS: AuditLog and LifecycleEvent verified for schedule updates\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 11:", err.message, "\n");
      failed++;
    }

    // Test 12: Completed round cannot have its schedule modified
    try {
      console.log("Test 12: Completed round rejects schedule modification without force");
      // Complete Round 1
      const { req: compReq, res: compRes, next: compNext } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round1._id.toString() },
      });
      await completeReviewRound(compReq, compRes, compNext);
      assert.strictEqual(compRes.getStatus(), 200, "Round 1 completion succeeded");

      // Attempt schedule edit on completed round
      const { req: editReq, res: editRes, next: editNext } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathon._id.toString(), roundId: round1._id.toString() },
        body: { title: "Attempted Edit on Completed Round" },
      });
      await updateRoundSchedule(editReq, editRes, editNext);
      assert.strictEqual(editRes.getStatus(), 400, "Editing completed round schedule must be rejected with 400");
      console.log("  ✓ PASS: Completed round schedule modification strictly prevented\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 12:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // CLEANUP
    // ─────────────────────────────────────────────────────────────────
    console.log("Cleaning up test records...");
    await Hackathon.deleteOne({ _id: hackathon._id });
    await ReviewRound.deleteMany({ hackathon: hackathon._id });
    await AuditLog.deleteMany({ hackathon: hackathon._id });
    await LifecycleEvent.deleteMany({ hackathon: hackathon._id });
    await User.deleteMany({ _id: { $in: [organizer._id, unauthorizedUser._id] } });
    console.log("Cleanup complete.\n");

    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");

  } catch (fatalErr) {
    console.error("Fatal test error:", fatalErr);
    try { await mongoose.disconnect(); } catch (_) {}
    failed++;
  }

  console.log("=========================================================================");
  console.log(`  FINAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=========================================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite();
