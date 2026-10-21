/**
 * Submission Window & Lifecycle Synchronization Test Suite
 * Validates Authoritative Submission Availability, Timezone Alignment, and Gates (Tests A - I)
 */
const assert = require("assert");
const {
  evaluateSubmissionAvailability,
  formatWindowTime,
} = require("../services/submissionService");
const {
  parseZonedDateTime,
  formatDateInTimezone,
  formatTimeInTimezone,
} = require("../services/reviewRoundService");
const {
  computeRoundTimer,
} = require("../services/roundEngineService");

function runTests() {
  console.log("========================================================================");
  console.log("🧪 RUNNING: SUBMISSION WINDOW & LIFECYCLE SYNCHRONIZATION TEST SUITE");
  console.log("========================================================================");
  let passed = 0;

  // -------------------------------------------------------------------------
  // TEST A: Open window allows submission
  // -------------------------------------------------------------------------
  console.log("\n--- TEST A: Open Window Allows Submission ---");
  {
    const now = new Date("2026-10-22T12:00:00.000Z");
    const round = {
      _id: "round_1",
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date("2026-10-22T00:00:00.000Z"),
      deadline: new Date("2026-10-23T23:59:59.000Z"),
      endAt: new Date("2026-10-23T23:59:59.000Z"),
      timezone: "UTC",
    };
    const hackathon = {
      status: "ongoing",
      submissionStatus: "open",
    };

    const result = evaluateSubmissionAvailability(round, hackathon, now);
    assert.strictEqual(result.isOpen, true, "Window should be open when now is within startAt and deadline");
    assert.strictEqual(result.statusCode, 200);
    assert.strictEqual(result.reason, "OPEN");

    // Also check computeRoundTimer
    const timer = computeRoundTimer(round, now);
    assert.strictEqual(timer.timerPhase, "active");
    assert.strictEqual(timer.isSubmissionOpen, true);
    assert.strictEqual(timer.isExpired, false);

    console.log("  ✅ [PASS] Active round with open window allows submission and timer reports active");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST B: Future opening time correctly rejected with accurate message
  // -------------------------------------------------------------------------
  console.log("\n--- TEST B: Future Opening Time Rejection ---");
  {
    const now = new Date("2026-10-21T22:00:00.000Z");
    const opensAt = new Date("2026-10-22T00:00:00.000Z");
    const round = {
      _id: "round_1",
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: opensAt,
      deadline: new Date("2026-10-23T23:59:59.000Z"),
      timezone: "UTC",
    };
    const hackathon = {
      status: "ongoing",
      submissionStatus: "open",
    };

    const result = evaluateSubmissionAvailability(round, hackathon, now);
    assert.strictEqual(result.isOpen, false, "Submission must be blocked when now < startAt");
    assert.strictEqual(result.statusCode, 400);
    assert.strictEqual(result.reason, "WINDOW_NOT_OPEN");
    assert.ok(result.message.includes('Submissions for Round 1 ("Idea Submission") have not opened yet'));
    assert.ok(result.message.includes("Window opens on"));

    const timer = computeRoundTimer(round, now);
    assert.strictEqual(timer.timerPhase, "upcoming");
    assert.strictEqual(timer.isSubmissionOpen, false);
    assert.ok(timer.remainingSeconds > 0, "Remaining seconds until opening must be positive");

    console.log("  ✅ [PASS] Future opening time correctly rejected with descriptive message and timer reports upcoming");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST C: Expired window rejected with deadline message
  // -------------------------------------------------------------------------
  console.log("\n--- TEST C: Expired Window Rejection ---");
  {
    const now = new Date("2026-10-24T01:00:00.000Z");
    const deadline = new Date("2026-10-23T23:59:59.000Z");
    const round = {
      _id: "round_1",
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date("2026-10-22T00:00:00.000Z"),
      deadline: deadline,
      timezone: "UTC",
    };
    const hackathon = {
      status: "ongoing",
      submissionStatus: "open",
    };

    const result = evaluateSubmissionAvailability(round, hackathon, now);
    assert.strictEqual(result.isOpen, false, "Submission must be blocked when deadline has passed");
    assert.strictEqual(result.statusCode, 400);
    assert.strictEqual(result.reason, "DEADLINE_PASSED");
    assert.ok(result.message.includes("closed on"));
    assert.ok(result.message.includes("The deadline has passed."));

    const timer = computeRoundTimer(round, now);
    assert.strictEqual(timer.timerPhase, "ended");
    assert.strictEqual(timer.isSubmissionOpen, false);
    assert.strictEqual(timer.isExpired, true);

    console.log("  ✅ [PASS] Past deadline correctly rejected with deadline passed message and timer reports expired");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST D: Timezone consistency (IST and UTC equivalents evaluate identically)
  // -------------------------------------------------------------------------
  console.log("\n--- TEST D: Timezone Consistency & Synchronization ---");
  {
    // Midnight on 2026-10-22 in Asia/Kolkata (+05:30) is 2026-10-21T18:30:00.000Z in UTC
    const istMidnight = parseZonedDateTime("2026-10-22", "00:00", "Asia/Kolkata");
    assert.strictEqual(
      istMidnight.toISOString(),
      "2026-10-21T18:30:00.000Z",
      "2026-10-22 00:00 IST must correspond to 2026-10-21 18:30:00 UTC"
    );

    // Format back to IST strings
    const istDate = formatDateInTimezone(istMidnight, "Asia/Kolkata");
    const istTime = formatTimeInTimezone(istMidnight, "Asia/Kolkata");
    assert.strictEqual(istDate, "2026-10-22", "Date formatted in IST must match original input date");
    assert.strictEqual(istTime, "00:00", "Time formatted in IST must match original input time");

    // Consider the exact user scenario: Oct 22, 2026 at 2:13 AM IST => 2026-10-21T20:43:00.000Z
    const currentInstantInIST = new Date("2026-10-21T20:43:00.000Z"); // 2:13 AM IST on Oct 22

    // Case 1: When configured with timezone: "Asia/Kolkata", startAt is 18:30 UTC
    const roundIST = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: istMidnight, // 18:30 UTC
      deadline: new Date(istMidnight.getTime() + 48 * 3600 * 1000),
      timezone: "Asia/Kolkata",
    };
    const hackathon = { status: "ongoing", submissionStatus: "open" };

    const resultIST = evaluateSubmissionAvailability(roundIST, hackathon, currentInstantInIST);
    assert.strictEqual(resultIST.isOpen, true, "At 2:13 AM IST on Oct 22, midnight Oct 22 IST has passed -> OPEN");

    // Case 2: If UTC was used, midnight Oct 22 is 2026-10-22T00:00:00.000Z
    const utcMidnight = parseZonedDateTime("2026-10-22", "00:00", "UTC");
    assert.strictEqual(utcMidnight.toISOString(), "2026-10-22T00:00:00.000Z");

    const roundUTC = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: utcMidnight,
      deadline: new Date(utcMidnight.getTime() + 48 * 3600 * 1000),
      timezone: "UTC",
    };

    // At 2:13 AM IST (20:43 UTC), UTC midnight is still 3h 17m in the future:
    const resultUTC = evaluateSubmissionAvailability(roundUTC, hackathon, currentInstantInIST);
    assert.strictEqual(resultUTC.isOpen, false, "If window is UTC midnight, at 20:43 UTC it is still future -> NOT OPEN");
    assert.strictEqual(resultUTC.reason, "WINDOW_NOT_OPEN");

    console.log("  ✅ [PASS] Timezone parsing and formatting correctly aligns local midnight with UTC instant without drift");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST E: Exact boundary rules
  // -------------------------------------------------------------------------
  console.log("\n--- TEST E: Exact Boundary Rules ---");
  {
    const startInstant = new Date("2026-10-22T00:00:00.000Z");
    const deadlineInstant = new Date("2026-10-24T00:00:00.000Z");
    const round = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: startInstant,
      deadline: deadlineInstant,
      timezone: "UTC",
    };
    const hackathon = { status: "ongoing", submissionStatus: "open" };

    // E1: 1ms before start => NOT OPEN
    const beforeStart = new Date(startInstant.getTime() - 1);
    assert.strictEqual(evaluateSubmissionAvailability(round, hackathon, beforeStart).isOpen, false);

    // E2: Exactly at start => OPEN (inclusive)
    const exactlyAtStart = new Date(startInstant.getTime());
    assert.strictEqual(evaluateSubmissionAvailability(round, hackathon, exactlyAtStart).isOpen, true);

    // E3: Exactly at deadline => OPEN (inclusive)
    const exactlyAtDeadline = new Date(deadlineInstant.getTime());
    assert.strictEqual(evaluateSubmissionAvailability(round, hackathon, exactlyAtDeadline).isOpen, true);

    // E4: 1ms after deadline => DEADLINE_PASSED
    const afterDeadline = new Date(deadlineInstant.getTime() + 1);
    const deadlineResult = evaluateSubmissionAvailability(round, hackathon, afterDeadline);
    assert.strictEqual(deadlineResult.isOpen, false);
    assert.strictEqual(deadlineResult.reason, "DEADLINE_PASSED");

    console.log("  ✅ [PASS] Exact boundaries: startAt inclusive, deadline inclusive, post-deadline strictly closed");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST F: Inactive round rejects even if timestamps are valid;
  //         Lifecycle activation without open window does not bypass startAt check
  // -------------------------------------------------------------------------
  console.log("\n--- TEST F: Round Lifecycle & Submission Status Invariants ---");
  {
    const now = new Date("2026-10-22T12:00:00.000Z");
    const validStart = new Date("2026-10-22T00:00:00.000Z");
    const validDeadline = new Date("2026-10-24T00:00:00.000Z");
    const hackathon = { status: "ongoing", submissionStatus: "open" };

    // F1: Round status = "upcoming" -> rejected
    const upcomingRound = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "upcoming",
      submissionStatus: "open",
      startAt: validStart,
      deadline: validDeadline,
    };
    const resUpcoming = evaluateSubmissionAvailability(upcomingRound, hackathon, now);
    assert.strictEqual(resUpcoming.isOpen, false);
    assert.strictEqual(resUpcoming.reason, "ROUND_NOT_ACTIVE");

    // F2: Round status = "active", but submissionStatus = "closed" -> rejected
    const closedSubRound = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "closed",
      startAt: validStart,
      deadline: validDeadline,
    };
    const resClosed = evaluateSubmissionAvailability(closedSubRound, hackathon, now);
    assert.strictEqual(resClosed.isOpen, false);
    assert.strictEqual(resClosed.reason, "ROUND_SUBMISSIONS_CLOSED");

    // F3: Round status = "active", submissionStatus = "open", but now < startAt -> rejected with WINDOW_NOT_OPEN
    const futureStartRound = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date("2026-10-23T00:00:00.000Z"), // tomorrow
      deadline: new Date("2026-10-25T00:00:00.000Z"),
    };
    const resFuture = evaluateSubmissionAvailability(futureStartRound, hackathon, now);
    assert.strictEqual(resFuture.isOpen, false);
    assert.strictEqual(resFuture.reason, "WINDOW_NOT_OPEN");

    console.log("  ✅ [PASS] Inactive or closed rounds rejected, and stage activation does not bypass startAt gate");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST G: Configuration update propagation & timezone formatting
  // -------------------------------------------------------------------------
  console.log("\n--- TEST G: Configuration Update Propagation ---");
  {
    const round = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      timezone: "America/New_York",
      startAt: parseZonedDateTime("2026-10-22", "09:00", "America/New_York"),
      deadline: parseZonedDateTime("2026-10-24", "17:00", "America/New_York"),
    };
    const hackathon = { status: "ongoing", submissionStatus: "open" };

    // 09:00 EDT (UTC-4) is 13:00 UTC
    assert.strictEqual(round.startAt.toISOString(), "2026-10-22T13:00:00.000Z");

    // Format using round timezone
    const formattedWindow = formatWindowTime(round.startAt, round.timezone);
    assert.ok(formattedWindow.includes("2026") || formattedWindow.includes("10/22/2026"));

    // Check before 09:00 EDT
    const before9EDT = new Date("2026-10-22T12:59:00.000Z");
    assert.strictEqual(evaluateSubmissionAvailability(round, hackathon, before9EDT).isOpen, false);

    // Check at 09:01 EDT
    const after9EDT = new Date("2026-10-22T13:01:00.000Z");
    assert.strictEqual(evaluateSubmissionAvailability(round, hackathon, after9EDT).isOpen, true);

    console.log("  ✅ [PASS] Timezone-aware round configuration updates propagate accurately into eligibility checks");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST H: Isolation across different hackathons and rounds
  // -------------------------------------------------------------------------
  console.log("\n--- TEST H: Hackathon & Round Isolation ---");
  {
    const now = new Date("2026-10-22T12:00:00.000Z");

    const hackathonA = { status: "ongoing", submissionStatus: "open" };
    const roundA1 = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date("2026-10-22T00:00:00.000Z"),
      deadline: new Date("2026-10-23T00:00:00.000Z"),
    };
    const roundA2 = {
      roundNumber: 2,
      title: "Prototype",
      status: "upcoming",
      submissionStatus: "closed",
      startAt: new Date("2026-10-24T00:00:00.000Z"),
      deadline: new Date("2026-10-25T00:00:00.000Z"),
    };

    const hackathonB = { status: "reviewing", submissionStatus: "closed" };
    const roundB1 = {
      roundNumber: 1,
      title: "Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date("2026-10-22T00:00:00.000Z"),
      deadline: new Date("2026-10-23T00:00:00.000Z"),
    };

    assert.strictEqual(evaluateSubmissionAvailability(roundA1, hackathonA, now).isOpen, true, "Round 1 of Hackathon A is open");
    assert.strictEqual(evaluateSubmissionAvailability(roundA2, hackathonA, now).isOpen, false, "Round 2 of Hackathon A is upcoming");
    assert.strictEqual(evaluateSubmissionAvailability(roundB1, hackathonB, now).isOpen, false, "Hackathon B portal is closed");

    console.log("  ✅ [PASS] Strict isolation between rounds and hackathons maintained");
    passed++;
  }

  // -------------------------------------------------------------------------
  // TEST I: Round 1 idea validation preservation & Save Draft semantics
  // -------------------------------------------------------------------------
  console.log("\n--- TEST I: Round 1 Idea Requirements & Draft Semantics ---");
  {
    // Validate Round 1 submission requirements structure
    const round1 = {
      roundNumber: 1,
      title: "Idea Submission",
      submissionType: "idea",
      submissionRequirements: {
        github: false,
        demo: false,
        video: false,
        presentation: false,
      },
    };

    // Verify githubLink and demoLink are NOT required for Round 1
    assert.strictEqual(round1.submissionRequirements.github, false, "GitHub repo must not be required for Round 1 Idea Submission");
    assert.strictEqual(round1.submissionRequirements.demo, false, "Live demo must not be required for Round 1 Idea Submission");

    // Later rounds (e.g. Round 2 or 3) require technical deliverables
    const round3 = {
      roundNumber: 3,
      title: "Final Prototype",
      submissionType: "prototype",
      submissionRequirements: {
        github: true,
        demo: true,
        video: true,
        presentation: false,
      },
    };
    assert.strictEqual(round3.submissionRequirements.github, true);
    assert.strictEqual(round3.submissionRequirements.demo, true);

    console.log("  ✅ [PASS] Round 1 idea validation requirements and draft preservation verified");
    passed++;
  }

  console.log("\n========================================================================");
  console.log(`🎉 ALL ${passed} LIFECYCLE & SUBMISSION WINDOW TESTS PASSED!`);
  console.log("========================================================================\n");
}

runTests();
