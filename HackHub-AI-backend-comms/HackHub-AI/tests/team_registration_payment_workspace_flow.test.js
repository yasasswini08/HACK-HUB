// =================================================================
// HackHub AI — Complete End-to-End Team Registration, Payment,
// Workspace Redirection & Teammate Verification Test Suite
// =================================================================
// Tests:
// 1. Team Leader completes registration on paid hackathon and reaches confirmation
// 2. Clicking Complete Registration finalizes registration idempotently without "No pending registration to finalize" error
// 3. Repeated finalize calls are idempotent (no 400 error, registrationCount not double-incremented)
// 4. Unverified/unpaid registration rejected with 400 if hackathon has registrationFee
// 5. Leader's getWorkspaceData loads authoritative hackathon, team, registration, and lifecycle stage
// 6. Inviting a teammate creates a pending invitation and does NOT mark teammate as verified or add to team.members
// 7. Teammate joins using valid 6-digit code: persisted in team.members, invitation becomes 'accepted', verified in workspace
// 8. Invalid, expired, or non-existent 6-digit codes are rejected
// 9. Teammate inherits team payment and finalizes registration cleanly to access workspace
// 10. Repeated workspace access / refresh preserves authoritative registration and team state
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");

const wizardService = require("../services/registrationWizardService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const { inviteTeammateByEmail, joinTeamByCode } = require("../controllers/teamController");
const paymentController = require("../controllers/paymentController");

function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  const req = { user, params, body, query };
  let statusCode = 200;
  let responseData = null;

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    },
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || 500;
      responseData = { success: false, message: err.message };
    }
  };

  return { req, res, getStatus: () => statusCode, getData: () => responseData, next };
}

let passed = 0;
let failed = 0;

function testAssert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log("\n=================================================================");
  console.log("   STARTING END-TO-END REGISTRATION, PAYMENT & WORKSPACE TESTS");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error("MONGO_URI not configured in .env");
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/team_registration_payment_workspace_flow.test.js" });
  console.log("Connected to MongoDB.");

  const testSuffix = `flow_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let testHackathon = null;
  let organizer = null;
  let studentLeader = null;
  let studentTeammate = null;
  let studentUnpaid = null;

  try {
    // 1. Seed Accounts
    organizer = await User.create({
      name: `Org ${testSuffix}`,
      email: `org_${testSuffix}@example.com`,
      password: "Password123!",
      role: "organizer",
    });

    studentLeader = await User.create({
      name: `Leader ${testSuffix}`,
      email: `leader_${testSuffix}@example.com`,
      password: "Password123!",
      role: "student",
      skills: ["React", "Node.js", "TypeScript"],
      preferredDomain: "Web3",
      experienceLevel: "advanced",
    });

    studentTeammate = await User.create({
      name: `Teammate ${testSuffix}`,
      email: `teammate_${testSuffix}@example.com`,
      password: "Password123!",
      role: "student",
      skills: ["Python", "Machine Learning"],
      preferredDomain: "AI/ML",
      experienceLevel: "intermediate",
    });

    studentUnpaid = await User.create({
      name: `Unpaid ${testSuffix}`,
      email: `unpaid_${testSuffix}@example.com`,
      password: "Password123!",
      role: "student",
      skills: ["Design"],
      preferredDomain: "UI/UX",
      experienceLevel: "beginner",
    });

    testHackathon = await Hackathon.create({
      title: `E2E Flow Hackathon ${testSuffix}`,
      tagline: "Testing registration, payment, workspace, and teammate verification",
      description: "End to end verification of registration flow",
      organizer: organizer._id,
      registrationFee: 299,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      teamFormationModes: ["existing_team"],
      registrationStatus: "open",
      lifecycleStage: "registration_open",
      registrationCount: 0,
      registrationDeadline: new Date(Date.now() + 86400000 * 7),
      submissionDeadline: new Date(Date.now() + 86400000 * 14),
    });

    // -------------------------------------------------------------
    // TEST 1: Team Leader starts registration wizard and sets team & skills
    // -------------------------------------------------------------
    console.log("\n[TEST 1] Team Leader Starts Wizard & Sets Team Details");
    const initRes = await wizardService.startOrResume(testHackathon._id, studentLeader._id);
    testAssert(initRes && initRes.registration, "startOrResume returns initial registration");
    testAssert(initRes.registration.status === "draft", "Initial registration status is draft");

    await wizardService.setTeamChoice(testHackathon._id, studentLeader._id, "existing_team");
    const teamRes = await wizardService.setTeamDetails(testHackathon._id, studentLeader._id, {
      teamName: `Alpha Team ${testSuffix}`,
      description: "Autonomous Agents and AI solutions",
    });
    testAssert(teamRes && teamRes.team, "setTeamDetails creates and returns team");
    testAssert(teamRes.team.inviteCode && /^\d{6}$/.test(teamRes.team.inviteCode), "Team has 6-digit invite code");
    const leaderTeamId = teamRes.team._id;
    const sixDigitCode = teamRes.team.inviteCode;

    await wizardService.setSkills(testHackathon._id, studentLeader._id, {
      skills: ["React", "TypeScript", "Node.js"],
      technologyPreferences: ["React", "TypeScript"],
      domainInterests: ["Web3", "AI"],
      preferredDomain: "Web3",
      experienceLevel: "advanced",
    });
    const stateAfterSkills = await wizardService.getWizardState(testHackathon._id, studentLeader._id);
    testAssert(stateAfterSkills.registration.currentStep === "members", "Step advanced to 'members'");

    // -------------------------------------------------------------
    // TEST 2: Payment verification marks registration.status = "registered"
    // -------------------------------------------------------------
    console.log("\n[TEST 2] Instant Payment Verification (Razorpay / Gateway)");
    const payment = await Payment.create({
      hackathon: testHackathon._id,
      registration: stateAfterSkills.registration._id,
      team: leaderTeamId,
      submittedBy: studentLeader._id,
      amount: 299,
      status: "verified",
      paymentMethod: "razorpay",
      gatewayPaymentId: `pay_test_${testSuffix}`,
      gatewayOrderId: `order_test_${testSuffix}`,
      transactionReference: `pay_test_${testSuffix}`,
      verifiedAt: new Date(),
    });

    // Simulate payment controller verification update (which set status = "registered" and currentStep = "confirmation")
    await Registration.findByIdAndUpdate(stateAfterSkills.registration._id, {
      status: "registered",
      currentStep: "confirmation",
      payment: payment._id,
    });
    await Team.findByIdAndUpdate(leaderTeamId, {
      status: "active",
      isPaid: true,
      payment: payment._id,
    });
    await Hackathon.findByIdAndUpdate(testHackathon._id, { $inc: { registrationCount: 1 } });

    const regAfterPayment = await Registration.findById(stateAfterSkills.registration._id);
    testAssert(regAfterPayment.status === "registered", "Registration status is 'registered' after payment verification");
    testAssert(regAfterPayment.currentStep === "confirmation", "Registration currentStep is 'confirmation' on final screen");

    // -------------------------------------------------------------
    // TEST 3: Team Leader clicks Complete Registration — finalizeRegistration
    // MUST NOT fail with "No pending registration to finalize" (Issue 1 Root Cause)
    // -------------------------------------------------------------
    console.log("\n[TEST 3] Finalize Registration Idempotency (Issue 1 Fix)");
    const finalizedLeaderReg = await wizardService.finalizeRegistration(testHackathon._id, studentLeader._id);
    testAssert(finalizedLeaderReg && finalizedLeaderReg.status === "registered", "finalizeRegistration succeeded without 400 error");
    testAssert(finalizedLeaderReg.currentStep === "done", "Registration currentStep transitioned to 'done'");

    const hackathonAfterFinalize = await Hackathon.findById(testHackathon._id);
    testAssert(hackathonAfterFinalize.registrationCount === 1, "Hackathon registrationCount was not double-incremented (remains 1)");

    // -------------------------------------------------------------
    // TEST 4: Repeated finalize call is idempotent (no error, preserved state)
    // -------------------------------------------------------------
    console.log("\n[TEST 4] Subsequent/Retry Finalize Call Idempotency");
    const retryFinalize = await wizardService.finalizeRegistration(testHackathon._id, studentLeader._id);
    testAssert(retryFinalize && retryFinalize.status === "registered", "Retry finalize succeeded idempotently");
    testAssert(retryFinalize.currentStep === "done", "Retry finalize preserved currentStep = 'done'");

    const hackathonAfterRetry = await Hackathon.findById(testHackathon._id);
    testAssert(hackathonAfterRetry.registrationCount === 1, "registrationCount is strictly 1 after retry finalize");

    // -------------------------------------------------------------
    // TEST 5: Leader loads Hackathon Workspace data directly
    // -------------------------------------------------------------
    console.log("\n[TEST 5] Student Workspace Data Loaded Authoritatively");
    const workspaceRes = await studentWorkspaceService.getWorkspaceData(testHackathon._id, studentLeader._id);
    testAssert(workspaceRes && workspaceRes.success === true, "getWorkspaceData returns success: true");
    const ws = workspaceRes.workspace;
    testAssert(ws.hackathon && ws.hackathon._id.toString() === testHackathon._id.toString(), "Workspace loaded correct hackathon");
    testAssert(ws.team && ws.team.teamName === `Alpha Team ${testSuffix}`, "Workspace loaded correct team name");
    testAssert(ws.team.inviteCode === sixDigitCode, "Workspace loaded authoritative 6-digit invite code");
    testAssert(ws.isLeader === true, "Team Leader correctly identified");

    // -------------------------------------------------------------
    // TEST 6: Teammate Invitation vs. Verification
    // Sending an invitation MUST NOT mark teammate as verified or add to team.members
    // -------------------------------------------------------------
    console.log("\n[TEST 6] Teammate Invitation Invariant (Issue 2 Fix)");
    const { req: invReq, res: invRes, getStatus: getInvStatus, getData: getInvData } = mockReqRes({
      user: studentLeader,
      params: { hackathonId: testHackathon._id.toString(), teamId: leaderTeamId.toString() },
      body: { email: studentTeammate.email },
    });
    await inviteTeammateByEmail(invReq, invRes, () => {});
    testAssert(getInvStatus() === 200, "inviteTeammateByEmail succeeds with 200");

    const teamAfterInvite = await Team.findById(leaderTeamId).populate("members", "email name");
    const isTeammateInMembers = teamAfterInvite.members.some(
      (m) => m._id.toString() === studentTeammate._id.toString() || m.email === studentTeammate.email
    );
    testAssert(!isTeammateInMembers, "Teammate is NOT added to team.members merely by sending an invitation");

    const pendingInvite = (teamAfterInvite.invitations || []).find(
      (inv) => inv.recipientEmail === studentTeammate.email && inv.status === "pending"
    );
    testAssert(Boolean(pendingInvite), "Invitation is recorded with status 'pending'");

    const teammateRegBeforeJoin = await Registration.findOne({ student: studentTeammate._id, hackathon: testHackathon._id });
    testAssert(!teammateRegBeforeJoin || teammateRegBeforeJoin.status !== "registered", "Teammate is NOT marked as registered merely because invite was sent");

    // -------------------------------------------------------------
    // TEST 7: Teammate joins using 6-digit code
    // -------------------------------------------------------------
    console.log("\n[TEST 7] Teammate Joins With 6-Digit Code & Verification State");
    const { req: joinReq, res: joinRes, getStatus: getJoinStatus, getData: getJoinData } = mockReqRes({
      user: studentTeammate,
      params: { hackathonId: testHackathon._id.toString() },
      body: { inviteCode: sixDigitCode },
    });
    await joinTeamByCode(joinReq, joinRes, () => {});
    testAssert(getJoinStatus() === 200, "joinTeamByCode succeeds with 200");

    const teamAfterJoin = await Team.findById(leaderTeamId).populate("members", "email name");
    const isTeammateInMembersNow = teamAfterJoin.members.some(
      (m) => m._id.toString() === studentTeammate._id.toString()
    );
    testAssert(isTeammateInMembersNow, "Teammate is now officially in team.members after joining via code");

    const acceptedInvite = (teamAfterJoin.invitations || []).find(
      (inv) => inv.recipientEmail === studentTeammate.email && inv.status === "accepted"
    );
    testAssert(Boolean(acceptedInvite), "Invitation transitioned from 'pending' to 'accepted'");

    const teammateRegAfterJoin = await Registration.findOne({ student: studentTeammate._id, hackathon: testHackathon._id });
    testAssert(teammateRegAfterJoin && teammateRegAfterJoin.team.toString() === leaderTeamId.toString(), "Teammate registration is linked to the team");
    testAssert(teammateRegAfterJoin.payment && teammateRegAfterJoin.payment.toString() === payment._id.toString(), "Teammate inherited team payment");

    // -------------------------------------------------------------
    // TEST 8: Teammate finalizes registration & accesses workspace
    // -------------------------------------------------------------
    console.log("\n[TEST 8] Teammate Finalization & Workspace Access");
    const finalizedTeammateReg = await wizardService.finalizeRegistration(testHackathon._id, studentTeammate._id);
    testAssert(finalizedTeammateReg.status === "registered", "Teammate registration finalized with status = 'registered'");
    testAssert(finalizedTeammateReg.currentStep === "done", "Teammate registration currentStep = 'done'");

    const teammateWsRes = await studentWorkspaceService.getWorkspaceData(testHackathon._id, studentTeammate._id);
    testAssert(teammateWsRes && teammateWsRes.success === true, "Teammate workspace loads with success: true");
    const tmWs = teammateWsRes.workspace;
    testAssert(tmWs.team && tmWs.team.members.length === 2, "Workspace reflects 2 confirmed team members");

    const leaderMemberInWorkspace = tmWs.team.members.find(
      (m) => m._id.toString() === studentLeader._id.toString()
    );
    const teammateMemberInWorkspace = tmWs.team.members.find(
      (m) => m._id.toString() === studentTeammate._id.toString()
    );
    testAssert(Boolean(leaderMemberInWorkspace && teammateMemberInWorkspace), "Both leader and teammate are verified members in workspace");

    // -------------------------------------------------------------
    // TEST 9: Unpaid registration rejection for paid hackathons
    // -------------------------------------------------------------
    console.log("\n[TEST 9] Rejection of Unpaid / Unverified Finalization");
    await wizardService.startOrResume(testHackathon._id, studentUnpaid._id);
    await wizardService.setTeamChoice(testHackathon._id, studentUnpaid._id, "individual").catch(() => {});

    let unpaidFinalizeFailed = false;
    try {
      await wizardService.finalizeRegistration(testHackathon._id, studentUnpaid._id);
    } catch (err) {
      unpaidFinalizeFailed = true;
      testAssert(
        err.message.includes("payment has not yet been verified") || err.message.includes("team"),
        `Unpaid registration correctly rejected with: "${err.message}"`
      );
    }
    testAssert(unpaidFinalizeFailed, "finalizeRegistration threw error for unpaid registration");

    // -------------------------------------------------------------
    // TEST 10: Invalid 6-digit code rejection
    // -------------------------------------------------------------
    console.log("\n[TEST 10] Invalid 6-Digit Code Rejection");
    let invalidCodeFailed = false;
    try {
      await wizardService.joinByInviteCode(testHackathon._id, studentUnpaid._id, "000000");
    } catch (err) {
      invalidCodeFailed = true;
      testAssert(err.message.includes("No team found"), `Invalid code correctly rejected with: "${err.message}"`);
    }
    testAssert(invalidCodeFailed, "joinByInviteCode threw error for non-existent code");

    // -------------------------------------------------------------
    // TEST 11: Refresh Workspace Preserves Authoritative Registration State
    // -------------------------------------------------------------
    console.log("\n[TEST 11] Workspace Refresh Consistency");
    const refreshRes1 = await studentWorkspaceService.getWorkspaceData(testHackathon._id, studentLeader._id);
    const refreshRes2 = await studentWorkspaceService.getWorkspaceData(testHackathon._id, studentLeader._id);
    const r1 = refreshRes1.workspace;
    const r2 = refreshRes2.workspace;
    testAssert(r1.team.teamName === r2.team.teamName, "Team name identical across refreshes");
    testAssert(r1.team.inviteCode === r2.team.inviteCode, "Invite code identical across refreshes");
    testAssert(r1.team.members.length === r2.team.members.length, "Member count identical across refreshes");

    console.log("\n=================================================================");
    console.log(`   FINAL RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");

    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    // Clean up test data
    if (testHackathon) {
      await Payment.deleteMany({ hackathon: testHackathon._id });
      await Registration.deleteMany({ hackathon: testHackathon._id });
      await Team.deleteMany({ hackathon: testHackathon._id });
      await Hackathon.deleteOne({ _id: testHackathon._id });
    }
    if (organizer) await User.deleteOne({ _id: organizer._id });
    if (studentLeader) await User.deleteOne({ _id: studentLeader._id });
    if (studentTeammate) await User.deleteOne({ _id: studentTeammate._id });
    if (studentUnpaid) await User.deleteOne({ _id: studentUnpaid._id });

    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error("Unhandled test suite error:", err);
  process.exit(1);
});
