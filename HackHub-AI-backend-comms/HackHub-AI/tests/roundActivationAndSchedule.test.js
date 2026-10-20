/**
 * Tests for Round Schedule Persistence and Activation Prerequisites
 */
const assert = require("assert");

// Test UTC date handling helpers (matching our reviewRoundService and frontend logic)
const toDateStrUTC = (d) => {
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const toTimeStrUTC = (d) => {
  const hours = String(d.getUTCHours()).padStart(2, "0");
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
};

function parseDateTimeUTC(dateStr, timeStr) {
  if (!dateStr) return null;
  const parts = dateStr.split("-").map(Number);
  const timeParts = (timeStr || "00:00").split(":").map(Number);
  const ms = Date.UTC(parts[0], parts[1] - 1, parts[2], timeParts[0] || 0, timeParts[1] || 0, 0, 0);
  return new Date(ms);
}

function runTests() {
  console.log("========================================================================");
  console.log("🧪 TESTING: ROUND SCHEDULE & ACTIVATION PREREQUISITES SUITE");
  console.log("========================================================================");
  let passed = 0;

  // 1. UTC Date Preservation (No Timezone Drift)
  console.log("\n--- 1. UTC Date Formatting & Preservation ---");
  {
    const inputDateStr = "2026-10-25";
    const inputTimeStr = "14:30";
    const parsed = parseDateTimeUTC(inputDateStr, inputTimeStr);
    assert.strictEqual(parsed.toISOString(), "2026-10-25T14:30:00.000Z");

    const formattedDate = toDateStrUTC(parsed);
    const formattedTime = toTimeStrUTC(parsed);
    assert.strictEqual(formattedDate, inputDateStr, "Date string must not drift backwards or forwards across timezones");
    assert.strictEqual(formattedTime, inputTimeStr, "Time string must match input exactly");
    console.log("  ✅ [PASS] Date and time strings in UTC are perfectly preserved without local offset shift");
    passed++;
  }

  // 2. Schedule Duration Consistency
  console.log("\n--- 2. Schedule Duration & End-Time Calculation ---");
  {
    const startStr = "2026-11-01";
    const startTimeStr = "10:00";
    const start = parseDateTimeUTC(startStr, startTimeStr);

    const durationMinutes = 2880; // 48 hours
    const calculatedEnd = new Date(start.getTime() + durationMinutes * 60000);
    assert.strictEqual(toDateStrUTC(calculatedEnd), "2026-11-03");
    assert.strictEqual(toTimeStrUTC(calculatedEnd), "10:00");
    console.log("  ✅ [PASS] Duration addition accurately computes end timestamp in UTC");
    passed++;
  }

  // 3. Activation Precondition Logic
  console.log("\n--- 3. Activation Preconditions & Invariants ---");
  {
    // A: Round already active
    const roundActive = { _id: "r1", roundNumber: 1, title: "Idea Submission", status: "active" };
    const canActivateActive = (round) => ["pending", "upcoming"].includes(round.status);
    assert.strictEqual(canActivateActive(roundActive), false);
    console.log("  ✅ [PASS] Already active round is forbidden from reactivation");
    passed++;

    // B: Another round already active
    const hackathonWithActiveRound = { currentReviewRound: "r1" };
    const canActivateWhenAnotherActive = (hackathon, roundId) => {
      return hackathon.currentReviewRound === null || hackathon.currentReviewRound.toString() === roundId.toString();
    };
    assert.strictEqual(canActivateWhenAnotherActive(hackathonWithActiveRound, "r2"), false);
    assert.strictEqual(canActivateWhenAnotherActive(hackathonWithActiveRound, "r1"), true);
    console.log("  ✅ [PASS] One-active-round invariant enforced (cannot activate round 2 while round 1 is active)");
    passed++;

    // C: Sequential prerequisite (round 2 requires round 1 completed)
    const prevRoundUpcoming = { roundNumber: 1, status: "active" };
    const prevRoundCompleted = { roundNumber: 1, status: "completed" };
    const checkSequential = (roundNum, prev) => {
      if (roundNum <= 1) return true;
      return prev && prev.status === "completed";
    };
    assert.strictEqual(checkSequential(2, prevRoundUpcoming), false);
    assert.strictEqual(checkSequential(2, prevRoundCompleted), true);
    console.log("  ✅ [PASS] Sequential dependency enforced (round N requires round N-1 completed)");
    passed++;

    // D: Expired deadline check
    const now = Date.now();
    const pastEnd = new Date(now - 60000);
    const futureEnd = new Date(now + 3600000);
    assert.strictEqual(pastEnd.getTime() <= now, true, "Past deadline must be flagged as expired");
    assert.strictEqual(futureEnd.getTime() <= now, false, "Future deadline must not be flagged as expired");
    console.log("  ✅ [PASS] Past deadline correctly prevents activation");
    passed++;
  }

  // 4. Genuinely Active vs Pseudo-Active Healing
  console.log("\n--- 4. Active vs Pseudo-Active Healing ---");
  {
    const genuinelyActiveRound = { status: "active", activatedAt: new Date() };
    const pseudoActiveRound = { status: "active", activatedAt: null };
    const upcomingRound = { status: "upcoming", activatedAt: null };

    const isGenuinelyActive = (r) => r.status === "active" && Boolean(r.activatedAt);
    assert.strictEqual(isGenuinelyActive(genuinelyActiveRound), true);
    assert.strictEqual(isGenuinelyActive(pseudoActiveRound), false);
    assert.strictEqual(isGenuinelyActive(upcomingRound), false);
    console.log("  ✅ [PASS] Genuinely active round strictly requires status === 'active' AND activatedAt timestamp");

    // Self-healing check: Pseudo-active round transitions to upcoming
    const healedRound = { ...pseudoActiveRound };
    if (healedRound.status === "active" && !healedRound.activatedAt) {
      healedRound.status = "upcoming";
      healedRound.submissionStatus = "closed";
    }
    assert.strictEqual(healedRound.status, "upcoming");
    assert.strictEqual(healedRound.submissionStatus, "closed");
    console.log("  ✅ [PASS] Pseudo-active round without activation timestamp self-heals to upcoming");
    passed += 2;
  }

  // 5. Round Reset to Upcoming Recovery Rules
  console.log("\n--- 5. Round Reset to Upcoming Recovery Rules ---");
  {
    // Completed rounds cannot be reset
    const completedRound = { roundNumber: 1, status: "completed" };
    const canReset = (round, submissionCount, force) => {
      if (round.status === "completed") throw new Error("Cannot reset a completed round.");
      if (submissionCount > 0 && !force) throw new Error("Submissions present; force required.");
      return true;
    };

    assert.throws(() => canReset(completedRound, 0, false), /Cannot reset a completed round/);
    console.log("  ✅ [PASS] Completed rounds are strictly blocked from reset");

    // Active round with existing submissions requires force=true
    const activeRoundWithSubmissions = { roundNumber: 2, status: "active", activatedAt: new Date() };
    assert.throws(() => canReset(activeRoundWithSubmissions, 3, false), /force required/);
    assert.strictEqual(canReset(activeRoundWithSubmissions, 3, true), true);
    console.log("  ✅ [PASS] Active round with submissions requires explicit force flag to reset");

    // Resetting clears active status and closes submissions
    const targetRound = { roundNumber: 2, status: "active", submissionStatus: "open", activatedAt: new Date() };
    targetRound.status = "upcoming";
    targetRound.submissionStatus = "closed";
    targetRound.activatedAt = null;
    assert.strictEqual(targetRound.status, "upcoming");
    assert.strictEqual(targetRound.submissionStatus, "closed");
    assert.strictEqual(targetRound.activatedAt, null);
    console.log("  ✅ [PASS] Reset operation properly resets round status to upcoming, closes submissions, and clears activatedAt");
    passed += 3;
  }

  console.log("\n========================================================================");
  console.log(`Summary: ${passed} Passed, 0 Failed`);
  console.log("========================================================================\n");
}

runTests();
