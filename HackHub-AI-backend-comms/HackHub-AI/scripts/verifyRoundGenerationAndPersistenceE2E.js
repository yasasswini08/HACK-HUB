// =============================================
//   HackHub AI — End-to-End Round Generation,
//   Persistence, and Dashboard Synchronization Test
// =============================================
// Comprehensive test suite covering Tests A through G
// of the critical round persistence task.
// =============================================

const axios = require("axios");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const BASE_URL = "http://localhost:5000/api";
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const { ensureHackathonRounds } = require("../services/reviewRoundService");

let organizerToken = "";
let studentToken = "";
let organizerUser = null;
let studentUser = null;

const createdHackathonIds = [];

let passedTests = 0;
let failedTests = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passedTests++;
  } else {
    console.error(`  ❌ FAIL: ${testName}`);
    failedTests++;
    throw new Error(`Assertion failed for: ${testName}`);
  }
}

async function setupUsers() {
  console.log("\n[SETUP] Authenticating test organizer and student...");
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyRoundGenerationAndPersistenceE2E.js" });

  // 1. Organizer
  let org = await User.findOne({ role: "organizer" });
  if (!org) {
    org = await User.create({
      name: "Test Organizer",
      email: `test_org_${Date.now()}@hackhub.test`,
      password: "Password123!",
      role: "organizer",
    });
  }
  organizerUser = org;

  // Login organizer
  const orgLoginRes = await axios.post(`${BASE_URL}/auth/login`, {
    email: org.email,
    password: "Password123!",
  }).catch(() => null);

  if (orgLoginRes && orgLoginRes.data.token) {
    organizerToken = orgLoginRes.data.token;
  } else {
    // Generate token directly via jwt if login password differed
    const jwt = require("jsonwebtoken");
    organizerToken = jwt.sign({ id: org._id, role: "organizer" }, process.env.JWT_SECRET, { expiresIn: "1d" });
  }

  // 2. Student
  let stu = await User.findOne({ role: "student" });
  if (!stu) {
    stu = await User.create({
      name: "Test Student",
      email: `test_student_${Date.now()}@hackhub.test`,
      password: "Password123!",
      role: "student",
    });
  }
  studentUser = stu;

  const stuLoginRes = await axios.post(`${BASE_URL}/auth/login`, {
    email: stu.email,
    password: "Password123!",
  }).catch(() => null);

  if (stuLoginRes && stuLoginRes.data.token) {
    studentToken = stuLoginRes.data.token;
  } else {
    const jwt = require("jsonwebtoken");
    studentToken = jwt.sign({ id: stu._id, role: "student" }, process.env.JWT_SECRET, { expiresIn: "1d" });
  }

  console.log(`  Organizer: ${organizerUser.email} (ID: ${organizerUser._id})`);
  console.log(`  Student:   ${studentUser.email} (ID: ${studentUser._id})`);
}

async function runTestA_FullStack() {
  console.log("\n--- TEST A: Full-stack Development Creation & Multi-Dashboard Sync ---");
  const now = new Date();
  const payload = {
    title: `Full-Stack E2E Test ${Date.now()}`,
    description: "Automated test for full_stack template with 3 rounds",
    maxRegistrations: 50,
    registrationStartAt: now.toISOString(),
    registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
    hackathonStart: new Date(now.getTime() + 6 * 86400000).toISOString(),
    hackathonEnd: new Date(now.getTime() + 8 * 86400000).toISOString(),
    hackathonType: "full_stack",
    deliveryMode: "online",
    evaluationStrategy: "ai_assisted",
    minTeamSize: 1,
    maxTeamSize: 4,
  };

  const res = await axios.post(`${BASE_URL}/hackathons`, payload, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });

  assert(res.status === 201, "Hackathon creation returns HTTP 201");
  const hackathon = res.data.hackathon;
  createdHackathonIds.push(hackathon._id);

  assert(hackathon.hackathonType === "full_stack", "Persisted hackathon has hackathonType === 'full_stack'");
  assert(hackathon.numberOfRounds === 3, "Persisted hackathon has numberOfRounds === 3");

  // Verify MongoDB records
  const dbRounds = await ReviewRound.find({ hackathon: hackathon._id }).sort({ roundNumber: 1 }).lean();
  assert(dbRounds.length === 3, "MongoDB reviewrounds collection contains exactly 3 rounds");
  assert(dbRounds[0].title === "Idea Submission" && dbRounds[0].evaluatorType === "ai", "Round 1 is 'Idea Submission' (AI)");
  assert(dbRounds[1].title === "Project Development" && dbRounds[1].evaluatorType === "ai", "Round 2 is 'Project Development' (AI)");
  assert(dbRounds[2].title === "Deployment & Technical Presentation" && dbRounds[2].evaluatorType === "ai", "Round 3 is 'Deployment & Technical Presentation' (AI)");
  assert(dbRounds[0].startDate !== "" && dbRounds[0].endDate !== "", "Round 1 has populated schedule dates");

  // Organizer retrieval API
  const orgRoundsRes = await axios.get(`${BASE_URL}/review-rounds/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });
  assert(orgRoundsRes.status === 200, "Organizer GET /review-rounds returns HTTP 200");
  const orgRounds = orgRoundsRes.data.reviewRounds || orgRoundsRes.data;
  assert(orgRounds.length === 3, "Organizer retrieval API returns exactly 3 rounds");
  assert(orgRounds[0]._id.toString() === dbRounds[0]._id.toString(), "Organizer API round 1 ID matches persisted DB round ID");

  // Register student & create team for student workspace test
  await Registration.findOneAndUpdate(
    { hackathon: hackathon._id, student: studentUser._id },
    { $set: { status: "registered", registeredAt: new Date() } },
    { upsert: true }
  );

  await Team.create({
    hackathon: hackathon._id,
    teamName: "Fullstack Team Alpha",
    teamNumber: 101,
    leader: studentUser._id,
    createdBy: studentUser._id,
    members: [studentUser._id],
    status: "active",
    currentQualifiedRound: 1,
  });

  // Student workspace retrieval API
  const studentWorkspaceRes = await axios.get(`${BASE_URL}/student-workspace/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${studentToken}` },
  });
  assert(studentWorkspaceRes.status === 200, "Student GET /student-workspace returns HTTP 200");
  const studentRounds = studentWorkspaceRes.data.reviewRounds || studentWorkspaceRes.data.workspace?.reviewRounds;
  assert(studentRounds.length === 3, "Student workspace API returns exactly 3 rounds");
  assert(studentRounds[0]._id.toString() === dbRounds[0]._id.toString(), "Student round 1 ID matches persisted DB round ID");
  assert(studentRounds[1]._id.toString() === dbRounds[1]._id.toString(), "Student round 2 ID matches persisted DB round ID");
  assert(studentRounds[2]._id.toString() === dbRounds[2]._id.toString(), "Student round 3 ID matches persisted DB round ID");
}

async function runTestB_Frontend() {
  console.log("\n--- TEST B: Frontend Development Creation & Multi-Dashboard Sync ---");
  const now = new Date();
  const payload = {
    title: `Frontend E2E Test ${Date.now()}`,
    description: "Automated test for frontend template with 2 rounds",
    maxRegistrations: 50,
    registrationStartAt: now.toISOString(),
    registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
    hackathonStart: new Date(now.getTime() + 6 * 86400000).toISOString(),
    hackathonEnd: new Date(now.getTime() + 8 * 86400000).toISOString(),
    hackathonType: "frontend",
    deliveryMode: "online",
    evaluationStrategy: "ai_assisted",
    minTeamSize: 1,
    maxTeamSize: 4,
  };

  const res = await axios.post(`${BASE_URL}/hackathons`, payload, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });

  assert(res.status === 201, "Hackathon creation returns HTTP 201");
  const hackathon = res.data.hackathon;
  createdHackathonIds.push(hackathon._id);

  assert(hackathon.hackathonType === "frontend", "Persisted hackathon has hackathonType === 'frontend'");
  assert(hackathon.numberOfRounds === 2, "Persisted hackathon has numberOfRounds === 2");

  const dbRounds = await ReviewRound.find({ hackathon: hackathon._id }).sort({ roundNumber: 1 }).lean();
  assert(dbRounds.length === 2, "MongoDB reviewrounds collection contains exactly 2 rounds");
  assert(dbRounds[0].title === "Idea Submission" && dbRounds[0].evaluatorType === "ai", "Round 1 is 'Idea Submission' (AI)");
  assert(dbRounds[1].title === "Prototype Evaluation" && dbRounds[1].evaluatorType === "ai", "Round 2 is 'Prototype Evaluation' (AI)");

  const orgRoundsRes = await axios.get(`${BASE_URL}/review-rounds/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });
  const orgRounds = orgRoundsRes.data.reviewRounds || orgRoundsRes.data;
  assert(orgRounds.length === 2, "Organizer retrieval API returns exactly 2 rounds");

  // Register student
  await Registration.findOneAndUpdate(
    { hackathon: hackathon._id, student: studentUser._id },
    { $set: { status: "registered", registeredAt: new Date() } },
    { upsert: true }
  );

  const studentWorkspaceRes = await axios.get(`${BASE_URL}/student-workspace/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${studentToken}` },
  });
  const studentRounds = studentWorkspaceRes.data.reviewRounds || studentWorkspaceRes.data.workspace?.reviewRounds;
  assert(studentRounds.length === 2, "Student workspace API returns exactly 2 rounds");
}

async function runTestC_Model() {
  console.log("\n--- TEST C: Model Development Creation & Multi-Dashboard Sync ---");
  const now = new Date();
  const payload = {
    title: `Model E2E Test ${Date.now()}`,
    description: "Automated test for model template with 2 rounds (combined dev & val)",
    maxRegistrations: 50,
    registrationStartAt: now.toISOString(),
    registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
    hackathonStart: new Date(now.getTime() + 6 * 86400000).toISOString(),
    hackathonEnd: new Date(now.getTime() + 8 * 86400000).toISOString(),
    hackathonType: "model",
    deliveryMode: "online",
    evaluationStrategy: "ai_assisted",
    minTeamSize: 1,
    maxTeamSize: 4,
  };

  const res = await axios.post(`${BASE_URL}/hackathons`, payload, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });

  assert(res.status === 201, "Hackathon creation returns HTTP 201");
  const hackathon = res.data.hackathon;
  createdHackathonIds.push(hackathon._id);

  assert(hackathon.hackathonType === "model", "Persisted hackathon has hackathonType === 'model'");
  assert(hackathon.numberOfRounds === 2, "Persisted hackathon has numberOfRounds === 2");

  const dbRounds = await ReviewRound.find({ hackathon: hackathon._id }).sort({ roundNumber: 1 }).lean();
  assert(dbRounds.length === 2, "MongoDB reviewrounds collection contains exactly 2 rounds");
  assert(dbRounds[0].title === "Idea Submission" && dbRounds[0].evaluatorType === "ai", "Round 1 is 'Idea Submission' (AI)");
  assert(dbRounds[1].title === "Model Development & Validation" && dbRounds[1].evaluatorType === "ai", "Round 2 is 'Model Development & Validation' (AI)");

  const orgRoundsRes = await axios.get(`${BASE_URL}/review-rounds/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });
  const orgRounds = orgRoundsRes.data.reviewRounds || orgRoundsRes.data;
  assert(orgRounds.length === 2, "Organizer retrieval API returns exactly 2 rounds");

  // Register student
  await Registration.findOneAndUpdate(
    { hackathon: hackathon._id, student: studentUser._id },
    { $set: { status: "registered", registeredAt: new Date() } },
    { upsert: true }
  );

  const studentWorkspaceRes = await axios.get(`${BASE_URL}/student-workspace/${hackathon._id}`, {
    headers: { Authorization: `Bearer ${studentToken}` },
  });
  const studentRounds = studentWorkspaceRes.data.reviewRounds || studentWorkspaceRes.data.workspace?.reviewRounds;
  assert(studentRounds.length === 2, "Student workspace API returns exactly 2 rounds");
}

async function runTestE_PersistenceAndRefresh() {
  console.log("\n--- TEST E: Persistence, Refresh & Idempotency ---");
  for (const hackathonId of createdHackathonIds) {
    const roundsBefore = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }).lean();
    const idsBefore = roundsBefore.map((r) => r._id.toString());

    // Call ensureHackathonRounds again to simulate a refresh/retry
    await ensureHackathonRounds(hackathonId);

    const roundsAfter = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }).lean();
    const idsAfter = roundsAfter.map((r) => r._id.toString());

    assert(roundsBefore.length === roundsAfter.length, `Round count remains identical (${roundsAfter.length}) after refresh`);
    assert(JSON.stringify(idsBefore) === JSON.stringify(idsAfter), `Round ObjectIds remain identical after refresh`);
  }
}

async function runTestF_ExistingHackathons() {
  console.log("\n--- TEST F: Existing Hackathon Repair ('check1' 6ad3966f383db06456b8cf77) ---");
  const check1Id = "6ad3966f383db06456b8cf77";
  const check1Hackathon = await Hackathon.findById(check1Id).lean();
  assert(!!check1Hackathon, "Hackathon 'check1' exists in database");

  const check1Rounds = await ReviewRound.find({ hackathon: check1Id }).sort({ roundNumber: 1 }).lean();
  assert(check1Rounds.length === 3, "Hackathon 'check1' has 3 persisted rounds in MongoDB");

  const orgRes = await axios.get(`${BASE_URL}/review-rounds/${check1Id}`, {
    headers: { Authorization: `Bearer ${organizerToken}` },
  });
  const orgRounds = orgRes.data.reviewRounds || orgRes.data;
  assert(orgRounds.length === 3, "Organizer API returns all 3 rounds for 'check1'");
  assert(orgRounds[0].title === "Problem Understanding", "Round 1 is 'Problem Understanding'");
  assert(orgRounds[1].title === "AI / Model Evaluation", "Round 2 is 'AI / Model Evaluation'");
  assert(orgRounds[2].title === "UI Evaluation", "Round 3 is 'UI Evaluation'");
}

async function runTestG_QualificationAccessGating() {
  console.log("\n--- TEST G: Backend Round Eligibility & Access Gating ---");
  const hackathonId = createdHackathonIds[0]; // Full-stack 3 rounds
  const rounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });

  // Verify that submitting to locked Round 2 when team is at Round 1 is rejected by backend
  try {
    await axios.post(
      `${BASE_URL}/submissions/submit/${hackathonId}`,
      {
        roundNumber: 2,
        title: "Premature Round 2 Submission",
        description: "Attempting to submit without qualifying",
        githubLink: "https://github.com/test/repo",
      },
      { headers: { Authorization: `Bearer ${studentToken}` } }
    );
    assert(false, "Premature Round 2 submission should be rejected");
  } catch (err) {
    const status = err.response?.status;
    assert(status === 400 || status === 403, `Premature Round 2 submission correctly rejected with HTTP ${status}`);
  }
}

async function cleanup() {
  console.log("\n[CLEANUP] Cleaning up test-created hackathons...");
  for (const id of createdHackathonIds) {
    await Hackathon.findByIdAndDelete(id);
    await ReviewRound.deleteMany({ hackathon: id });
    await Team.deleteMany({ hackathon: id });
    await Registration.deleteMany({ hackathon: id });
  }
  console.log("  Cleaned up all temporary test records.");
  await mongoose.disconnect();
}

async function runAll() {
  try {
    await setupUsers();
    await runTestA_FullStack();
    await runTestB_Frontend();
    await runTestC_Model();
    await runTestE_PersistenceAndRefresh();
    await runTestF_ExistingHackathons();
    await runTestG_QualificationAccessGating();
  } catch (err) {
    console.error("Test execution encountered an error:", err.message);
  } finally {
    await cleanup();
    console.log("\n=============================================");
    console.log(`TOTAL TESTS: ${passedTests + failedTests}`);
    console.log(`PASSED:      ${passedTests}`);
    console.log(`FAILED:      ${failedTests}`);
    console.log("=============================================\n");
    if (failedTests > 0) process.exit(1);
    else process.exit(0);
  }
}

runAll();
