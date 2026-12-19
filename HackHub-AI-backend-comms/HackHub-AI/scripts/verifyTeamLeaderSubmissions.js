// =============================================
//   HackHub AI — Team Leader Submission System Verification
// =============================================
// Tests:
//   1. Team Leader can create/update draft and submit eligible round deliverables.
//   2. Team members calling create/update draft or submit are rejected with 403 Forbidden.
//   3. Team members can view submissions (read-only access).
//   4. Authorized resubmission works for Team Leader before the deadline.
//   5. Edits or submissions on evaluated/finalized rounds are rejected.
//   6. Leadership transfer by leader/organizer:
//      - Unauthorized transfer rejected (403)
//      - Valid transfer updates authoritative team record
//      - In-app notifications dispatched to old leader, new leader, and teammates
//      - Former leader's submission privileges immediately revoked (403)
//      - New leader can submit deliverables successfully
//   7. Student workspace service returns accurate isLeader and leader details.
// =============================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const Notification = require("../models/Notification");

const submissionService = require("../services/submissionService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const { ensureHackathonRounds } = require("../services/reviewRoundService");
const { changeTeamLeader } = require("../controllers/teamController");

async function runVerification() {
  console.log("\n=======================================================");
  console.log("   HACKHUB AI — TEAM LEADER SUBMISSION VERIFICATION    ");
  console.log("=======================================================\n");

  const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub";
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyTeamLeaderSubmissions.js" });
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

  const testSuffix = Date.now();
  let testOrganizer, testLeader, testMember, testHackathon, testRound1, testTeam;

  try {
    // -----------------------------------------------------------------
    // SETUP TEST FIXTURES
    // -----------------------------------------------------------------
    console.log("--- Setting up Test Fixtures ---");

    testOrganizer = await User.create({
      name: `Org-${testSuffix}`,
      email: `org-${testSuffix}@test.com`,
      password: "Password123!",
      role: "organizer",
    });

    testLeader = await User.create({
      name: `Leader-${testSuffix}`,
      email: `leader-${testSuffix}@test.com`,
      password: "Password123!",
      role: "student",
      githubUsername: `leader-${testSuffix}`,
      githubId: `gh-leader-${testSuffix}`,
      githubVerified: true,
    });

    testMember = await User.create({
      name: `Member-${testSuffix}`,
      email: `member-${testSuffix}@test.com`,
      password: "Password123!",
      role: "student",
      githubUsername: `member-${testSuffix}`,
      githubId: `gh-member-${testSuffix}`,
      githubVerified: true,
    });

    testHackathon = await Hackathon.create({
      title: `Team Leader Test Hackathon ${testSuffix}`,
      description: "Testing team leader submission permissions",
      organizer: testOrganizer._id,
      status: "ongoing",
      lifecycleStage: "hackathon_active",
      submissionStatus: "open",
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      numberOfRounds: 2,
      registrationDeadline: new Date(Date.now() + 86400000),
      submissionDeadline: new Date(Date.now() + 86400000 * 2),
    });

    const seededRounds = await ensureHackathonRounds(testHackathon._id, testOrganizer._id);
    testRound1 = seededRounds.find((r) => r.roundNumber === 1) || seededRounds[0];
    await ReviewRound.findByIdAndUpdate(testRound1._id, {
      status: "active",
      submissionStatus: "open",
      startAt: new Date(Date.now() - 3600000),
      deadline: new Date(Date.now() + 86400000),
      endAt: new Date(Date.now() + 86400000),
    });

    testTeam = await Team.create({
      hackathon: testHackathon._id,
      teamNumber: 999,
      teamName: `Alpha Pioneers ${testSuffix}`,
      leader: testLeader._id,
      createdBy: testLeader._id,
      members: [testLeader._id, testMember._id],
      status: "active",
      formationMode: "manual",
      currentQualifiedRound: 1,
    });

    await Registration.create([
      {
        hackathon: testHackathon._id,
        student: testLeader._id,
        status: "registered",
        team: testTeam._id,
      },
      {
        hackathon: testHackathon._id,
        student: testMember._id,
        status: "registered",
        team: testTeam._id,
      },
    ]);

    console.log(" Test fixtures created successfully.\n");

    // -----------------------------------------------------------------
    // TEST 1: Team Leader can create draft and submit round
    // -----------------------------------------------------------------
    console.log("--- TEST 1: Team Leader Submission Authorization ---");

    const draftResult = await submissionService.createOrUpdateDraft(
      testHackathon._id.toString(),
      testLeader._id.toString(),
      {
        title: "Autonomous Fleet AI",
        description: "Optimizing green supply chains using graph neural networks",
        problemStatementText: "Carbon emissions in urban delivery logistics",
        proposedSolution: "Real-time dispatching multi-agent system",
        coreInnovation: "Decentralized reinforcement learning router",
        roundNumber: 1,
      }
    );

    assert(!!draftResult.submission, "Leader successfully created/saved submission draft");
    assert(draftResult.submission.status === "draft", "Submission status is 'draft'");

    const submitResult = await submissionService.submitProject(
      testHackathon._id.toString(),
      testLeader._id.toString(),
      {
        title: "Autonomous Fleet AI",
        roundNumber: 1,
      }
    );

    assert(submitResult.status === "submitted", "Leader successfully submitted Round 1 project");

    // -----------------------------------------------------------------
    // TEST 2: Team Member cannot submit or save draft (Backend Gate 7b)
    // -----------------------------------------------------------------
    console.log("\n--- TEST 2: Team Member Cannot Submit or Edit (API Rejection) ---");

    let memberDraftBlocked = false;
    let memberDraftError = "";
    try {
      await submissionService.createOrUpdateDraft(
        testHackathon._id.toString(),
        testMember._id.toString(),
        {
          title: "Member Malicious Edit",
          roundNumber: 1,
        }
      );
    } catch (err) {
      memberDraftBlocked = true;
      memberDraftError = err.message;
      assert(err.statusCode === 403, `Member draft rejected with 403 Forbidden (status: ${err.statusCode})`);
    }
    assert(memberDraftBlocked, "Non-leader member draft creation was strictly blocked");
    assert(
      memberDraftError.includes("Only the authorized Team Leader can create, edit, or submit this round"),
      `Accurate error message returned: "${memberDraftError}"`
    );

    let memberSubmitBlocked = false;
    let memberSubmitError = "";
    try {
      await submissionService.submitProject(
        testHackathon._id.toString(),
        testMember._id.toString(),
        { roundNumber: 1 }
      );
    } catch (err) {
      memberSubmitBlocked = true;
      memberSubmitError = err.message;
      assert(err.statusCode === 403, `Member submit rejected with 403 Forbidden (status: ${err.statusCode})`);
    }
    assert(memberSubmitBlocked, "Non-leader member final submit was strictly blocked");

    // -----------------------------------------------------------------
    // TEST 3: Team Member can view team submission (Read-Only)
    // -----------------------------------------------------------------
    console.log("\n--- TEST 3: Team Member Read-Only Visibility ---");

    const memberViewResult = await submissionService.getSubmission(
      testHackathon._id.toString(),
      testMember._id.toString()
    );

    assert(!!memberViewResult, "Team member can view team submission");
    assert(
      memberViewResult.title === "Autonomous Fleet AI",
      "Team member reads authoritative team project title"
    );
    assert(
      memberViewResult.status === "submitted",
      "Team member reads authoritative submission status"
    );

    // -----------------------------------------------------------------
    // TEST 4: Authorized Resubmission by Leader before deadline
    // -----------------------------------------------------------------
    console.log("\n--- TEST 4: Authorized Resubmission Before Deadline ---");

    const resubmitResult = await submissionService.submitProject(
      testHackathon._id.toString(),
      testLeader._id.toString(),
      {
        title: "Autonomous Fleet AI v2 — Optimized",
        proposedSolution: "Updated neural network router with live traffic ingestion",
        roundNumber: 1,
      }
    );

    assert(
      resubmitResult.title === "Autonomous Fleet AI v2 — Optimized",
      "Leader successfully resubmitted before deadline with updated title"
    );
    assert(resubmitResult.version >= 2, `Submission version incremented (v${resubmitResult.version})`);

    // -----------------------------------------------------------------
    // TEST 5: Evaluated / Finalized Round Edits Prohibited
    // -----------------------------------------------------------------
    console.log("\n--- TEST 5: Finalized / Evaluated Round Guard ---");

    // Mark Round 1 as qualified / evaluated
    await Team.findByIdAndUpdate(testTeam._id, {
      roundStatus: [{ roundNumber: 1, status: "qualified" }],
    });

    let editAfterEvalBlocked = false;
    try {
      await submissionService.createOrUpdateDraft(
        testHackathon._id.toString(),
        testLeader._id.toString(),
        {
          title: "Attempted Edit on Evaluated Round",
          roundNumber: 1,
        }
      );
    } catch (err) {
      editAfterEvalBlocked = true;
      assert(err.statusCode === 400, "Edit on evaluated round rejected with 400 Bad Request");
      assert(
        err.message.includes("Round 1 has already been finalized and evaluated"),
        `Informative rejection message: "${err.message}"`
      );
    }
    assert(editAfterEvalBlocked, "Edits on evaluated rounds are strictly prohibited");

    // Reset round status for leadership transfer test
    await Team.findByIdAndUpdate(testTeam._id, { roundStatus: [] });

    // -----------------------------------------------------------------
    // TEST 6: Team Leadership Transfer
    // -----------------------------------------------------------------
    console.log("\n--- TEST 6: Team Leadership Transfer ---");

    // 6a: Non-leader member cannot transfer leadership
    let unauthorizedTransferStatus = null;
    let unauthorizedTransferMsg = "";
    await changeTeamLeader(
      {
        params: { hackathonId: testHackathon._id.toString(), teamId: testTeam._id.toString() },
        user: { _id: testMember._id, role: "student" },
        body: { newLeaderId: testMember._id.toString() },
      },
      {
        status: (code) => {
          unauthorizedTransferStatus = code;
          return {
            json: (data) => {
              unauthorizedTransferMsg = data.message;
            },
          };
        },
      },
      () => {}
    );

    assert(unauthorizedTransferStatus === 403, "Non-leader member cannot transfer team leadership (403)");

    // 6b: Current leader transfers leadership to testMember
    let transferStatus = null;
    let transferData = null;
    await changeTeamLeader(
      {
        params: { hackathonId: testHackathon._id.toString(), teamId: testTeam._id.toString() },
        user: { _id: testLeader._id, role: "student" },
        body: { newLeaderId: testMember._id.toString() },
      },
      {
        status: (code) => {
          transferStatus = code;
          return {
            json: (data) => {
              transferData = data;
            },
          };
        },
      },
      () => {}
    );

    assert(transferStatus === 200, "Team Leader successfully transferred leadership to teammate (200)");
    const updatedTeam = await Team.findById(testTeam._id);
    assert(
      updatedTeam.leader.toString() === testMember._id.toString(),
      `Authoritative team.leader updated to new leader (${testMember.name})`
    );

    // 6c: Verify in-app notifications dispatched
    const transferNotifications = await Notification.find({
      hackathon: testHackathon._id,
      type: "leader_transferred",
    });
    assert(
      transferNotifications.length >= 2,
      `In-app notifications dispatched on leader transfer (Count: ${transferNotifications.length})`
    );

    // 6d: Former leader calling submit is now rejected with 403
    let formerLeaderBlocked = false;
    try {
      await submissionService.createOrUpdateDraft(
        testHackathon._id.toString(),
        testLeader._id.toString(),
        {
          title: "Former Leader Blocked Edit",
          roundNumber: 1,
        }
      );
    } catch (err) {
      formerLeaderBlocked = true;
      assert(err.statusCode === 403, "Former leader draft edit is now rejected with 403 Forbidden");
    }
    assert(formerLeaderBlocked, "Former leader's submission privileges revoked immediately");

    // 6e: New leader can now submit successfully
    const newLeaderSubmit = await submissionService.submitProject(
      testHackathon._id.toString(),
      testMember._id.toString(),
      {
        title: "Autonomous Fleet AI — Handed to New Leader",
        roundNumber: 1,
      }
    );
    assert(newLeaderSubmit.status === "submitted", "New leader submitted project deliverables successfully");

    // -----------------------------------------------------------------
    // TEST 7: Student Workspace Service isLeader & Leader Identity
    // -----------------------------------------------------------------
    console.log("\n--- TEST 7: Student Workspace Service Authorization Metadata ---");

    const newLeaderWorkspace = await studentWorkspaceService.getWorkspaceData(
      testHackathon._id.toString(),
      testMember._id.toString()
    );
    assert(newLeaderWorkspace.workspace.team.isLeader === true, "Workspace team.isLeader is true for new leader");
    assert(newLeaderWorkspace.workspace.isLeader === true, "Workspace root isLeader is true for new leader");
    assert(
      newLeaderWorkspace.workspace.team.leader.name === testMember.name,
      `Workspace returns populated leader details: "${newLeaderWorkspace.workspace.team.leader.name}"`
    );

    const oldLeaderWorkspace = await studentWorkspaceService.getWorkspaceData(
      testHackathon._id.toString(),
      testLeader._id.toString()
    );
    assert(oldLeaderWorkspace.workspace.team.isLeader === false, "Workspace team.isLeader is false for former leader");
    assert(oldLeaderWorkspace.workspace.isLeader === false, "Workspace root isLeader is false for former leader");

  } catch (err) {
    console.error("Test execution encountered an unexpected error:", err);
    failed++;
  } finally {
    // -----------------------------------------------------------------
    // CLEANUP TEST FIXTURES
    // -----------------------------------------------------------------
    console.log("\n--- Cleaning up Test Fixtures ---");
    if (testHackathon) {
      await Promise.all([
        Hackathon.findByIdAndDelete(testHackathon._id),
        ReviewRound.deleteMany({ hackathon: testHackathon._id }),
        Team.deleteMany({ hackathon: testHackathon._id }),
        Registration.deleteMany({ hackathon: testHackathon._id }),
        Submission.deleteMany({ hackathon: testHackathon._id }),
        Notification.deleteMany({ hackathon: testHackathon._id }),
      ]);
    }
    if (testOrganizer) await User.findByIdAndDelete(testOrganizer._id);
    if (testLeader) await User.findByIdAndDelete(testLeader._id);
    if (testMember) await User.findByIdAndDelete(testMember._id);

    console.log(" Cleaned up all test documents.");
    await mongoose.disconnect();
  }

  console.log("\n=======================================================");
  console.log(` VERIFICATION RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log("=======================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runVerification();
