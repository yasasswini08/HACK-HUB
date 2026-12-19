// ==============================================================================
// HackHub AI — Verification Script: Round 1 Idea Submission & Judge Workflow
// ==============================================================================
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const User = require("../models/User");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const Judgment = require("../models/Judgment");
const submissionService = require("../services/submissionService");
const judgmentService = require("../services/judgmentService");

const MONGO_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/hackhub_ai";

async function main() {
  console.log("\n==================================================================");
  console.log("   HACKHUB: ROUND 1 IDEA SUBMISSION & JUDGE EVALUATION VERIFICATION");
  console.log("==================================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyRound1IdeaAndJudgeWorkflow.js" });
  console.log("✓ Connected to MongoDB");

  const runId = Date.now();
  let testHackathon = null;
  let testRound1 = null;
  let testRound2 = null;
  let testStudentUser = null;
  let testJudgeUser = null;
  let testTeam = null;

  try {
    // -------------------------------------------------------------
    // SETUP: Create isolated test hackathon, rounds, judge & team
    // -------------------------------------------------------------
    console.log("\n[SETUP] Creating isolated test entities...");

    // Create organizer user
    const testOrganizer = await User.create({
      name: `Test Organizer ${runId}`,
      email: `organizer-${runId}@test.hackhub.io`,
      password: "TestPassword123!",
      role: "organizer",
    });

    // Create judge user
    testJudgeUser = await User.create({
      name: `Test Judge ${runId}`,
      email: `judge-${runId}@test.hackhub.io`,
      password: "TestPassword123!",
      role: "judge",
    });

    // Create student user
    testStudentUser = await User.create({
      name: `Test Student ${runId}`,
      email: `student-${runId}@test.hackhub.io`,
      password: "TestPassword123!",
      role: "student",
      githubId: `sim_student_${runId}`,
      githubUsername: `student_${runId}`,
      githubVerified: true,
    });

    // Create Hackathon
    testHackathon = await Hackathon.create({
      title: `Verification Hackathon ${runId}`,
      description: "Testing Round 1 Idea Submission and Judge Evaluation",
      organizer: testOrganizer._id,
      category: "AI & Innovation",
      status: "ongoing",
      lifecycleStage: "evaluation",
      registrationDeadline: new Date(Date.now() + 86400000 * 7),
      maxRegistrations: 100,
      assignedJudges: [testJudgeUser._id],
      minTeamSize: 1,
      maxTeamSize: 4,
      numberOfRounds: 3,
      reviewRoundsCreated: 2,
    });

    // Create Round 1: Idea Submission
    testRound1 = await ReviewRound.create({
      hackathon: testHackathon._id,
      roundNumber: 1,
      reviewOrder: 1,
      title: "Round 1 — Idea Evaluation",
      description: "Concept proposal and problem-solution alignment",
      roundType: "preliminary",
      submissionType: "document",
      createdBy: testJudgeUser._id,
      status: "active",
      submissionStatus: "open",
      assignedJudges: [testJudgeUser._id],
      evaluationCriteria: [
        { key: "problem_relevance", name: "Problem Relevance", maxScore: 25 },
        { key: "novelty_innovation", name: "Novelty & Innovation", maxScore: 25 },
        { key: "feasibility", name: "Technical Feasibility", maxScore: 25 },
        { key: "impact_clarity", name: "Expected Impact", maxScore: 25 },
      ],
      submissionRequirements: {
        github: false,
        demo: false,
        presentation: false,
      },
    });

    // Create Round 2: Model Development (with strict requirements)
    testRound2 = await ReviewRound.create({
      hackathon: testHackathon._id,
      roundNumber: 2,
      reviewOrder: 2,
      title: "Round 2 — Model Development",
      description: "Model and technical prototype verification",
      roundType: "code",
      submissionType: "github",
      createdBy: testJudgeUser._id,
      status: "upcoming",
      submissionStatus: "closed",
      assignedJudges: [testJudgeUser._id],
      evaluationCriteria: [
        { key: "model_arch", name: "Model Architecture", maxScore: 50 },
        { key: "code_quality", name: "Code Quality", maxScore: 50 },
      ],
      submissionRequirements: {
        github: true,
        demo: false,
        presentation: false,
      },
    });

    // Update hackathon with currentReviewRound, teamsFormed and open submissionStatus
    testHackathon.currentReviewRound = testRound1._id;
    testHackathon.teamsFormed = true;
    testHackathon.submissionStatus = "open";
    await testHackathon.save();

    // Create Team
    testTeam = await Team.create({
      hackathon: testHackathon._id,
      teamNumber: 1,
      teamName: `Alpha Innovators ${runId}`,
      members: [testStudentUser._id],
      status: "active",
      currentQualifiedRound: 1, // Only qualified for Round 1
    });

    // Create confirmed Registration for the student in this team
    const Registration = require("../models/Registration");
    await Registration.create({
      student: testStudentUser._id,
      hackathon: testHackathon._id,
      status: "registered",
      team: testTeam._id,
      paymentStatus: "exempt",
    });

    console.log(`✓ Test Hackathon created: ${testHackathon._id}`);
    console.log(`✓ Test Round 1 (Idea) created: ${testRound1._id}`);
    console.log(`✓ Test Round 2 (Model) created: ${testRound2._id}`);
    console.log(`✓ Test Team created: ${testTeam._id} (qualified for Round ${testTeam.currentQualifiedRound})`);

    // -------------------------------------------------------------
    // TEST 1: Round 1 Draft with ONLY idea fields (no repo, no demo)
    // -------------------------------------------------------------
    console.log("\n[TEST 1] Creating Round 1 Idea Draft without GitHub/Demo URLs...");

    const draftData = {
      title: "Smart Water Purification IoT System",
      problemStatementText: "Water contamination in peri-urban communities without real-time sensing.",
      proposedSolution: "Modular filtration sensors with mesh alerts for decentralized clean water tracking.",
      coreInnovation: "Low-power electrochemical impedance spectrometry sensors with edge calibration.",
      pitchDeckUrl: "https://example.com/pitch-deck.pdf",
      ideaDocumentUrl: "https://example.com/proposal.pdf",
      architectureDocumentUrl: "https://example.com/architecture.png",
      techStack: "ESP32, Rust, Embedded C, MQTT",
      implementationApproach: "Fabricate PCB prototypes and deploy in pilot water tanks.",
      roundNumber: 1,
    };

    const draftResult = await submissionService.createOrUpdateDraft(
      testHackathon._id,
      testStudentUser._id,
      draftData
    );

    if (!draftResult || !draftResult.submission) {
      throw new Error("Failed to create draft submission");
    }
    const draftSubmission = draftResult.submission;
    if (draftSubmission.githubLink || draftSubmission.demoLink) {
      throw new Error("Draft unexpectedly has github or demo links populated");
    }
    if (draftSubmission.problemStatementText !== draftData.problemStatementText) {
      throw new Error("Draft problemStatementText mismatch");
    }
    if (draftSubmission.coreInnovation !== draftData.coreInnovation) {
      throw new Error("Draft coreInnovation mismatch");
    }
    console.log("✓ TEST 1 PASSED: Round 1 Draft successfully saved with idea fields and no code repos/demos.");

    // -------------------------------------------------------------
    // TEST 2: Round 1 Submit without GitHub/Demo URLs
    // -------------------------------------------------------------
    console.log("\n[TEST 2] Submitting Project for Round 1 without GitHub/Demo URLs...");

    const submitResult = await submissionService.submitProject(
      testHackathon._id,
      testStudentUser._id,
      { roundNumber: 1 }
    );

    if (submitResult.status !== "submitted") {
      throw new Error(`Expected submission status 'submitted', got '${submitResult.status}'`);
    }
    if (submitResult.version < 1) {
      throw new Error("Expected submission version >= 1");
    }

    // Check version snapshot
    const savedVersion = await SubmissionVersion.findOne({
      submission: submitResult._id,
    });
    if (!savedVersion) {
      throw new Error("SubmissionVersion document was not created");
    }
    if (savedVersion.coreInnovation !== draftData.coreInnovation) {
      throw new Error("SubmissionVersion coreInnovation mismatch");
    }

    console.log(`✓ TEST 2 PASSED: Round 1 Final Submission succeeded! Version: ${submitResult.version}, Snapshotted VersionNumber: ${savedVersion.versionNumber}`);

    // -------------------------------------------------------------
    // TEST 3: Validation rejects Round 1 submission when required idea fields are missing
    // -------------------------------------------------------------
    console.log("\n[TEST 3] Verifying missing required idea fields are rejected...");

    const testStudentUser2 = await User.create({
      name: `Test Student Two ${runId}`,
      email: `student2-${runId}@test.hackhub.io`,
      password: "TestPassword123!",
      role: "student",
      githubId: `sim_student2_${runId}`,
      githubUsername: `student2_${runId}`,
      githubVerified: true,
    });

    const testTeam2 = await Team.create({
      hackathon: testHackathon._id,
      teamNumber: 2,
      teamName: `Beta Builders ${runId}`,
      members: [testStudentUser2._id],
      status: "active",
      currentQualifiedRound: 1,
    });

    await Registration.create({
      student: testStudentUser2._id,
      hackathon: testHackathon._id,
      status: "registered",
      team: testTeam2._id,
      paymentStatus: "exempt",
    });

    // 3a: Empty title rejection
    let test3Caught = false;
    try {
      await submissionService.createOrUpdateDraft(
        testHackathon._id,
        testStudentUser2._id,
        {
          title: "",
          problemStatementText: "Some problem",
          proposedSolution: "Some solution",
          coreInnovation: "Some innovation",
          roundNumber: 1,
        }
      );
    } catch (err) {
      test3Caught = true;
      console.log(`  ✓ Successfully rejected empty title: "${err.message}"`);
    }
    if (!test3Caught) {
      throw new Error("Expected missing title to be rejected!");
    }

    // 3b: Save draft with missing proposedSolution, then attempt to officially submit
    await submissionService.createOrUpdateDraft(
      testHackathon._id,
      testStudentUser2._id,
      {
        title: "Incomplete Idea Project",
        problemStatementText: "Valid problem description",
        proposedSolution: "", // Missing solution
        coreInnovation: "Valid innovation",
        roundNumber: 1,
      }
    );

    let test3SolutionCaught = false;
    try {
      await submissionService.submitProject(
        testHackathon._id,
        testStudentUser2._id,
        { roundNumber: 1 }
      );
    } catch (err) {
      test3SolutionCaught = true;
      console.log(`  ✓ Successfully rejected submission missing proposedSolution: "${err.message}"`);
    }
    if (!test3SolutionCaught) {
      throw new Error("Expected submission missing proposedSolution to be rejected!");
    }
    console.log("✓ TEST 3 PASSED: Validation strictly rejects incomplete idea submissions.");

    // -------------------------------------------------------------
    // TEST 4: Round 2 enforces configured technical deliverables
    // -------------------------------------------------------------
    console.log("\n[TEST 4] Verifying Round 2 retains configured technical deliverables enforcement...");

    // Make Round 2 active and submissionStatus open
    testRound2.status = "active";
    testRound2.submissionStatus = "open";
    await testRound2.save();

    // Qualify team 2 for Round 2
    testTeam2.currentQualifiedRound = 2;
    await testTeam2.save();

    // Create draft for Round 2 without required GitHub URL
    await submissionService.createOrUpdateDraft(
      testHackathon._id,
      testStudentUser2._id,
      {
        title: "Beta Model Prototype",
        description: "Technical prototype without github link",
        githubLink: "",
        roundNumber: 2,
      }
    );

    let test4Caught = false;
    try {
      // Submitting Round 2 requires GitHub repository (github: true)
      await submissionService.submitProject(
        testHackathon._id,
        testStudentUser2._id,
        { roundNumber: 2 }
      );
    } catch (err) {
      test4Caught = true;
      console.log(`  ✓ Successfully enforced Round 2 GitHub deliverable requirement: "${err.message}"`);
    }
    if (!test4Caught) {
      throw new Error("Expected Round 2 missing required GitHub URL to be rejected!");
    }
    console.log("✓ TEST 4 PASSED: Round 2 strictly retains configured deliverable rules.");

    // -------------------------------------------------------------
    // TEST 5: Judge Workflow - Retrieve Judgments for Round 1
    // -------------------------------------------------------------
    console.log("\n[TEST 5] Testing Judge Workflow: Retrieve Judgments for Round 1...");

    const round1Judgments = await judgmentService.getJudgmentsForRound(
      testHackathon._id,
      testJudgeUser._id,
      { roundNumber: 1 }
    );

    console.log(`  ✓ Retrieved Round 1 judgments: ${round1Judgments.judgments.length} total`);
    console.log("✓ TEST 5 PASSED: Round 1 judgments retrieved successfully with round metadata.");

    // -------------------------------------------------------------
    // TEST 6: Judge Workflow - Create Draft Judgment for Round 1
    // -------------------------------------------------------------
    console.log("\n[TEST 6] Testing Judge Workflow: Create Draft Judgment for Round 1 Idea...");

    const judgmentData = {
      teamId: testTeam._id,
      roundNumber: 1,
      decision: "advance",
      decisionConfidence: "high",
      notes: "Exceptional idea clarity, high impact for water distribution, sound sensing architecture.",
      internalComments: "High potential, strong candidate for Round 2 prototype advance.",
      criterionScores: [
        { criterionKey: "problem_relevance", criterionName: "Problem Relevance", score: 24, maxScore: 25 },
        { criterionKey: "novelty_innovation", criterionName: "Novelty & Innovation", score: 23, maxScore: 25 },
        { criterionKey: "feasibility", criterionName: "Technical Feasibility", score: 22, maxScore: 25 },
        { criterionKey: "impact_clarity", criterionName: "Expected Impact", score: 25, maxScore: 25 },
      ],
      totalScore: 94,
    };

    const draftJudgment = await judgmentService.createDraftJudgment(
      testHackathon._id,
      judgmentData,
      testJudgeUser._id
    );

    if (!draftJudgment || draftJudgment.status !== "draft") {
      throw new Error("Expected draft judgment with status 'draft'");
    }
    if (draftJudgment.totalScore !== 94) {
      throw new Error(`Expected totalScore 94, got ${draftJudgment.totalScore}`);
    }
    if (draftJudgment.criterionScores.length !== 4) {
      throw new Error(`Expected 4 criterion scores, got ${draftJudgment.criterionScores.length}`);
    }
    console.log(`  ✓ Draft judgment saved: ${draftJudgment._id}, totalScore: ${draftJudgment.totalScore}`);
    console.log("✓ TEST 6 PASSED: Round 1 Draft Evaluation created and persisted with rubric scores.");

    // -------------------------------------------------------------
    // TEST 7: Judge Workflow - Update Draft Judgment
    // -------------------------------------------------------------
    console.log("\n[TEST 7] Testing Judge Workflow: Update Draft Judgment...");

    const updatedJudgment = await judgmentService.updateDraftJudgment(
      testHackathon._id,
      draftJudgment._id,
      {
        notes: "Updated evaluation: Outstanding problem-solution alignment, vetted by committee.",
        totalScore: 96,
      },
      testJudgeUser._id
    );

    if (updatedJudgment.totalScore !== 96) {
      throw new Error("Total score update failed");
    }
    console.log("✓ TEST 7 PASSED: Draft evaluation updated successfully.");

    // -------------------------------------------------------------
    // TEST 8: Judge Workflow - Qualification Gate Enforcement (Round 2 blocked)
    // -------------------------------------------------------------
    console.log("\n[TEST 8] Testing Qualification Gate: Round 2 evaluation blocked for unqualified team...");

    let test8Caught = false;
    try {
      // testTeam has currentQualifiedRound = 1. Attempting to judge in Round 2 should be blocked.
      await judgmentService.createDraftJudgment(
        testHackathon._id,
        {
          teamId: testTeam._id,
          roundNumber: 2,
          decision: "advance",
        },
        testJudgeUser._id
      );
    } catch (err) {
      test8Caught = true;
      console.log(`  ✓ Successfully blocked Round 2 evaluation: "${err.message}"`);
    }
    if (!test8Caught) {
      throw new Error("Expected Round 2 evaluation for unqualified team to be blocked!");
    }
    console.log("✓ TEST 8 PASSED: Qualification gate strictly enforced on backend.");

    // -------------------------------------------------------------
    // TEST 9: Finalize Round 1 Judgment & Verify Immutability
    // -------------------------------------------------------------
    console.log("\n[TEST 9] Testing Finalize Evaluation & Audit Trail Immutability...");

    const finalizedJudgment = await judgmentService.finalizeJudgment(
      testHackathon._id,
      draftJudgment._id,
      testJudgeUser._id
    );

    if (finalizedJudgment.status !== "finalized") {
      throw new Error(`Expected status 'finalized', got '${finalizedJudgment.status}'`);
    }
    if (!finalizedJudgment.finalizedAt) {
      throw new Error("Expected finalizedAt date to be set");
    }

    // Verify subsequent update is blocked
    let test9Caught = false;
    try {
      await judgmentService.updateDraftJudgment(
        testHackathon._id,
        draftJudgment._id,
        { notes: "Attempting to modify locked decision" },
        testJudgeUser._id
      );
    } catch (err) {
      test9Caught = true;
      console.log(`  ✓ Successfully prevented edit to finalized judgment: "${err.message}"`);
    }
    if (!test9Caught) {
      throw new Error("Expected edit to finalized judgment to be rejected!");
    }
    console.log("✓ TEST 9 PASSED: Finalized judgment locked with immutable audit trail.");

    // -------------------------------------------------------------
    // TEST 10: Judge Authorization Check
    // -------------------------------------------------------------
    console.log("\n[TEST 10] Testing Judge Authorization Enforcement...");

    const testUnauthorizedJudge = await User.create({
      name: `Unauthorized Judge ${runId}`,
      email: `unauth-judge-${runId}@test.hackhub.io`,
      password: "TestPassword123!",
      role: "judge",
    });

    let test10Caught = false;
    try {
      await judgmentService.getJudgmentsForRound(
        testHackathon._id,
        testUnauthorizedJudge._id,
        { roundNumber: 1 }
      );
    } catch (err) {
      test10Caught = true;
      console.log(`  ✓ Successfully rejected unauthorized judge: "${err.message}"`);
    }
    if (!test10Caught) {
      throw new Error("Expected unauthorized judge to be rejected!");
    }
    console.log("✓ TEST 10 PASSED: Backend strictly enforces judge authorization.");

    console.log("\n==================================================================");
    console.log("   ALL 10 VERIFICATION TESTS PASSED SUCCESSFULLY!");
    console.log("==================================================================\n");
  } catch (error) {
    console.error("\n❌ VERIFICATION TEST FAILED:", error);
    process.exitCode = 1;
  } finally {
    // Cleanup test artifacts
    if (testHackathon) {
      await Hackathon.deleteOne({ _id: testHackathon._id });
      await ReviewRound.deleteMany({ hackathon: testHackathon._id });
      await Team.deleteMany({ hackathon: testHackathon._id });
      await Submission.deleteMany({ hackathon: testHackathon._id });
      await SubmissionVersion.deleteMany({ hackathon: testHackathon._id });
      await Judgment.deleteMany({ hackathon: testHackathon._id });
    }
    await mongoose.disconnect();
    console.log("✓ Disconnected from MongoDB\n");
  }
}

main();
