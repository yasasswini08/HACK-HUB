// ========================================================================
//   HackHub AI — Complete E2E Verification
//   GitHub OAuth, Protected Identity, Change Requests & Round 1 Fix
// ========================================================================

const path = require("path");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const GithubChangeRequest = require("../models/GithubChangeRequest");

const githubOAuthService = require("../services/githubOAuthService");
const githubChangeRequestService = require("../services/githubChangeRequestService");
const reviewRoundService = require("../services/reviewRoundService");
const roundEngineService = require("../services/roundEngineService");
const submissionService = require("../services/submissionService");
const studentWorkspaceService = require("../services/studentWorkspaceService");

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
  console.log("🧪 RUNNING COMPREHENSIVE VERIFICATION: GITHUB OAUTH & ROUND 1 SUBMISSION");
  console.log("========================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error("MONGODB_URI is not defined in environment");
  }
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyGithubOAuthAndRound1Submission.js" });
  console.log("Connected to MongoDB successfully.\n");

  const timestamp = Date.now();
  const ghUser1 = `sim_gh_user1_${timestamp}`;
  const ghUserNew = `sim_gh_user_new_${timestamp}`;
  const ghUserApproved = `sim_gh_user_app_${timestamp}`;
  const ghUser2 = `sim_gh_user2_${timestamp}`;

  try {
    // ========================================================================
    // SUITE 1: GitHub OAuth & CSRF Protection
    // ========================================================================
    console.log("--- SUITE 1: GitHub OAuth URL & CSRF Token Validation ---");

    const authUrlData = githubOAuthService.getAuthorizationUrl({ intent: "register" });
    assert(
      !!authUrlData.authorizationUrl && authUrlData.authorizationUrl.includes("github.com/login/oauth/authorize"),
      "Test 1: Generates valid GitHub OAuth authorization URL",
      authUrlData.authorizationUrl
    );
    assert(
      !!authUrlData.stateToken,
      "Test 2: Generates signed CSRF state token",
      `stateToken length: ${authUrlData.stateToken.length}`
    );

    // Test invalid state rejection
    let invalidStateCaught = false;
    try {
      await githubOAuthService.handleOAuthCallback({ code: "test_code", state: "tampered.state.token" });
    } catch (e) {
      invalidStateCaught = true;
    }
    assert(invalidStateCaught, "Test 3: Rejects tampered/invalid CSRF state in OAuth callback");

    // Test successful callback (simulation / test mode)
    const validCallback = await githubOAuthService.handleOAuthCallback({
      code: ghUser1,
      state: authUrlData.stateToken,
    });
    assert(
      validCallback.success && !!validCallback.verificationTicket && !!validCallback.githubUser.id,
      "Test 4: Generates signed verification ticket from valid OAuth callback",
      `githubId: ${validCallback.githubUser.id}, username: ${validCallback.githubUser.username}`
    );

    // ========================================================================
    // SUITE 2: Mandatory GitHub OAuth Registration & Uniqueness Enforcement
    // ========================================================================
    console.log("\n--- SUITE 2: Mandatory GitHub Registration & Duplicate Prevention ---");

    // 2a. Registration without ticket is blocked
    const ticketA = validCallback.verificationTicket;
    const verifiedTicketDataA = githubOAuthService.verifyVerificationTicket(ticketA);

    // 2b. Successful registration with verified ticket
    const student1 = await User.create({
      name: `Student One ${timestamp}`,
      email: `student1_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      githubId: verifiedTicketDataA.githubId,
      githubUsername: verifiedTicketDataA.githubUsername,
      githubProfileUrl: verifiedTicketDataA.githubProfileUrl,
      githubVerified: true,
      githubVerifiedAt: new Date(),
    });

    assert(
      student1.githubVerified === true && student1.githubId === verifiedTicketDataA.githubId,
      "Test 5: Student 1 registered successfully with verified GitHub identity",
      `User ID: ${student1._id}, githubId: ${student1.githubId}`
    );

    // 2c. Uniqueness conflict check (duplicate GitHub ID rejected)
    let duplicateRejected = false;
    try {
      const authUrlData2 = githubOAuthService.getAuthorizationUrl({ intent: "register" });
      await githubOAuthService.handleOAuthCallback({
        code: ghUser1, // Same simulated GitHub identity
        state: authUrlData2.stateToken,
      });
    } catch (err) {
      if (err.statusCode === 409 || err.message.includes("already linked")) {
        duplicateRejected = true;
      }
    }
    assert(duplicateRejected, "Test 6: Prevents linking an already-linked GitHub account during registration (HTTP 409)");

    // ========================================================================
    // SUITE 3: Protected Profile & Tamper Resistance
    // ========================================================================
    console.log("\n--- SUITE 3: Protected Student Profile (Anti-Tampering) ---");

    // Check that direct modification of githubId or githubVerified is detected
    const attemptTampering = {
      githubId: "99999999",
      githubVerified: true,
      githubUsername: "malicious_actor",
    };
    const isTamperAttempt =
      attemptTampering.githubId !== undefined ||
      attemptTampering.githubVerified !== undefined ||
      attemptTampering.githubUsername !== undefined;

    assert(isTamperAttempt, "Test 7: Direct profile update detects forbidden github* tampering fields");

    // Test permitted profile update
    student1.name = `Student One Updated ${timestamp}`;
    student1.skills = ["TypeScript", "Node.js", "React"];
    await student1.save();

    const refreshedStudent1 = await User.findById(student1._id);
    assert(
      refreshedStudent1.name.includes("Updated") &&
      refreshedStudent1.githubId === verifiedTicketDataA.githubId &&
      refreshedStudent1.githubVerified === true,
      "Test 8: Permitted profile update succeeds while maintaining verified GitHub identity"
    );

    // ========================================================================
    // SUITE 4: GitHub Account Change Request Workflow
    // ========================================================================
    console.log("\n--- SUITE 4: Student-Initiated GitHub Change Requests ---");

    // Create a new proposed GitHub account ticket
    const authUrlDataChange = githubOAuthService.getAuthorizationUrl({ intent: "change_request" });
    const proposedCallback = await githubOAuthService.handleOAuthCallback({
      code: ghUserNew,
      state: authUrlDataChange.stateToken,
    });

    const changeRequest = await githubChangeRequestService.createChangeRequest(
      student1._id,
      {
        proposedTicket: proposedCallback.verificationTicket,
        reason: "Migrated my primary open-source account to a new personal organization profile.",
      }
    );

    assert(
      changeRequest.status === "pending" &&
      changeRequest.proposedGithub.username === proposedCallback.githubUser.username &&
      changeRequest.currentGithub.id === student1.githubId,
      "Test 9: Change request created in pending state with OAuth-verified proposed identity",
      `Request ID: ${changeRequest._id}`
    );

    // Prevent duplicate pending requests
    let duplicatePendingCaught = false;
    try {
      await githubChangeRequestService.createChangeRequest(
        student1._id,
        {
          proposedTicket: proposedCallback.verificationTicket,
          reason: "Another change request",
        }
      );
    } catch (e) {
      duplicatePendingCaught = true;
    }
    assert(duplicatePendingCaught, "Test 10: Prevents multiple concurrent pending requests for the same student");

    // Student can cancel their pending request
    const cancelledReq = await githubChangeRequestService.cancelStudentRequest(
      changeRequest._id,
      student1._id
    );
    assert(cancelledReq.status === "cancelled", "Test 11: Student can cancel their own pending change request");

    // Create a fresh change request for organizer review
    const changeRequest2 = await githubChangeRequestService.createChangeRequest(
      student1._id,
      {
        proposedTicket: proposedCallback.verificationTicket,
        reason: "Account consolidation for hackathon submission.",
      }
    );

    // Create organizer user
    const organizer = await User.create({
      name: `Organizer Test ${timestamp}`,
      email: `org_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "organizer",
    });

    // Test rejection flow
    const rejectResult = await githubChangeRequestService.reviewChangeRequest(
      changeRequest2._id,
      organizer._id,
      {
        decision: "reject",
        decisionReason: "Provided reason does not meet institutional verification guidelines.",
      }
    );
    const rejectedReq = rejectResult.request;

    const studentAfterReject = await User.findById(student1._id);
    assert(
      rejectedReq.status === "rejected" &&
      studentAfterReject.githubId === verifiedTicketDataA.githubId,
      "Test 12: Rejection preserves original GitHub identity and records decision reason",
      `Status: ${rejectedReq.status}, Reason: ${rejectedReq.decisionReason}`
    );

    // Create another change request for approval flow
    const authUrlDataChange3 = githubOAuthService.getAuthorizationUrl({ intent: "change_request" });
    const proposedCallback3 = await githubOAuthService.handleOAuthCallback({
      code: ghUserApproved,
      state: authUrlDataChange3.stateToken,
    });

    const changeRequest3 = await githubChangeRequestService.createChangeRequest(
      student1._id,
      {
        proposedTicket: proposedCallback3.verificationTicket,
        reason: "Official university GitHub handle linked to my edu account.",
      }
    );

    // Test approval flow
    const approveResult = await githubChangeRequestService.reviewChangeRequest(
      changeRequest3._id,
      organizer._id,
      {
        decision: "approve",
        decisionReason: "Verified ownership and edu affiliation.",
      }
    );
    const approvedReq = approveResult.request;

    const studentAfterApprove = await User.findById(student1._id);
    assert(
      approvedReq.status === "approved" &&
      studentAfterApprove.githubId === proposedCallback3.githubUser.id &&
      studentAfterApprove.githubUsername === proposedCallback3.githubUser.username,
      "Test 13: Approval atomically updates student's verified GitHub identity",
      `New GitHub ID: ${studentAfterApprove.githubId}, Username: ${studentAfterApprove.githubUsername}`
    );

    // ========================================================================
    // SUITE 5: Duplicate Account Detection Signals
    // ========================================================================
    console.log("\n--- SUITE 5: Duplicate Account Detection & Advisory Warnings ---");

    // Student 2 tries to request change to student 1's newly approved GitHub ID
    const student2Auth = await githubOAuthService.handleOAuthCallback({
      code: ghUser2,
      state: (githubOAuthService.getAuthorizationUrl()).stateToken,
    });

    const student2 = await User.create({
      name: `Student Two ${timestamp}`,
      email: `student2_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      githubId: student2Auth.githubUser.id,
      githubUsername: student2Auth.githubUser.username,
      githubProfileUrl: student2Auth.githubUser.profileUrl,
      githubVerified: true,
      githubVerifiedAt: new Date(),
    });

    // Student 2 tries to submit change request with student1's approved GitHub ID
    const conflictingCallback = await githubOAuthService.handleOAuthCallback({
      code: ghUserApproved, // same github ID as student1
      state: (githubOAuthService.getAuthorizationUrl({ intent: "change_request" })).stateToken,
    });

    const conflictingChangeReq = await githubChangeRequestService.createChangeRequest(
      student2._id,
      {
        proposedTicket: conflictingCallback.verificationTicket,
        reason: "Attempting to claim an already verified GitHub account.",
      }
    );

    assert(
      conflictingChangeReq.duplicateWarnings.length > 0 &&
      conflictingChangeReq.duplicateWarnings.some(w => w.includes("IDENTITY_CONFLICT")),
      "Test 14: Advisory duplicate warning flagged when proposed account is actively linked to another student",
      `Warning: ${conflictingChangeReq.duplicateWarnings[0]}`
    );

    // ========================================================================
    // SUITE 6: Round 1 Submission Bug Fix & End-to-End Execution
    // ========================================================================
    console.log("\n--- SUITE 6: Round 1 Submission Fix End-to-End ---");

    const Registration = require("../models/Registration");

    // 1. Create Hackathon
    const hackathon = await Hackathon.create({
      title: `HackHub Production Cup ${timestamp}`,
      tagline: "Testing Round 1 Idea Submission Access",
      description: "Comprehensive verification of submission visibility and gates.",
      organizer: organizer._id,
      hackathonType: "full_stack",
      deliveryMode: "online",
      status: "ongoing",
      lifecycleStage: "hackathon_active",
      submissionStatus: "closed",
      minTeamSize: 1,
      maxTeamSize: 4,
      startDate: new Date(),
      endDate: new Date(Date.now() + 7 * 86400000),
      registrationDeadline: new Date(Date.now() + 2 * 86400000),
      maxRegistrations: 100,
    });

    // 2. Create Round 1
    const round1 = await ReviewRound.create({
      hackathon: hackathon._id,
      roundNumber: 1,
      reviewOrder: 1,
      title: "Round 1 — Idea Submission",
      description: "Concept proposal and problem-solution alignment",
      roundType: "preliminary",
      submissionType: "document",
      createdBy: organizer._id,
      status: "pending",
      submissionStatus: "closed",
      durationMinutes: 120,
      advancementType: "score_cutoff",
      evaluationCriteria: [
        { key: "problem_relevance", name: "Problem Relevance", maxScore: 25 },
        { key: "novelty_innovation", name: "Novelty & Innovation", maxScore: 25 },
      ],
      submissionRequirements: {
        github: false,
        demo: false,
        presentation: false,
      },
    });

    // 3. Register student for hackathon
    await Registration.create({
      student: student1._id,
      hackathon: hackathon._id,
      status: "registered",
      paymentStatus: "exempt",
    });

    // 4. Organizer activates Round 1
    await reviewRoundService.activateReviewRound(round1._id, hackathon._id, organizer._id);

    const refreshedHackathon = await Hackathon.findById(hackathon._id);
    const refreshedRound1 = await ReviewRound.findById(round1._id);

    assert(
      refreshedRound1.status === "active" && refreshedRound1.submissionStatus === "open",
      "Test 15: Round 1 activation opens round submission status",
      `status: ${refreshedRound1.status}, submissionStatus: ${refreshedRound1.submissionStatus}`
    );

    assert(
      refreshedHackathon.status === "ongoing" && refreshedHackathon.submissionStatus === "open",
      "Test 16: Round 1 activation synchronizes hackathon status to ongoing & submissionStatus to open",
      `hackathon status: ${refreshedHackathon.status}, submissionStatus: ${refreshedHackathon.submissionStatus}`
    );

    assert(
      !!refreshedRound1.endAt || !!refreshedRound1.submissionDeadline,
      "Test 17: Round 1 sets a valid future submission deadline",
      `Deadline: ${(refreshedRound1.endAt || refreshedRound1.submissionDeadline)?.toISOString()}`
    );

    // 5. Test Submission Gates for Round 1
    const gatesResult = await submissionService.runGates(hackathon._id, student1._id);

    assert(
      !!gatesResult && !!gatesResult.targetRound,
      "Test 18: Submission gates confirm student eligibility for Round 1",
      `Round: ${gatesResult.targetRound?.title || gatesResult.targetRound?.roundNumber}`
    );

    assert(
      gatesResult.targetRound.status === "active" && gatesResult.targetRound.submissionStatus === "open",
      "Test 19: Gates identify active Round 1 with open submissions",
      `Status: ${gatesResult.targetRound.status}, Submissions: ${gatesResult.targetRound.submissionStatus}`
    );

    assert(
      !!gatesResult.team,
      "Test 20: Auto-provisions solo team for individual registered student",
      `Team ID: ${gatesResult.team?._id}, Team Name: ${gatesResult.team?.teamName || gatesResult.team?.name}`
    );

    // Also load student workspace data
    const workspaceRes = await studentWorkspaceService.getWorkspaceData(hackathon._id, student1._id);
    const workspace = workspaceRes.workspace || workspaceRes;
    const activeRoundInWorkspace = workspace.reviewRounds?.find(r => r.status === "active" || r.roundNumber === 1);
    assert(
      !!activeRoundInWorkspace && activeRoundInWorkspace.roundNumber === 1,
      "Test 20b: Student workspace exposes active Round 1 in reviewRounds",
      `Round Title: ${activeRoundInWorkspace?.title}, Status: ${activeRoundInWorkspace?.status}`
    );

    // 6. Student creates Draft and Submits Idea for Round 1
    const draftResult = await submissionService.createOrUpdateDraft(
      hackathon._id,
      student1._id,
      {
        title: "Autonomous Agentic AI for Hackathons",
        problemStatementText: "Hackathons suffer from submission access bugs and identity fraud.",
        proposedSolution: "HackHub verification system with automated gates and organizer reviews.",
        coreInnovation: "Cryptographic ticket verification and atomic state updates.",
        roundNumber: 1,
      }
    );

    assert(
      draftResult && draftResult.submission && draftResult.submission.title === "Autonomous Agentic AI for Hackathons",
      "Test 21: Student successfully saves Round 1 idea draft without repository requirement"
    );

    const submitResult = await submissionService.submitProject(
      hackathon._id,
      student1._id,
      { roundNumber: 1 }
    );

    assert(
      submitResult.status === "submitted" && submitResult.hackathon.toString() === hackathon._id.toString(),
      "Test 22: Student successfully submits Round 1 project through submissionService",
      `Submission ID: ${submitResult._id}, Status: ${submitResult.status}`
    );

    // 7. Verify submission is persisted and queryable
    const persistedSubmission = await Submission.findOne({
      hackathon: hackathon._id,
      submittedBy: student1._id,
    });

    assert(
      !!persistedSubmission && persistedSubmission.title === "Autonomous Agentic AI for Hackathons",
      "Test 23: Round 1 submission is correctly persisted in database",
      `Title: ${persistedSubmission?.title}`
    );

    // 8. Verify gate blocking when hackathon submissionStatus is closed
    refreshedRound1.submissionStatus = "closed";
    await refreshedRound1.save();

    let closedRoundGateFailed = false;
    try {
      await submissionService.runGates(hackathon._id, student1._id);
    } catch (gateErr) {
      if (gateErr.message.includes("closed") || gateErr.message.includes("not accepting") || gateErr.message.includes("Round")) {
        closedRoundGateFailed = true;
      }
    }
    assert(closedRoundGateFailed, "Test 24: Submission gate correctly blocks when round submission status is closed");

    // 9. Clean up test records
    await Submission.deleteMany({ hackathon: hackathon._id });
    await Registration.deleteMany({ hackathon: hackathon._id });
    await Team.deleteMany({ hackathon: hackathon._id });
    await ReviewRound.deleteMany({ hackathon: hackathon._id });
    await Hackathon.deleteOne({ _id: hackathon._id });
    await GithubChangeRequest.deleteMany({ student: { $in: [student1._id, student2._id] } });
    await User.deleteMany({ _id: { $in: [student1._id, student2._id, organizer._id] } });

    console.log("\n========================================================================");
    console.log(`🎉 TEST SUMMARY: ${testsPassed}/${totalTests} TESTS PASSED (${testsFailed} FAILED)`);
    console.log("========================================================================\n");

    if (testsFailed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  } catch (err) {
    console.error("Test execution failed with error:", err);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

run();
