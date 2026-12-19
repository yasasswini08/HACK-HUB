// ==============================================================
//   HackHub AI — Open Submissions & Round Lifecycle Verification
//   Tests Organizer Open Submissions control and Student submissions end-to-end
// ==============================================================

const path = require("path");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_BASE = "http://localhost:5000/api";

// Models
const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");

let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName, details = "") {
  if (condition) {
    testsPassed++;
    console.log(`  ✅ [PASS] ${testName}${details ? " — " + details : ""}`);
  } else {
    testsFailed++;
    console.error(`  ❌ [FAIL] ${testName}${details ? " — " + details : ""}`);
  }
}

async function request(baseUrl, endpoint, options = {}) {
  const url = `${baseUrl}${endpoint}`;
  const headers = { "Content-Type": "application/json" };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }

  const fetchOptions = {
    method: options.method || "GET",
    headers,
  };
  if (options.body) {
    fetchOptions.body = JSON.stringify(options.body);
  }

  const res = await fetch(url, fetchOptions);
  let data = null;
  const contentType = res.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  return { status: res.status, ok: res.ok, data };
}

async function runTests() {
  console.log("==============================================================");
  console.log("🧪 STARTING OPEN SUBMISSIONS END-TO-END VERIFICATION TEST SUITE");
  console.log("==============================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyOpenSubmissionsFix.js" });

  // 1. Authenticate Golden Organizer
  const orgLogin = await request(API_BASE, "/auth/login", {
    method: "POST",
    body: { email: "golden_organizer@hackhub.ai", password: "Password@123" },
  });
  assert(orgLogin.ok, "Organizer Authentication", `Logged in as ${orgLogin.data?.user?.email}`);
  const orgToken = orgLogin.data.token;
  const orgId = orgLogin.data.user.id;

  // 2. Set up / find a test hackathon with teams formed
  let testHack = await Hackathon.findOne({
    organizer: orgId,
    status: { $in: ["ongoing", "reviewing"] },
  });

  if (!testHack) {
    console.log("Creating dedicated test hackathon...");
    testHack = await Hackathon.create({
      title: `E2E Test Hackathon ${Date.now()}`,
      organizer: orgId,
      status: "ongoing",
      lifecycleStage: "hackathon_active",
      teamsFormed: true,
      submissionStatus: "closed",
      numberOfRounds: 3,
      reviewRoundsCreated: 0,
      minTeamSize: 1,
      maxTeamSize: 4,
    });
  } else {
    // Ensure teamsFormed is true and submissionStatus is initial
    testHack.teamsFormed = true;
    testHack.status = "ongoing";
    testHack.submissionStatus = "closed";
    testHack.currentReviewRound = null;
    await testHack.save();
  }
  const hackathonId = String(testHack._id);
  console.log(`Using Hackathon: ${testHack.title} (${hackathonId})`);

  // Ensure an assigned student and team exists for student submission tests
  let studentUser = await User.findOne({ role: "student" });
  if (!studentUser) {
    studentUser = await User.create({
      name: "E2E Student",
      email: `student_e2e_${Date.now()}@hackhub.ai`,
      password: "Password@123",
      role: "student",
      accountStatus: "active",
    });
  }
  const studentToken = jwt.sign(
    { id: studentUser._id, role: "student" },
    process.env.JWT_SECRET || "hackhub_jwt_super_secret_key_change_in_production",
    { expiresIn: "1h" }
  );

  let team = await Team.findOne({ hackathon: testHack._id, members: studentUser._id });
  if (!team) {
    team = await Team.create({
      hackathon: testHack._id,
      teamName: `Alpha Team ${Date.now()}`,
      teamNumber: Math.floor(1000 + Math.random() * 9000),
      members: [studentUser._id],
      leader: studentUser._id,
    });
  }

  let reg = await Registration.findOne({ hackathon: testHack._id, student: studentUser._id });
  if (!reg) {
    reg = await Registration.create({
      hackathon: testHack._id,
      student: studentUser._id,
      team: team._id,
      status: "registered",
    });
  } else {
    reg.team = team._id;
    reg.status = "registered";
    await reg.save();
  }

  // Clear any existing active or test rounds on this hackathon to start in clean state
  await ReviewRound.deleteMany({ hackathon: testHack._id, roundNumber: { $gte: 90 } });
  await ReviewRound.updateMany(
    { hackathon: testHack._id, status: "active" },
    { $set: { status: "completed", submissionStatus: "closed" } }
  );
  testHack.currentReviewRound = null;
  await testHack.save();

  // Create an upcoming review round for testing
  const upcomingRound = await ReviewRound.create({
    hackathon: testHack._id,
    roundNumber: 99,
    reviewOrder: 99,
    title: `Round 99: Test Evaluation Round ${Date.now()}`,
    roundType: "code",
    submissionType: "github",
    status: "upcoming",
    submissionStatus: "closed",
    evaluationCriteria: [
      { key: "innovation", name: "Innovation", maxScore: 100, passingScore: 70 },
    ],
    createdBy: orgId,
  });
  const roundId = String(upcomingRound._id);
  console.log(`Created Test Round: ${upcomingRound.title} (${roundId})`);

  console.log("\n--- TEST GROUP 1: Upcoming Round → Activate Round ---");

  // Cannot open submissions while round is upcoming
  const prematureOpen = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });
  assert(prematureOpen.status === 400, "Rejects Opening Submissions on Upcoming Round", `Status: ${prematureOpen.status}, msg: ${prematureOpen.data?.message}`);

  // Test 1: Activate Upcoming Round
  const activateRes = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(activateRes.status === 200, "Activates Upcoming Round", `Status: ${activateRes.status}, title: ${activateRes.data?.reviewRound?.title}`);

  const activatedRoundDb = await ReviewRound.findById(roundId);
  assert(activatedRoundDb.status === "active", "Round Status Persisted as 'active' in MongoDB");

  const hackWithActiveRound = await Hackathon.findById(hackathonId);
  assert(String(hackWithActiveRound.currentReviewRound) === roundId, "Hackathon.currentReviewRound Points to Activated Round");

  console.log("\n--- TEST GROUP 2: Active, Closed Round → Open Submissions ---");

  // Test 2: Open Submissions on Active Round
  const openRes = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });
  assert(openRes.status === 200, "Opens Submissions for Active Round", `Status: ${openRes.status}, roundSubStatus: ${openRes.data?.roundSubmissionStatus}`);

  const openRoundDb = await ReviewRound.findById(roundId);
  assert(openRoundDb.submissionStatus === "open", "Round.submissionStatus Persisted as 'open' in DB");

  const openHackDb = await Hackathon.findById(hackathonId);
  assert(openHackDb.submissionStatus === "open", "Hackathon.submissionStatus Synced to 'open' in DB");

  console.log("\n--- TEST GROUP 3: Active, Open Round → Close Submissions ---");

  // Test 3: Close Submissions on Active Round
  const closeRes = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "closed" },
  });
  assert(closeRes.status === 200, "Closes Submissions for Active Round", `Status: ${closeRes.status}, roundSubStatus: ${closeRes.data?.roundSubmissionStatus}`);

  const closedRoundDb = await ReviewRound.findById(roundId);
  assert(closedRoundDb.submissionStatus === "closed", "Round.submissionStatus Persisted as 'closed' in DB");

  const closedHackDb = await Hackathon.findById(hackathonId);
  assert(closedHackDb.submissionStatus === "closed", "Hackathon.submissionStatus Synced to 'closed' in DB");

  console.log("\n--- TEST GROUP 4: Completed Round → Prevent Reopening Submissions ---");

  // Complete the round
  const completeRes = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/complete`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(completeRes.status === 200, "Completes Active Review Round", `Status: ${completeRes.status}`);

  const completedRoundDb = await ReviewRound.findById(roundId);
  assert(completedRoundDb.status === "completed", "Round.status Persisted as 'completed'");
  assert(completedRoundDb.submissionStatus === "closed", "Round.submissionStatus Automatically Closed on Completion");

  // Test 4: Attempt to reopen submissions on completed round -> must be rejected 400
  const reopenCompleted = await request(API_BASE, `/review-rounds/${hackathonId}/${roundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });
  assert(reopenCompleted.status === 400, "Prevents Reopening Submissions for Completed Round", `Status: ${reopenCompleted.status}, msg: ${reopenCompleted.data?.message}`);

  console.log("\n--- TEST GROUP 5: Authorization & Ownership Validation ---");

  // Create another upcoming round for auth checks
  const authRound = await ReviewRound.create({
    hackathon: testHack._id,
    roundNumber: 100,
    reviewOrder: 100,
    title: `Round 100: Auth Round ${Date.now()}`,
    roundType: "code",
    submissionType: "github",
    status: "upcoming",
    submissionStatus: "closed",
    evaluationCriteria: [{ key: "c1", name: "C1", maxScore: 100, passingScore: 70 }],
    createdBy: orgId,
  });
  const authRoundId = String(authRound._id);

  // Ensure test team is qualified for test round 100
  team.currentQualifiedRound = 100;
  await team.save();

  // Unauthenticated request
  const unauthRes = await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/activate`, {
    method: "PATCH",
  });
  assert(unauthRes.status === 401, "Rejects Unauthenticated Activation", `Status: ${unauthRes.status}`);

  // Student role attempting to activate
  const studentActivate = await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/activate`, {
    method: "PATCH",
    token: studentToken,
  });
  assert(studentActivate.status === 403, "Forbids Student Role from Activating Round (RBAC)", `Status: ${studentActivate.status}`);

  // Student role attempting to change submission status
  const studentSubStatus = await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/submission-status`, {
    method: "PATCH",
    token: studentToken,
    body: { status: "open" },
  });
  assert(studentSubStatus.status === 403, "Forbids Student Role from Modifying Submission Status (RBAC)", `Status: ${studentSubStatus.status}`);

  // Different organizer attempting to control this hackathon
  const anotherOrg = await User.findOne({ role: "organizer", _id: { $ne: orgId } });
  if (anotherOrg) {
    const anotherOrgToken = jwt.sign(
      { id: anotherOrg._id, role: "organizer" },
      process.env.JWT_SECRET || "hackhub_jwt_super_secret_key_change_in_production",
      { expiresIn: "1h" }
    );
    const nonOwnerActivate = await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/activate`, {
      method: "PATCH",
      token: anotherOrgToken,
    });
    assert(nonOwnerActivate.status === 403, "Forbids Non-Owner Organizer from Activating Round", `Status: ${nonOwnerActivate.status}, msg: ${nonOwnerActivate.data?.message}`);

    const nonOwnerSub = await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/submission-status`, {
      method: "PATCH",
      token: anotherOrgToken,
      body: { status: "open" },
    });
    assert(nonOwnerSub.status === 403, "Forbids Non-Owner Organizer from Modifying Submission Status", `Status: ${nonOwnerSub.status}, msg: ${nonOwnerSub.data?.message}`);
  }

  console.log("\n--- TEST GROUP 6 & 7: Student Submission Workflow When Open vs Closed ---");

  // Activate authRound and OPEN submissions
  await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });

  // Test 6: Student saves draft while open -> 200/201
  const draftRes = await request(API_BASE, `/submissions/draft/${hackathonId}`, {
    method: "PUT",
    token: studentToken,
    body: {
      title: "HealthAI Diagnostics Portal",
      description: "An automated clinical diagnostic AI assistant for triage.",
      githubLink: "https://github.com/hackhub/health-ai",
      demoLink: "https://healthai.example.com",
    },
  });
  assert(draftRes.ok, "Student Saves Draft While Submissions Open", `Status: ${draftRes.status}, version: ${draftRes.data?.version}`);

  // Test 6b: Student submits final project while open -> 200
  const submitRes = await request(API_BASE, `/submissions/submit/${hackathonId}`, {
    method: "POST",
    token: studentToken,
  });
  assert(submitRes.ok, "Student Submits Final Project While Submissions Open", `Status: ${submitRes.status}, status: ${submitRes.data?.status}`);

  // Now CLOSE submissions on the round
  await request(API_BASE, `/review-rounds/${hackathonId}/${authRoundId}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "closed" },
  });

  // Test 7: Student attempts to save draft while closed -> 400
  const closedDraft = await request(API_BASE, `/submissions/draft/${hackathonId}`, {
    method: "PUT",
    token: studentToken,
    body: { title: "Attempt After Close" },
  });
  assert(closedDraft.status === 400, "Student Draft Rejected When Submissions Closed", `Status: ${closedDraft.status}, msg: ${closedDraft.data?.message}`);

  // Student attempts to submit project while closed -> 400
  const closedSubmit = await request(API_BASE, `/submissions/submit/${hackathonId}`, {
    method: "POST",
    token: studentToken,
  });
  assert(closedSubmit.status === 400, "Student Final Submit Rejected When Submissions Closed", `Status: ${closedSubmit.status}, msg: ${closedSubmit.data?.message}`);

  console.log("\n--- TEST GROUP 8: Persistence & Independent Round States ---");

  // Test 8: Fetch review rounds via API and verify persistence
  const roundsListRes = await request(API_BASE, `/review-rounds/${hackathonId}`, {
    method: "GET",
    token: orgToken,
  });
  assert(roundsListRes.ok, "Fetches All Review Rounds for Hackathon", `Total: ${roundsListRes.data?.totalRounds}`);
  const fetchedRounds = roundsListRes.data?.reviewRounds || [];

  const round99Fetched = fetchedRounds.find((r) => String(r._id) === roundId);
  assert(round99Fetched?.status === "completed", "Round 99 Correctly Persisted as 'completed'");
  assert(round99Fetched?.submissionStatus === "closed", "Round 99 Correctly Persisted as 'closed'");

  const round100Fetched = fetchedRounds.find((r) => String(r._id) === authRoundId);
  assert(round100Fetched?.status === "active", "Round 100 Correctly Persisted as 'active'");
  assert(round100Fetched?.submissionStatus === "closed", "Round 100 Correctly Persisted as 'closed'");

  console.log("\n==============================================================");
  console.log(`🏁 TEST RESULTS: ${testsPassed} Passed, ${testsFailed} Failed`);
  console.log("==============================================================\n");

  await mongoose.disconnect();
  process.exit(testsFailed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error("Test Suite Execution Error:", err);
  process.exit(1);
});
