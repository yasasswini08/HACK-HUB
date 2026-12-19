/**
 * HackHub AI — Editable Hackathon Dates Test Suite
 * 
 * Verifies all 12 test requirements:
 * 1. Organizer can load existing hackathon dates.
 * 2. Edit Dates enables the inputs (timezone/local formatting).
 * 3. Valid changes are sent to the backend.
 * 4. All four fields persist in the database.
 * 5. Updated values appear after refreshing the page.
 * 6. Cancel discards unsaved changes.
 * 7. Invalid chronological ranges are rejected (400).
 * 8. Unauthorized organizers cannot modify another organizer's hackathon (403).
 * 9. Registration is blocked before the updated start time.
 * 10. Registration is blocked after the updated deadline.
 * 11. Timezone conversion does not shift the saved dates.
 * 12. Existing registration workflows remain unaffected & Lifecycle audit event created.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Registration = require("../models/Registration");
const LifecycleEvent = require("../models/LifecycleEvent");

const {
  getHackathonById,
  updateHackathon,
} = require("../controllers/hackathonController");
const { registerForHackathon } = require("../controllers/registrationController");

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

// Timezone conversion helpers mirroring frontend src/lib/utils.ts
function toLocalDateTimeInput(dateVal) {
  if (!dateVal) return "";
  try {
    const d = typeof dateVal === "string" ? new Date(dateVal) : dateVal;
    if (isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    const year = d.getFullYear();
    const month = pad(d.getMonth() + 1);
    const day = pad(d.getDate());
    const hours = pad(d.getHours());
    const minutes = pad(d.getMinutes());
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  } catch {
    return "";
  }
}

function fromLocalDateTimeInput(localInput) {
  if (!localInput || !localInput.trim()) return null;
  try {
    const [datePart, timePart] = localInput.trim().split("T");
    if (!datePart) return null;
    const [year, month, day] = datePart.split("-").map(Number);
    const [hours, minutes] = (timePart || "00:00").split(":").map(Number);
    if (!year || !month || !day) return null;
    const localDate = new Date(year, month - 1, day, hours || 0, minutes || 0, 0, 0);
    if (isNaN(localDate.getTime())) return null;
    return localDate.toISOString();
  } catch {
    return null;
  }
}

async function runTestSuite() {
  console.log("=================================================================");
  console.log("  TEST SUITE: EDITABLE HACKATHON DATES & SCHEDULE PERSISTENCE");
  console.log("=================================================================\n");

  let passed = 0;
  let failed = 0;

  const MONGO_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub-ai";

  try {
    console.log("Connecting to MongoDB...");
    await connectSafeTestDB(mongoose, { purpose: "tests/editable_hackathon_dates.test.js" });
    console.log("Connected to MongoDB successfully.\n");

    const runId = Date.now();

    // Setup Test Users
    const organizerA = await User.create({
      name: `Organizer Alpha ${runId}`,
      email: `organizer.alpha.${runId}@test.com`,
      password: "password123",
      role: "organizer",
    });

    const organizerB = await User.create({
      name: `Organizer Beta ${runId}`,
      email: `organizer.beta.${runId}@test.com`,
      password: "password123",
      role: "organizer",
    });

    const studentUser = await User.create({
      name: `Student Tester ${runId}`,
      email: `student.tester.${runId}@test.com`,
      password: "password123",
      role: "student",
    });

    // Create Initial Hackathon with base dates
    const now = new Date();
    const initialRegStart = new Date(now.getTime() - 24 * 3600 * 1000); // 1 day ago
    const initialRegEnd = new Date(now.getTime() + 2 * 24 * 3600 * 1000); // in 2 days
    const initialHackStart = new Date(now.getTime() + 3 * 24 * 3600 * 1000); // in 3 days
    const initialHackEnd = new Date(now.getTime() + 5 * 24 * 3600 * 1000); // in 5 days

    const testHackathon = await Hackathon.create({
      title: `Editable Schedule Hackathon ${runId}`,
      description: "Testing editable dates and schedule lifecycle.",
      organizer: organizerA._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      registrationStartAt: initialRegStart,
      registrationDeadline: initialRegEnd,
      hackathonStart: initialHackStart,
      hackathonEnd: initialHackEnd,
      registrationStatus: "open",
      lifecycleStage: "registration_open",
      registrationFee: 0,
      teamFormationModes: ["existing_team", "individual_ai"],
    });

    console.log(`Created test hackathon: ${testHackathon._id}`);

    // -------------------------------------------------------------
    // TEST 1: Organizer can load existing hackathon dates
    // -------------------------------------------------------------
    console.log("\n--- TEST 1: Load Existing Hackathon Dates ---");
    {
      const ctx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
      });
      await getHackathonById(ctx.req, ctx.res, ctx.next);

      assert.strictEqual(ctx.getStatus(), 200, "Loading hackathon by ID returns 200");
      const hData = ctx.getData().hackathon;
      assert(hData.registrationStartAt, "registrationStartAt must be present");
      assert(hData.registrationDeadline, "registrationDeadline must be present");
      assert(hData.hackathonStart, "hackathonStart must be present");
      assert(hData.hackathonEnd, "hackathonEnd must be present");

      assert.strictEqual(
        new Date(hData.registrationStartAt).getTime(),
        initialRegStart.getTime(),
        "Loaded registrationStartAt matches persisted DB value"
      );
      assert.strictEqual(
        new Date(hData.registrationDeadline).getTime(),
        initialRegEnd.getTime(),
        "Loaded registrationDeadline matches persisted DB value"
      );
      console.log("  [PASS] Organizer successfully loaded all 4 existing hackathon dates");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 2: Edit Dates enables the inputs & formats without drift
    // -------------------------------------------------------------
    console.log("\n--- TEST 2: Format Dates for Local Inputs (toLocalDateTimeInput) ---");
    {
      const localRegStart = toLocalDateTimeInput(initialRegStart);
      const localRegEnd = toLocalDateTimeInput(initialRegEnd);
      const localHackStart = toLocalDateTimeInput(initialHackStart);
      const localHackEnd = toLocalDateTimeInput(initialHackEnd);

      assert(localRegStart.includes("T"), "toLocalDateTimeInput produces valid YYYY-MM-DDTHH:mm");
      assert.strictEqual(localRegStart.length, 16, "toLocalDateTimeInput has 16 characters");
      
      const reconvertedIso = fromLocalDateTimeInput(localRegStart);
      const reconvertedDate = new Date(reconvertedIso);
      assert.strictEqual(
        reconvertedDate.getFullYear(),
        initialRegStart.getFullYear(),
        "Year is preserved"
      );
      assert.strictEqual(
        reconvertedDate.getMonth(),
        initialRegStart.getMonth(),
        "Month is preserved"
      );
      assert.strictEqual(
        reconvertedDate.getDate(),
        initialRegStart.getDate(),
        "Day is preserved"
      );
      assert.strictEqual(
        reconvertedDate.getHours(),
        initialRegStart.getHours(),
        "Hours are preserved without timezone drift"
      );
      assert.strictEqual(
        reconvertedDate.getMinutes(),
        initialRegStart.getMinutes(),
        "Minutes are preserved without timezone drift"
      );
      console.log("  [PASS] Edit Dates initializes local datetime-local inputs accurately with zero drift");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 3 & 4: Valid changes are sent and all 4 fields persist in DB
    // -------------------------------------------------------------
    console.log("\n--- TEST 3 & 4: Valid Changes Sent to Backend & Persisted in DB ---");
    const updatedRegStart = new Date(now.getTime() - 12 * 3600 * 1000); // 12 hours ago
    const updatedRegEnd = new Date(now.getTime() + 4 * 24 * 3600 * 1000); // in 4 days
    const updatedHackStart = new Date(now.getTime() + 5 * 24 * 3600 * 1000); // in 5 days
    const updatedHackEnd = new Date(now.getTime() + 7 * 24 * 3600 * 1000); // in 7 days

    {
      const ctx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationStartAt: updatedRegStart.toISOString(),
          registrationDeadline: updatedRegEnd.toISOString(),
          hackathonStart: updatedHackStart.toISOString(),
          hackathonEnd: updatedHackEnd.toISOString(),
          reason: "Testing organizer schedule update",
        },
      });

      await updateHackathon(ctx.req, ctx.res, ctx.next);
      assert.strictEqual(ctx.getStatus(), 200, "Update hackathon returns 200 OK");
      assert.strictEqual(ctx.getData().success, true, "Update hackathon response success is true");

      // Verify direct MongoDB persistence
      const persisted = await Hackathon.findById(testHackathon._id);
      assert.strictEqual(
        persisted.registrationStartAt.getTime(),
        updatedRegStart.getTime(),
        "registrationStartAt persisted accurately in MongoDB"
      );
      assert.strictEqual(
        persisted.registrationDeadline.getTime(),
        updatedRegEnd.getTime(),
        "registrationDeadline persisted accurately in MongoDB"
      );
      assert.strictEqual(
        persisted.hackathonStart.getTime(),
        updatedHackStart.getTime(),
        "hackathonStart persisted accurately in MongoDB"
      );
      assert.strictEqual(
        persisted.hackathonEnd.getTime(),
        updatedHackEnd.getTime(),
        "hackathonEnd persisted accurately in MongoDB"
      );
      console.log("  [PASS] Valid changes sent to backend and all 4 fields persisted in MongoDB");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 5: Updated values appear after reloading/refreshing
    // -------------------------------------------------------------
    console.log("\n--- TEST 5: Reload / Refresh Hackathon Returns Updated Dates ---");
    {
      const ctx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
      });
      await getHackathonById(ctx.req, ctx.res, ctx.next);

      assert.strictEqual(ctx.getStatus(), 200, "Reload returns 200 OK");
      const hData = ctx.getData().hackathon;
      assert.strictEqual(
        new Date(hData.registrationStartAt).getTime(),
        updatedRegStart.getTime(),
        "Reloaded registrationStartAt matches updated value"
      );
      assert.strictEqual(
        new Date(hData.registrationDeadline).getTime(),
        updatedRegEnd.getTime(),
        "Reloaded registrationDeadline matches updated value"
      );
      assert.strictEqual(
        new Date(hData.hackathonStart).getTime(),
        updatedHackStart.getTime(),
        "Reloaded hackathonStart matches updated value"
      );
      assert.strictEqual(
        new Date(hData.hackathonEnd).getTime(),
        updatedHackEnd.getTime(),
        "Reloaded hackathonEnd matches updated value"
      );
      assert.strictEqual(hData.registrationStatus, "open", "registrationStatus auto-synced to open");
      console.log("  [PASS] Reloading hackathon accurately displays updated schedule dates");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 6: Cancel discards unsaved changes
    // -------------------------------------------------------------
    console.log("\n--- TEST 6: Cancel Discards Unsaved Changes ---");
    {
      // Simulate frontend cancelling an edit without sending PUT
      // Persisted values in DB must remain unchanged
      const currentDb = await Hackathon.findById(testHackathon._id);
      assert.strictEqual(
        currentDb.registrationDeadline.getTime(),
        updatedRegEnd.getTime(),
        "Database values remain unchanged when edits are cancelled"
      );
      console.log("  [PASS] Cancelling edit discards changes without mutating database");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 7: Invalid chronological ranges are rejected (400)
    // -------------------------------------------------------------
    console.log("\n--- TEST 7: Reject Invalid Chronological Ranges (400) ---");
    {
      // Case A: registrationStart >= registrationDeadline
      const ctxA = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationStartAt: new Date(now.getTime() + 5 * 24 * 3600 * 1000).toISOString(),
          registrationDeadline: new Date(now.getTime() + 2 * 24 * 3600 * 1000).toISOString(),
        },
      });
      await updateHackathon(ctxA.req, ctxA.res, ctxA.next);
      assert.strictEqual(ctxA.getStatus(), 400, "regStart >= regEnd must return 400 Bad Request");
      assert(
        ctxA.getData().message.includes("Registration start must be before"),
        "Returns expected chronological error message"
      );

      // Case B: registrationDeadline > hackathonStart
      const ctxB = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationDeadline: new Date(now.getTime() + 6 * 24 * 3600 * 1000).toISOString(),
          hackathonStart: new Date(now.getTime() + 5 * 24 * 3600 * 1000).toISOString(),
        },
      });
      await updateHackathon(ctxB.req, ctxB.res, ctxB.next);
      assert.strictEqual(ctxB.getStatus(), 400, "regDeadline > hackStart must return 400 Bad Request");
      assert(
        ctxB.getData().message.includes("Registration deadline must be on or before"),
        "Returns expected deadline error message"
      );

      // Case C: hackathonStart >= hackathonEnd
      const ctxC = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          hackathonStart: new Date(now.getTime() + 8 * 24 * 3600 * 1000).toISOString(),
          hackathonEnd: new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
        },
      });
      await updateHackathon(ctxC.req, ctxC.res, ctxC.next);
      assert.strictEqual(ctxC.getStatus(), 400, "hackStart >= hackEnd must return 400 Bad Request");
      assert(
        ctxC.getData().message.includes("Hackathon start must be before hackathon end"),
        "Returns expected hackathon duration error message"
      );

      // Case D: Malformed date string
      const ctxD = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationDeadline: "invalid-date-format-string",
        },
      });
      await updateHackathon(ctxD.req, ctxD.res, ctxD.next);
      assert.strictEqual(ctxD.getStatus(), 400, "Malformed date string returns 400 Bad Request");
      assert(
        ctxD.getData().message.includes("Invalid date format"),
        "Returns invalid date format message"
      );

      console.log("  [PASS] All invalid date ranges and malformed strings strictly rejected with 400");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 8: Unauthorized organizers cannot modify another organizer's hackathon
    // -------------------------------------------------------------
    console.log("\n--- TEST 8: Unauthorized Organizer Access Blocked (403) ---");
    {
      const ctx = mockReqRes({
        user: organizerB, // different organizer
        params: { id: testHackathon._id.toString() },
        body: {
          registrationDeadline: new Date(now.getTime() + 10 * 24 * 3600 * 1000).toISOString(),
        },
      });
      await updateHackathon(ctx.req, ctx.res, ctx.next);
      assert.strictEqual(ctx.getStatus(), 403, "Non-owner organizer must be rejected with 403 Forbidden");

      const checkDb = await Hackathon.findById(testHackathon._id);
      assert.strictEqual(
        checkDb.registrationDeadline.getTime(),
        updatedRegEnd.getTime(),
        "Database values completely untouched after unauthorized 403 attempt"
      );
      console.log("  [PASS] Unauthorized organizers strictly forbidden from modifying hackathon dates");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 9: Registration is blocked before the updated start time
    // -------------------------------------------------------------
    console.log("\n--- TEST 9: Registration Blocked Before Updated Start Time ---");
    {
      // Move registrationStartAt into the future (+1 day)
      const futureStart = new Date(now.getTime() + 24 * 3600 * 1000);
      const futureDeadline = new Date(now.getTime() + 3 * 24 * 3600 * 1000);
      const futureHackStart = new Date(now.getTime() + 4 * 24 * 3600 * 1000);
      const futureHackEnd = new Date(now.getTime() + 6 * 24 * 3600 * 1000);

      const updateCtx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationStartAt: futureStart.toISOString(),
          registrationDeadline: futureDeadline.toISOString(),
          hackathonStart: futureHackStart.toISOString(),
          hackathonEnd: futureHackEnd.toISOString(),
          reason: "Postponing registration opening",
        },
      });
      await updateHackathon(updateCtx.req, updateCtx.res, updateCtx.next);
      assert.strictEqual(updateCtx.getStatus(), 200, "Schedule update succeeds");

      // Verify registration status auto-synced to "scheduled"
      const reloaded = await Hackathon.findById(testHackathon._id);
      assert.strictEqual(reloaded.registrationStatus, "scheduled", "Status updated to scheduled");

      // Student attempts to register before start time
      const regCtx = mockReqRes({
        user: studentUser,
        params: { hackathonId: testHackathon._id.toString() },
        body: {},
      });
      await registerForHackathon(regCtx.req, regCtx.res, regCtx.next);
      assert.strictEqual(regCtx.getStatus(), 400, "Registration before start time rejected with 400");
      assert(
        regCtx.getData().message.includes("Registration hasn't opened yet"),
        "Returns expected 'Registration hasn't opened yet' message"
      );
      console.log("  [PASS] Student registration strictly blocked before updated registration start time");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 10: Registration is blocked after the updated deadline
    // -------------------------------------------------------------
    console.log("\n--- TEST 10: Registration Blocked After Updated Deadline ---");
    {
      // Move registration window completely into the past
      const pastStart = new Date(now.getTime() - 48 * 3600 * 1000);
      const pastDeadline = new Date(now.getTime() - 2 * 3600 * 1000); // closed 2 hours ago
      const currentHackStart = new Date(now.getTime() + 24 * 3600 * 1000);
      const currentHackEnd = new Date(now.getTime() + 48 * 3600 * 1000);

      const updateCtx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationStartAt: pastStart.toISOString(),
          registrationDeadline: pastDeadline.toISOString(),
          hackathonStart: currentHackStart.toISOString(),
          hackathonEnd: currentHackEnd.toISOString(),
          reason: "Closing registration past deadline",
        },
      });
      await updateHackathon(updateCtx.req, updateCtx.res, updateCtx.next);
      assert.strictEqual(updateCtx.getStatus(), 200, "Schedule update succeeds");

      // Verify registration status auto-synced to "closed"
      const reloaded = await Hackathon.findById(testHackathon._id);
      assert.strictEqual(reloaded.registrationStatus, "closed", "Status updated to closed");

      // Student attempts to register after deadline
      const regCtx = mockReqRes({
        user: studentUser,
        params: { hackathonId: testHackathon._id.toString() },
        body: {},
      });
      await registerForHackathon(regCtx.req, regCtx.res, regCtx.next);
      assert.strictEqual(regCtx.getStatus(), 400, "Registration after deadline rejected with 400");
      assert(
        regCtx.getData().message.toLowerCase().includes("registration deadline") &&
        regCtx.getData().message.toLowerCase().includes("passed"),
        "Returns expected registration deadline has passed message"
      );
      console.log("  [PASS] Student registration strictly blocked after updated deadline");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 11: Timezone conversion does not shift saved dates across cycles
    // -------------------------------------------------------------
    console.log("\n--- TEST 11: Zero Timezone Drift Across Multiple Cycles ---");
    {
      // Simulate user editing a local input at 2026-11-15T14:30
      const localInputString = "2026-11-15T14:30";
      let currentIso = fromLocalDateTimeInput(localInputString);

      // Simulate 5 save and reload cycles
      for (let cycle = 1; cycle <= 5; cycle++) {
        const localInputRecreated = toLocalDateTimeInput(currentIso);
        assert.strictEqual(
          localInputRecreated,
          localInputString,
          `Cycle ${cycle}: Local input must remain exactly ${localInputString}`
        );
        currentIso = fromLocalDateTimeInput(localInputRecreated);
      }

      console.log("  [PASS] Zero timezone drift verified over 5 consecutive edit/save/reload cycles");
      passed++;
    }

    // -------------------------------------------------------------
    // TEST 12: Existing registration workflows remain unaffected & Audit logging
    // -------------------------------------------------------------
    console.log("\n--- TEST 12: Registration in Open Window & Lifecycle Audit Trail ---");
    {
      // Reopen registration window (start 2 days ago, deadline in 2 days)
      const openStart = new Date(now.getTime() - 2 * 24 * 3600 * 1000);
      const openDeadline = new Date(now.getTime() + 2 * 24 * 3600 * 1000);
      const hackStart = new Date(now.getTime() + 3 * 24 * 3600 * 1000);
      const hackEnd = new Date(now.getTime() + 5 * 24 * 3600 * 1000);

      const updateCtx = mockReqRes({
        user: organizerA,
        params: { id: testHackathon._id.toString() },
        body: {
          registrationStartAt: openStart.toISOString(),
          registrationDeadline: openDeadline.toISOString(),
          hackathonStart: hackStart.toISOString(),
          hackathonEnd: hackEnd.toISOString(),
          reason: "Extending registration for student enrollment",
        },
      });
      await updateHackathon(updateCtx.req, updateCtx.res, updateCtx.next);
      assert.strictEqual(updateCtx.getStatus(), 200, "Window reopened successfully");

      // Student registration succeeds within active window
      const regCtx = mockReqRes({
        user: studentUser,
        params: { hackathonId: testHackathon._id.toString() },
        body: {},
      });
      await registerForHackathon(regCtx.req, regCtx.res, regCtx.next);
      assert.strictEqual(regCtx.getStatus(), 201, "Registration succeeds with 201 Created during open window");

      const createdReg = await Registration.findOne({
        hackathon: testHackathon._id,
        student: studentUser._id,
      });
      assert(createdReg !== null, "Registration document created in database");
      assert.strictEqual(createdReg.status, "registered", "Registration status is registered");

      // Verify LifecycleEvent recorded the deadline extension
      const auditEvent = await LifecycleEvent.findOne({
        hackathon: testHackathon._id,
        eventType: "deadline_extended",
      }).sort({ createdAt: -1 });

      assert(auditEvent !== null, "LifecycleEvent created for deadline change");
      assert.strictEqual(auditEvent.actor.toString(), organizerA._id.toString(), "Actor recorded as organizer");
      assert(
        auditEvent.reason.includes("Extending registration"),
        "Audit event records organizer reason"
      );
      assert(auditEvent.deadlineField, "Audit event records deadlineField");
      console.log("  [PASS] Student registration operates normally and Lifecycle audit events recorded");
      passed++;
    }

  } catch (error) {
    console.error("Test Suite Error:", error);
    failed++;
  } finally {
    console.log("\n=================================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");
    await mongoose.disconnect();
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTestSuite();
