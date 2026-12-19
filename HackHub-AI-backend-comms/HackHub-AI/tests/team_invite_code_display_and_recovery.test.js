// =================================================================
// HackHub AI — Team Invite Code Display & Recovery Test Suite
// =================================================================
// Covers:
// 1. Team creation during registration persists a valid six-digit string code
// 2. Team Details / Student Workspace API returns the exact persisted code
// 3. Team with leading zeroes preserves string format in storage and API responses
// 4. Existing team without code recovers and persists a code upon authorized access
// 5. Code does not change on subsequent page refreshes or API requests (idempotency)
// 6. Locked/finalized team respects roster lock
// 7. Teammate can join using the exact six-digit code
// 8. Email invitation contains the exact six-digit code displayed on Team Details
// 9. Unauthorized user cannot access another team's invite code
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");

const wizardService = require("../services/registrationWizardService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const { generateRaw6DigitCode, generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");

const {
  getMyTeam,
  inviteTeammateByEmail,
  finalizeTeam,
  joinTeamByCode,
} = require("../controllers/teamController");

// Helper: Mock Express req, res, next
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
    send(data) {
      responseData = data;
      return this;
    },
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || err.status || 500;
      responseData = { success: false, message: err.message };
    }
  };

  return {
    req,
    res,
    next,
    getStatus: () => statusCode,
    getData: () => responseData,
  };
}

async function runTestSuite() {
  console.log("\n=================================================================");
  console.log("   HACKHUB AI — TEAM INVITE CODE DISPLAY & RECOVERY TESTS        ");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("FATAL: MONGODB_URI not set.");
    process.exit(1);
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/team_invite_code_display_and_recovery.test.js" });
  console.log("✓ Connected to MongoDB Atlas.\n");

  let passed = 0;
  let failed = 0;

  function testAssert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      failed++;
    }
  }

  const timestamp = Date.now();

  try {
    // -------------------------------------------------------------
    // Setup Base Hackathon & Users
    // -------------------------------------------------------------
    const organizer = await User.create({
      name: `Organizer ${timestamp}`,
      email: `org_${timestamp}@test.com`,
      role: "organizer",
    });

    const studentLeader = await User.create({
      name: `Team Leader ${timestamp}`,
      email: `leader_${timestamp}@test.com`,
      role: "student",
      skills: ["React", "Node.js"],
    });

    const studentTeammate = await User.create({
      name: `Teammate ${timestamp}`,
      email: `teammate_${timestamp}@test.com`,
      role: "student",
      skills: ["Python", "Machine Learning"],
    });

    const studentOtherTeam = await User.create({
      name: `Other Student ${timestamp}`,
      email: `other_${timestamp}@test.com`,
      role: "student",
      skills: ["DevOps"],
    });

    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Invite Code Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      registrationDeadline: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
      hackathonStart: new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000),
      hackathonEnd: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
      status: "upcoming",
      lifecycleStage: "registration_open",
      registrationCount: 0,
      maxRegistrations: 100,
    });

    // =============================================================
    // TEST 1: Team creation during registration persists valid 6-digit string code
    // =============================================================
    console.log("--- TEST 1: Registration Team Creation Code Persistence ---");
    await wizardService.startOrResume(hackathon._id, studentLeader._id);
    await wizardService.setTeamChoice(hackathon._id, studentLeader._id, "existing_team");
    const { team: registeredTeam } = await wizardService.setTeamDetails(hackathon._id, studentLeader._id, {
      teamName: `Code Persist Team ${timestamp}`,
      description: "Testing invite code persistence",
    });

    testAssert(registeredTeam !== null, "Team was successfully created during registration");
    testAssert(typeof registeredTeam.inviteCode === "string", "Team inviteCode is persisted as a string");
    testAssert(/^\d{6}$/.test(registeredTeam.inviteCode), `Team inviteCode "${registeredTeam.inviteCode}" is exactly 6 numeric digits`);
    testAssert(registeredTeam.inviteCodeStatus === "active", "Team inviteCodeStatus is 'active'");

    // Verify directly from MongoDB database
    const dbTeam = await Team.findById(registeredTeam._id);
    testAssert(dbTeam.inviteCode === registeredTeam.inviteCode, "Database record has identical persisted inviteCode");
    testAssert(dbTeam.joinCode === registeredTeam.inviteCode, "joinCode virtual matches persisted inviteCode");

    // =============================================================
    // TEST 2: Team Details / Student Workspace API returns exact persisted code
    // =============================================================
    console.log("\n--- TEST 2: Student Workspace API Returns Persisted Code ---");
    // Finalize registration for the leader
    await wizardService.setSkills(hackathon._id, studentLeader._id, {
      skills: ["React", "TypeScript"],
      preferredRole: "Full Stack",
      experienceLevel: "advanced",
    });
    await wizardService.finalizeRegistration(hackathon._id, studentLeader._id);

    // Fetch workspace data for the leader
    const workspaceRes = await studentWorkspaceService.getWorkspaceData(hackathon._id, studentLeader._id);
    testAssert(workspaceRes && workspaceRes.success === true, "getWorkspaceData returns success: true");
    testAssert(workspaceRes.workspace?.team !== null, "workspace.team is present");
    testAssert(workspaceRes.workspace.team.inviteCode === dbTeam.inviteCode, `workspace.team.inviteCode "${workspaceRes.workspace.team.inviteCode}" matches persisted code "${dbTeam.inviteCode}"`);
    testAssert(workspaceRes.workspace.team.joinCode === dbTeam.inviteCode, "workspace.team.joinCode matches persisted code");
    testAssert(workspaceRes.workspace.team.inviteCodeStatus === "active", "workspace.team.inviteCodeStatus is 'active'");

    // Fetch via getMyTeam controller as well
    const getMyTeamCtx = mockReqRes({
      user: studentLeader,
      params: { hackathonId: hackathon._id.toString() },
    });
    await getMyTeam(getMyTeamCtx.req, getMyTeamCtx.res, getMyTeamCtx.next);
    testAssert(getMyTeamCtx.getStatus() === 200, "getMyTeam controller returns 200 OK");
    testAssert(getMyTeamCtx.getData()?.team?.inviteCode === dbTeam.inviteCode, "getMyTeam returns the exact persisted inviteCode");

    // =============================================================
    // TEST 3: Team with leading zeroes preserves string format
    // =============================================================
    console.log("\n--- TEST 3: Leading Zeroes Preserved as 6-Digit String ---");
    const leadingZeroCode = "004812";
    const leadingZeroTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 88,
      teamName: `Leading Zero Team ${timestamp}`,
      members: [studentLeader._id],
      inviteCode: leadingZeroCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });

    const fetchedZeroTeam = await Team.findById(leadingZeroTeam._id).lean();
    testAssert(fetchedZeroTeam.inviteCode === "004812", "Stored invite code preserves leading zeroes '004812'");
    testAssert(fetchedZeroTeam.inviteCode.length === 6, "Code length is strictly 6 characters");
    testAssert(typeof fetchedZeroTeam.inviteCode === "string", "Type is strictly string, not cast to number 4812");

    // =============================================================
    // TEST 4: Existing team without code recovers and persists a code
    // =============================================================
    console.log("\n--- TEST 4: Safe Backward-Compatible Code Recovery ---");
    // Create a legacy team with null inviteCode
    const legacyLeader = await User.create({
      name: `Legacy Leader ${timestamp}`,
      email: `legacy_${timestamp}@test.com`,
      role: "student",
    });
    const legacyTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 89,
      teamName: `Legacy Team Without Code ${timestamp}`,
      members: [legacyLeader._id],
      leader: legacyLeader._id,
      createdBy: legacyLeader._id,
      status: "forming",
    });
    // Explicitly un-set inviteCode to simulate a pre-existing legacy record
    await Team.updateOne({ _id: legacyTeam._id }, { $set: { inviteCode: null, inviteCodeStatus: null } });
    const unseededLegacy = await Team.findById(legacyTeam._id);
    testAssert(unseededLegacy.inviteCode === null, "Legacy team verified to have null inviteCode in DB");

    await Registration.create({
      student: legacyLeader._id,
      hackathon: hackathon._id,
      status: "registered",
      team: legacyTeam._id,
      teamFormationMode: "existing_team",
    });

    // Call student workspace service for the legacy leader
    const legacyWorkspace = await studentWorkspaceService.getWorkspaceData(hackathon._id, legacyLeader._id);
    const recoveredCode = legacyWorkspace.workspace?.team?.inviteCode;
    testAssert(Boolean(recoveredCode), "Legacy team workspace received a recovered invite code");
    testAssert(/^\d{6}$/.test(recoveredCode), `Recovered code "${recoveredCode}" is a valid 6-digit numeric string`);

    // Verify recovery was permanently persisted to MongoDB
    const persistedLegacyTeam = await Team.findById(legacyTeam._id);
    testAssert(persistedLegacyTeam.inviteCode === recoveredCode, "Recovered code was permanently persisted to MongoDB");
    testAssert(persistedLegacyTeam.inviteCodeStatus === "active", "Recovered code status is 'active'");

    // =============================================================
    // TEST 5: Code does not change on subsequent page refreshes / API requests
    // =============================================================
    console.log("\n--- TEST 5: Code Idempotency on Subsequent Refreshes ---");
    const workspaceRefresh1 = await studentWorkspaceService.getWorkspaceData(hackathon._id, studentLeader._id);
    const codeRefresh1 = workspaceRefresh1.workspace?.team?.inviteCode;

    const workspaceRefresh2 = await studentWorkspaceService.getWorkspaceData(hackathon._id, studentLeader._id);
    const codeRefresh2 = workspaceRefresh2.workspace?.team?.inviteCode;

    const getMyTeamRefresh = mockReqRes({
      user: studentLeader,
      params: { hackathonId: hackathon._id.toString() },
    });
    await getMyTeam(getMyTeamRefresh.req, getMyTeamRefresh.res, getMyTeamRefresh.next);
    const codeRefresh3 = getMyTeamRefresh.getData()?.team?.inviteCode;

    testAssert(codeRefresh1 === dbTeam.inviteCode, "First refresh returns original invite code");
    testAssert(codeRefresh2 === dbTeam.inviteCode, "Second refresh returns original invite code (not rotated)");
    testAssert(codeRefresh3 === dbTeam.inviteCode, "getMyTeam controller call returns identical invite code");

    // =============================================================
    // TEST 6: Teammate can join using the exact six-digit code
    // =============================================================
    console.log("\n--- TEST 6: Teammate Joins via 6-Digit Code ---");
    await wizardService.startOrResume(hackathon._id, studentTeammate._id);
    const joinResult = await wizardService.joinByInviteCode(hackathon._id, studentTeammate._id, dbTeam.inviteCode);
    testAssert(joinResult && joinResult.team, "Teammate successfully joined team using 6-digit code");
    testAssert(joinResult.team.members.length === 2, "Team member count is now 2");

    // =============================================================
    // TEST 7: Email invitation contains exact code displayed on Team Details
    // =============================================================
    console.log("\n--- TEST 7: Email Invitation Code Consistency ---");
    const inviteCandidate = await User.create({
      name: `Email Candidate ${timestamp}`,
      email: `candidate_${timestamp}@test.com`,
      role: "student",
    });

    const inviteCtx = mockReqRes({
      user: studentLeader,
      params: { hackathonId: hackathon._id.toString(), teamId: dbTeam._id.toString() },
      body: { recipientEmail: inviteCandidate.email },
    });
    await inviteTeammateByEmail(inviteCtx.req, inviteCtx.res, inviteCtx.next);

    testAssert(inviteCtx.getStatus() === 200, "inviteTeammateByEmail succeeds with 200");
    testAssert(inviteCtx.getData()?.inviteCode === dbTeam.inviteCode, `Sent invitation code "${inviteCtx.getData()?.inviteCode}" matches Team Details code "${dbTeam.inviteCode}"`);

    // Verify invitation entry in DB
    const teamWithInvites = await Team.findById(dbTeam._id);
    const matchingInvite = teamWithInvites.invitations.find((i) => i.recipientEmail === inviteCandidate.email.toLowerCase());
    testAssert(matchingInvite !== undefined, "Invitation recorded in team document");
    testAssert(matchingInvite.inviteCode === dbTeam.inviteCode, "Recorded invitation has identical 6-digit invite code");

    // =============================================================
    // TEST 8: Locked/finalized team respects roster lock
    // =============================================================
    console.log("\n--- TEST 8: Finalized Team Respects Roster Lock ---");
    const finalizeCtx = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), teamId: dbTeam._id.toString() },
    });
    await finalizeTeam(finalizeCtx.req, finalizeCtx.res, finalizeCtx.next);
    testAssert(finalizeCtx.getStatus() === 200, "Organizer successfully finalized team");

    // Attempt to join finalized team using the code
    const anotherStudent = await User.create({
      name: `Late Student ${timestamp}`,
      email: `late_${timestamp}@test.com`,
      role: "student",
    });
    let joinFinalizedError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, anotherStudent._id, dbTeam.inviteCode);
    } catch (err) {
      joinFinalizedError = err;
    }
    testAssert(joinFinalizedError !== null, "Joining finalized team via invite code is strictly rejected");
    testAssert(joinFinalizedError?.message?.includes("locked") || joinFinalizedError?.message?.includes("finalized"), "Error message informs user that team is locked/finalized");

    // Workspace reflects locked status
    const finalizedWorkspace = await studentWorkspaceService.getWorkspaceData(hackathon._id, studentLeader._id);
    testAssert(finalizedWorkspace.workspace?.team?.isFinalized === true, "workspace.team.isFinalized is true");

    // =============================================================
    // TEST 9: Unauthorized user cannot access another team's invite code
    // =============================================================
    console.log("\n--- TEST 9: Unauthorized Access Protection ---");
    const unregStudent = await User.create({
      name: `Unregistered Student ${timestamp}`,
      email: `unregistered_${timestamp}@test.com`,
      role: "student",
    });

    let unauthWorkspaceErr = null;
    try {
      await studentWorkspaceService.getWorkspaceData(hackathon._id, unregStudent._id);
    } catch (err) {
      unauthWorkspaceErr = err;
    }
    testAssert(unauthWorkspaceErr !== null, "Unregistered user cannot access hackathon workspace (403 Forbidden)");
    testAssert(unauthWorkspaceErr?.statusCode === 403, "Status code is strictly 403 Forbidden");

    // User in another team cannot see dbTeam's workspace
    const separateTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 99,
      teamName: `Separate Team ${timestamp}`,
      members: [studentOtherTeam._id],
      leader: studentOtherTeam._id,
      createdBy: studentOtherTeam._id,
      inviteCode: "998877",
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });

    await Registration.create({
      student: studentOtherTeam._id,
      hackathon: hackathon._id,
      status: "registered",
      team: separateTeam._id,
      teamFormationMode: "existing_team",
    });

    const otherTeamWorkspace = await studentWorkspaceService.getWorkspaceData(hackathon._id, studentOtherTeam._id);
    testAssert(otherTeamWorkspace.workspace?.team?._id.toString() === separateTeam._id.toString(), "Other student only gets their own team");
    testAssert(otherTeamWorkspace.workspace?.team?.inviteCode !== dbTeam.inviteCode, "Other student cannot view another team's invite code");
    testAssert(otherTeamWorkspace.workspace?.team?.inviteCode === "998877", "Other student gets their own team's exact invite code");

    // =============================================================
    // SUMMARY
    // =============================================================
    console.log("\n=================================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");

    if (failed > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error("Test execution failed with error:", error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

runTestSuite();
