// =================================================================
// HackHub AI — Team Invitation & Join-With-Code Registration Flow Tests
// =================================================================
// Covers:
// 1. Email invitations include the correct team code and instructions for Step 1
// 2. Sending an invitation does not automatically add the participant to team.members
// 3. Sending an invitation does not mark the participant's registration as complete
// 4. Code lookup validates 6-digit code format, hackathon, and returns team preview
// 5. Invalid, wrong-hackathon, revoked, or non-existent codes are rejected
// 6. Duplicate team membership and cross-team conflicts in same hackathon are rejected
// 7. Full capacity teams reject new code-based joining
// 8. Finalized teams reject new code-based joining
// 9. Teammate confirms join: membership persists, invitation accepted, status is draft
// 10. Joining with code advances wizard to Step 2 (Skills & Preferences), NOT complete
// 11. Wizard progresses cleanly: Skills -> Review -> Confirm -> Complete
// 12. Only after finalizeRegistration is registration status marked 'registered'
// 13. A completed registration is not forced through wizard again
// 14. Teammate can view team and invite code on Team Details
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Registration = require("../models/Registration");

const wizardService = require("../services/registrationWizardService");
const { getEmailProvider } = require("../services/email");
const emailService = require("../services/emailService");

const {
  inviteTeammateByEmail,
  validateCode,
  joinTeamByCode,
  getMyTeam,
  finalizeTeam,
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

let passed = 0;
let failed = 0;

function testAssert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

async function runTestSuite() {
  console.log("\n=================================================================");
  console.log("   STARTING TEAM INVITATION & JOIN-WITH-CODE REGISTRATION TESTS");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("MONGODB_URI is missing from .env");
    process.exit(1);
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/team_invitation_and_join_with_code.test.js" });
  console.log("Connected to MongoDB.");

  const timestamp = Date.now();
  const cleanupUserIds = [];
  const cleanupHackathonIds = [];
  const cleanupTeamIds = [];

  try {
    // -------------------------------------------------------------
    // Setup test accounts & hackathons
    // -------------------------------------------------------------
    const organizer = await User.create({
      name: `Organizer ${timestamp}`,
      email: `organizer_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "organizer",
      accountStatus: "active",
    });
    cleanupUserIds.push(organizer._id);

    const leader = await User.create({
      name: `Team Leader ${timestamp}`,
      email: `leader_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
      skills: ["React", "Node.js"],
      interests: ["Web Development"],
    });
    cleanupUserIds.push(leader._id);

    const teammate1 = await User.create({
      name: `Teammate One ${timestamp}`,
      email: `teammate1_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
      skills: ["Python", "TensorFlow"],
      interests: ["AI / Machine Learning"],
    });
    cleanupUserIds.push(teammate1._id);

    const teammate2 = await User.create({
      name: `Teammate Two ${timestamp}`,
      email: `teammate2_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
    });
    cleanupUserIds.push(teammate2._id);

    const teammate3 = await User.create({
      name: `Teammate Three ${timestamp}`,
      email: `teammate3_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
    });
    cleanupUserIds.push(teammate3._id);

    const otherTeamStudent = await User.create({
      name: `Other Student ${timestamp}`,
      email: `otherstudent_${timestamp}@test.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
    });
    cleanupUserIds.push(otherTeamStudent._id);

    // Main Hackathon
    const hackathon = await Hackathon.create({
      title: `HackHub Grand Prix ${timestamp}`,
      description: "Premier coding challenge",
      organizer: organizer._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000 * 3),
      registrationDeadline: new Date(Date.now() + 86400000),
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationFee: 0,
      maxRegistrations: 100,
      registrationCount: 0,
      teamFormationModes: ["existing_team", "individual_ai"],
      lifecycleStage: "registration_open",
      status: "open",
    });
    cleanupHackathonIds.push(hackathon._id);

    // Other Hackathon (for cross-hackathon code rejection test)
    const otherHackathon = await Hackathon.create({
      title: `Other Hackathon ${timestamp}`,
      description: "Separate event",
      organizer: organizer._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000 * 3),
      registrationDeadline: new Date(Date.now() + 86400000),
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      status: "open",
    });
    cleanupHackathonIds.push(otherHackathon._id);

    // Leader registers and creates Team
    const leaderWizard = await wizardService.startOrResume(hackathon._id, leader._id);
    await wizardService.setTeamChoice(hackathon._id, leader._id, "existing_team");
    const { team: createdTeam } = await wizardService.setTeamDetails(hackathon._id, leader._id, {
      teamName: `Alpha Coders ${timestamp}`,
      description: "Building the future of AI",
    });
    cleanupTeamIds.push(createdTeam._id);

    const inviteCode = createdTeam.inviteCode;
    testAssert(Boolean(inviteCode) && /^\d{6}$/.test(inviteCode), `Leader team created with 6-digit code: ${inviteCode}`);

    // Intercept email transport for checking invite email content
    let interceptedEmail = null;
    const provider = getEmailProvider();
    const originalSend = provider.send;
    provider.send = async (options) => {
      interceptedEmail = options;
      return { status: "sent", messageId: "msg-" + Date.now(), provider: "mock" };
    };

    // -------------------------------------------------------------
    // TEST 1: Team Leader Sends Email Invitation
    // -------------------------------------------------------------
    console.log("\n[TEST 1] Team Leader Sends Email Invitation");
    let mock = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { email: teammate1.email },
    });
    await inviteTeammateByEmail(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "inviteTeammateByEmail succeeds with 200");
    testAssert(interceptedEmail !== null, "Invitation email was dispatched");
    testAssert(interceptedEmail.to === teammate1.email, "Recipient matches invited teammate");
    testAssert(interceptedEmail.html.includes(inviteCode), "Email contains the exact 6-digit invite code");
    testAssert(interceptedEmail.html.includes(hackathon.title), "Email contains the hackathon name");
    testAssert(interceptedEmail.html.includes("Join with Code"), "Email includes clear instructions to select 'Join with Code' in Step 1");
    testAssert(interceptedEmail.text.includes("Join with Code"), "Plain text version includes Step 1 Join with Code instructions");

    // -------------------------------------------------------------
    // TEST 2: Sending Invitation Does NOT Add Participant or Complete Registration
    // -------------------------------------------------------------
    console.log("\n[TEST 2] Verify Teammate is NOT Automatically Added and NOT Marked Registered");
    const teamAfterInvite = await Team.findById(createdTeam._id);
    const isMemberAlready = (teamAfterInvite.members || []).some(
      (m) => m.toString() === teammate1._id.toString()
    );
    testAssert(isMemberAlready === false, "Invited teammate is NOT in team.members (remains invitation only)");
    testAssert(teamAfterInvite.members.length === 1, "Team member count is still 1 (only the leader)");
    testAssert(
      (teamAfterInvite.invitations || []).some((inv) => inv.recipient.toString() === teammate1._id.toString() && inv.status === "pending"),
      "Invitation recorded with status 'pending' in team.invitations"
    );

    const teammate1RegBeforeJoin = await Registration.findOne({
      student: teammate1._id,
      hackathon: hackathon._id,
    });
    testAssert(
      !teammate1RegBeforeJoin || teammate1RegBeforeJoin.status !== "registered",
      "Teammate has NOT been marked as registered merely because invitation was sent"
    );

    // -------------------------------------------------------------
    // TEST 2B: Wizard Step 3 setMembers Does NOT Add Members or Create Registration
    // -------------------------------------------------------------
    console.log("\n[TEST 2B] Wizard Step 3 setMembers Invitation Invariants");
    await wizardService.setMembers(hackathon._id, leader._id, [teammate3.email]);
    const teamAfterSetMembers = await Team.findById(createdTeam._id);
    testAssert(
      !teamAfterSetMembers.members.some((m) => m.toString() === teammate3._id.toString()),
      "setMembers does NOT add teammate3 to team.members"
    );
    testAssert(
      (teamAfterSetMembers.invitations || []).some(
        (inv) => inv.recipient.toString() === teammate3._id.toString() && inv.status === "pending"
      ),
      "setMembers creates a pending invitation in team.invitations for teammate3"
    );
    const teammate3RegBeforeJoin = await Registration.findOne({
      student: teammate3._id,
      hackathon: hackathon._id,
    });
    testAssert(
      teammate3RegBeforeJoin === null,
      "setMembers does NOT create or mark any Registration record for teammate3"
    );

    // -------------------------------------------------------------
    // TEST 3: Validate Code (Lookup & Preview in Step 1)
    // -------------------------------------------------------------
    console.log("\n[TEST 3] Step 1 Code Lookup & Validation Endpoint");

    // Invalid format (letters, short)
    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: "ABC" },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects non-6-digit code with 400");

    // Non-existent code
    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: "999999" },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 404, "Rejects non-existent code with 404");

    // Code belonging to different hackathon
    const teamOtherHack = await Team.create({
      hackathon: otherHackathon._id,
      teamNumber: 1,
      teamName: `Other Event Team ${timestamp}`,
      members: [leader._id],
      leader: leader._id,
      createdBy: leader._id,
      inviteCode: "777777",
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });
    cleanupTeamIds.push(teamOtherHack._id);

    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: "777777" },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 404, "Rejects code belonging to another hackathon with 404");

    // Valid code for this hackathon
    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Valid code lookup succeeds with 200");
    testAssert(mock.getData()?.valid === true, "Response reports valid: true");
    testAssert(mock.getData()?.team?.teamName === `Alpha Coders ${timestamp}`, "Returns correct team name");
    testAssert(mock.getData()?.team?.leaderName === leader.name, "Returns correct team leader name");
    testAssert(mock.getData()?.team?.memberCount === 1, "Returns current member count (1)");
    testAssert(mock.getData()?.team?.maxTeamSize === 3, "Returns maximum team size (3)");

    // Self-joining prevention (leader cannot join their own team with code)
    mock = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Leader cannot join their own team with code (400)");

    // Conflict prevention (student in another team cannot join)
    const conflictTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 2,
      teamName: `Conflict Team ${timestamp}`,
      members: [otherTeamStudent._id],
      leader: otherTeamStudent._id,
      createdBy: otherTeamStudent._id,
      inviteCode: "888888",
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });
    cleanupTeamIds.push(conflictTeam._id);

    mock = mockReqRes({
      user: otherTeamStudent,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Student in another team in same hackathon is rejected (400)");

    // -------------------------------------------------------------
    // TEST 4: Teammate Confirms Join & Persists Membership
    // -------------------------------------------------------------
    console.log("\n[TEST 4] Teammate Confirms Join by Code");

    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await joinTeamByCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "joinTeamByCode succeeds with 200");

    // Check team membership
    const teamAfterJoin = await Team.findById(createdTeam._id);
    testAssert(
      teamAfterJoin.members.some((m) => m.toString() === teammate1._id.toString()),
      "Teammate 1 is now officially persisted in team.members"
    );
    testAssert(teamAfterJoin.members.length === 2, "Team roster now has 2 members");

    // Check invitation status updated to 'accepted'
    const updatedInv = (teamAfterJoin.invitations || []).find(
      (inv) => inv.recipient.toString() === teammate1._id.toString()
    );
    testAssert(updatedInv?.status === "accepted", "Invitation status transitioned from 'pending' to 'accepted'");

    // Check Registration state for Teammate 1
    const teammate1Reg = await Registration.findOne({
      student: teammate1._id,
      hackathon: hackathon._id,
    });
    testAssert(teammate1Reg !== null, "Registration document exists for Teammate 1");
    testAssert(teammate1Reg.status === "draft", "Registration status is 'draft' (NOT 'registered')");
    testAssert(teammate1Reg.currentStep === "skills", "currentStep is 'skills' (advances to Step 2, NOT complete)");
    testAssert(teammate1Reg.team.toString() === createdTeam._id.toString(), "Registration is linked to joined team");

    // -------------------------------------------------------------
    // TEST 5: Wizard Flow Progression: Skills -> Review -> Confirm -> Complete
    // -------------------------------------------------------------
    console.log("\n[TEST 5] Wizard Flow Progression through Remaining Steps");

    // Teammate resumes wizard state
    const wState = await wizardService.getWizardState(hackathon._id, teammate1._id);
    testAssert(wState.registration?.currentStep === "skills", "Wizard state resumes at Step 2 'skills'");

    // Step 2: Teammate submits Skills & Preferences
    const updatedRegSkills = await wizardService.setSkills(hackathon._id, teammate1._id, {
      skills: ["Python", "PyTorch", "FastAPI"],
      preferredDomain: "AI / Machine Learning",
      experienceLevel: "intermediate",
    });
    testAssert(updatedRegSkills.currentStep === "members", "Submitting skills advances to Step 3 'members' (Review)");

    // Step 3: Review -> Teammate advances to Step 4 (Confirm)
    const updatedRegReview = await wizardService.setWizardStep(hackathon._id, teammate1._id, "confirmation");
    testAssert(updatedRegReview.currentStep === "confirmation", "Reviewing roster advances to Step 4 'confirmation'");
    testAssert(updatedRegReview.status === "draft", "Status remains 'draft' before final confirmation");

    // Step 4: Confirm -> Finalize Registration
    const finalizedReg = await wizardService.finalizeRegistration(hackathon._id, teammate1._id);
    testAssert(finalizedReg.status === "registered", "Finalizing transitions status to 'registered'");
    testAssert(finalizedReg.currentStep === "done", "Finalizing transitions currentStep to 'done' (Step 5)");

    // Check hackathon registration count incremented
    const updatedHackathon = await Hackathon.findById(hackathon._id);
    testAssert(updatedHackathon.registrationCount >= 1, "Hackathon registrationCount was incremented");

    // -------------------------------------------------------------
    // TEST 6: Completed Registration State & Idempotency
    // -------------------------------------------------------------
    console.log("\n[TEST 6] Completed Registration Behavior");
    const resumeAfterComplete = await wizardService.startOrResume(hackathon._id, teammate1._id);
    testAssert(resumeAfterComplete.registration.status === "registered", "Resuming returns confirmed registration without error");

    // Teammate can view team details via getMyTeam
    mock = mockReqRes({
      user: teammate1,
      params: { hackathonId: hackathon._id.toString() },
    });
    await getMyTeam(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "getMyTeam returns 200 for registered teammate");
    testAssert(mock.getData()?.team?.teamName === `Alpha Coders ${timestamp}`, "Returns correct team name on Team Details");
    testAssert(mock.getData()?.team?.inviteCode === inviteCode, "Returns correct 6-digit invite code on Team Details");

    // -------------------------------------------------------------
    // TEST 7: Capacity Limit & Finalization Enforcement
    // -------------------------------------------------------------
    console.log("\n[TEST 7] Team Capacity & Organizer Finalization Enforcement");

    // Teammate 2 joins (reaches maxTeamSize = 3)
    mock = mockReqRes({
      user: teammate2,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await joinTeamByCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Teammate 2 joins (team now at 3/3 capacity)");

    // Teammate 3 attempts to join full team -> rejected with 400
    mock = mockReqRes({
      user: teammate3,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Validation rejects full capacity team with 400");
    testAssert(mock.getData()?.message.includes("capacity") || mock.getData()?.message.includes("maximum"), "Explains team reached capacity");

    mock = mockReqRes({
      user: teammate3,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await joinTeamByCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "joinTeamByCode rejects full capacity team with 400");

    // Organizer finalizes team
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
    });
    await finalizeTeam(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Organizer finalizes team successfully");

    // Finalized team rejects joining
    mock = mockReqRes({
      user: teammate3,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await validateCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Validation rejects finalized team with 400");

    mock = mockReqRes({
      user: teammate3,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: inviteCode },
    });
    await joinTeamByCode(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "joinTeamByCode rejects finalized team with 400");

    // Restore provider original send
    provider.send = originalSend;

    // -------------------------------------------------------------
    // SUMMARY
    // -------------------------------------------------------------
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
    // Cleanup created test records
    try {
      if (cleanupTeamIds.length > 0) {
        await Team.deleteMany({ _id: { $in: cleanupTeamIds } });
      }
      if (cleanupHackathonIds.length > 0) {
        await Hackathon.deleteMany({ _id: { $in: cleanupHackathonIds } });
      }
      if (cleanupUserIds.length > 0) {
        await User.deleteMany({ _id: { $in: cleanupUserIds } });
      }
      await Registration.deleteMany({ student: { $in: cleanupUserIds } });
    } catch (cleanErr) {
      console.warn("Cleanup warning:", cleanErr.message);
    }
    await mongoose.disconnect();
  }
}

runTestSuite();
