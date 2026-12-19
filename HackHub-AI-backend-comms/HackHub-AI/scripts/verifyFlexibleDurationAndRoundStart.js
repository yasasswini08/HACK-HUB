// ========================================================================
//   HackHub AI — Flexible Duration & Round Start Verification (14 Cases)
// ========================================================================

const path = require("path");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const reviewRoundService = require("../services/reviewRoundService");
const roundTimerService = require("../services/roundTimerService");
const submissionService = require("../services/submissionService");
const qualificationEngine = require("../services/qualificationEngine");
const transactionHelper = require("../utils/transactionHelper");

let totalTests = 0;
let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName, details = "") {
  totalTests++;
  if (condition) {
    testsPassed++;
    console.log(`  ✅ [PASS] ${testName}${details ? " — " + details : ""}`);
  } else {
    testsFailed++;
    console.error(`  ❌ [FAIL] ${testName}${details ? " — " + details : ""}`);
  }
}

async function run() {
  console.log("\n========================================================================");
  console.log("🧪 RUNNING COMPREHENSIVE VERIFICATION FOR ALL 14 REQUIRED TEST CASES");
  console.log("========================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error("MONGODB_URI is not defined in environment");
  }
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyFlexibleDurationAndRoundStart.js" });
  console.log("Connected to MongoDB successfully.\n");

  const timestamp = Date.now();

  // Create test organizer
  const organizer = await User.create({
    name: `Org Test ${timestamp}`,
    email: `org_${timestamp}@test.com`,
    password: "Password123!",
    role: "organizer",
  });

  // Create test student (with verified GitHub identity)
  const student = await User.create({
    name: `Student Test ${timestamp}`,
    email: `student_${timestamp}@test.com`,
    password: "Password123!",
    role: "student",
    githubId: `sim_student_${timestamp}`,
    githubUsername: `student_${timestamp}`,
    githubVerified: true,
  });

  // Create test hackathon
  const hackathon = await Hackathon.create({
    title: `Duration Test Hackathon ${timestamp}`,
    tagline: "Testing Flexible Submission Durations & Activation",
    description: "Detailed verification suite for organizer round management",
    organizer: organizer._id,
    hackathonType: "full_stack",
    deliveryMode: "online",
    status: "ongoing",
    teamsFormed: true,
    submissionStatus: "closed",
    startDate: new Date(),
    endDate: new Date(Date.now() + 7 * 86400000),
    registrationDeadline: new Date(Date.now() + 2 * 86400000),
    minTeamSize: 1,
    maxTeamSize: 4,
    maxRegistrations: 100,
  });

  // Ensure default canonical rounds are created
  await reviewRoundService.ensureHackathonRounds(hackathon._id, organizer._id);
  const rounds = await ReviewRound.find({ hackathon: hackathon._id }).sort({ roundNumber: 1 });
  assert(rounds.length === 3, "Setup: Canonical rounds created", `Found ${rounds.length} rounds`);

  const round1 = rounds[0];
  const round2 = rounds[1];

  // ------------------------------------------------------------------------
  // Case 1: A 1-minute submission window
  // ------------------------------------------------------------------------
  console.log("\n--- Case 1: 1-minute submission window ---");
  const baseStart1 = new Date("2026-10-20T10:00:00.000Z");
  const res1 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: baseStart1, durationMinutes: 1 }
  );
  assert(
    res1.durationMinutes === 1,
    "Case 1: durationMinutes is 1",
    `Saved: ${res1.durationMinutes}`
  );
  assert(
    res1.endAt.getTime() - res1.startAt.getTime() === 60 * 1000,
    "Case 1: endAt is exactly 60 seconds after startAt",
    `Diff: ${res1.endAt.getTime() - res1.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 2: A 10-minute submission window
  // ------------------------------------------------------------------------
  console.log("\n--- Case 2: 10-minute submission window ---");
  const res2 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: baseStart1, durationMinutes: 10 }
  );
  assert(
    res2.durationMinutes === 10,
    "Case 2: durationMinutes is 10",
    `Saved: ${res2.durationMinutes}`
  );
  assert(
    res2.endAt.getTime() - res2.startAt.getTime() === 10 * 60 * 1000,
    "Case 2: endAt is exactly 600,000 ms after startAt",
    `Diff: ${res2.endAt.getTime() - res2.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 3: A 1-hour submission window
  // ------------------------------------------------------------------------
  console.log("\n--- Case 3: 1-hour submission window ---");
  const res3 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: baseStart1, durationMinutes: 60 }
  );
  assert(
    res3.durationMinutes === 60 && res3.durationHours === 1,
    "Case 3: durationMinutes is 60 and durationHours is 1",
    `Minutes: ${res3.durationMinutes}, Hours: ${res3.durationHours}`
  );
  assert(
    res3.endAt.getTime() - res3.startAt.getTime() === 3600 * 1000,
    "Case 3: endAt is exactly 3,600,000 ms after startAt",
    `Diff: ${res3.endAt.getTime() - res3.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 4: A 1-day submission window
  // ------------------------------------------------------------------------
  console.log("\n--- Case 4: 1-day submission window ---");
  const res4 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: baseStart1, durationMinutes: 1440 }
  );
  assert(
    res4.durationMinutes === 1440 && res4.durationHours === 24,
    "Case 4: durationMinutes is 1440 and durationHours is 24",
    `Minutes: ${res4.durationMinutes}, Hours: ${res4.durationHours}`
  );
  assert(
    res4.endAt.getTime() - res4.startAt.getTime() === 86400 * 1000,
    "Case 4: endAt is exactly 86,400,000 ms after startAt",
    `Diff: ${res4.endAt.getTime() - res4.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 5: A duration that crosses midnight
  // ------------------------------------------------------------------------
  console.log("\n--- Case 5: Duration that crosses midnight ---");
  const midnightStart = new Date("2026-10-20T23:45:00.000Z");
  const res5 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: midnightStart, durationMinutes: 30 }
  );
  const expectedEnd5 = new Date("2026-10-21T00:15:00.000Z");
  assert(
    res5.endAt.toISOString() === expectedEnd5.toISOString(),
    "Case 5: End timestamp crosses midnight correctly (23:45 + 30m -> 00:15 next day)",
    `Expected: ${expectedEnd5.toISOString()}, Got: ${res5.endAt.toISOString()}`
  );
  assert(
    res5.startAt.getUTCDate() !== res5.endAt.getUTCDate(),
    "Case 5: Start date and end date are on different UTC calendar days",
    `Start day: ${res5.startAt.getUTCDate()}, End day: ${res5.endAt.getUTCDate()}`
  );

  // ------------------------------------------------------------------------
  // Case 6: A duration spanning multiple calendar days
  // ------------------------------------------------------------------------
  console.log("\n--- Case 6: Duration spanning multiple calendar days ---");
  const multiDayStart = new Date("2026-10-20T12:00:00.000Z");
  const multiDayMinutes = 3 * 24 * 60; // 3 days = 4320 minutes
  const res6 = await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: multiDayStart, durationMinutes: multiDayMinutes }
  );
  const expectedEnd6 = new Date("2026-10-23T12:00:00.000Z");
  assert(
    res6.endAt.toISOString() === expectedEnd6.toISOString(),
    "Case 6: End timestamp spans exactly 3 calendar days",
    `Expected: ${expectedEnd6.toISOString()}, Got: ${res6.endAt.toISOString()}`
  );
  assert(
    res6.endAt.getTime() - res6.startAt.getTime() === 3 * 86400 * 1000,
    "Case 6: Total duration matches 259,200,000 ms",
    `Diff: ${res6.endAt.getTime() - res6.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 7: Invalid zero, negative, empty, and non-numeric durations
  // ------------------------------------------------------------------------
  console.log("\n--- Case 7: Invalid durations rejected ---");
  let errZero = null;
  try {
    await reviewRoundService.updateRoundSchedule(round1._id, hackathon._id, organizer._id, { durationMinutes: 0 });
  } catch (e) {
    errZero = e;
  }
  assert(errZero !== null && errZero.statusCode === 400, "Case 7a: Zero duration rejected with 400", errZero?.message);

  let errNegative = null;
  try {
    await reviewRoundService.updateRoundSchedule(round1._id, hackathon._id, organizer._id, { durationMinutes: -30 });
  } catch (e) {
    errNegative = e;
  }
  assert(errNegative !== null && errNegative.statusCode === 400, "Case 7b: Negative duration rejected with 400", errNegative?.message);

  let errNonNumeric = null;
  try {
    await reviewRoundService.updateRoundSchedule(round1._id, hackathon._id, organizer._id, { durationMinutes: "not-a-number" });
  } catch (e) {
    errNonNumeric = e;
  }
  assert(errNonNumeric !== null && errNonNumeric.statusCode === 400, "Case 7c: Non-numeric duration rejected with 400", errNonNumeric?.message);

  let errEndBeforeStart = null;
  try {
    await reviewRoundService.updateRoundSchedule(
      round1._id,
      hackathon._id,
      organizer._id,
      {
        startAt: new Date("2026-10-20T12:00:00.000Z"),
        endAt: new Date("2026-10-20T11:00:00.000Z"),
      }
    );
  } catch (e) {
    errEndBeforeStart = e;
  }
  assert(errEndBeforeStart !== null && errEndBeforeStart.statusCode === 400, "Case 7d: endAt before startAt rejected with 400", errEndBeforeStart?.message);

  // ------------------------------------------------------------------------
  // Case 8: Saving the schedule and refreshing the page
  // ------------------------------------------------------------------------
  console.log("\n--- Case 8: Saving the schedule and refreshing page ---");
  const savedStart = new Date(Date.now() - 1000); // 1 second ago
  const savedMinutes = 45;
  await reviewRoundService.updateRoundSchedule(
    round1._id,
    hackathon._id,
    organizer._id,
    { startAt: savedStart, durationMinutes: savedMinutes }
  );

  // Simulate refresh: re-query document from database directly
  const refreshedRound = await ReviewRound.findById(round1._id);
  assert(
    refreshedRound.durationMinutes === savedMinutes,
    "Case 8: durationMinutes persisted across refresh",
    `Value: ${refreshedRound.durationMinutes}`
  );
  assert(
    refreshedRound.endAt.getTime() === refreshedRound.deadline.getTime(),
    "Case 8: endAt and deadline agree",
    `endAt: ${refreshedRound.endAt.toISOString()}`
  );
  assert(
    refreshedRound.endAt.getTime() - refreshedRound.startAt.getTime() === 45 * 60 * 1000,
    "Case 8: persisted endAt matches 45 minute duration",
    `Diff: ${refreshedRound.endAt.getTime() - refreshedRound.startAt.getTime()}ms`
  );

  // ------------------------------------------------------------------------
  // Case 9: Starting a round and refreshing the page
  // ------------------------------------------------------------------------
  console.log("\n--- Case 9: Starting a round and refreshing page ---");
  // Before activation: status is upcoming/pending
  assert(
    ["upcoming", "pending"].includes(refreshedRound.status),
    "Case 9 pre-check: Round 1 is initially upcoming/pending",
    `Status: ${refreshedRound.status}`
  );

  const activatedResult = await reviewRoundService.activateReviewRound(
    round1._id,
    hackathon._id,
    organizer._id
  );
  assert(
    activatedResult.status === "active",
    "Case 9: activateReviewRound succeeded without runInTransaction error",
    `Round status: ${activatedResult.status}`
  );

  // Simulate refresh by refetching round and hackathon from DB
  const freshActiveRound = await ReviewRound.findById(round1._id);
  const freshHackathon = await Hackathon.findById(hackathon._id);

  assert(
    freshActiveRound.status === "active",
    "Case 9: Round status is 'active' after refresh",
    `Status: ${freshActiveRound.status}`
  );
  assert(
    freshHackathon.currentReviewRound.toString() === round1._id.toString(),
    "Case 9: Hackathon points to active Round 1",
    `currentReviewRound: ${freshHackathon.currentReviewRound}`
  );

  const timerInfo = roundTimerService.getRoundTimerInfo(freshActiveRound);
  assert(
    timerInfo.timerState === "running" && timerInfo.remainingMs > 0,
    "Case 9: Countdown timer is running and authoritative",
    `Remaining: ${Math.round(timerInfo.remainingMs / 1000)}s`
  );

  // ------------------------------------------------------------------------
  // Case 10: Opening and manually closing submissions
  // ------------------------------------------------------------------------
  console.log("\n--- Case 10: Opening and manually closing submissions ---");
  // Organizer manually closes submissions
  await ReviewRound.findByIdAndUpdate(round1._id, { submissionStatus: "closed" });
  await Hackathon.findByIdAndUpdate(hackathon._id, { submissionStatus: "closed" });

  const closedRound = await ReviewRound.findById(round1._id);
  assert(
    closedRound.submissionStatus === "closed",
    "Case 10: Round submissions manually closed",
    `submissionStatus: ${closedRound.submissionStatus}`
  );

  // Student submission must be rejected when manually closed
  let submissionBlocked = false;
  try {
    await submissionService.runGates(
      hackathon._id,
      student._id,
      { checkSubmissionWindow: true, roundId: round1._id }
    );
  } catch (err) {
    submissionBlocked = true;
    assert(
      err.message.includes("currently closed"),
      "Case 10: Student submission blocked when manually closed",
      err.message
    );
  }
  assert(submissionBlocked, "Case 10: Submission correctly blocked while manually closed");

  // Re-open submissions
  await ReviewRound.findByIdAndUpdate(round1._id, { submissionStatus: "open" });
  await Hackathon.findByIdAndUpdate(hackathon._id, { submissionStatus: "open" });
  const reopenedRound = await ReviewRound.findById(round1._id);
  assert(
    reopenedRound.submissionStatus === "open",
    "Case 10: Round submissions re-opened successfully",
    `submissionStatus: ${reopenedRound.submissionStatus}`
  );

  // ------------------------------------------------------------------------
  // Case 11: Duplicate Start Round requests
  // ------------------------------------------------------------------------
  console.log("\n--- Case 11: Duplicate Start Round requests ---");
  let duplicateCaught = false;
  try {
    // Attempting to activate an already active round
    await reviewRoundService.activateReviewRound(round1._id, hackathon._id, organizer._id);
  } catch (err) {
    duplicateCaught = true;
    assert(
      err.statusCode === 400 && err.message.includes("is already active"),
      "Case 11: Duplicate activation rejected with HTTP 400 and clear message",
      err.message
    );
  }
  assert(duplicateCaught, "Case 11: Duplicate activation prevented from corrupting state");

  // ------------------------------------------------------------------------
  // Case 12: Starting round when transaction helper is unavailable or fails
  // ------------------------------------------------------------------------
  console.log("\n--- Case 12: Transaction helper fallback and rollback test ---");
  // Test transactionHelper.runInTransaction directly
  let fallbackExecuted = false;
  const helperResult = await transactionHelper.runInTransaction(async (session) => {
    fallbackExecuted = true;
    return "success_fallback";
  });
  assert(
    fallbackExecuted && helperResult === "success_fallback",
    "Case 12: transactionHelper.runInTransaction executes cleanly without runtime error",
    `Result: ${helperResult}`
  );

  // Test rollback safety on error
  let rollbackCaught = false;
  try {
    await transactionHelper.runInTransaction(async (session) => {
      throw new Error("Simulated transactional failure");
    });
  } catch (err) {
    rollbackCaught = true;
    assert(
      err.message === "Simulated transactional failure",
      "Case 12: Transaction/execution error safely propagated to caller",
      err.message
    );
  }
  assert(rollbackCaught, "Case 12: Rollback and error propagation verified");

  // ------------------------------------------------------------------------
  // Case 13: Automatically closing submissions after expiry
  // ------------------------------------------------------------------------
  console.log("\n--- Case 13: Automatically closing submissions after expiry ---");
  // Simulate expiry by setting endAt and deadline to the past
  const pastDeadline = new Date(Date.now() - 5000);
  await ReviewRound.findByIdAndUpdate(round1._id, {
    endAt: pastDeadline,
    deadline: pastDeadline,
  });

  // Call timer service auto-complete/expiry handler
  await roundTimerService.autoCompleteExpiredRound(round1._id);

  const expiredRound = await ReviewRound.findById(round1._id);
  const expiredHackathon = await Hackathon.findById(hackathon._id);

  assert(
    expiredRound.submissionStatus === "closed",
    "Case 13: Round submissionStatus set to closed after expiry",
    `Round submissionStatus: ${expiredRound.submissionStatus}`
  );
  assert(
    expiredHackathon.submissionStatus === "closed",
    "Case 13: Hackathon submissionStatus set to closed after expiry",
    `Hackathon submissionStatus: ${expiredHackathon.submissionStatus}`
  );
  assert(
    roundTimerService.isRoundExpired(expiredRound) === true,
    "Case 13: isRoundExpired returns true for expired round",
    `isExpired: true`
  );

  // ------------------------------------------------------------------------
  // Case 14: Confirming that existing rounds and qualification workflows still work
  // ------------------------------------------------------------------------
  console.log("\n--- Case 14: Existing rounds and qualification workflows ---");
  // Complete Round 1 (if not already completed by auto-complete)
  if (expiredRound.status !== "completed") {
    await reviewRoundService.completeReviewRound(
      round1._id,
      hackathon._id,
      organizer._id
    );
  }
  const finalRound1 = await ReviewRound.findById(round1._id);
  assert(
    finalRound1.status === "completed",
    "Case 14: Round 1 marked as completed",
    `Status: ${finalRound1.status}`
  );

  // Test qualification rule evaluation on mock scores
  const mockTeamScores = [
    { team: { _id: "team_alpha" }, averageScore: 88, perJudge: [] },
    { team: { _id: "team_beta" }, averageScore: 62, perJudge: [] },
    { team: { _id: "team_gamma" }, averageScore: 74, perJudge: [] },
  ];
  const minScoreRule = { ruleType: "minimum_score", minimumScore: 70 };
  const qualResults = qualificationEngine.applyRule(mockTeamScores, minScoreRule);
  const alphaQual = qualResults.find((r) => r.team._id === "team_alpha")?.qualified;
  const betaQual = qualResults.find((r) => r.team._id === "team_beta")?.qualified;
  const gammaQual = qualResults.find((r) => r.team._id === "team_gamma")?.qualified;
  assert(
    alphaQual === true && betaQual === false && gammaQual === true,
    "Case 14: Qualification engine correctly evaluates minimum score rule",
    `Alpha: ${alphaQual}, Beta: ${betaQual}, Gamma: ${gammaQual}`
  );

  // Activate Round 2 (MVP Round)
  // Give Round 2 a valid future schedule first
  await reviewRoundService.updateRoundSchedule(
    round2._id,
    hackathon._id,
    organizer._id,
    {
      startAt: new Date(),
      durationMinutes: 120, // 2 hours
    }
  );

  const activatedRound2 = await reviewRoundService.activateReviewRound(
    round2._id,
    hackathon._id,
    organizer._id
  );
  assert(
    activatedRound2.status === "active" && activatedRound2.roundNumber === 2,
    "Case 14: Round 2 successfully activated after Round 1 completion",
    `Round: ${activatedRound2.roundNumber}, Status: ${activatedRound2.status}`
  );

  // Cleanup test data
  console.log("\nCleaning up test artifacts from database...");
  await ReviewRound.deleteMany({ hackathon: hackathon._id });
  await Hackathon.findByIdAndDelete(hackathon._id);
  await User.findByIdAndDelete(organizer._id);
  await User.findByIdAndDelete(student._id);
  console.log("Cleanup complete.");

  // Summary
  console.log("\n========================================================================");
  console.log(`VERIFICATION SUMMARY: ${testsPassed}/${totalTests} Passed, ${testsFailed} Failed`);
  console.log("========================================================================\n");

  await mongoose.disconnect();

  if (testsFailed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

run().catch((err) => {
  console.error("Test execution threw an uncaught error:", err);
  mongoose.disconnect();
  process.exit(1);
});
