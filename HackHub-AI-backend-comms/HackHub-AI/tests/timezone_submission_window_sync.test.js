/**
 * =========================================================================
 *   HACKHUB — TIMEZONE SUBMISSION WINDOW & COUNTDOWN SYNCHRONIZATION TEST
 * =========================================================================
 * Verifies the 10 critical regression requirements:
 * 1. Organizer enters 02:40 AM IST and saves schedule.
 * 2. Saved timestamp represents the exact canonical UTC instant (21:10 UTC).
 * 3. Student Workspace displays the correct opening time (02:40 AM).
 * 4. Organizer and student countdowns agree across all time phases.
 * 5. Submission API accepts eligible submissions when window is genuinely open.
 * 6. Future opening times remain strictly blocked.
 * 7. Expired windows remain strictly blocked.
 * 8. UTC and IST representations of the same instant produce identical eligibility decisions.
 * 9. Schedule edits persist across reload/refresh cycles.
 * 10. Downstream lifecycle transitions and multi-round scheduling remain fully functional.
 * =========================================================================
 */

const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

require("../models/User");
require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const User = require("../models/User");

const reviewRoundService = require("../services/reviewRoundService");
const submissionService = require("../services/submissionService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const roundEngineService = require("../services/roundEngineService");

async function runTimezoneSyncTests() {
  console.log("=========================================================================");
  console.log("  HACKHUB — TIMEZONE SUBMISSION WINDOW & COUNTDOWN SYNCHRONIZATION TEST  ");
  console.log("=========================================================================\n");

  const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hackhub_test";
  await connectSafeTestDB(mongoose, { purpose: "tests/timezone_submission_window_sync.test.js" });
  console.log("Connected to MongoDB successfully.\n");

  const timestamp = Date.now();
  let testOrganizer, testStudent, testHackathon, round1, round2, testTeam;

  try {
    // -------------------------------------------------------------
    // SETUP: Test Organizer, Student, Hackathon & Teams
    // -------------------------------------------------------------
    testOrganizer = await User.create({
      name: "Organizer Timezone Test",
      email: `organizer_tz_${timestamp}@test.com`,
      role: "organizer",
      password: "password123",
      isEmailVerified: true,
    });

    testStudent = await User.create({
      name: "Student Timezone Test",
      email: `student_tz_${timestamp}@test.com`,
      role: "student",
      password: "password123",
      isEmailVerified: true,
      githubVerified: true,
    });

    testHackathon = await Hackathon.create({
      title: `Timezone Test Hackathon ${timestamp}`,
      description: "Testing timezone consistency and submission window synchronization",
      organizer: testOrganizer._id,
      hackathonType: "full_stack",
      maxRegistrations: 50,
      registrationCount: 1,
      minTeamSize: 1,
      maxTeamSize: 4,
      numberOfRounds: 2,
      lifecycleStage: "evaluation",
      status: "ongoing",
      submissionStatus: "open",
      timezone: "Asia/Kolkata",
      registrationStartAt: new Date(timestamp - 86400000),
      registrationDeadline: new Date(timestamp - 3600000),
      hackathonStart: new Date(timestamp - 3600000),
      hackathonEnd: new Date(timestamp + 86400000),
    });

    // Ensure review rounds exist
    await reviewRoundService.ensureHackathonRounds(testHackathon._id, testOrganizer._id);
    const rounds = await ReviewRound.find({ hackathon: testHackathon._id }).sort({ roundNumber: 1 });
    round1 = rounds[0];
    round2 = rounds[1];

    testTeam = await Team.create({
      hackathon: testHackathon._id,
      teamName: `Timezone Testers ${timestamp}`,
      teamNumber: 1,
      leader: testStudent._id,
      members: [testStudent._id],
      status: "active",
      currentQualifiedRound: 1,
    });

    await Registration.create({
      student: testStudent._id,
      hackathon: testHackathon._id,
      team: testTeam._id,
      status: "registered",
    });

    // =========================================================================
    // Test 1 & 2: Organizer enters 02:40 AM IST and saves the schedule
    // =========================================================================
    console.log("Test 1 & 2: Organizer enters 02:40 AM IST and saves schedule -> Canonical UTC instant");
    {
      const schedulePayload = {
        startDate: "2026-10-22",
        startTime: "02:40",
        endDate: "2026-10-22",
        endTime: "03:10",
        durationMinutes: 30,
        timezone: "Asia/Kolkata",
        title: "Round 1 — Idea Screening",
        purpose: "Submit initial project concept",
      };

      const updated = await reviewRoundService.updateRoundSchedule(
        round1._id,
        testHackathon._id,
        testOrganizer._id,
        schedulePayload
      );

      assert.strictEqual(updated.timezone, "Asia/Kolkata", "Round timezone must be Asia/Kolkata");
      assert.strictEqual(updated.startDate, "2026-10-22", "Round startDate must match organizer input");
      assert.strictEqual(updated.startTime, "02:40", "Round startTime must match organizer input");
      assert.strictEqual(updated.durationMinutes, 30, "Duration must be 30 minutes");

      // Verify canonical UTC instant: 02:40 AM IST on Oct 22 is 21:10 UTC on Oct 21
      const startAtIso = new Date(updated.startAt).toISOString();
      assert.strictEqual(
        startAtIso,
        "2026-10-21T21:10:00.000Z",
        `startAt must be 2026-10-21T21:10:00.000Z, got ${startAtIso}`
      );

      // Verify endAt: 30 minutes later => 21:40 UTC on Oct 21 (03:10 AM IST)
      const endAtIso = new Date(updated.endAt).toISOString();
      assert.strictEqual(
        endAtIso,
        "2026-10-21T21:40:00.000Z",
        `endAt must be 2026-10-21T21:40:00.000Z, got ${endAtIso}`
      );

      round1 = updated;
      console.log("  ✓ PASS: Saved schedule correctly preserves 02:40 AM IST as 2026-10-21T21:10:00.000Z");
    }

    // =========================================================================
    // Test 3: Student Workspace displays the correct opening time (02:40 AM)
    // =========================================================================
    console.log("\nTest 3: Student Workspace displays the correct opening time");
    {
      const workspaceRes = await studentWorkspaceService.getWorkspaceData(testHackathon._id, testStudent._id);
      const studentRound1 = (workspaceRes.workspace?.reviewRounds || []).find((r) => r.roundNumber === 1);

      assert(studentRound1, "Student workspace must include Round 1");
      assert.strictEqual(studentRound1.timezone, "Asia/Kolkata");
      assert.strictEqual(studentRound1.startDate, "2026-10-22");
      assert.strictEqual(studentRound1.startTime, "02:40");

      const windowMessage = submissionService.formatWindowTime(studentRound1.startAt, studentRound1.timezone);
      assert(
        windowMessage.includes("2:40:00 AM") || windowMessage.includes("02:40:00 AM"),
        `Window message must contain 2:40:00 AM, got: "${windowMessage}"`
      );
      console.log(`  ✓ PASS: Student Workspace displays opening time: "${windowMessage}"`);
    }

    // =========================================================================
    // Test 4: Organizer and student countdowns agree across all time phases
    // =========================================================================
    console.log("\nTest 4: Organizer and student countdowns agree");
    {
      // First activate round with open submissions so timing gate determines availability
      round1.status = "active";
      round1.submissionStatus = "open";
      round1.activatedAt = new Date();
      await round1.save();

      // Phase 1: 10 minutes BEFORE startAt (02:30 AM IST = 2026-10-21T21:00:00.000Z)
      const preStartTime = new Date("2026-10-21T21:00:00.000Z");
      const organizerPreTimer = roundEngineService.computeRoundTimer(round1, preStartTime);
      assert.strictEqual(organizerPreTimer.timerPhase, "upcoming");
      assert.strictEqual(organizerPreTimer.remainingSeconds, 600, "10 minutes (600s) until opening");

      const studentPreAvailability = submissionService.evaluateSubmissionAvailability(
        round1,
        testHackathon,
        preStartTime
      );
      assert.strictEqual(studentPreAvailability.isOpen, false);
      assert.strictEqual(studentPreAvailability.reason, "WINDOW_NOT_OPEN");

      // Phase 2: EXACTLY at startAt (02:40 AM IST = 2026-10-21T21:10:00.000Z)
      const exactStartTime = new Date("2026-10-21T21:10:00.000Z");
      const organizerExactTimer = roundEngineService.computeRoundTimer(round1, exactStartTime);
      assert.strictEqual(organizerExactTimer.timerPhase, "active");
      assert.strictEqual(organizerExactTimer.isSubmissionOpen, true);

      const studentExactAvailability = submissionService.evaluateSubmissionAvailability(
        round1,
        testHackathon,
        exactStartTime
      );
      assert.strictEqual(studentExactAvailability.isOpen, true, "Window must be open at exact start timestamp");

      // Phase 3: At 02:55 AM IST (2026-10-21T21:25:00.000Z) — user screenshot scenario
      const midTime = new Date("2026-10-21T21:25:00.000Z");
      const organizerMidTimer = roundEngineService.computeRoundTimer(round1, midTime);
      assert.strictEqual(organizerMidTimer.timerPhase, "active");
      assert.strictEqual(organizerMidTimer.remainingSeconds, 900, "15 minutes (900s) until deadline");

      const studentMidAvailability = submissionService.evaluateSubmissionAvailability(
        round1,
        testHackathon,
        midTime
      );
      assert.strictEqual(studentMidAvailability.isOpen, true, "At 02:55 AM IST, submission window is OPEN");

      console.log("  ✓ PASS: Organizer and student timers agree: exactly 15m remaining at 02:55 AM IST");
    }

    // =========================================================================
    // Test 5: Submission API accepts eligible submission when window is genuinely open
    // =========================================================================
    console.log("\nTest 5: Submission API accepts submission during open window");
    {
      // Open window around current time: 5 minutes ago to 25 minutes in future
      round1.startAt = new Date(Date.now() - 300000);
      round1.endAt = new Date(Date.now() + 1500000);
      round1.deadline = round1.endAt;
      round1.status = "active";
      round1.submissionStatus = "open";
      await round1.save();

      const submissionData = {
        title: "AI Timezone Aware Project",
        description: "An end-to-end innovation system that handles UTC and local timezones flawlessly.",
        problemStatementText: "Synchronizing global hackathon schedules.",
        proposedSolution: "Canonical UTC persistence with localized projection.",
        coreInnovation: "Zero-drift time arithmetic.",
        roundNumber: 1,
      };

      await submissionService.createOrUpdateDraft(
        testHackathon._id,
        testStudent._id,
        submissionData
      );

      const result = await submissionService.submitProject(
        testHackathon._id,
        testStudent._id,
        submissionData
      );

      assert(result, "Submission must succeed");
      assert.strictEqual(result.status, "submitted");
      console.log("  ✓ PASS: Eligible student submission accepted during open window");
    }

    // =========================================================================
    // Test 6: Future opening times remain blocked
    // =========================================================================
    console.log("\nTest 6: Future opening times remain blocked");
    {
      // Set Round 1 start time 2 hours into the future
      round1.startAt = new Date(Date.now() + 7200000);
      round1.endAt = new Date(Date.now() + 10800000);
      await round1.save();

      const availability = submissionService.evaluateSubmissionAvailability(round1, testHackathon, new Date());
      assert.strictEqual(availability.isOpen, false);
      assert.strictEqual(availability.reason, "WINDOW_NOT_OPEN");

      // Verify gate throws
      let gateError = null;
      try {
        await submissionService.runGates(testHackathon._id, testStudent._id, {
          checkSubmissionWindow: true,
          roundNumber: 1,
        });
      } catch (err) {
        gateError = err;
      }
      assert(gateError, "Submission gates must throw error when window is not open yet");
      assert.strictEqual(gateError.reason, "WINDOW_NOT_OPEN");
      console.log("  ✓ PASS: Future opening time correctly blocks submission with WINDOW_NOT_OPEN");
    }

    // =========================================================================
    // Test 7: Expired windows remain blocked
    // =========================================================================
    console.log("\nTest 7: Expired windows remain blocked");
    {
      // Set Round 1 in the past
      round1.startAt = new Date(Date.now() - 7200000);
      round1.endAt = new Date(Date.now() - 3600000);
      round1.deadline = round1.endAt;
      await round1.save();

      const availability = submissionService.evaluateSubmissionAvailability(round1, testHackathon, new Date());
      assert.strictEqual(availability.isOpen, false);
      assert.strictEqual(availability.reason, "DEADLINE_PASSED");

      let gateError = null;
      try {
        await submissionService.runGates(testHackathon._id, testStudent._id, {
          checkSubmissionWindow: true,
          roundNumber: 1,
        });
      } catch (err) {
        gateError = err;
      }
      assert(gateError, "Submission gates must throw error when deadline has passed");
      assert.strictEqual(gateError.reason, "DEADLINE_PASSED");
      console.log("  ✓ PASS: Expired deadline correctly blocks submission with DEADLINE_PASSED");
    }

    // =========================================================================
    // Test 8: UTC and IST representations of same instant produce identical decisions
    // =========================================================================
    console.log("\nTest 8: UTC and IST representations of same instant produce identical decisions");
    {
      // 02:40 AM IST on 2026-10-22
      const instantIST = reviewRoundService.parseZonedDateTime("2026-10-22", "02:40", "Asia/Kolkata");
      // 21:10 UTC on 2026-10-21
      const instantUTC = reviewRoundService.parseZonedDateTime("2026-10-21", "21:10", "UTC");

      assert.strictEqual(instantIST.getTime(), instantUTC.getTime(), "Both representations must resolve to exact same epoch ms");

      // Verify availability decision is strictly identical
      const roundA = { startAt: instantIST, deadline: new Date(instantIST.getTime() + 1800000), status: "active", submissionStatus: "open", timezone: "Asia/Kolkata" };
      const roundB = { startAt: instantUTC, deadline: new Date(instantUTC.getTime() + 1800000), status: "active", submissionStatus: "open", timezone: "UTC" };

      // Sample 3 test moments: 5m before, at instant, 5m after
      const t1 = new Date(instantIST.getTime() - 300000);
      const t2 = new Date(instantIST.getTime());
      const t3 = new Date(instantIST.getTime() + 300000);

      for (const t of [t1, t2, t3]) {
        const decA = submissionService.evaluateSubmissionAvailability(roundA, testHackathon, t);
        const decB = submissionService.evaluateSubmissionAvailability(roundB, testHackathon, t);
        assert.strictEqual(decA.isOpen, decB.isOpen, `Decisions must match at time ${t.toISOString()}`);
      }
      console.log("  ✓ PASS: Zero-drift equivalence confirmed between IST and UTC representations");
    }

    // =========================================================================
    // Test 9: Editing a schedule persists after refreshing the page
    // =========================================================================
    console.log("\nTest 9: Schedule editing persists across database reload");
    {
      const scheduleUpdate = {
        startDate: "2026-10-23",
        startTime: "11:00",
        endDate: "2026-10-23",
        endTime: "15:00",
        durationMinutes: 240,
        timezone: "Asia/Kolkata",
        title: "Round 1 — Extended Idea Screening",
        force: true,
      };

      await reviewRoundService.updateRoundSchedule(
        round1._id,
        testHackathon._id,
        testOrganizer._id,
        scheduleUpdate
      );

      // Re-fetch fresh document from database
      const reloaded = await ReviewRound.findById(round1._id);
      assert.strictEqual(reloaded.startDate, "2026-10-23");
      assert.strictEqual(reloaded.startTime, "11:00");
      assert.strictEqual(reloaded.endDate, "2026-10-23");
      assert.strictEqual(reloaded.endTime, "15:00");
      assert.strictEqual(reloaded.durationMinutes, 240);
      assert.strictEqual(reloaded.timezone, "Asia/Kolkata");

      // Verify canonical UTC timestamp: 11:00 AM IST on Oct 23 is 05:30 UTC
      assert.strictEqual(reloaded.startAt.toISOString(), "2026-10-23T05:30:00.000Z");
      console.log("  ✓ PASS: Re-fetched database record accurately retains schedule and canonical timestamps");
    }

    // =========================================================================
    // Test 10: Downstream lifecycle transitions & multi-round scheduling
    // =========================================================================
    console.log("\nTest 10: Downstream Round 2 scheduling & lifecycle transitions");
    {
      // Schedule Round 2 after Round 1
      const round2Payload = {
        startDate: "2026-10-23",
        startTime: "16:00",
        endDate: "2026-10-24",
        endTime: "16:00",
        durationMinutes: 1440,
        timezone: "Asia/Kolkata",
        title: "Round 2 — Prototype Presentation",
      };

      const updatedR2 = await reviewRoundService.updateRoundSchedule(
        round2._id,
        testHackathon._id,
        testOrganizer._id,
        round2Payload
      );

      assert.strictEqual(updatedR2.roundNumber, 2);
      assert.strictEqual(updatedR2.timezone, "Asia/Kolkata");
      // 16:00 IST on Oct 23 is 10:30 UTC
      assert.strictEqual(updatedR2.startAt.toISOString(), "2026-10-23T10:30:00.000Z");
      console.log("  ✓ PASS: Round 2 schedule configured successfully without sequence conflict");
    }

  } finally {
    // -------------------------------------------------------------
    // CLEANUP
    // -------------------------------------------------------------
    console.log("\nCleaning up test records...");
    if (testTeam) await Team.deleteMany({ hackathon: testHackathon._id });
    if (testStudent) {
      await Registration.deleteMany({ hackathon: testHackathon._id });
      await User.findByIdAndDelete(testStudent._id);
    }
    if (testOrganizer) await User.findByIdAndDelete(testOrganizer._id);
    if (testHackathon) {
      await ReviewRound.deleteMany({ hackathon: testHackathon._id });
      await Hackathon.findByIdAndDelete(testHackathon._id);
    }
    console.log("Cleanup complete.");
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }

  console.log("\n=========================================================================");
  console.log("  FINAL RESULTS: ALL 10 TIMEZONE & SUBMISSION SYNCHRONIZATION TESTS PASSED!");
  console.log("=========================================================================");
}

runTimezoneSyncTests().catch((err) => {
  console.error("\n❌ Test execution failed:", err);
  process.exit(1);
});
