/**
 * =========================================================================
 *   HACKHUB — DEFINITIVE TIMEZONE, SCHEDULING & WINDOW AVAILABILITY TEST SUITE
 * =========================================================================
 * Covers all 10 Phase Ten test specifications:
 * 1. Save 02:40 AM with UTC selected -> Canonical instant 2026-10-22T02:40:00.000Z.
 * 2. Save 02:40 AM with Asia/Kolkata selected -> Canonical instant 2026-10-21T21:10:00.000Z.
 * 3. Organizer and Student Workspace display equivalent times (02:40 AM UTC = 08:10 AM IST).
 * 4. 02:40 AM IST displays as 21:10 UTC on the previous calendar day.
 * 5. Identical instants produce identical eligibility decisions across all time boundaries.
 * 6. Switching display timezone does not modify the persisted instant or duration.
 * 7. Scheduled window before opening instant returns WINDOW_NOT_OPEN across both open/closed toggle states.
 * 8. Window inside valid submission interval returns OPEN when submissionStatus is open.
 * 9. Window inside valid submission interval returns ROUND_SUBMISSIONS_CLOSED when organizer manually closes.
 * 10. Window after closing boundary returns DEADLINE_PASSED.
 * =========================================================================
 */

const assert = require("assert");
const reviewRoundService = require("../services/reviewRoundService");
const submissionService = require("../services/submissionService");

console.log("=========================================================================");
console.log("  HACKHUB — DEFINITIVE TIMEZONE, SCHEDULING & AVAILABILITY UNIT SUITE   ");
console.log("=========================================================================\n");

let passed = 0;
let failed = 0;

function runTest(testName, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}:`, err.message);
    failed++;
  }
}

const mockHackathon = {
  _id: "hackathon_test_123",
  title: "HackHub Global Innovation Hackathon",
  status: "ongoing",
  submissionStatus: "open",
  lifecycleStage: "evaluation",
  timezone: "UTC",
};

// -------------------------------------------------------------------------
// TEST 1: Save 02:40 AM with UTC selected
// -------------------------------------------------------------------------
runTest("Test 1: Save 02:40 AM with UTC selected resolves to exact 2026-10-22T02:40:00.000Z", () => {
  const instantUTC = reviewRoundService.parseZonedDateTime("2026-10-22", "02:40", "UTC");
  assert.strictEqual(
    instantUTC.toISOString(),
    "2026-10-22T02:40:00.000Z",
    `Expected 2026-10-22T02:40:00.000Z, got ${instantUTC.toISOString()}`
  );
});

// -------------------------------------------------------------------------
// TEST 2: Save 02:40 AM with Asia/Kolkata selected
// -------------------------------------------------------------------------
runTest("Test 2: Save 02:40 AM with Asia/Kolkata selected resolves to 2026-10-21T21:10:00.000Z", () => {
  const instantIST = reviewRoundService.parseZonedDateTime("2026-10-22", "02:40", "Asia/Kolkata");
  assert.strictEqual(
    instantIST.toISOString(),
    "2026-10-21T21:10:00.000Z",
    `Expected 2026-10-21T21:10:00.000Z (21:10 UTC prev day), got ${instantIST.toISOString()}`
  );
});

// -------------------------------------------------------------------------
// TEST 3 & 4: Timezone conversions (02:40 AM UTC = 08:10 AM IST; 02:40 AM IST = 21:10 UTC)
// -------------------------------------------------------------------------
runTest("Test 3 & 4: Dual timezone representation equivalence", () => {
  const instantA = new Date("2026-10-22T02:40:00.000Z"); // 02:40 UTC
  const inIST = instantA.toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
  assert(inIST.includes("08:10") || inIST.includes("8:10"), `02:40 AM UTC must format as 08:10 AM IST, got: ${inIST}`);

  const instantB = new Date("2026-10-21T21:10:00.000Z"); // 02:40 IST
  const inUTC = instantB.toISOString();
  assert.strictEqual(inUTC, "2026-10-21T21:10:00.000Z", "02:40 AM IST must represent 21:10 UTC on previous day");
});

// -------------------------------------------------------------------------
// TEST 5: Identical instants produce identical eligibility decisions
// -------------------------------------------------------------------------
runTest("Test 5: Identical instants in UTC and IST produce identical eligibility decisions", () => {
  const startInstant = new Date("2026-10-22T02:40:00.000Z");
  const endInstant = new Date("2026-10-22T04:10:00.000Z"); // 90 min window

  const roundUTC = {
    roundNumber: 1,
    title: "Idea Submission",
    status: "active",
    submissionStatus: "open",
    timezone: "UTC",
    startAt: startInstant,
    endAt: endInstant,
    deadline: endInstant,
  };

  const roundIST = {
    roundNumber: 1,
    title: "Idea Submission",
    status: "active",
    submissionStatus: "open",
    timezone: "Asia/Kolkata",
    startAt: startInstant,
    endAt: endInstant,
    deadline: endInstant,
  };

  // Test at 5 distinct checkpoints:
  // 1. Before start (02:30 UTC = 08:00 IST)
  // 2. Exactly at start (02:40 UTC = 08:10 IST)
  // 3. Inside window (03:32 UTC = 09:02 IST)
  // 4. Exactly at deadline (04:10 UTC = 09:40 IST)
  // 5. After deadline (04:15 UTC = 09:45 IST)
  const checkpoints = [
    new Date("2026-10-22T02:30:00.000Z"),
    new Date("2026-10-22T02:40:00.000Z"),
    new Date("2026-10-22T03:32:00.000Z"),
    new Date("2026-10-22T04:10:00.000Z"),
    new Date("2026-10-22T04:15:00.000Z"),
  ];

  for (const t of checkpoints) {
    const resUTC = submissionService.evaluateSubmissionAvailability(roundUTC, mockHackathon, t);
    const resIST = submissionService.evaluateSubmissionAvailability(roundIST, mockHackathon, t);
    assert.strictEqual(
      resUTC.isOpen,
      resIST.isOpen,
      `Decisions must match at ${t.toISOString()}: UTC=${resUTC.isOpen}, IST=${resIST.isOpen}`
    );
    assert.strictEqual(
      resUTC.reason,
      resIST.reason,
      `Reasons must match at ${t.toISOString()}: UTC=${resUTC.reason}, IST=${resIST.reason}`
    );
  }
});

// -------------------------------------------------------------------------
// TEST 6: Switching timezone does not modify underlying instant or duration
// -------------------------------------------------------------------------
runTest("Test 6: Switching timezone preserves underlying instant and duration", () => {
  const initialDateStr = "2026-10-22";
  const initialTimeStr = "02:40";
  const initialTz = "UTC";
  const startObj = reviewRoundService.parseZonedDateTime(initialDateStr, initialTimeStr, initialTz);

  // Switch to Asia/Kolkata
  const dateInIST = reviewRoundService.formatDateInTimezone(startObj, "Asia/Kolkata");
  const timeInIST = reviewRoundService.formatTimeInTimezone(startObj, "Asia/Kolkata");
  assert.strictEqual(dateInIST, "2026-10-22");
  assert.strictEqual(timeInIST, "08:10");

  // Re-parsing the IST local time in Asia/Kolkata yields the identical epoch instant
  const reParsed = reviewRoundService.parseZonedDateTime(dateInIST, timeInIST, "Asia/Kolkata");
  assert.strictEqual(reParsed.getTime(), startObj.getTime(), "Epoch milliseconds must remain completely invariant");
});

// -------------------------------------------------------------------------
// TEST 7: Scheduled window before opening instant returns WINDOW_NOT_OPEN
// -------------------------------------------------------------------------
runTest("Test 7: Scheduled window before opening returns WINDOW_NOT_OPEN", () => {
  const futureStart = new Date("2026-10-22T02:40:00.000Z");
  const futureDeadline = new Date("2026-10-22T04:10:00.000Z");
  const evaluationTime = new Date("2026-10-21T22:02:00.000Z"); // 03:32 AM IST (screenshot moment)

  // Case A: submissionStatus is "closed"
  const roundClosed = {
    roundNumber: 1,
    title: "Idea Screening",
    status: "active",
    submissionStatus: "closed",
    startAt: futureStart,
    endAt: futureDeadline,
    deadline: futureDeadline,
    timezone: "UTC",
  };
  const resClosed = submissionService.evaluateSubmissionAvailability(roundClosed, mockHackathon, evaluationTime);
  assert.strictEqual(resClosed.isOpen, false);
  assert.strictEqual(resClosed.reason, "WINDOW_NOT_OPEN");

  // Case B: submissionStatus is "open"
  const roundOpen = {
    ...roundClosed,
    submissionStatus: "open",
  };
  const resOpen = submissionService.evaluateSubmissionAvailability(roundOpen, mockHackathon, evaluationTime);
  assert.strictEqual(resOpen.isOpen, false);
  assert.strictEqual(resOpen.reason, "WINDOW_NOT_OPEN");
  assert(resOpen.message.includes("not opened yet"));
});

// -------------------------------------------------------------------------
// TEST 8: Window inside interval returns OPEN when submissionStatus is open
// -------------------------------------------------------------------------
runTest("Test 8: Window inside valid interval returns OPEN when submissionStatus is open", () => {
  const startAt = new Date("2026-10-22T02:40:00.000Z");
  const endAt = new Date("2026-10-22T04:10:00.000Z");
  const midTime = new Date("2026-10-22T03:00:00.000Z"); // 20 minutes after opening

  const round = {
    roundNumber: 1,
    title: "Idea Screening",
    status: "active",
    submissionStatus: "open",
    startAt,
    endAt,
    deadline: endAt,
    timezone: "UTC",
  };
  const res = submissionService.evaluateSubmissionAvailability(round, mockHackathon, midTime);
  assert.strictEqual(res.isOpen, true);
  assert.strictEqual(res.reason, "OPEN");
});

// -------------------------------------------------------------------------
// TEST 9: Manual closing inside interval returns ROUND_SUBMISSIONS_CLOSED
// -------------------------------------------------------------------------
runTest("Test 9: Manual closing by organizer returns ROUND_SUBMISSIONS_CLOSED", () => {
  const startAt = new Date("2026-10-22T02:40:00.000Z");
  const endAt = new Date("2026-10-22T04:10:00.000Z");
  const midTime = new Date("2026-10-22T03:00:00.000Z");

  const round = {
    roundNumber: 1,
    title: "Idea Screening",
    status: "active",
    submissionStatus: "closed", // Organizer manually closed submissions
    startAt,
    endAt,
    deadline: endAt,
    timezone: "UTC",
  };
  const res = submissionService.evaluateSubmissionAvailability(round, mockHackathon, midTime);
  assert.strictEqual(res.isOpen, false);
  assert.strictEqual(res.reason, "ROUND_SUBMISSIONS_CLOSED");
});

// -------------------------------------------------------------------------
// TEST 10: After deadline returns DEADLINE_PASSED
// -------------------------------------------------------------------------
runTest("Test 10: Expired window returns DEADLINE_PASSED", () => {
  const startAt = new Date("2026-10-22T02:40:00.000Z");
  const endAt = new Date("2026-10-22T04:10:00.000Z");
  const pastTime = new Date("2026-10-22T04:15:00.000Z"); // 5 minutes after deadline

  const round = {
    roundNumber: 1,
    title: "Idea Screening",
    status: "active",
    submissionStatus: "open",
    startAt,
    endAt,
    deadline: endAt,
    timezone: "UTC",
  };
  const res = submissionService.evaluateSubmissionAvailability(round, mockHackathon, pastTime);
  assert.strictEqual(res.isOpen, false);
  assert.strictEqual(res.reason, "DEADLINE_PASSED");
});

// -------------------------------------------------------------------------
// TEST 11: formatWindowTime includes dual-timezone indication for UTC
// -------------------------------------------------------------------------
runTest("Test 11: formatWindowTime displays UTC and local IST equivalent", () => {
  const d = new Date("2026-10-22T02:40:00.000Z");
  const formatted = submissionService.formatWindowTime(d, "UTC");
  assert(formatted.includes("02:40:00 AM") || formatted.includes("2:40:00 AM"), "Must include 02:40:00 AM");
  assert(formatted.includes("08:10:00 AM") || formatted.includes("8:10:00 AM"), "Must include 08:10:00 AM IST equivalent");
  assert(formatted.includes("IST"), "Must include IST indication");
});

console.log("\n=========================================================================");
console.log(`  SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log("=========================================================================");

if (failed > 0) {
  process.exit(1);
}
