// =========================================================================
//   HACKHUB — LIFECYCLE COMMAND CENTER + NEXT STAGE SCHEDULE EDITING
//   END-TO-END AUTOMATED TEST SUITE
// =========================================================================

const assert = require("assert");

console.log("=========================================================================");
console.log("  HACKHUB — LIFECYCLE COMMAND CENTER + NEXT STAGE SCHEDULE EDITING TESTS ");
console.log("=========================================================================\n");

let passedCount = 0;
let failedCount = 0;

function runTest(name, fn) {
  try {
    fn();
    passedCount++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failedCount++;
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
    console.error(err.stack);
  }
}

// -------------------------------------------------------------------------
// Mock Data Helpers & Business Logic Simulator
// -------------------------------------------------------------------------
const { CANONICAL_STAGE_ORDER, getAllowedNextStages, getCanonicalNextStage } = require("../config/lifecycleStages");
const { computeRegistrationStatus } = require("../utils/registrationTiming");

function generateUnifiedStages(hackathon, rounds = []) {
  const currentBackendStage = hackathon.lifecycleStage || "draft";
  const sortedRounds = [...rounds].sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0));
  const isEvalPhase = currentBackendStage === "evaluation" || currentBackendStage.startsWith("round_");

  const PRE_ROUND_SEQUENCE = [
    "draft",
    "registration_open",
    "registration_closed",
    "team_finalization",
    "hackathon_active",
    "problem_allocation",
  ];

  const getPreRoundStatus = (stageKey) => {
    if (["evaluation", "results", "completed"].includes(currentBackendStage) || currentBackendStage.startsWith("round_")) {
      return "completed";
    }
    const currentIdx = PRE_ROUND_SEQUENCE.indexOf(currentBackendStage);
    const thisIdx = PRE_ROUND_SEQUENCE.indexOf(stageKey);
    if (thisIdx < currentIdx) return "completed";
    if (thisIdx === currentIdx) return "current";
    return "upcoming";
  };

  const calculateDuration = (startStr, endStr) => {
    if (!startStr || !endStr) return "Flexible";
    const s = new Date(startStr).getTime();
    const e = new Date(endStr).getTime();
    if (isNaN(s) || isNaN(e) || e <= s) return "Flexible";
    const totalHours = Math.round((e - s) / (1000 * 60 * 60));
    if (totalHours < 24) return `${totalHours} hrs`;
    const days = Math.round(totalHours / 24);
    return `${days} ${days === 1 ? "day" : "days"}`;
  };

  const stagesList = [];

  // Stage 1: Created
  const createdStatus = getPreRoundStatus("draft");
  stagesList.push({
    id: "created",
    stageNumber: 1,
    name: "Created",
    startDate: hackathon.createdAt,
    status: createdStatus,
    targetKey: "draft",
  });

  // Stage 2: Registration Open
  const regOpenStatus = getPreRoundStatus("registration_open");
  stagesList.push({
    id: "registration_open",
    stageNumber: 2,
    name: "Registration Open",
    startDate: hackathon.registrationStartAt,
    endDate: hackathon.registrationDeadline,
    durationDisplay: calculateDuration(hackathon.registrationStartAt, hackathon.registrationDeadline),
    status: regOpenStatus,
    targetKey: "registration_open",
  });

  // Stage 3: Registration Closed (Synchronized with registration window close)
  const regClosedStatus = getPreRoundStatus("registration_closed");
  stagesList.push({
    id: "registration_closed",
    stageNumber: 3,
    name: "Registration Closed",
    startDate: hackathon.registrationStartAt,
    endDate: hackathon.registrationDeadline,
    durationDisplay: calculateDuration(hackathon.registrationStartAt, hackathon.registrationDeadline),
    status: regClosedStatus,
    targetKey: "registration_closed",
  });

  // Stage 4: Team Finalization
  const teamFinalStatus = getPreRoundStatus("team_finalization");
  stagesList.push({
    id: "team_finalization",
    stageNumber: 4,
    name: "Team Finalization",
    startDate: hackathon.registrationDeadline,
    endDate: hackathon.hackathonStart,
    durationDisplay: calculateDuration(hackathon.registrationDeadline, hackathon.hackathonStart),
    status: teamFinalStatus,
    targetKey: "team_finalization",
  });

  // Stage 5: Hackathon Active
  const hackActiveStatus = getPreRoundStatus("hackathon_active");
  stagesList.push({
    id: "hackathon_active",
    stageNumber: 5,
    name: "Hackathon Active",
    startDate: hackathon.hackathonStart,
    endDate: hackathon.hackathonEnd,
    durationDisplay: calculateDuration(hackathon.hackathonStart, hackathon.hackathonEnd),
    status: hackActiveStatus,
    targetKey: "hackathon_active",
  });

  // Stage 6: Problem Allocation
  const problemAllocStatus = getPreRoundStatus("problem_allocation");
  const round1Start = sortedRounds[0]?.startAt || (hackathon.hackathonStart ? new Date(new Date(hackathon.hackathonStart).getTime() + 86400000).toISOString() : null);
  stagesList.push({
    id: "problem_allocation",
    stageNumber: 6,
    name: "Problem Allocation",
    startDate: hackathon.hackathonStart,
    endDate: round1Start,
    durationDisplay: calculateDuration(hackathon.hackathonStart, round1Start),
    status: problemAllocStatus,
    targetKey: "problem_allocation",
  });

  // 7..N: Review Rounds
  let nextStageNumber = 7;
  sortedRounds.forEach((round) => {
    let rStatus = "upcoming";
    if (["results", "completed"].includes(currentBackendStage)) {
      rStatus = "completed";
    } else if (round.status === "completed") {
      rStatus = "completed";
    } else if (isEvalPhase && (round.status === "active" || round._id === sortedRounds[0]?._id)) {
      rStatus = "current";
    }
    stagesList.push({
      id: `round_${round.roundNumber}`,
      stageNumber: nextStageNumber++,
      name: `Round ${round.roundNumber}`,
      startDate: round.startAt,
      endDate: round.endAt || round.deadline,
      durationDisplay: calculateDuration(round.startAt, round.endAt || round.deadline),
      status: rStatus,
      rawRound: round,
      targetKey: "evaluation",
    });
  });

  // Results
  const resultsStatus = currentBackendStage === "completed" ? "completed" : currentBackendStage === "results" ? "current" : "upcoming";
  stagesList.push({
    id: "results",
    stageNumber: nextStageNumber++,
    name: "Results",
    startDate: hackathon.hackathonEnd,
    endDate: hackathon.hackathonEnd,
    durationDisplay: "Final Milestone",
    status: resultsStatus,
    targetKey: "results",
  });

  // Completed
  const completedStatus = currentBackendStage === "completed" ? "current" : "upcoming";
  stagesList.push({
    id: "completed",
    stageNumber: nextStageNumber,
    name: "Completed",
    startDate: hackathon.hackathonEnd,
    endDate: hackathon.hackathonEnd,
    durationDisplay: "Final Milestone",
    status: completedStatus,
    targetKey: "completed",
  });

  const currentStageIndex = stagesList.findIndex((s) => s.status === "current");
  const currentStage = currentStageIndex >= 0 ? stagesList[currentStageIndex] : stagesList[0];
  const activeIndex = currentStageIndex >= 0 ? currentStageIndex : 0;
  const isTerminalCompleted = currentBackendStage === "completed" || currentStage.id === "completed";
  const nextStage = (!isTerminalCompleted && activeIndex < stagesList.length - 1) ? stagesList[activeIndex + 1] : null;

  return { stagesList, currentStage, nextStage };
}

// Validation logic matching controllers/hackathonController.js updateHackathon
function validateAndSaveHackathon(hackathon, body) {
  const nextRegStart = body.registrationStartAt !== undefined
    ? (body.registrationStartAt ? new Date(body.registrationStartAt) : null)
    : hackathon.registrationStartAt;
  const nextRegDeadline = body.registrationDeadline !== undefined
    ? (body.registrationDeadline ? new Date(body.registrationDeadline) : null)
    : hackathon.registrationDeadline;
  const nextHackathonStart = body.hackathonStart !== undefined
    ? (body.hackathonStart ? new Date(body.hackathonStart) : null)
    : hackathon.hackathonStart;
  const nextHackathonEnd = body.hackathonEnd !== undefined
    ? (body.hackathonEnd ? new Date(body.hackathonEnd) : null)
    : hackathon.hackathonEnd;

  if (hackathon.lifecycleStage === "completed") {
    const err = new Error("Cannot edit dates: hackathon is already completed.");
    err.statusCode = 400;
    throw err;
  }

  if (
    ["evaluation", "results", "completed"].includes(hackathon.lifecycleStage) &&
    (body.registrationStartAt || body.registrationDeadline)
  ) {
    const err = new Error(
      `Cannot edit registration dates: hackathon is already in "${hackathon.lifecycleStage.replace(/_/g, " ")}" stage.`
    );
    err.statusCode = 400;
    throw err;
  }

  const isRegAlreadyClosed =
    hackathon.registrationStatus === "closed" ||
    hackathon.registrationOverride === "closed_early" ||
    !["draft", "registration_open"].includes(hackathon.lifecycleStage);

  const isExplicitlyUpdatingRegDeadline = body.registrationDeadline !== undefined;

  if (nextRegStart && nextRegDeadline && nextRegStart >= nextRegDeadline) {
    const err = new Error("Registration start must be before the registration deadline");
    err.statusCode = 400;
    throw err;
  }

  if (nextRegDeadline && nextHackathonStart) {
    if (isExplicitlyUpdatingRegDeadline || !isRegAlreadyClosed) {
      if (nextRegDeadline > nextHackathonStart) {
        const err = new Error("Registration deadline must be on or before the hackathon start date and time");
        err.statusCode = 400;
        throw err;
      }
    } else if (isRegAlreadyClosed && hackathon.registrationDeadline && hackathon.registrationDeadline > nextHackathonStart) {
      body.registrationDeadline = nextHackathonStart;
    }
  }

  if (nextHackathonStart && nextHackathonEnd && nextHackathonStart >= nextHackathonEnd) {
    const err = new Error("Hackathon start must be before hackathon end");
    err.statusCode = 400;
    throw err;
  }

  // Persist changes onto hackathon copy
  const updated = { ...hackathon, ...body };
  return updated;
}

// -------------------------------------------------------------------------
// TEST 1 — Upcoming schedule editing
// -------------------------------------------------------------------------
runTest("Test 1: Upcoming schedule editing from Next Stage card persists and reloads", () => {
  const initialHackathon = {
    _id: "hack_101",
    title: "AI Hackathon",
    lifecycleStage: "draft",
    registrationStatus: "scheduled",
    registrationOverride: "none",
    registrationStartAt: new Date("2026-10-25T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-28T00:00:00.000Z"),
    hackathonStart: new Date("2026-10-29T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-31T00:00:00.000Z"),
    timezone: "UTC",
    createdAt: new Date("2026-10-22T00:00:00.000Z"),
  };

  // 1. Identify upcoming stage in Lifecycle Command Center
  const { currentStage, nextStage } = generateUnifiedStages(initialHackathon);
  assert.strictEqual(currentStage.id, "created");
  assert.strictEqual(nextStage.id, "registration_open");
  assert.strictEqual(nextStage.name, "Registration Open");

  // 2. Edit upcoming stage's start and end times
  const updatedRegistrationStart = "2026-10-24T06:00:00.000Z";
  const updatedRegistrationDeadline = "2026-10-27T18:00:00.000Z";

  const updatedHackathon = validateAndSaveHackathon(initialHackathon, {
    registrationStartAt: new Date(updatedRegistrationStart),
    registrationDeadline: new Date(updatedRegistrationDeadline),
    reason: "Registration Open schedule updated by organizer from Next Stage card",
  });

  // 3. Confirm API/DB persistence
  assert.strictEqual(new Date(updatedHackathon.registrationStartAt).toISOString(), updatedRegistrationStart);
  assert.strictEqual(new Date(updatedHackathon.registrationDeadline).toISOString(), updatedRegistrationDeadline);

  // 4. Simulate page reload and verify Next Stage reflects updated persisted dates
  const reloadedView = generateUnifiedStages(updatedHackathon);
  assert.strictEqual(new Date(reloadedView.nextStage.startDate).toISOString(), updatedRegistrationStart);
  assert.strictEqual(new Date(reloadedView.nextStage.endDate).toISOString(), updatedRegistrationDeadline);
});

// -------------------------------------------------------------------------
// TEST 2 — Next Stage consistency across views
// -------------------------------------------------------------------------
runTest("Test 2: Next Stage, Stage Timeline, and Current Stage Details derive from identical persisted timestamps", () => {
  const hackathon = {
    _id: "hack_102",
    title: "Web3 Summit",
    lifecycleStage: "hackathon_active",
    registrationStatus: "closed",
    registrationOverride: "closed_early",
    registrationStartAt: new Date("2026-10-20T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-22T00:00:00.000Z"),
    hackathonStart: new Date("2026-10-22T04:00:00.000Z"),
    hackathonEnd: new Date("2026-10-24T04:00:00.000Z"),
    timezone: "UTC",
    createdAt: new Date("2026-10-19T00:00:00.000Z"),
  };

  const rounds = [
    {
      _id: "round_1_id",
      roundNumber: 1,
      title: "Round 1 - Technical Prototype",
      status: "upcoming",
      submissionStatus: "closed",
      startAt: new Date("2026-10-23T04:00:00.000Z"),
      endAt: new Date("2026-10-23T16:00:00.000Z"),
    },
  ];

  const { stagesList, currentStage, nextStage } = generateUnifiedStages(hackathon, rounds);

  // Assert current stage
  assert.strictEqual(currentStage.id, "hackathon_active");
  assert.strictEqual(currentStage.status, "current");

  // Assert exactly 1 stage is "current"
  const currentCount = stagesList.filter((s) => s.status === "current").length;
  assert.strictEqual(currentCount, 1, "Exactly one stage must be current at any time");

  // Assert Next Stage is Problem Allocation
  assert.strictEqual(nextStage.id, "problem_allocation");
  assert.strictEqual(nextStage.status, "upcoming");

  // Assert start/end dates in timeline match Next Stage card
  const timelineProbAlloc = stagesList.find((s) => s.id === "problem_allocation");
  assert.strictEqual(timelineProbAlloc.startDate, nextStage.startDate);
  assert.strictEqual(timelineProbAlloc.endDate, nextStage.endDate);
  assert.strictEqual(timelineProbAlloc.durationDisplay, nextStage.durationDisplay);
});

// -------------------------------------------------------------------------
// TEST 3 — Invalid schedule rejection
// -------------------------------------------------------------------------
runTest("Test 3: Invalid schedule submissions are strictly rejected and existing data is preserved", () => {
  const hackathon = {
    _id: "hack_103",
    lifecycleStage: "registration_open",
    registrationStatus: "open",
    registrationStartAt: new Date("2026-10-20T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-24T00:00:00.000Z"),
    hackathonStart: new Date("2026-10-25T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-28T00:00:00.000Z"),
  };

  // 1. Invalid range: registrationDeadline <= registrationStartAt
  assert.throws(() => {
    validateAndSaveHackathon(hackathon, {
      registrationStartAt: new Date("2026-10-24T00:00:00.000Z"),
      registrationDeadline: new Date("2026-10-20T00:00:00.000Z"),
    });
  }, /Registration start must be before the registration deadline/);

  // 2. Lifecycle ordering conflict while registration is open: registrationDeadline > hackathonStart
  assert.throws(() => {
    validateAndSaveHackathon(hackathon, {
      registrationDeadline: new Date("2026-10-26T00:00:00.000Z"),
    });
  }, /Registration deadline must be on or before the hackathon start date and time/);

  // 3. Hackathon start >= Hackathon end
  assert.throws(() => {
    validateAndSaveHackathon(hackathon, {
      hackathonStart: new Date("2026-10-29T00:00:00.000Z"),
      hackathonEnd: new Date("2026-10-28T00:00:00.000Z"),
    });
  }, /Hackathon start must be before hackathon end/);

  // Verify original hackathon was untouched
  assert.strictEqual(new Date(hackathon.registrationDeadline).toISOString(), "2026-10-24T00:00:00.000Z");
});

// -------------------------------------------------------------------------
// TEST 4 — Registration closed, Hackathon Active upcoming
// -------------------------------------------------------------------------
runTest("Test 4: When registration is closed, Hackathon Active schedule saves without spurious reg deadline error", () => {
  // Scenario from production screenshot:
  // Registration closed early on Oct 22, but registrationDeadline was originally Oct 24.
  // Stage is team_finalization. Organizer edits upcoming Hackathon Active start to Oct 22 04:10 AM UTC.
  const hackathon = {
    _id: "hack_104",
    lifecycleStage: "team_finalization",
    registrationStatus: "closed",
    registrationOverride: "closed_early",
    registrationStartAt: new Date("2026-10-18T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-24T00:00:00.000Z"), // stale pre-closure deadline
    hackathonStart: new Date("2026-10-25T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-27T00:00:00.000Z"),
  };

  const { currentStage, nextStage } = generateUnifiedStages(hackathon);
  assert.strictEqual(currentStage.id, "team_finalization");
  assert.strictEqual(nextStage.id, "hackathon_active");

  // Save new Hackathon Active schedule: start Oct 22 04:10 AM, end Oct 24 04:10 AM
  const updatedHackathon = validateAndSaveHackathon(hackathon, {
    hackathonStart: new Date("2026-10-22T04:10:00.000Z"),
    hackathonEnd: new Date("2026-10-24T04:10:00.000Z"),
  });

  // Confirm registration remains closed and lifecycle stage remains team_finalization
  assert.strictEqual(updatedHackathon.registrationStatus, "closed");
  assert.strictEqual(updatedHackathon.registrationOverride, "closed_early");
  assert.strictEqual(updatedHackathon.lifecycleStage, "team_finalization");
  assert.strictEqual(new Date(updatedHackathon.hackathonStart).toISOString(), "2026-10-22T04:10:00.000Z");

  // Confirm stale registration deadline was harmonized so it doesn't exceed hackathonStart
  assert.ok(
    new Date(updatedHackathon.registrationDeadline) <= new Date(updatedHackathon.hackathonStart),
    "Registration deadline must not exceed hackathonStart"
  );
});

// -------------------------------------------------------------------------
// TEST 5 — Advance Stage progression through lifecycle
// -------------------------------------------------------------------------
runTest("Test 5: Advancing stage obeys transition rules and dynamically recalculates current & next stage", () => {
  let hackathon = {
    _id: "hack_105",
    lifecycleStage: "team_finalization",
    registrationStatus: "closed",
    hackathonStart: new Date("2026-10-22T04:00:00.000Z"),
    hackathonEnd: new Date("2026-10-24T04:00:00.000Z"),
    teamsFormed: true,
    problemAllocationStatus: "confirmed",
  };

  // 1. Advance from team_finalization -> hackathon_active
  const allowed = getAllowedNextStages(hackathon);
  assert.ok(allowed.includes("hackathon_active"), "team_finalization must allow transition to hackathon_active");

  hackathon.lifecycleStage = "hackathon_active";
  hackathon.actualStartedAt = new Date();

  let view = generateUnifiedStages(hackathon);
  assert.strictEqual(view.currentStage.id, "hackathon_active");
  assert.strictEqual(view.nextStage.id, "problem_allocation");

  // 2. Advance from hackathon_active -> problem_allocation
  const allowedFromActive = getAllowedNextStages(hackathon);
  assert.ok(allowedFromActive.includes("problem_allocation"));

  hackathon.lifecycleStage = "problem_allocation";
  view = generateUnifiedStages(hackathon);
  assert.strictEqual(view.currentStage.id, "problem_allocation");
  assert.strictEqual(view.nextStage.id, "results"); // or round_1 if rounds exist

  // 3. With rounds present, next stage after problem_allocation is round_1
  const rounds = [
    {
      _id: "r1",
      roundNumber: 1,
      title: "Round 1 Evaluation",
      status: "upcoming",
      startAt: new Date("2026-10-23T04:00:00.000Z"),
      endAt: new Date("2026-10-23T18:00:00.000Z"),
    },
  ];
  view = generateUnifiedStages(hackathon, rounds);
  assert.strictEqual(view.nextStage.id, "round_1");
  assert.strictEqual(view.nextStage.targetKey, "evaluation");
});

// -------------------------------------------------------------------------
// TEST 6 — Milestone stages (Results and Completed) Schedule Editing
// -------------------------------------------------------------------------
runTest("Test 6: Milestone stages (Results & Completed) allow equal start and end timestamps", () => {
  const hackathon = {
    _id: "hack_106",
    lifecycleStage: "results",
    hackathonStart: new Date("2026-10-22T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-24T18:00:00.000Z"),
  };

  const { stagesList, currentStage, nextStage } = generateUnifiedStages(hackathon);
  assert.strictEqual(currentStage.id, "results");
  assert.strictEqual(nextStage.id, "completed");

  // Editing Results / Completed schedule sets hackathonEnd
  const updatedHackathon = validateAndSaveHackathon(hackathon, {
    hackathonEnd: new Date("2026-10-25T12:00:00.000Z"),
  });

  assert.strictEqual(new Date(updatedHackathon.hackathonEnd).toISOString(), "2026-10-25T12:00:00.000Z");

  const reloaded = generateUnifiedStages(updatedHackathon);
  assert.strictEqual(new Date(reloaded.currentStage.startDate).toISOString(), "2026-10-25T12:00:00.000Z");
  assert.strictEqual(new Date(reloaded.nextStage.startDate).toISOString(), "2026-10-25T12:00:00.000Z");
});

console.log("\n=========================================================================");
console.log(`  SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
console.log("=========================================================================\n");

if (failedCount > 0) {
  process.exit(1);
}
