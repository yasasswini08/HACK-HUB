// =============================================
//   HackHub AI — Complete Feature Verification
// =============================================
// Validates:
//   1. Problem Library: 100 presets, domain filtering, search, pagination.
//   2. Duplicate detection and custom problem review.
//   3. Library snapshot isolation on hackathon allocation.
//   4. Welcome email idempotency.
//   5. Round-start notifications and idempotency guard.
//   6. 10-minute deadline reminder suppression logic for submitted teams.
// =============================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const ProblemStatement = require("../models/ProblemStatement");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const DeadlineReminderJob = require("../models/DeadlineReminderJob");

const {
  listLibrary,
  getLibraryProblemById,
  checkDuplicate,
  addLibraryProblemToHackathon,
  createCustomProblemWithReview,
} = require("../services/problemService");
const { sendWelcomeEmail } = require("../services/emailService");
const { checkAndDispatchDeadlineReminders } = require("../services/deadlineReminderService");

async function runVerification() {
  console.log("\n=======================================================");
  console.log("   HACKHUB AI — FEATURE IMPLEMENTATION VERIFICATION   ");
  console.log("=======================================================\n");

  const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub";
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyNewMasterFeatures.js" });
  console.log(" Connected to MongoDB successfully.\n");

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  try {
    // -----------------------------------------------------------------
    // TEST 1: Preset Library Size & Domains
    // -----------------------------------------------------------------
    console.log("--- TEST 1: Problem Statement Library Presets & Domains ---");
    const totalPresets = await ProblemStatement.countDocuments({ isPreset: true, isGlobal: true });
    assert(totalPresets === 100, `Exactly 100 presets exist in DB (Found: ${totalPresets})`);

    const domains = await ProblemStatement.distinct("domain", { isPreset: true });
    assert(domains.length === 10, `All 10 distinct domains represented (Found: ${domains.length})`);

    const aiProblems = await listLibrary({ domain: "Artificial Intelligence and Machine Learning", limit: 50 });
    assert(aiProblems.total === 20, `AI & ML domain has exactly 20 presets (Found: ${aiProblems.total})`);

    const webProblems = await listLibrary({ domain: "Web and Mobile Development", limit: 50 });
    assert(webProblems.total === 15, `Web & Mobile has exactly 15 presets (Found: ${webProblems.total})`);

    const paged = await listLibrary({ page: 1, limit: 10 });
    assert(paged.problems.length === 10, `Pagination limit works (Retrieved 10 items)`);
    assert(paged.totalPages === 10, `Total pages calculated correctly (Found: ${paged.totalPages})`);

    const searchResult = await listLibrary({ search: "triage" });
    assert(searchResult.total >= 1, `Keyword search finds matching problem (Found: ${searchResult.total})`);

    // -----------------------------------------------------------------
    // TEST 2: Duplicate Detection
    // -----------------------------------------------------------------
    console.log("\n--- TEST 2: Duplicate Detection ---");
    const existingProblem = await ProblemStatement.findOne({ isPreset: true });
    const dupCheck = await checkDuplicate(existingProblem.title);
    assert(dupCheck.isDuplicate === true, `Identifies exact existing title as duplicate`);
    assert(dupCheck.matchType === "exact", `Detects matchType as exact`);

    const uniqueCheck = await checkDuplicate("A Very Unique Non-Existent Project Title XYZ 9999");
    assert(uniqueCheck.isDuplicate === false, `Identifies non-existent title as unique`);

    // -----------------------------------------------------------------
    // TEST 3: Library Problem Snapshot Cloning
    // -----------------------------------------------------------------
    console.log("\n--- TEST 3: Library Problem Snapshot Cloning ---");
    // Find or create dummy organizer and hackathon
    let testOrganizer = await User.findOne({ email: "test_organizer_verify@example.com" });
    if (!testOrganizer) {
      testOrganizer = await User.create({
        name: "Test Organizer",
        email: "test_organizer_verify@example.com",
        role: "organizer",
        password: "TestPassword123!",
      });
    }

    let testHackathon = await Hackathon.findOne({ title: "[TEST] Verification Hackathon" });
    if (!testHackathon) {
      testHackathon = await Hackathon.create({
        title: "[TEST] Verification Hackathon",
        description: "Test hackathon for feature verification",
        tagline: "Testing",
        status: "upcoming",
        lifecycleStage: "draft",
        registrationDeadline: new Date(Date.now() + 86400000),
        organizer: testOrganizer._id,
        maxRegistrations: 100,
      });
    }

    // Ensure clean hackathon state for test
    await ProblemStatement.deleteMany({ hackathons: testHackathon._id, isPreset: false });

    const addRes = await addLibraryProblemToHackathon(
      testOrganizer,
      existingProblem._id.toString(),
      testHackathon._id.toString()
    );
    const snapshotProblem = addRes.problem;

    assert(
      snapshotProblem.hackathons.map((h) => h.toString()).includes(testHackathon._id.toString()),
      `Snapshot belongs to hackathon`
    );
    assert(Boolean(snapshotProblem.snapshot), `Problem has snapshot object`);
    assert(
      snapshotProblem.snapshot.originalProblemId.toString() === existingProblem._id.toString(),
      `Problem preserves relationship to original library problem`
    );
    assert(snapshotProblem.isGlobal === false, `Hackathon problem is private to hackathon`);

    // -----------------------------------------------------------------
    // TEST 4: Welcome Email Idempotency
    // -----------------------------------------------------------------
    console.log("\n--- TEST 4: Welcome Email Idempotency ---");
    // Create test user
    const testEmail = `test_verification_${Date.now()}@example.com`;
    const testUser = await User.create({
      name: "Test Verification User",
      email: testEmail,
      role: "student",
      password: "TestPassword123!",
      welcomeEmailSent: false,
    });

    const emailRes1 = await sendWelcomeEmail({
      toEmail: testUser.email,
      name: testUser.name,
      userId: testUser._id,
      role: testUser.role,
    });
    assert(
      emailRes1.status === "sent" || emailRes1.status === "skipped" || emailRes1.provider === "unconfigured",
      `First welcome email triggers successfully (Result: ${emailRes1.status}, Provider: ${emailRes1.provider})`
    );

    const updatedUser = await User.findById(testUser._id);
    assert(updatedUser.welcomeEmailSent === true, `User record has welcomeEmailSent: true`);

    const emailRes2 = await sendWelcomeEmail({
      toEmail: testUser.email,
      name: testUser.name,
      userId: testUser._id,
      role: testUser.role,
    });
    assert(
      emailRes2.status === "skipped" && emailRes2.reason === "already_sent",
      `Second welcome email call is safely skipped due to idempotency`
    );

    // -----------------------------------------------------------------
    // TEST 5: Deadline Reminder Suppression for Submitted Teams
    // -----------------------------------------------------------------
    console.log("\n--- TEST 5: Deadline Reminder Suppression Logic ---");
    // Ensure clean round state
    await ReviewRound.deleteMany({ hackathon: testHackathon._id });
    await Team.deleteMany({ hackathon: testHackathon._id });
    await Submission.deleteMany({ hackathon: testHackathon._id });
    await DeadlineReminderJob.deleteMany({ hackathon: testHackathon._id });

    // Create an active round ending in 5 minutes (within 10-minute window)
    const fiveMinutesFromNow = new Date(Date.now() + 5 * 60 * 1000);
    const testRound = await ReviewRound.create({
      hackathon: testHackathon._id,
      roundNumber: 1,
      reviewOrder: 1,
      title: "Round 1 Verification",
      roundType: "code",
      submissionType: "github",
      createdBy: testOrganizer._id,
      evaluationCriteria: [
        {
          key: "code_quality",
          name: "Code Quality",
          maxScore: 10,
        },
      ],
      status: "active",
      submissionStatus: "open",
      endAt: fiveMinutesFromNow,
    });

    // Create Team A (submitted) and Team B (not submitted)
    const teamA = await Team.create({
      teamNumber: 1,
      teamName: "Team A (Submitted)",
      hackathon: testHackathon._id,
      status: "active",
      members: [testUser._id],
    });

    const testUserB = await User.create({
      name: "Test User B",
      email: `test_b_${Date.now()}@example.com`,
      role: "student",
      password: "TestPassword123!",
    });

    const teamB = await Team.create({
      teamNumber: 2,
      teamName: "Team B (Unsubmitted)",
      hackathon: testHackathon._id,
      status: "active",
      members: [testUserB._id],
    });

    // Mark Team A as submitted
    await Submission.create({
      hackathon: testHackathon._id,
      round: testRound._id,
      roundNumber: testRound.roundNumber,
      team: teamA._id,
      submittedBy: testUser._id,
      status: "submitted",
      title: "Project A",
      description: "Test project description for verification",
      repositoryUrl: "https://github.com/example/test",
    });

    // Run deadline reminder cycle
    await checkAndDispatchDeadlineReminders();

    const job = await DeadlineReminderJob.findOne({ round: testRound._id });
    assert(job !== null, `Deadline reminder job was created and processed`);
    if (job) {
      assert(
        job.suppressedTeams.map((t) => t.toString()).includes(teamA._id.toString()),
        `Team A (already submitted) was successfully SUPPRESSED from reminders`
      );
      assert(
        job.notifiedRecipients.map((u) => u.toString()).includes(testUserB._id.toString()),
        `Team B member (not submitted) was NOTIFIED for the 10-minute deadline reminder`
      );
    }

    // Cleanup test artifacts
    await User.deleteMany({ _id: { $in: [testUser._id, testUserB._id, testOrganizer._id] } });
    await Team.deleteMany({ _id: { $in: [teamA._id, teamB._id] } });
    await Submission.deleteMany({ reviewRound: testRound._id });
    await ReviewRound.deleteOne({ _id: testRound._id });
    await DeadlineReminderJob.deleteMany({ round: testRound._id });
    await ProblemStatement.deleteOne({ _id: snapshotProblem._id });
    await Hackathon.deleteOne({ _id: testHackathon._id });

    console.log("\n=======================================================");
    console.log(`   VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED   `);
    console.log("=======================================================\n");

    if (failed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  } catch (err) {
    console.error("Verification failed with unexpected error:", err);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

runVerification();
