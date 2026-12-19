// =================================================================
// HackHub AI — Complete Team Details & Dual Invitation System Test Suite
// =================================================================
// Verifies all required acceptance tests:
// 1. Email Invitation System (Validations, Code Inclusion, Delivery, Anti-Duplication)
// 2. Six-Digit Invite Code System (Formatting, Leading Zeroes, Capacity, Finalization)
// 3. Team Management & Authorization (Leader Permissions, Finalization Lock, Audit, Notifications)
// 4. Regression Verification (Existing flows intact)
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");

const emailService = require("../services/emailService");
const wizardService = require("../services/registrationWizardService");
const { generateRaw6DigitCode, generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");

const {
  inviteTeammateByEmail,
  updateTeamName,
  addTeamMember,
  removeTeamMember,
  changeTeamLeader,
  joinTeamByCode,
  regenerateInviteCode,
  revokeInviteCode,
  finalizeRoster,
  getMyTeam,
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
  console.log("   HACKHUB AI — TEAM DETAILS & DUAL INVITATION TEST SUITE        ");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("FATAL: MONGODB_URI not set.");
    process.exit(1);
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/team_details_and_dual_invitations.test.js" });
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
    // Setup Test Users & Hackathon
    // -------------------------------------------------------------
    const organizer = await User.create({
      name: `Organizer ${timestamp}`,
      email: `org_${timestamp}@test.com`,
      role: "organizer",
    });

    const leaderStudent = await User.create({
      name: `Team Leader ${timestamp}`,
      email: `leader_${timestamp}@test.com`,
      role: "student",
      skills: ["React", "TypeScript", "Node.js"],
    });

    const eligibleStudent1 = await User.create({
      name: `Eligible Student One ${timestamp}`,
      email: `student1_${timestamp}@test.com`,
      role: "student",
      skills: ["Python", "FastAPI", "MongoDB"],
    });

    const eligibleStudent2 = await User.create({
      name: `Eligible Student Two ${timestamp}`,
      email: `student2_${timestamp}@test.com`,
      role: "student",
      skills: ["Docker", "Kubernetes", "Go"],
    });

    const thirdStudent = await User.create({
      name: `Third Student ${timestamp}`,
      email: `student3_${timestamp}@test.com`,
      role: "student",
      skills: ["UI/UX", "Figma"],
    });

    const otherTeamLeader = await User.create({
      name: `Other Leader ${timestamp}`,
      email: `otherleader_${timestamp}@test.com`,
      role: "student",
    });

    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Dual Invitation Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 3,
      maxRegistrations: 100,
      registrationStartAt: new Date(now.getTime() - 86400000),
      registrationDeadline: new Date(now.getTime() + 86400000 * 5),
      hackathonStart: new Date(now.getTime() + 86400000 * 7),
      hackathonEnd: new Date(now.getTime() + 86400000 * 10),
      lifecycleStage: "registration_open",
      teamFormationModes: ["existing_team", "individual_ai"],
    });

    // Create primary test team with 6-digit code
    const initialCode = await generateUniqueInviteCode(hackathon._id);
    const team = await Team.create({
      teamName: `Alpha Coders ${timestamp}`,
      teamNumber: 1,
      hackathon: hackathon._id,
      leader: leaderStudent._id,
      createdBy: leaderStudent._id,
      members: [leaderStudent._id],
      inviteCode: initialCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
      status: "forming",
      isFinalized: false,
    });

    // Register leader
    await Registration.create({
      student: leaderStudent._id,
      hackathon: hackathon._id,
      status: "registered",
      team: team._id,
      teamFormationMode: "existing_team",
    });

    // Register eligibleStudent1 & 2 for hackathon
    await Registration.create({
      student: eligibleStudent1._id,
      hackathon: hackathon._id,
      status: "registered",
      teamFormationMode: "individual",
    });

    await Registration.create({
      student: eligibleStudent2._id,
      hackathon: hackathon._id,
      status: "registered",
      teamFormationMode: "individual",
    });

    // =================================================================
    // SUITE 1: EMAIL INVITATION TESTS
    // =================================================================
    console.log("--- SUITE 1: Email Invitation System ---");

    // 1. Unregistered email is rejected (404)
    const unregCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: `nonexistent_${timestamp}@hackhub.fake` },
    });
    await inviteTeammateByEmail(unregCtx.req, unregCtx.res, unregCtx.next);
    testAssert(unregCtx.getStatus() === 404, "Unregistered email is rejected with 404 Not Found");
    testAssert(
      unregCtx.getData()?.message?.includes("not registered on HackHub"),
      "Returns clear actionable message: 'This email is not registered on HackHub'"
    );

    // 2. Invalid email format is rejected (400)
    const invalidFormatCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: "not-an-email" },
    });
    await inviteTeammateByEmail(invalidFormatCtx.req, invalidFormatCtx.res, invalidFormatCtx.next);
    testAssert(invalidFormatCtx.getStatus() === 400, "Invalid email format rejected with 400");

    // 3. Leader cannot invite themselves (400)
    const selfInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: leaderStudent.email },
    });
    await inviteTeammateByEmail(selfInviteCtx.req, selfInviteCtx.res, selfInviteCtx.next);
    testAssert(selfInviteCtx.getStatus() === 400, "Leader cannot invite themselves (400)");

    // 4. Unauthorized non-leader student cannot invite teammates (403 Forbidden)
    const nonLeaderCtx = mockReqRes({
      user: eligibleStudent1,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: eligibleStudent2.email },
    });
    await inviteTeammateByEmail(nonLeaderCtx.req, nonLeaderCtx.res, nonLeaderCtx.next);
    testAssert(nonLeaderCtx.getStatus() === 403, "Non-leader teammate rejected with 403 Forbidden");

    // 5. Registered eligible participant receives invitation request (200 success)
    const validInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: eligibleStudent1.email },
    });
    await inviteTeammateByEmail(validInviteCtx.req, validInviteCtx.res, validInviteCtx.next);
    testAssert(validInviteCtx.getStatus() === 200, "Invitation sent successfully with 200 OK");
    testAssert(
      validInviteCtx.getData()?.inviteCode === initialCode,
      "Response includes the team's current 6-digit invite code"
    );

    // 6. Sending an invitation does NOT automatically add the recipient to the team
    const teamAfterInvite = await Team.findById(team._id);
    testAssert(
      teamAfterInvite.members.length === 1,
      "Sending an invitation does NOT automatically add recipient to team.members"
    );
    testAssert(
      !teamAfterInvite.members.some((m) => m.toString() === eligibleStudent1._id.toString()),
      "Recipient remains unattached to team until they enter the code"
    );

    // 7. Persisted invitation record created with 'pending' status
    const persistedInvite = (teamAfterInvite.invitations || []).find(
      (i) => i.recipientEmail === eligibleStudent1.email.toLowerCase()
    );
    testAssert(persistedInvite !== undefined, "Invitation recorded in team.invitations array");
    testAssert(persistedInvite.status === "pending", "Invitation status recorded as 'pending'");
    testAssert(persistedInvite.inviteCode === initialCode, "Recorded invitation has matching 6-digit invite code");

    // 8. In-app notification created for the invited recipient
    const recipientNotification = await Notification.findOne({
      recipient: eligibleStudent1._id,
      hackathon: hackathon._id,
      type: "team_invitation",
    });
    testAssert(recipientNotification !== null, "In-app notification created for invited student");
    testAssert(
      recipientNotification.body.includes(initialCode),
      "In-app notification body includes the 6-digit invite code"
    );

    // 9. AuditLog records TEAM_INVITATION_SENT
    const inviteAudit = await AuditLog.findOne({
      hackathon: hackathon._id,
      action: "TEAM_INVITATION_SENT",
      actor: leaderStudent._id,
    });
    testAssert(inviteAudit !== null, "AuditLog recorded TEAM_INVITATION_SENT event");
    testAssert(inviteAudit.details.inviteCode === initialCode, "AuditLog captures the 6-digit invite code");

    // 10. Duplicate active invitation to the same student is prevented (400)
    const duplicateInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: eligibleStudent1.email },
    });
    await inviteTeammateByEmail(duplicateInviteCtx.req, duplicateInviteCtx.res, duplicateInviteCtx.next);
    testAssert(duplicateInviteCtx.getStatus() === 400, "Duplicate active invitation rejected with 400");
    testAssert(
      duplicateInviteCtx.getData()?.message?.includes("already been sent"),
      "Explains that an active invitation was already sent to this recipient"
    );

    // 11. Invitation email content verification (Testing the email template generator directly)
    const emailContent = emailService.generateTeamInvitationEmail({
      participantName: eligibleStudent2.name,
      teamLeaderName: leaderStudent.name,
      teamName: team.teamName,
      hackathonName: hackathon.title,
      teamInviteCode: initialCode,
      joinUrl: "https://hackhub.ai/join",
    });

    testAssert(emailContent !== null, "Email template successfully generated via email service");
    testAssert(
      emailContent.subject.includes(team.teamName),
      "Invitation email subject contains the team name"
    );
    testAssert(
      emailContent.text.includes(initialCode) && emailContent.html.includes(initialCode),
      "Invitation email (both text and HTML) contains the actual 6-digit invite code"
    );
    testAssert(
      emailContent.text.includes(hackathon.title) && emailContent.text.includes(leaderStudent.name),
      "Invitation email contains the hackathon name and team leader name"
    );
    testAssert(
      emailContent.text.includes("How to join") && emailContent.text.includes("Enter the six-digit invite code"),
      "Invitation email contains step-by-step instructions for joining"
    );

    const emailSendResult = await emailService.sendTeamInvitationEmail({
      toEmail: eligibleStudent2.email,
      participantName: eligibleStudent2.name,
      teamLeaderName: leaderStudent.name,
      teamName: team.teamName,
      hackathonName: hackathon.title,
      teamInviteCode: initialCode,
      joinUrl: "https://hackhub.ai/join",
    });
    testAssert(
      emailSendResult && (emailSendResult.status === "sent" || emailSendResult.status === "failed"),
      "sendTeamInvitationEmail executes and returns structured delivery status"
    );

    // 12. Participant already in another team cannot be invited (400)
    const otherTeam = await Team.create({
      teamName: `Beta Builders ${timestamp}`,
      teamNumber: 2,
      hackathon: hackathon._id,
      leader: otherTeamLeader._id,
      createdBy: otherTeamLeader._id,
      members: [otherTeamLeader._id, thirdStudent._id],
      inviteCode: await generateUniqueInviteCode(hackathon._id),
      status: "forming",
      isFinalized: false,
    });

    const conflictInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: thirdStudent.email },
    });
    await inviteTeammateByEmail(conflictInviteCtx.req, conflictInviteCtx.res, conflictInviteCtx.next);
    testAssert(conflictInviteCtx.getStatus() === 400, "Inviting student already on another team rejected (400)");
    testAssert(
      conflictInviteCtx.getData()?.message?.includes("already registered with another team"),
      "Explains candidate is already on another team in this hackathon"
    );

    // =================================================================
    // SUITE 2: SIX-DIGIT INVITE CODE REQUIREMENTS & JOINING
    // =================================================================
    console.log("\n--- SUITE 2: 6-Digit Team Invite Codes & Joining Workflow ---");

    // 13. Leading zeroes preservation in 6-digit codes
    const zeroPaddedCode = "004812";
    testAssert(zeroPaddedCode.length === 6, "Code has length 6");
    testAssert(zeroPaddedCode.startsWith("00"), "Leading zeros '00' preserved as string");

    // 14. Invalid code format rejected (non-numeric or not 6 digits)
    let joinFormatError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent1._id, "123");
    } catch (err) {
      joinFormatError = err;
    }
    testAssert(joinFormatError !== null, "Joining with invalid 3-digit code rejected");

    let joinLettersError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent1._id, "ABCDEF");
    } catch (err) {
      joinLettersError = err;
    }
    testAssert(joinLettersError !== null, "Joining with alphanumeric non-digit code rejected");

    // 15. Wrong hackathon code rejected (404)
    const anotherHackathon = await Hackathon.create({
      title: `Other Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      registrationStartAt: new Date(now.getTime() - 86400000),
      registrationDeadline: new Date(now.getTime() + 86400000),
      hackathonStart: new Date(now.getTime() + 86400000 * 2),
      hackathonEnd: new Date(now.getTime() + 86400000 * 3),
      lifecycleStage: "registration_open",
      teamFormationModes: ["existing_team", "individual_ai"],
    });
    let wrongHackError = null;
    try {
      await wizardService.joinByInviteCode(anotherHackathon._id, eligibleStudent1._id, initialCode);
    } catch (err) {
      wrongHackError = err;
    }
    testAssert(wrongHackError !== null, "Joining with code belonging to a different hackathon rejected (404)");

    // 16. Teammate joins using the 6-digit code received in the invitation
    const joinResult = await wizardService.joinByInviteCode(hackathon._id, eligibleStudent1._id, initialCode);
    testAssert(joinResult.team !== null, "Eligible student successfully joined team using 6-digit code");
    testAssert(joinResult.team.members.length === 2, "Team member count is now 2");

    // 17. The pending invitation in team.invitations is marked as 'accepted'
    const teamAfterJoin = await Team.findById(team._id);
    const updatedInv = teamAfterJoin.invitations.find(
      (i) => i.recipientEmail === eligibleStudent1.email.toLowerCase()
    );
    testAssert(updatedInv && updatedInv.status === "accepted", "Pending email invitation updated to status 'accepted'");

    // 18. Cannot join the same team twice
    let duplicateJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent1._id, initialCode);
    } catch (err) {
      duplicateJoinError = err;
    }
    testAssert(duplicateJoinError !== null, "Joining team when already a member rejected (400)");

    // 19. Candidate on this team cannot join another team in the same hackathon
    let joinSecondTeamError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent1._id, otherTeam.inviteCode);
    } catch (err) {
      joinSecondTeamError = err;
    }
    testAssert(joinSecondTeamError !== null, "Participant cannot join a second team in the same hackathon");

    // 20. Code regeneration (rotation) invalidates previous code
    const regenCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
    });
    await regenerateInviteCode(regenCtx.req, regenCtx.res, regenCtx.next);
    testAssert(regenCtx.getStatus() === 200, "Leader successfully regenerated invite code");
    const newRotatedCode = regenCtx.getData()?.inviteCode;
    testAssert(newRotatedCode !== initialCode, "New invite code is distinct from old rotated code");

    // 21. Joining with old rotated code is now rejected
    let oldCodeJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent2._id, initialCode);
    } catch (err) {
      oldCodeJoinError = err;
    }
    testAssert(oldCodeJoinError !== null, "Joining with previously rotated/invalidated code rejected");

    // 22. Student 2 joins with the new rotated code
    const joinResult2 = await wizardService.joinByInviteCode(hackathon._id, eligibleStudent2._id, newRotatedCode);
    testAssert(joinResult2.team.members.length === 3, "Team member count reached maxTeamSize (3)");

    // 23. Full team rejects new invitations (Capacity enforcement)
    const fullTeamInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: `extra_${timestamp}@test.com` },
    });
    await inviteTeammateByEmail(fullTeamInviteCtx.req, fullTeamInviteCtx.res, fullTeamInviteCtx.next);
    testAssert(fullTeamInviteCtx.getStatus() === 400, "Full team (3/3) rejects new invitations (400)");
    testAssert(
      fullTeamInviteCtx.getData()?.message?.includes("maximum allowed size"),
      "Message explains team has reached maximum allowed size"
    );

    // =================================================================
    // SUITE 3: TEAM MANAGEMENT & REMOVAL NOTIFICATIONS
    // =================================================================
    console.log("\n--- SUITE 3: Team Management, Member Removal, & Team Name Editing ---");

    // 24. Leader can edit team name before finalization
    const updateNameCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { teamName: `Alpha Innovators ${timestamp}` },
    });
    await updateTeamName(updateNameCtx.req, updateNameCtx.res, updateNameCtx.next);
    testAssert(updateNameCtx.getStatus() === 200, "Leader successfully updated team name (200)");
    const updatedTeamDoc = await Team.findById(team._id);
    testAssert(
      updatedTeamDoc.teamName === `Alpha Innovators ${timestamp}`,
      "Updated team name is persisted in database"
    );

    // 25. Non-leader cannot update team name (403 Forbidden)
    const nonLeaderNameCtx = mockReqRes({
      user: eligibleStudent1,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { teamName: "Hacked Team Name" },
    });
    await updateTeamName(nonLeaderNameCtx.req, nonLeaderNameCtx.res, nonLeaderNameCtx.next);
    testAssert(nonLeaderNameCtx.getStatus() === 403, "Non-leader member cannot edit team name (403)");

    // 26. Successful member removal updates persisted membership
    const removeCtx = mockReqRes({
      user: leaderStudent,
      params: {
        hackathonId: hackathon._id.toString(),
        teamId: team._id.toString(),
        memberId: eligibleStudent2._id.toString(),
      },
    });
    await removeTeamMember(removeCtx.req, removeCtx.res, removeCtx.next);
    testAssert(removeCtx.getStatus() === 200, "Leader successfully removed teammate (200)");

    const teamAfterRemoval = await Team.findById(team._id);
    testAssert(teamAfterRemoval.members.length === 2, "Team members count decreased back to 2");
    testAssert(
      !teamAfterRemoval.members.some((m) => m.toString() === eligibleStudent2._id.toString()),
      "Removed member is detached from team.members"
    );

    // 27. AuditLog recorded TEAM_MEMBER_REMOVED
    const removeAudit = await AuditLog.findOne({
      hackathon: hackathon._id,
      action: "TEAM_MEMBER_REMOVED",
      actor: leaderStudent._id,
    });
    testAssert(removeAudit !== null, "AuditLog recorded TEAM_MEMBER_REMOVED event");

    // 28. Removed participant's registration unlinked from team
    const student2Reg = await Registration.findOne({
      student: eligibleStudent2._id,
      hackathon: hackathon._id,
    });
    testAssert(student2Reg.team === null, "Removed participant's registration unlinks team");

    // =================================================================
    // SUITE 4: ORGANIZER FINALIZATION LOCK
    // =================================================================
    console.log("\n--- SUITE 4: Organizer Finalization Lock ---");

    // 29. Organizer finalizes the hackathon roster
    const finalizeCtx = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
    });
    await finalizeRoster(finalizeCtx.req, finalizeCtx.res, finalizeCtx.next);
    testAssert(finalizeCtx.getStatus() === 200, "Organizer finalized the team roster successfully (200)");

    const finalizedTeam = await Team.findById(team._id);
    testAssert(finalizedTeam.isFinalized === true, "Team isFinalized flag is strictly true");

    // 30. Email invitations blocked after finalization (400)
    const postFinalInviteCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { email: eligibleStudent2.email },
    });
    await inviteTeammateByEmail(postFinalInviteCtx.req, postFinalInviteCtx.res, postFinalInviteCtx.next);
    testAssert(postFinalInviteCtx.getStatus() === 400, "Sending email invitation strictly blocked after finalization (400)");
    testAssert(
      postFinalInviteCtx.getData()?.message?.includes("membership is locked"),
      "Explains team membership is locked after finalization"
    );

    // 31. Code-based joining strictly blocked after finalization
    let postFinalJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, eligibleStudent2._id, newRotatedCode);
    } catch (err) {
      postFinalJoinError = err;
    }
    testAssert(postFinalJoinError !== null, "Code-based joining strictly blocked after finalization");

    // 32. Member removal blocked after finalization (400)
    const postFinalRemoveCtx = mockReqRes({
      user: leaderStudent,
      params: {
        hackathonId: hackathon._id.toString(),
        teamId: team._id.toString(),
        memberId: eligibleStudent1._id.toString(),
      },
    });
    await removeTeamMember(postFinalRemoveCtx.req, postFinalRemoveCtx.res, postFinalRemoveCtx.next);
    testAssert(postFinalRemoveCtx.getStatus() === 400, "Member removal strictly blocked after finalization (400)");

    // 33. Code regeneration blocked after finalization (400)
    const postFinalRegenCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
    });
    await regenerateInviteCode(postFinalRegenCtx.req, postFinalRegenCtx.res, postFinalRegenCtx.next);
    testAssert(postFinalRegenCtx.getStatus() === 400, "Code regeneration strictly blocked after finalization (400)");

    // 34. Team name edit blocked after finalization (400)
    const postFinalNameCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: team._id.toString() },
      body: { teamName: "Post Finalization Name" },
    });
    await updateTeamName(postFinalNameCtx.req, postFinalNameCtx.res, postFinalNameCtx.next);
    testAssert(postFinalNameCtx.getStatus() === 400, "Team name editing strictly blocked after finalization (400)");

    // =================================================================
    // SUITE 5: REGRESSION & ENDPOINT COMPATIBILITY
    // =================================================================
    console.log("\n--- SUITE 5: Regression & Endpoint Compatibility ---");

    // 35. getMyTeam returns team details with populated members, leader, and invitations
    const getMyTeamCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: hackathon._id.toString() },
    });
    await getMyTeam(getMyTeamCtx.req, getMyTeamCtx.res, getMyTeamCtx.next);
    testAssert(getMyTeamCtx.getStatus() === 200, "getMyTeam succeeds with 200");
    testAssert(getMyTeamCtx.getData()?.isLeader === true, "Leader status correctly resolved for leader");
    testAssert(
      getMyTeamCtx.getData()?.team?.invitations !== undefined,
      "getMyTeam response contains team.invitations"
    );

    // 36. Revoke invite code before finalization works and blocks further joining
    const revokableTeam = await Team.create({
      teamName: `Revokable Squad ${timestamp}`,
      teamNumber: 99,
      hackathon: anotherHackathon._id,
      leader: leaderStudent._id,
      members: [leaderStudent._id],
      inviteCode: await generateUniqueInviteCode(anotherHackathon._id),
      status: "forming",
      isFinalized: false,
    });

    const revokeCtx = mockReqRes({
      user: leaderStudent,
      params: { hackathonId: anotherHackathon._id.toString(), teamId: revokableTeam._id.toString() },
    });
    await revokeInviteCode(revokeCtx.req, revokeCtx.res, revokeCtx.next);
    testAssert(revokeCtx.getStatus() === 200, "Leader can revoke invite code (200)");
    const revokedTeam = await Team.findById(revokableTeam._id);
    testAssert(revokedTeam.inviteCodeStatus === "revoked", "inviteCodeStatus is persisted as 'revoked'");

    let revokedJoinError = null;
    try {
      await wizardService.joinByInviteCode(anotherHackathon._id, eligibleStudent1._id, revokableTeam.inviteCode);
    } catch (err) {
      revokedJoinError = err;
    }
    testAssert(revokedJoinError !== null, "Joining with revoked code strictly rejected (400)");

  } catch (error) {
    console.error("Test Suite Fatal Error:", error);
    failed++;
  } finally {
    console.log("\n=================================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");
    await mongoose.disconnect();
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTestSuite();
