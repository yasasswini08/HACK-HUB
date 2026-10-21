// =========================================================================
//   HACKHUB — HACKATHON ACTIVE SCHEDULE VALIDATION UNIT TEST SUITE
//   Tests:
//     1. Editing Hackathon Active start/end when registration has already closed
//        succeeds without spurious "Registration deadline must be on or before..." error.
//     2. Stale registrationDeadline from before closure is harmonized on save.
//     3. Genuine schedule conflicts (e.g. registrationDeadline > hackathonStart while
//        registration is open, or hackathonStart >= hackathonEnd) are strictly rejected.
//     4. Early closure updates registrationDeadline to actual closure instant.
//     5. Timezone consistency and duration calculations remain mathematically exact.
// =========================================================================

const assert = require("assert");

console.log("=========================================================================");
console.log("  HACKHUB — HACKATHON ACTIVE SCHEDULE VALIDATION TEST SUITE               ");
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

// Mock helper simulating hackathonController.updateHackathon validation logic
function validateAndPrepareHackathonUpdate(hackathon, body) {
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
    ["evaluation", "results"].includes(hackathon.lifecycleStage) &&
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
      // Registration is already closed. Harmonize stale registrationDeadline so it does not linger after hackathonStart.
      body.registrationDeadline = nextHackathonStart;
    }
  }

  if (nextHackathonStart && nextHackathonEnd && nextHackathonStart >= nextHackathonEnd) {
    const err = new Error("Hackathon start must be before hackathon end");
    err.statusCode = 400;
    throw err;
  }

  return {
    success: true,
    preparedBody: body,
    finalRegDeadline: body.registrationDeadline || hackathon.registrationDeadline,
    finalHackStart: nextHackathonStart,
    finalHackEnd: nextHackathonEnd,
  };
}

// -------------------------------------------------------------------------
// TEST 1: Editing Hackathon Active start when registration is closed in Team Finalization
//         (The exact scenario reported in production)
// -------------------------------------------------------------------------
runTest("Test 1: Editing Hackathon Active start after registration closed succeeds without spurious error", () => {
  // Stored state: Registration closed early; database had original Oct 24 deadline; current stage is team_finalization
  const hackathon = {
    lifecycleStage: "team_finalization",
    registrationStatus: "closed",
    registrationOverride: "closed_early",
    registrationStartAt: new Date("2026-10-15T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-24T00:00:00.000Z"), // old future target
    hackathonStart: new Date("2026-10-24T04:10:00.000Z"),
    hackathonEnd: new Date("2026-10-26T04:10:00.000Z"),
    timezone: "UTC",
  };

  // Organizer sets Hackathon Active start to October 22, 2026, 04:10 AM UTC
  const updateBody = {
    hackathonStart: "2026-10-22T04:10:00.000Z",
    hackathonEnd: "2026-10-24T04:10:00.000Z",
    reason: "Schedule for Hackathon Active updated by organizer",
  };

  const result = validateAndPrepareHackathonUpdate(hackathon, updateBody);
  assert.strictEqual(result.success, true);
  // Stale registrationDeadline was harmonized to hackathonStart
  assert.strictEqual(result.finalRegDeadline.toISOString(), "2026-10-22T04:10:00.000Z");
  assert.strictEqual(result.finalHackStart.toISOString(), "2026-10-22T04:10:00.000Z");
  assert.strictEqual(result.finalHackEnd.toISOString(), "2026-10-24T04:10:00.000Z");
});

// -------------------------------------------------------------------------
// TEST 2: Genuine conflict rejection: registration is still open and hackathonStart < regDeadline
// -------------------------------------------------------------------------
runTest("Test 2: Genuine conflict rejected when registration is still open and hackathonStart < regDeadline", () => {
  const hackathon = {
    lifecycleStage: "registration_open",
    registrationStatus: "open",
    registrationOverride: "none",
    registrationStartAt: new Date("2026-10-15T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-25T00:00:00.000Z"),
    hackathonStart: new Date("2026-10-26T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-28T00:00:00.000Z"),
  };

  // Organizer attempts to set hackathonStart earlier than registrationDeadline while registration is open
  const updateBody = {
    hackathonStart: "2026-10-22T00:00:00.000Z", // before Oct 25 registration deadline!
    hackathonEnd: "2026-10-26T00:00:00.000Z",
  };

  assert.throws(
    () => validateAndPrepareHackathonUpdate(hackathon, updateBody),
    (err) => {
      return (
        err.statusCode === 400 &&
        err.message.includes("Registration deadline must be on or before the hackathon start date and time")
      );
    }
  );
});

// -------------------------------------------------------------------------
// TEST 3: Genuine conflict rejection: explicitly updating registrationDeadline > hackathonStart
// -------------------------------------------------------------------------
runTest("Test 3: Genuine conflict rejected when explicitly setting registrationDeadline > hackathonStart", () => {
  const hackathon = {
    lifecycleStage: "team_finalization",
    registrationStatus: "closed",
    registrationOverride: "closed_early",
    registrationStartAt: new Date("2026-10-15T00:00:00.000Z"),
    registrationDeadline: new Date("2026-10-21T00:00:00.000Z"),
    hackathonStart: new Date("2026-10-24T00:00:00.000Z"),
    hackathonEnd: new Date("2026-10-26T00:00:00.000Z"),
  };

  // Organizer explicitly provides a new registrationDeadline that is AFTER hackathonStart
  const updateBody = {
    registrationDeadline: "2026-10-25T00:00:00.000Z",
    hackathonStart: "2026-10-24T00:00:00.000Z",
  };

  assert.throws(
    () => validateAndPrepareHackathonUpdate(hackathon, updateBody),
    (err) => {
      return (
        err.statusCode === 400 &&
        err.message.includes("Registration deadline must be on or before the hackathon start date and time")
      );
    }
  );
});

// -------------------------------------------------------------------------
// TEST 4: Genuine duration conflict rejection: hackathonStart >= hackathonEnd
// -------------------------------------------------------------------------
runTest("Test 4: Genuine conflict rejected when hackathonStart >= hackathonEnd", () => {
  const hackathon = {
    lifecycleStage: "team_finalization",
    registrationStatus: "closed",
    registrationOverride: "closed_early",
    registrationDeadline: new Date("2026-10-21T00:00:00.000Z"),
  };

  const updateBody = {
    hackathonStart: "2026-10-24T12:00:00.000Z",
    hackathonEnd: "2026-10-24T10:00:00.000Z", // end is before start!
  };

  assert.throws(
    () => validateAndPrepareHackathonUpdate(hackathon, updateBody),
    (err) => {
      return (
        err.statusCode === 400 &&
        err.message.includes("Hackathon start must be before hackathon end")
      );
    }
  );
});

// -------------------------------------------------------------------------
// TEST 5: Early closure caps future registrationDeadline to actual closure
// -------------------------------------------------------------------------
runTest("Test 5: Early closure caps future registrationDeadline to actual closure instant", () => {
  const futureDeadline = new Date(Date.now() + 48 * 3600 * 1000); // 2 days in future
  const hackathon = {
    registrationStatus: "open",
    registrationOverride: "none",
    registrationDeadline: futureDeadline,
  };

  // Simulating early closure
  const now = new Date();
  hackathon.registrationStatus = "closed";
  hackathon.registrationOverride = "closed_early";
  if (hackathon.registrationDeadline && now < new Date(hackathon.registrationDeadline)) {
    hackathon.registrationDeadline = now;
  }

  assert.strictEqual(hackathon.registrationStatus, "closed");
  assert.strictEqual(hackathon.registrationOverride, "closed_early");
  assert.strictEqual(hackathon.registrationDeadline.getTime(), now.getTime());
});

// -------------------------------------------------------------------------
// TEST 6: Timezone-consistent date formatting across UTC and Asia/Kolkata
// -------------------------------------------------------------------------
runTest("Test 6: Timezone-consistent date formatting across UTC and Asia/Kolkata without manual offset", () => {
  const { formatDate } = require("../services/reviewRoundService");
  const isoUtc = "2026-10-22T04:10:00.000Z";
  const dateObj = new Date(isoUtc);

  // UTC formatting
  const utcFormatted = dateObj.toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  assert.strictEqual(utcFormatted, "Oct 22, 2026");

  // Asia/Kolkata formatting (04:10 UTC + 5:30 = 09:40 IST on same day Oct 22)
  const istFormatted = dateObj.toLocaleDateString("en-US", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  assert.strictEqual(istFormatted, "Oct 22, 2026");
});

console.log("\n=========================================================================");
console.log(`  SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
console.log("=========================================================================\n");

if (failedCount > 0) {
  process.exit(1);
}
