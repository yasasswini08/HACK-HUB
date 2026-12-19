// ========================================================================
//   HackHub AI — Complete Multi-Round Lifecycle, Qualification & Gate Test
//   Scenarios A, B, C, D, and E
// ========================================================================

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
const EvaluationScore = require("../models/EvaluationScore");
const AIReport = require("../models/AIReport");
const Judgment = require("../models/Judgment");
const JudgeAssignment = require("../models/JudgeAssignment");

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

function makeToken(user) {
  return jwt.sign(
    { id: user._id, role: user.role, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );
}

async function runTestSuite() {
  console.log("========================================================================");
  console.log("🧪 STARTING COMPREHENSIVE MULTI-ROUND LIFECYCLE & QUALIFICATION TEST");
  console.log("========================================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyDynamicMultiRoundLifecycle.js" });

  // 1. Setup Test Users
  let organizer = await User.findOne({ role: "organizer" });
  if (!organizer) {
    organizer = await User.create({
      name: "Test Organizer",
      email: "organizer.e2e@test.hackhub.com",
      password: "HashedPassword123!",
      role: "organizer",
    });
  }
  const orgToken = makeToken(organizer);

  let judge = await User.findOne({ role: "judge" });
  if (!judge) {
    judge = await User.create({
      name: "Test Judge",
      email: "judge.e2e@test.hackhub.com",
      password: "HashedPassword123!",
      role: "judge",
    });
  }
  const judgeToken = makeToken(judge);

  // Students
  let studentA = await User.findOne({ email: "student.alpha@test.hackhub.com" });
  if (!studentA) {
    studentA = await User.create({
      name: "Alice Alpha",
      email: "student.alpha@test.hackhub.com",
      password: "HashedPassword123!",
      role: "student",
    });
  }
  const tokenA = makeToken(studentA);

  let studentB = await User.findOne({ email: "student.beta@test.hackhub.com" });
  if (!studentB) {
    studentB = await User.create({
      name: "Bob Beta",
      email: "student.beta@test.hackhub.com",
      password: "HashedPassword123!",
      role: "student",
    });
  }
  const tokenB = makeToken(studentB);

  // ========================================================================
  // SCENARIO D: TEMPLATE VERIFICATION (FRONTEND & MODEL DEVELOPMENT)
  // ========================================================================
  console.log("\n📋 SCENARIO D: Hackathon Type Templates & Exact Round Count Verification");

  // D1: Frontend Development (must be exactly 2 rounds)
  const feRes = await request(API_BASE, "/hackathons", {
    method: "POST",
    token: orgToken,
    body: {
      title: "Frontend Dev Template Test " + Date.now(),
      description: "Testing frontend 2-round template",
      hackathonType: "frontend",
      deliveryMode: "offline",
      evaluationStrategy: "hybrid",
      maxRegistrations: 50,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000).toISOString(),
    },
  });

  assert(feRes.status === 201, "Create frontend template hackathon returns 201", feRes.data?.message);
  const feHackathonId = feRes.data?.hackathon?._id;
  const feRounds = await ReviewRound.find({ hackathon: feHackathonId }).sort({ roundNumber: 1 });
  assert(feRounds.length === 2, "Frontend template creates exactly 2 rounds", `Found ${feRounds.length} rounds`);
  if (feRounds.length === 2) {
    assert(feRounds[0].evaluatorType === "ai", "Frontend Round 1 is AI Evaluated", feRounds[0].evaluatorType);
    assert(feRounds[0].submissionType === "github", "Frontend Round 1 requires github repo/artifacts", feRounds[0].submissionType);
    assert(feRounds[1].evaluatorType === "judge", "Frontend Round 2 is Judge Evaluated", feRounds[1].evaluatorType);
    assert(feRounds[1].submissionType === "demo", "Frontend Round 2 requires demo video/screen", feRounds[1].submissionType);
  }

  // D2: Model Development (must be exactly 1 round)
  const modelRes = await request(API_BASE, "/hackathons", {
    method: "POST",
    token: orgToken,
    body: {
      title: "Model Dev Template Test " + Date.now(),
      description: "Testing model 1-round template",
      hackathonType: "model",
      deliveryMode: "online",
      evaluationStrategy: "ai_assisted",
      maxRegistrations: 50,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000).toISOString(),
    },
  });

  assert(modelRes.status === 201, "Create model template hackathon returns 201", modelRes.data?.message);
  const modelHackathonId = modelRes.data?.hackathon?._id;
  const modelRounds = await ReviewRound.find({ hackathon: modelHackathonId }).sort({ roundNumber: 1 });
  assert(modelRounds.length === 1, "Model template creates exactly 1 round", `Found ${modelRounds.length} rounds`);
  if (modelRounds.length === 1) {
    assert(modelRounds[0].evaluatorType === "ai", "Model Round 1 is AI Evaluated", modelRounds[0].evaluatorType);
    assert(modelRounds[0].submissionType === "github", "Model Round 1 requires github code & model artifacts", modelRounds[0].submissionType);
  }

  // ========================================================================
  // SCENARIO A: FULL-STACK DEVELOPMENT (3 ROUNDS) END-TO-END
  // ========================================================================
  console.log("\n🚀 SCENARIO A: Full-stack Development 3-Round Lifecycle End-to-End");

  // Step 1: Create Full-stack Hackathon
  const fsRes = await request(API_BASE, "/hackathons", {
    method: "POST",
    token: orgToken,
    body: {
      title: "Fullstack Multi-Round Master " + Date.now(),
      description: "Complete 3-round full-stack hackathon",
      hackathonType: "full_stack",
      deliveryMode: "offline",
      evaluationStrategy: "hybrid",
      maxRegistrations: 50,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000).toISOString(),
    },
  });

  assert(fsRes.status === 201, "Create Full-stack hackathon returns 201", fsRes.data?.message);
  const hackathonId = fsRes.data?.hackathon?._id;

  // Step 2: Verify Initial 3 Rounds
  const rounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  assert(rounds.length === 3, "Full-stack template creates exactly 3 rounds", `Found ${rounds.length} rounds`);

  const round1 = rounds[0];
  const round2 = rounds[1];
  const round3 = rounds[2];

  assert(round1.evaluatorType === "judge", "Round 1 Evaluator is Judge", round1.evaluatorType);
  assert(round1.submissionType === "presentation", "Round 1 Submission is presentation (approach document)", round1.submissionType);
  assert(round2.evaluatorType === "ai", "Round 2 Evaluator is AI", round2.evaluatorType);
  assert(round2.submissionType === "github", "Round 2 Submission is github repo / project zip", round2.submissionType);
  assert(round3.evaluatorType === "judge", "Round 3 Evaluator is Judge", round3.evaluatorType);
  assert(round3.submissionType === "demo", "Round 3 Submission is demo video / screen recording", round3.submissionType);

  // Step 3: Setup 2 Test Teams (Alpha & Beta)
  await Registration.deleteMany({ hackathon: hackathonId });
  await Team.deleteMany({ hackathon: hackathonId });

  const teamAlpha = await Team.create({
    teamName: "Team Alpha Qualified",
    teamNumber: 101,
    hackathon: hackathonId,
    createdBy: studentA._id,
    members: [{ _id: studentA._id, name: studentA.name, email: studentA.email }],
    status: "active",
    currentQualifiedRound: 1,
    roundStatus: [],
  });

  const teamBeta = await Team.create({
    teamName: "Team Beta Eliminated",
    teamNumber: 102,
    hackathon: hackathonId,
    createdBy: studentB._id,
    members: [{ _id: studentB._id, name: studentB.name, email: studentB.email }],
    status: "active",
    currentQualifiedRound: 1,
    roundStatus: [],
  });

  await Registration.create({
    student: studentA._id,
    hackathon: hackathonId,
    team: teamAlpha._id,
    status: "registered",
  });
  await Registration.create({
    student: studentB._id,
    hackathon: hackathonId,
    team: teamBeta._id,
    status: "registered",
  });

  // Advance hackathon to ongoing with teamsFormed = true
  await Hackathon.findByIdAndUpdate(hackathonId, {
    status: "ongoing",
    lifecycleStage: "hackathon_active",
    teamsFormed: true,
    submissionStatus: "open",
  });

  // Step 4: Round 1 Activation & Open Submissions
  const actR1Res = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(actR1Res.status === 200, "Activate Round 1 succeeded", actR1Res.data?.message);

  const openSubR1 = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });
  assert(openSubR1.status === 200, "Open Round 1 submissions succeeded", openSubR1.data?.message);

  // Step 5: Round 1 Submissions
  // Submit for Team Alpha
  await request(API_BASE, `/submissions/${hackathonId}/draft`, {
    method: "PUT",
    token: tokenA,
    body: {
      title: "Alpha Round 1 Architecture & Approach",
      description: "Our comprehensive approach document for problem architecture",
      presentationLink: "https://hackhub.storage/docs/alpha_approach.pdf",
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });
  const subAlphaR1 = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenA,
    body: {
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });
  assert(subAlphaR1.status === 200, "Team Alpha submits valid Round 1 approach document", subAlphaR1.data?.message);

  // Submit for Team Beta
  await request(API_BASE, `/submissions/${hackathonId}/draft`, {
    method: "PUT",
    token: tokenB,
    body: {
      title: "Beta Round 1 Architecture",
      description: "Basic approach notes",
      presentationLink: "https://hackhub.storage/docs/beta_approach.pdf",
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });
  const subBetaR1 = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenB,
    body: {
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });
  assert(subBetaR1.status === 200, "Team Beta submits valid Round 1 approach document", subBetaR1.data?.message);

  // Step 6: Close Round 1 Submissions & verify gate
  await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "closed" },
  });

  const lateSub = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenA,
    body: {
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });
  assert(lateSub.status === 400 || lateSub.status === 403, "Submissions rejected after window closed (HTTP 400/403)", lateSub.data?.message);

  // Step 7: Verify Round 2 cannot activate yet (Round 1 not complete/qualified)
  const prematureR2 = await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(
    prematureR2.status === 400 || prematureR2.status === 409,
    "Round 2 activation blocked while Round 1 is incomplete/unqualified",
    prematureR2.data?.message
  );

  // Step 8: Judge Evaluates Round 1
  // Team Alpha gets 85 pts (Qualifies), Team Beta gets 50 pts (Eliminated)
  await EvaluationScore.create({
    hackathon: hackathonId,
    reviewRound: round1._id,
    team: teamAlpha._id,
    judge: judge._id,
    criterionScores: [
      { criterionId: round1.evaluationCriteria[0]._id, score: 85, comment: "Solid" }
    ],
    totalScore: 85,
    status: "submitted",
    submittedAt: new Date(),
    overallComment: "Solid architecture and clear breakdown.",
  });

  await EvaluationScore.create({
    hackathon: hackathonId,
    reviewRound: round1._id,
    team: teamBeta._id,
    judge: judge._id,
    criterionScores: [
      { criterionId: round1.evaluationCriteria[0]._id, score: 50, comment: "Needs work" }
    ],
    totalScore: 50,
    status: "submitted",
    submittedAt: new Date(),
    overallComment: "Lacks technical depth.",
  });

  // Step 9: Finalize Round 1 Qualification with minimum_score: 70
  const qualR1Res = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/qualify`, {
    method: "POST",
    token: orgToken,
    body: {
      ruleType: "minimum_score",
      minimumScore: 70,
    },
  });

  assert(qualR1Res.status === 200, "Organizer finalizes Round 1 qualification (min score 70)", qualR1Res.data?.message);
  assert(qualR1Res.data?.qualifiedCount === 1, "Exactly 1 team qualified (Alpha)", `Qualified: ${qualR1Res.data?.qualifiedCount}`);
  assert(qualR1Res.data?.eliminatedCount === 1, "Exactly 1 team eliminated (Beta)", `Eliminated: ${qualR1Res.data?.eliminatedCount}`);

  // Verify DB state for Team Alpha & Team Beta
  const refreshedAlpha = await Team.findById(teamAlpha._id);
  const refreshedBeta = await Team.findById(teamBeta._id);
  assert(refreshedAlpha.currentQualifiedRound === 2, "Team Alpha promoted to Round 2 (currentQualifiedRound = 2)", `Got ${refreshedAlpha.currentQualifiedRound}`);
  assert(refreshedBeta.currentQualifiedRound === 1, "Team Beta remains at Round 1 (not qualified)", `Got ${refreshedBeta.currentQualifiedRound}`);

  // Complete Round 1
  await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/complete`, {
    method: "PATCH",
    token: orgToken,
  });

  // Step 10: Activate Round 2 (AI Evaluated) & Open Submissions
  const actR2 = await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(actR2.status === 200, "Activate Round 2 succeeded after Round 1 qualification", actR2.data?.message);

  await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });

  // ========================================================================
  // SCENARIO B: NON-QUALIFIED TEAM GATE TEST
  // ========================================================================
  console.log("\n🔒 SCENARIO B: Non-qualified Team Lockout Gate Verification");

  // Non-qualified Team Beta attempts direct submission to Round 2: MUST BE 403 FORBIDDEN
  const betaIllegalSub = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenB,
    body: {
      title: "Beta Illegal Attempt",
      description: "Trying to submit to Round 2 without qualifying",
      roundNumber: 2,
      roundId: String(round2._id),
      githubLink: "https://github.com/hackhub/beta-project",
    },
  });

  assert(betaIllegalSub.status === 403, "GATE 8 BLOCKS non-qualified Team Beta from Round 2 (HTTP 403)", betaIllegalSub.data?.message);

  // Student Workspace verification for Team Beta
  const betaWorkspace = await request(API_BASE, `/student-workspace/${hackathonId}/workspace`, {
    method: "GET",
    token: tokenB,
  });
  assert(betaWorkspace.status === 200, "Team Beta can load their student workspace", betaWorkspace.data?.message);
  assert(betaWorkspace.data?.team?.currentQualifiedRound === 1, "Team Beta workspace reflects currentQualifiedRound = 1");

  // ========================================================================
  // SCENARIO A CONTINUED: Round 2 Submission & AI Evaluation
  // ========================================================================
  console.log("\n🤖 Continuing Scenario A: Round 2 Qualified Submission & Evaluation");

  // Qualified Team Alpha saves draft and submits to Round 2
  await request(API_BASE, `/submissions/${hackathonId}/draft`, {
    method: "PUT",
    token: tokenA,
    body: {
      title: "Alpha FullStack Implementation",
      description: "Full stack repository with automated tests and Dockerfile",
      roundNumber: 2,
      roundId: String(round2._id),
      githubLink: "https://github.com/hackhub/alpha-fullstack-repo",
      demoLink: "https://alpha.hackhub.dev",
    },
  });
  const alphaR2Sub = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenA,
    body: {
      roundNumber: 2,
      roundId: String(round2._id),
    },
  });
  assert(alphaR2Sub.status === 200, "Qualified Team Alpha submits to Round 2 successfully", alphaR2Sub.data?.message);

  // Close Round 2 submissions
  await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "closed" },
  });

  // AI Evaluation Record for Round 2
  const subAlpha = await Submission.findOne({ hackathon: hackathonId, team: teamAlpha._id });
  await AIReport.create({
    hackathon: hackathonId,
    reviewRound: round2._id,
    team: teamAlpha._id,
    submission: subAlpha._id,
    totalScore: 92,
    score: 92,
    status: "completed",
    recommendation: "advance",
    confidence: 0.95,
    criterionScores: [],
    summary: "All test suites passed. Verified problem statement alignment and robust error handling.",
  });

  // Organizer finalizes Round 2 qualification
  const qualR2 = await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/qualify`, {
    method: "POST",
    token: orgToken,
    body: {
      ruleType: "minimum_score",
      minimumScore: 75,
    },
  });
  assert(qualR2.status === 200, "Organizer finalizes Round 2 AI evaluation qualification", qualR2.data?.message);

  const alphaPostR2 = await Team.findById(teamAlpha._id);
  assert(alphaPostR2.currentQualifiedRound === 3, "Team Alpha promoted to Round 3 (currentQualifiedRound = 3)", `Got ${alphaPostR2.currentQualifiedRound}`);

  // Complete Round 2
  await request(API_BASE, `/review-rounds/${hackathonId}/${round2._id}/complete`, {
    method: "PATCH",
    token: orgToken,
  });

  // Step 11: Activate Round 3 (UI Evaluation) & Open Submissions
  const actR3 = await request(API_BASE, `/review-rounds/${hackathonId}/${round3._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(actR3.status === 200, "Activate Round 3 succeeded", actR3.data?.message);

  await request(API_BASE, `/review-rounds/${hackathonId}/${round3._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });

  // Team Alpha saves draft and submits Round 3 video demo
  await request(API_BASE, `/submissions/${hackathonId}/draft`, {
    method: "PUT",
    token: tokenA,
    body: {
      title: "Alpha UI Demo & Screen Recording",
      description: "Interactive UI walkthrough showing responsive design and animations",
      videoLink: "https://youtube.com/watch?v=alpha_ui_walkthrough",
      roundNumber: 3,
      roundId: String(round3._id),
    },
  });
  const alphaR3Sub = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: tokenA,
    body: {
      roundNumber: 3,
      roundId: String(round3._id),
    },
  });
  assert(alphaR3Sub.status === 200, "Team Alpha submits Round 3 video walkthrough", alphaR3Sub.data?.message);

  // Close Round 3 submissions
  await request(API_BASE, `/review-rounds/${hackathonId}/${round3._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "closed" },
  });

  // Judge evaluates Round 3
  await EvaluationScore.create({
    hackathon: hackathonId,
    reviewRound: round3._id,
    team: teamAlpha._id,
    judge: judge._id,
    criterionScores: [
      { criterionId: round3.evaluationCriteria[0]._id, score: 95, comment: "Outstanding UI" }
    ],
    totalScore: 95,
    status: "submitted",
    submittedAt: new Date(),
    overallComment: "Outstanding user experience with smooth glassmorphism and intuitive workflows.",
  });

  // Finalize Round 3
  await request(API_BASE, `/review-rounds/${hackathonId}/${round3._id}/qualify`, {
    method: "POST",
    token: orgToken,
    body: {
      ruleType: "top_n",
      topN: 3,
    },
  });

  // Publish Round 3 Results
  const pubR3 = await request(API_BASE, `/review-rounds/${hackathonId}/${round3._id}/publish-results`, {
    method: "POST",
    token: orgToken,
  });
  assert(pubR3.status === 200, "Publish Round 3 Results succeeded", pubR3.data?.message);

  const refreshedR3 = await ReviewRound.findById(round3._id);
  assert(refreshedR3.isPublished === true, "Round 3 isPublished set to true in database", `isPublished: ${refreshedR3.isPublished}`);

  // Verify Student Workspace reflects published feedback
  const alphaWorkspace = await request(API_BASE, `/student-workspace/${hackathonId}/workspace`, {
    method: "GET",
    token: tokenA,
  });
  assert(alphaWorkspace.status === 200, "Student Workspace returns 200 for Team Alpha");
  assert(alphaWorkspace.data?.reviewRounds?.length === 3, "Student Workspace returns all 3 configured rounds");
  assert(alphaWorkspace.data?.team?.currentQualifiedRound >= 3, "Student Workspace shows qualified status for Round 3");

  // ========================================================================
  // SCENARIO C: PENDING EVALUATION GATE TEST
  // ========================================================================
  console.log("\n⏳ SCENARIO C: Pending Evaluation Gate Verification");

  // Create test hackathon where submission is submitted but evaluation is pending
  const pendRes = await request(API_BASE, "/hackathons", {
    method: "POST",
    token: orgToken,
    body: {
      title: "Pending Eval Test " + Date.now(),
      description: "Testing pending evaluation lockout",
      hackathonType: "full_stack",
      deliveryMode: "offline",
      evaluationStrategy: "hybrid",
      maxRegistrations: 10,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000).toISOString(),
    },
  });

  const pendHackId = pendRes.data?.hackathon?._id;
  const pendRounds = await ReviewRound.find({ hackathon: pendHackId }).sort({ roundNumber: 1 });
  const pendR1 = pendRounds[0];
  const pendR2 = pendRounds[1];

  await Hackathon.findByIdAndUpdate(pendHackId, {
    status: "ongoing",
    lifecycleStage: "hackathon_active",
    teamsFormed: true,
  });

  // Activate Round 1
  await request(API_BASE, `/review-rounds/${pendHackId}/${pendR1._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });

  // Attempt to activate Round 2 while Round 1 has pending evaluation
  const pendActR2 = await request(API_BASE, `/review-rounds/${pendHackId}/${pendR2._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(
    pendActR2.status === 400 || pendActR2.status === 409,
    "Next round activation blocked when previous round evaluation is pending",
    pendActR2.data?.message
  );

  // ========================================================================
  // SCENARIO E: SECURITY, CONCURRENCY & AUTHORIZATION CHECKS
  // ========================================================================
  console.log("\n🛡️ SCENARIO E: Security & Authorization Enforcement");

  // E1: Student attempts to activate a review round -> 403 Forbidden
  const studentActRound = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/activate`, {
    method: "PATCH",
    token: tokenA,
  });
  assert(studentActRound.status === 403, "Student cannot activate review round (HTTP 403)", studentActRound.data?.message);

  // E2: Student attempts to finalize qualification -> 403 Forbidden
  const studentQualify = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/qualify`, {
    method: "POST",
    token: tokenA,
    body: { ruleType: "minimum_score", minimumScore: 50 },
  });
  assert(studentQualify.status === 403, "Student cannot finalize qualification (HTTP 403)", studentQualify.data?.message);

  // E3: Student attempts to publish round results -> 403 Forbidden
  const studentPublish = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/publish-results`, {
    method: "POST",
    token: tokenA,
  });
  assert(studentPublish.status === 403, "Student cannot publish round results (HTTP 403)", studentPublish.data?.message);

  // E4: Judge attempts to finalize qualification (reserved for Organizer) -> 403 Forbidden
  const judgeQualify = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/qualify`, {
    method: "POST",
    token: judgeToken,
    body: { ruleType: "minimum_score", minimumScore: 50 },
  });
  assert(judgeQualify.status === 403, "Judge cannot finalize qualification (HTTP 403)", judgeQualify.data?.message);

  // Clean up test records
  await Hackathon.deleteMany({ _id: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await ReviewRound.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await Team.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await Registration.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await Submission.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await EvaluationScore.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });
  await AIReport.deleteMany({ hackathon: { $in: [feHackathonId, modelHackathonId, hackathonId, pendHackId] } });

  await mongoose.disconnect();

  console.log("\n========================================================================");
  console.log(`📊 TEST SUITE SUMMARY: ${testsPassed} / ${totalTests} PASSED (${testsFailed} FAILED)`);
  console.log("========================================================================\n");

  if (testsFailed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error("💥 Unhandled error in test suite:", err);
  process.exit(1);
});
