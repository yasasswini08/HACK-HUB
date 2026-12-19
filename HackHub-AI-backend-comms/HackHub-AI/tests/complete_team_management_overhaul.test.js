// =============================================
// HackHub AI — Complete Team Management & Registration Overhaul Test Suite
// =============================================
// Tests all 6 core requirements and cross-cutting requirements:
// 1. Registered Email Verification for Team Members
// 2. Team Leader Membership Editing & Finalization Lock
// 3. Editable Hackathon Registration Dates
// 4. Team Finalization Overview & AI-Assisted Team Formation
// 5. Member Removal Email Notification & Audit Logging
// 6. Cryptographically Secure 6-Digit Team Invite Codes
// =============================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");

const wizardService = require("../services/registrationWizardService");
const aiMatchingService = require("../services/aiTeamMatchingService");
const { generateRaw6DigitCode, generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const {
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
  changeTeamLeader,
  getFinalizationStatus,
  finalizeRoster,
  joinTeamByCode,
  regenerateInviteCode,
  revokeInviteCode,
  reassignTeamMember,
  deleteEmptyTeam,
} = require("../controllers/teamController");

// Helper: Mock Express req, res, next
function mockReqRes({ user, params = {}, body = {} }) {
  const req = { user, params, body };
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
  console.log("   HACKHUB AI — COMPLETE TEAM MANAGEMENT & REGISTRATION TESTS    ");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI;
  await connectSafeTestDB(mongoose, { purpose: "tests/complete_team_management_overhaul.test.js" });
  console.log(" Connected to MongoDB.\n");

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

  const timestamp = Date.now();

  try {
    // -----------------------------------------------------------------
    // SETUP FIXTURES
    // -----------------------------------------------------------------
    const organizer = await User.create({
      name: `Organizer ${timestamp}`,
      email: `org_${timestamp}@test.com`,
      role: "organizer",
    });

    const leader = await User.create({
      name: `Team Leader ${timestamp}`,
      email: `leader_${timestamp}@test.com`,
      role: "student",
      skills: ["React", "CSS", "UI/UX"],
      experienceLevel: "intermediate",
    });

    const registeredMember1 = await User.create({
      name: `Member One ${timestamp}`,
      email: `member1_${timestamp}@test.com`,
      role: "student",
      skills: ["Node.js", "Express", "MongoDB"],
      experienceLevel: "advanced",
    });

    const registeredMember2 = await User.create({
      name: `Member Two ${timestamp}`,
      email: `member2_${timestamp}@test.com`,
      role: "student",
      skills: ["Python", "FastAPI", "PyTorch"],
      experienceLevel: "intermediate",
    });

    const nonLeaderStudent = await User.create({
      name: `Random Student ${timestamp}`,
      email: `random_${timestamp}@test.com`,
      role: "student",
      skills: ["Java"],
    });

    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Overhaul Hackathon ${timestamp}`,
      description: "Comprehensive team management test hackathon",
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 3600000), // started 1 hr ago
      registrationDeadline: new Date(now.getTime() + 86400000), // closes in 24 hrs
      hackathonStart: new Date(now.getTime() + 90000000),
      hackathonEnd: new Date(now.getTime() + 180000000),
      lifecycleStage: "registration_open",
      registrationStatus: "open",
    });

    // =================================================================
    // SUITE 1: 6-DIGIT INVITE CODES (REQUIREMENT 6)
    // =================================================================
    console.log("--- SUITE 1: 6-Digit Team Invite Codes (Requirement 6) ---");

    const code1 = generateRaw6DigitCode();
    assert(typeof code1 === "string", "Code is returned as a string");
    assert(/^\d{6}$/.test(code1), `Code "${code1}" contains exactly 6 numeric digits`);

    const uniqueCode = await generateUniqueInviteCode(hackathon._id);
    assert(/^\d{6}$/.test(uniqueCode), `Unique code "${uniqueCode}" generated with leading zeros preserved`);

    // Leader starts wizard & creates team
    await wizardService.startOrResume(hackathon._id, leader._id);
    await wizardService.setTeamChoice(hackathon._id, leader._id, "existing_team");
    const { team: createdTeam } = await wizardService.setTeamDetails(hackathon._id, leader._id, {
      teamName: `Dev Squad ${timestamp}`,
      description: "Hackathon champions",
    });

    assert(createdTeam && createdTeam.inviteCode, "Team created with an invite code");
    assert(/^\d{6}$/.test(createdTeam.inviteCode), `Team invite code "${createdTeam.inviteCode}" is 6 digits`);
    assert(createdTeam.joinCode === createdTeam.inviteCode, "Virtual joinCode alias resolves correctly");

    // =================================================================
    // SUITE 2: REGISTERED EMAIL VERIFICATION (REQUIREMENT 1)
    // =================================================================
    console.log("\n--- SUITE 2: Registered Email Verification (Requirement 1) ---");

    // Check pre-validation helper
    const valUnregistered = await wizardService.validateTeammate(hackathon._id, leader._id, "nonexistent_fake_user@test.com");
    assert(!valUnregistered.valid, "Unregistered email pre-validation returns valid: false");
    assert(valUnregistered.message.includes("This email is not registered on HackHub"), "Returns required actionable message for unregistered email");

    const valLeader = await wizardService.validateTeammate(hackathon._id, leader._id, leader.email);
    assert(!valLeader.valid, "Leader adding themselves returns valid: false");

    const valValid = await wizardService.validateTeammate(hackathon._id, leader._id, registeredMember1.email);
    assert(valValid.valid && valValid.user.email === registeredMember1.email, "Registered eligible student pre-validation succeeds");

    // Wizard setMembers rejection of unregistered emails
    let unregisteredError = null;
    try {
      await wizardService.setMembers(hackathon._id, leader._id, ["unregistered_ghost_email@nowhere.com"]);
    } catch (err) {
      unregisteredError = err;
    }
    assert(unregisteredError !== null, "setMembers throws when unregistered teammate email is submitted");
    assert(
      unregisteredError?.message?.includes("This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them."),
      "Actionable error message matches Requirement 1 specification"
    );

    // Wizard setMembers rejection of leader adding themselves
    let leaderSelfError = null;
    try {
      await wizardService.setMembers(hackathon._id, leader._id, [leader.email]);
    } catch (err) {
      leaderSelfError = err;
    }
    assert(leaderSelfError !== null, "setMembers throws when leader adds themselves as teammate");

    // Wizard setMembers rejection of duplicate emails
    let duplicateError = null;
    try {
      await wizardService.setMembers(hackathon._id, leader._id, [registeredMember1.email, registeredMember1.email]);
    } catch (err) {
      duplicateError = err;
    }
    assert(duplicateError !== null, "setMembers throws on duplicate teammate emails");

    // Wizard setMembers with valid registered student
    const setMembersResult = await wizardService.setMembers(hackathon._id, leader._id, [registeredMember1.email]);
    assert(setMembersResult.team.members.length === 2, "Team member count is 2 after adding registered student");
    assert(setMembersResult.resolvedMembers.length === 1, "Resolved members contains 1 teammate");

    // =================================================================
    // SUITE 3: JOIN TEAM BY 6-DIGIT CODE (REQUIREMENT 6B & 6C)
    // =================================================================
    console.log("\n--- SUITE 3: Join Team by 6-Digit Code (Requirement 6B & 6C) ---");

    // Format validation
    let badCodeError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, registeredMember2._id, "123");
    } catch (err) {
      badCodeError = err;
    }
    assert(badCodeError !== null, "Invalid code format rejected (non-6-digit)");

    // Non-existent code
    let notFoundError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, registeredMember2._id, "999999");
    } catch (err) {
      notFoundError = err;
    }
    assert(notFoundError !== null, "Non-existent code rejected");

    // Valid join using code
    const joinResult = await wizardService.joinByInviteCode(hackathon._id, registeredMember2._id, createdTeam.inviteCode);
    assert(joinResult.team.members.length === 3, "Teammate joined successfully using 6-digit code, roster size is 3");
    assert(joinResult.team.members.some((m) => (m._id || m).toString() === registeredMember2._id.toString()), "New teammate is present in team members array");

    // Audit log verification for join
    const joinAudit = await AuditLog.findOne({
      hackathon: hackathon._id,
      action: "TEAM_JOINED",
      actor: registeredMember2._id,
    });
    assert(joinAudit !== null, "AuditLog recorded TEAM_JOINED event");

    // Duplicate join rejection
    let duplicateJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, registeredMember2._id, createdTeam.inviteCode);
    } catch (err) {
      duplicateJoinError = err;
    }
    assert(duplicateJoinError !== null, "Cannot join team if already a member");

    // Conflict join rejection (already in another team in same hackathon)
    const otherLeader = await User.create({ name: "Other Leader", email: `other_${timestamp}@test.com`, role: "student" });
    const otherMember = await User.create({ name: "Other Member", email: `other_member_${timestamp}@test.com`, role: "student" });
    const otherTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 2,
      teamName: "Second Team",
      members: [otherLeader._id, otherMember._id],
      leader: otherLeader._id,
      inviteCode: "777888",
    });
    let conflictJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, registeredMember2._id, otherTeam.inviteCode);
    } catch (err) {
      conflictJoinError = err;
    }
    assert(conflictJoinError !== null, "Participant cannot join a second team in the same hackathon");

    // Leading-zero invite code join test (Requirement 6)
    const zeroLeader = await User.create({ name: "Zero Leader", email: `zero_leader_${timestamp}@test.com`, role: "student" });
    const zeroStudent = await User.create({ name: "Zero Student", email: `zero_student_${timestamp}@test.com`, role: "student" });
    const leadingZeroTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 3,
      teamName: "Leading Zero Team",
      members: [zeroLeader._id],
      leader: zeroLeader._id,
      inviteCode: "054321",
    });
    const joinZeroResult = await wizardService.joinByInviteCode(hackathon._id, zeroStudent._id, "054321");
    assert(joinZeroResult.team.members.length === 2, "Student joined team with leading-zero code '054321'");

    // Numeric invite code with leading zeroes (e.g. 1234 -> '001234')
    const numericLeader = await User.create({ name: "Numeric Leader", email: `num_leader_${timestamp}@test.com`, role: "student" });
    const numericStudent = await User.create({ name: "Numeric Student", email: `num_student_${timestamp}@test.com`, role: "student" });
    const numericTeam = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 4,
      teamName: "Numeric Code Team",
      members: [numericLeader._id],
      leader: numericLeader._id,
      inviteCode: "001234",
    });
    const joinNumResult = await wizardService.joinByInviteCode(hackathon._id, numericStudent._id, 1234);
    assert(joinNumResult.team.members.length === 2, "Student joined team using numeric invite code 1234 padded to '001234'");

    // Wrong-hackathon code rejection (Requirement 6B)
    const hackathonB = await Hackathon.create({
      title: `Second Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 3600000),
      registrationDeadline: new Date(now.getTime() + 86400000),
      hackathonStart: new Date(now.getTime() + 90000000),
      hackathonEnd: new Date(now.getTime() + 180000000),
    });
    const teamInHackathonB = await Team.create({
      hackathon: hackathonB._id,
      teamNumber: 1,
      teamName: "Team In Hackathon B",
      members: [otherLeader._id],
      leader: otherLeader._id,
      inviteCode: "654321",
    });
    let wrongHackathonError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, nonLeaderStudent._id, teamInHackathonB.inviteCode);
    } catch (err) {
      wrongHackathonError = err;
    }
    assert(wrongHackathonError !== null, "Joining with code belonging to a different hackathon rejected with error");
    assert(wrongHackathonError?.statusCode === 404, "Wrong hackathon code rejection returns 404 Not Found");

    // Concurrent joins race condition test (Requirement 2 & 6: Concurrency Safety)
    const raceLeader = await User.create({ name: "Race Leader", email: `race_leader_${timestamp}@test.com`, role: "student" });
    const raceStudent1 = await User.create({ name: "Race Student 1", email: `race_1_${timestamp}@test.com`, role: "student" });
    const raceStudent2 = await User.create({ name: "Race Student 2", email: `race_2_${timestamp}@test.com`, role: "student" });
    const raceHackathon = await Hackathon.create({
      title: `Race Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 2, // Maximum team size is 2 (leader + 1 teammate slot only)
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 3600000),
      registrationDeadline: new Date(now.getTime() + 86400000),
      hackathonStart: new Date(now.getTime() + 90000000),
      hackathonEnd: new Date(now.getTime() + 180000000),
    });
    const raceTeam = await Team.create({
      hackathon: raceHackathon._id,
      teamNumber: 1,
      teamName: "Capacity Limit Team",
      members: [raceLeader._id],
      leader: raceLeader._id,
      inviteCode: "444555",
    });
    // Two students race to join the only remaining slot concurrently
    const raceResults = await Promise.allSettled([
      wizardService.joinByInviteCode(raceHackathon._id, raceStudent1._id, raceTeam.inviteCode),
      wizardService.joinByInviteCode(raceHackathon._id, raceStudent2._id, raceTeam.inviteCode),
    ]);
    const fulfilledCount = raceResults.filter((r) => r.status === "fulfilled").length;
    const rejectedCount = raceResults.filter((r) => r.status === "rejected").length;
    assert(fulfilledCount === 1, "Exactly 1 concurrent join request succeeded");
    assert(rejectedCount === 1, "Exactly 1 concurrent join request was rejected when capacity was reached");
    const raceTeamAfter = await Team.findById(raceTeam._id);
    assert(raceTeamAfter.members.length === 2, "Team member count is strictly 2 and does not exceed maxTeamSize");

    // =================================================================
    // SUITE 4: TEAM LEADER PERMISSIONS & REMOVAL NOTIFICATION (REQ 2 & 5)
    // =================================================================
    console.log("\n--- SUITE 4: Team Leader Permissions & Removal Notifications (Requirement 2 & 5) ---");

    // Non-leader cannot remove members (403)
    const nonLeaderContext = mockReqRes({
      user: nonLeaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString(), memberId: registeredMember2._id.toString() },
    });
    await removeTeamMember(nonLeaderContext.req, nonLeaderContext.res, nonLeaderContext.next);
    assert(nonLeaderContext.getStatus() === 403, "Non-leader teammate receives 403 Forbidden when attempting removal");

    // Non-leader cannot add members (403)
    const nonLeaderAddCtx = mockReqRes({
      user: nonLeaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { email: "some_student@test.com" },
    });
    await addTeamMember(nonLeaderAddCtx.req, nonLeaderAddCtx.res, nonLeaderAddCtx.next);
    assert(nonLeaderAddCtx.getStatus() === 403, "Non-leader teammate receives 403 Forbidden when attempting to add member");

    // Non-leader cannot replace members (403)
    const nonLeaderReplaceCtx = mockReqRes({
      user: nonLeaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { oldMemberId: registeredMember2._id.toString(), newMemberEmail: "some_student@test.com" },
    });
    await replaceTeamMember(nonLeaderReplaceCtx.req, nonLeaderReplaceCtx.res, nonLeaderReplaceCtx.next);
    assert(nonLeaderReplaceCtx.getStatus() === 403, "Non-leader teammate receives 403 Forbidden when attempting to replace member");

    // Non-leader cannot change team leader (403)
    const nonLeaderChangeLeaderCtx = mockReqRes({
      user: nonLeaderStudent,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { newLeaderId: nonLeaderStudent._id.toString() },
    });
    await changeTeamLeader(nonLeaderChangeLeaderCtx.req, nonLeaderChangeLeaderCtx.res, nonLeaderChangeLeaderCtx.next);
    assert(nonLeaderChangeLeaderCtx.getStatus() === 403, "Non-leader teammate receives 403 Forbidden when attempting to change team leader");

    // Leader removes member2
    const leaderRemoveContext = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString(), memberId: registeredMember2._id.toString() },
      body: { reason: "Teammate had a schedule conflict" },
    });
    await removeTeamMember(leaderRemoveContext.req, leaderRemoveContext.res, leaderRemoveContext.next);
    assert(leaderRemoveContext.getStatus() === 200, "Leader successfully removed teammate before finalization");

    // Verify member count decreased
    const teamAfterRemove = await Team.findById(createdTeam._id);
    assert(teamAfterRemove.members.length === 2, "Team member count returned to 2");

    // AuditLog recorded TEAM_MEMBER_REMOVED with all required fields
    const removeAudit = await AuditLog.findOne({
      hackathon: hackathon._id,
      action: "TEAM_MEMBER_REMOVED",
      actor: leader._id,
    });
    assert(removeAudit !== null, "AuditLog recorded TEAM_MEMBER_REMOVED");
    assert(removeAudit?.details?.removedParticipantId?.toString() === registeredMember2._id.toString(), "AuditLog captures removed participant ID");
    assert(removeAudit?.details?.teamId?.toString() === createdTeam._id.toString(), "AuditLog captures team ID");
    assert(Boolean(removeAudit?.details?.notificationStatus), "AuditLog records notificationStatus");

    // Removed teammate registration unlinked without deleting record
    const member2Reg = await Registration.findOne({ student: registeredMember2._id, hackathon: hackathon._id });
    assert(member2Reg && member2Reg.team === null, "Removed member's registration record preserved with team unlinked");

    // Replace teammate (Requirement 2 & 4C)
    // Leader replaces member1 with member2
    const leaderReplaceContext = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { oldMemberId: registeredMember1._id.toString(), newMemberEmail: registeredMember2.email },
    });
    await replaceTeamMember(leaderReplaceContext.req, leaderReplaceContext.res, leaderReplaceContext.next);
    assert(leaderReplaceContext.getStatus() === 200, "Leader can replace a teammate before finalization");

    const teamAfterReplace = await Team.findById(createdTeam._id);
    assert(teamAfterReplace.members.some((m) => m.toString() === registeredMember2._id.toString()), "Replaced member is now in the team");
    assert(!teamAfterReplace.members.some((m) => m.toString() === registeredMember1._id.toString()), "Old member is no longer in the team");

    // =================================================================
    // SUITE 5: EDITABLE HACKATHON REGISTRATION DATES (REQUIREMENT 3)
    // =================================================================
    console.log("\n--- SUITE 5: Editable Registration Dates (Requirement 3) ---");

    const { updateHackathon } = require("../controllers/hackathonController");

    // Reject invalid date ranges (start >= deadline)
    const invalidDateCtx = mockReqRes({
      user: organizer,
      params: { id: hackathon._id.toString() },
      body: {
        registrationStartAt: new Date(now.getTime() + 100000).toISOString(),
        registrationDeadline: new Date(now.getTime() + 50000).toISOString(),
      },
    });
    await updateHackathon(invalidDateCtx.req, invalidDateCtx.res, invalidDateCtx.next);
    assert(invalidDateCtx.getStatus() === 400, "Backend rejects registrationStartAt >= registrationDeadline");

    // Reject registration deadline after hackathon start
    const invalidEventDateCtx = mockReqRes({
      user: organizer,
      params: { id: hackathon._id.toString() },
      body: {
        registrationDeadline: new Date(now.getTime() + 200000000).toISOString(),
        hackathonStart: new Date(now.getTime() + 100000000).toISOString(),
      },
    });
    await updateHackathon(invalidEventDateCtx.req, invalidEventDateCtx.res, invalidEventDateCtx.next);
    assert(invalidEventDateCtx.getStatus() === 400, "Backend rejects registrationDeadline > hackathonStart");

    // Reject hackathonStart >= hackathonEnd
    const invalidHackathonEndCtx = mockReqRes({
      user: organizer,
      params: { id: hackathon._id.toString() },
      body: {
        hackathonStart: new Date(now.getTime() + 120000000).toISOString(),
        hackathonEnd: new Date(now.getTime() + 100000000).toISOString(),
      },
    });
    await updateHackathon(invalidHackathonEndCtx.req, invalidHackathonEndCtx.res, invalidHackathonEndCtx.next);
    assert(invalidHackathonEndCtx.getStatus() === 400, "Backend rejects hackathonStart >= hackathonEnd");

    // Valid date update persists all 4 dates (Requirement 3)
    const newStart = new Date(now.getTime() - 7200000).toISOString();
    const newDeadline = new Date(now.getTime() + 70000000).toISOString();
    const newHackStart = new Date(now.getTime() + 90000000).toISOString();
    const newHackEnd = new Date(now.getTime() + 180000000).toISOString();
    const validDateCtx = mockReqRes({
      user: organizer,
      params: { id: hackathon._id.toString() },
      body: {
        registrationStartAt: newStart,
        registrationDeadline: newDeadline,
        hackathonStart: newHackStart,
        hackathonEnd: newHackEnd,
        reason: "Extended registration window for students",
      },
    });
    await updateHackathon(validDateCtx.req, validDateCtx.res, validDateCtx.next);
    assert(validDateCtx.getStatus() === 200, "Valid registration dates successfully updated");

    const reloadedHackathon = await Hackathon.findById(hackathon._id);
    assert(new Date(reloadedHackathon.registrationStartAt).getTime() === new Date(newStart).getTime(), "Updated registration start persisted");
    assert(new Date(reloadedHackathon.registrationDeadline).getTime() === new Date(newDeadline).getTime(), "Updated registration deadline persisted");
    assert(new Date(reloadedHackathon.hackathonStart).getTime() === new Date(newHackStart).getTime(), "Updated hackathon start persisted");
    assert(new Date(reloadedHackathon.hackathonEnd).getTime() === new Date(newHackEnd).getTime(), "Updated hackathon end persisted");

    // Out-of-window registration enforcement (Requirement 3 Validation)
    // 1. Scheduled hackathon (registration hasn't opened yet)
    const scheduledHackathon = await Hackathon.create({
      title: `Scheduled Event ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() + 86400000), // opens tomorrow
      registrationDeadline: new Date(now.getTime() + 172800000),
      hackathonStart: new Date(now.getTime() + 200000000),
      hackathonEnd: new Date(now.getTime() + 300000000),
      lifecycleStage: "draft",
    });
    let scheduledRegError = null;
    try {
      await wizardService.startOrResume(scheduledHackathon._id, nonLeaderStudent._id);
    } catch (err) {
      scheduledRegError = err;
    }
    assert(scheduledRegError !== null, "Registration rejected before registrationStartAt window opens");
    assert(scheduledRegError?.message?.includes("Registration hasn't opened yet"), "Actionable error returned for scheduled hackathon");

    // 2. Closed hackathon (registration deadline has passed)
    const closedHackathon = await Hackathon.create({
      title: `Closed Event ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 172800000),
      registrationDeadline: new Date(now.getTime() - 86400000), // deadline passed yesterday
      hackathonStart: new Date(now.getTime() + 200000000),
      hackathonEnd: new Date(now.getTime() + 300000000),
      lifecycleStage: "registration_closed",
    });
    let closedRegError = null;
    try {
      await wizardService.startOrResume(closedHackathon._id, nonLeaderStudent._id);
    } catch (err) {
      closedRegError = err;
    }
    assert(closedRegError !== null, "Registration rejected after registrationDeadline has passed");
    assert(closedRegError?.message?.includes("registration deadline for this hackathon has passed"), "Actionable error returned for closed hackathon");

    // =================================================================
    // SUITE 6: AI-ASSISTED TEAM FORMATION (REQUIREMENT 4B)
    // =================================================================
    console.log("\n--- SUITE 6: AI-Assisted Team Formation for Solo Participants (Requirement 4B) ---");

    // Create 2 solo unassigned registered students with complementary skills
    const soloFrontend = await User.create({
      name: `Solo Frontend ${timestamp}`,
      email: `solo_fe_${timestamp}@test.com`,
      role: "student",
      skills: ["React", "TypeScript", "Tailwind CSS"],
      technologyPreferences: ["Next.js", "GraphQL"],
      domainInterests: ["Web Development", "AI Products"],
      experienceLevel: "intermediate",
    });
    await Registration.create({
      student: soloFrontend._id,
      hackathon: hackathon._id,
      status: "registered",
      teamFormationMode: "individual",
      skills: ["React", "TypeScript", "Tailwind CSS"],
      technologyPreferences: ["Next.js", "GraphQL"],
      domainInterests: ["Web Development", "AI Products"],
      team: null,
    });

    const soloBackend = await User.create({
      name: `Solo Backend ${timestamp}`,
      email: `solo_be_${timestamp}@test.com`,
      role: "student",
      skills: ["Python", "FastAPI", "MongoDB", "PyTorch"],
      technologyPreferences: ["Docker", "PostgreSQL"],
      domainInterests: ["AI Products", "Cloud"],
      experienceLevel: "advanced",
    });
    await Registration.create({
      student: soloBackend._id,
      hackathon: hackathon._id,
      status: "registered",
      teamFormationMode: "individual",
      skills: ["Python", "FastAPI", "MongoDB", "PyTorch"],
      technologyPreferences: ["Docker", "PostgreSQL"],
      domainInterests: ["AI Products", "Cloud"],
      team: null,
    });

    // Generate proposals
    const proposalResult = await aiMatchingService.generateAiTeamProposals(hackathon._id);
    assert(proposalResult.success, "AI proposals generated successfully");
    assert(proposalResult.proposals.length > 0, "AI proposed at least 1 candidate team");

    const proposedTeam = proposalResult.proposals[0];
    assert(proposedTeam.members.length >= hackathon.minTeamSize, "Proposed team satisfies minimum team size");
    assert(proposedTeam.members.length <= hackathon.maxTeamSize, "Proposed team satisfies maximum team size");
    assert(Boolean(proposedTeam.rationale), "Proposed team includes evidence-based rationale");
    assert(proposedTeam.complementarySkills.length > 0, "Proposed team lists complementary skills");

    // Check DB has NOT been altered by generation alone
    const unassignedCount = await Registration.countDocuments({
      hackathon: hackathon._id,
      status: "registered",
      team: null,
    });
    assert(unassignedCount >= 2, "AI proposal generation did NOT alter database memberships (proposals only)");

    // Apply accepted proposal
    const applyResult = await aiMatchingService.applyAcceptedProposals(
      hackathon._id,
      [{ teamName: "AI FullStack Alpha", memberIds: [soloFrontend._id.toString(), soloBackend._id.toString()] }],
      organizer._id
    );
    assert(applyResult.success, "Accepted proposal successfully applied");
    assert(applyResult.teams.length === 1, "Exactly 1 team created from proposal");

    const createdAiTeam = applyResult.teams[0];
    assert(createdAiTeam.formationMode === "ai", "Created team has formationMode: 'ai'");
    assert(createdAiTeam.status === "forming", "Created team starts in 'forming' status before finalization");
    assert(/^\d{6}$/.test(createdAiTeam.inviteCode), "AI-formed team received 6-digit invite code");

    // Registrations linked
    const feReg = await Registration.findOne({ student: soloFrontend._id, hackathon: hackathon._id });
    const beReg = await Registration.findOne({ student: soloBackend._id, hackathon: hackathon._id });
    assert(feReg?.team?.toString() === createdAiTeam._id.toString(), "Frontend solo student registration linked to AI team");
    assert(beReg?.team?.toString() === createdAiTeam._id.toString(), "Backend solo student registration linked to AI team");

    // =================================================================
    // SUITE 7: TEAM FINALIZATION & LOCK ENFORCEMENT (REQUIREMENT 2 & 4)
    // =================================================================
    console.log("\n--- SUITE 7: Team Finalization & Server-Side Lock (Requirement 2 & 4) ---");

    // Check overview / finalization status endpoint
    const statusCtx = mockReqRes({ user: organizer, params: { hackathonId: hackathon._id.toString() } });
    await getFinalizationStatus(statusCtx.req, statusCtx.res, statusCtx.next);
    assert(statusCtx.getStatus() === 200, "getFinalizationStatus succeeds");
    assert(statusCtx.getData().finalizationState === "in_progress", "Finalization state is 'in_progress' prior to roster finalization");

    // Unauthorized user cannot finalize roster (403 Forbidden)
    const unauthorizedFinalizeCtx = mockReqRes({ user: nonLeaderStudent, params: { hackathonId: hackathon._id.toString() } });
    await finalizeRoster(unauthorizedFinalizeCtx.req, unauthorizedFinalizeCtx.res, unauthorizedFinalizeCtx.next);
    assert(unauthorizedFinalizeCtx.getStatus() === 403, "Unauthorized user cannot finalize team roster (403 Forbidden)");

    // Test invalid team prevents partial finalization (All-or-nothing guarantee)
    const invalidTestHackathon = await Hackathon.create({
      title: `Invalid Size Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 3600000),
      registrationDeadline: new Date(now.getTime() + 86400000),
      hackathonStart: new Date(now.getTime() + 90000000),
      hackathonEnd: new Date(now.getTime() + 180000000),
      lifecycleStage: "registration_open",
    });
    const validTeamA = await Team.create({
      hackathon: invalidTestHackathon._id,
      teamNumber: 1,
      teamName: "Valid Team A",
      members: [leader._id, registeredMember1._id],
      leader: leader._id,
    });
    const undersizedTeamB = await Team.create({
      hackathon: invalidTestHackathon._id,
      teamNumber: 2,
      teamName: "Undersized Team B",
      members: [registeredMember2._id], // only 1 member when min is 2!
      leader: registeredMember2._id,
    });

    const failedFinalizeCtx = mockReqRes({ user: organizer, params: { hackathonId: invalidTestHackathon._id.toString() } });
    await finalizeRoster(failedFinalizeCtx.req, failedFinalizeCtx.res, failedFinalizeCtx.next);
    assert(failedFinalizeCtx.getStatus() === 400, "Finalization rejected when any team violates minTeamSize");
    assert(failedFinalizeCtx.getData().invalidTeams?.length === 1, "Returns structured invalidTeams containing the undersized team");
    assert(failedFinalizeCtx.getData().invalidTeams[0].teamName === "Undersized Team B", "Identifies the exact affected team name");

    // All-or-nothing check: Valid Team A must NOT be partially finalized!
    const validTeamAfter = await Team.findById(validTeamA._id);
    assert(!validTeamAfter.isFinalized, "Valid Team A remains isFinalized: false (all-or-nothing: no partial finalization)");

    // Finalize roster
    const finalizeCtx = mockReqRes({ user: organizer, params: { hackathonId: hackathon._id.toString() } });
    await finalizeRoster(finalizeCtx.req, finalizeCtx.res, finalizeCtx.next);
    if (finalizeCtx.getStatus() !== 200) {
      console.log("finalizeCtx error:", finalizeCtx.getStatus(), finalizeCtx.getData());
    }
    assert(finalizeCtx.getStatus() === 200, "Organizer finalized team roster");

    // Repeated finalization request handled safely (idempotent)
    const repeatedFinalizeCtx = mockReqRes({ user: organizer, params: { hackathonId: hackathon._id.toString() } });
    await finalizeRoster(repeatedFinalizeCtx.req, repeatedFinalizeCtx.res, repeatedFinalizeCtx.next);
    assert(repeatedFinalizeCtx.getStatus() === 200, "Repeated finalization call succeeds with 200");
    assert(repeatedFinalizeCtx.getData().alreadyFinalized === true, "Repeated finalization indicates alreadyFinalized: true");
    assert(repeatedFinalizeCtx.getData().finalizedCount === 0, "Repeated finalization returns finalizedCount: 0");

    // Concurrent finalization requests safety test
    const concurrentHackathon = await Hackathon.create({
      title: `Concurrent Finalize Hackathon ${timestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationStartAt: new Date(now.getTime() - 3600000),
      registrationDeadline: new Date(now.getTime() + 86400000),
      hackathonStart: new Date(now.getTime() + 90000000),
      hackathonEnd: new Date(now.getTime() + 180000000),
      lifecycleStage: "registration_open",
    });
    await Team.create({
      hackathon: concurrentHackathon._id,
      teamNumber: 1,
      teamName: "Conc Team 1",
      members: [leader._id, registeredMember1._id],
      leader: leader._id,
    });
    await Team.create({
      hackathon: concurrentHackathon._id,
      teamNumber: 2,
      teamName: "Conc Team 2",
      members: [registeredMember2._id, nonLeaderStudent._id],
      leader: registeredMember2._id,
    });

    const ctx1 = mockReqRes({ user: organizer, params: { hackathonId: concurrentHackathon._id.toString() } });
    const ctx2 = mockReqRes({ user: organizer, params: { hackathonId: concurrentHackathon._id.toString() } });
    await Promise.all([
      finalizeRoster(ctx1.req, ctx1.res, ctx1.next),
      finalizeRoster(ctx2.req, ctx2.res, ctx2.next),
    ]);
    assert(ctx1.getStatus() === 200 && ctx2.getStatus() === 200, "Concurrent finalization requests both complete with 200 without race corruption");
    const concHackReload = await Hackathon.findById(concurrentHackathon._id);
    assert(concHackReload.teamsFormed === true && concHackReload.lifecycleStage === "team_finalization", "Lifecycle stage correctly persisted as team_finalization");

    // Verify all teams locked
    const finalizedTeams = await Team.find({ hackathon: hackathon._id });
    assert(finalizedTeams.every((t) => t.isFinalized && t.status === "active"), "All teams have isFinalized: true and status: 'active'");

    // Verify student cannot add member after finalization (400)
    const postFinalAddCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { email: nonLeaderStudent.email },
    });
    await addTeamMember(postFinalAddCtx.req, postFinalAddCtx.res, postFinalAddCtx.next);
    assert(postFinalAddCtx.getStatus() === 400, "Adding member after finalization strictly rejected with 400");
    assert(postFinalAddCtx.getData().message.includes("locked"), "Error message explains membership is locked");

    // Verify student cannot remove member after finalization (400)
    const postFinalRemoveCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString(), memberId: registeredMember2._id.toString() },
    });
    await removeTeamMember(postFinalRemoveCtx.req, postFinalRemoveCtx.res, postFinalRemoveCtx.next);
    assert(postFinalRemoveCtx.getStatus() === 400, "Removing member after finalization strictly rejected with 400");

    // Verify student cannot replace member after finalization (400)
    const postFinalReplaceCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { oldMemberId: registeredMember2._id.toString(), newMemberEmail: nonLeaderStudent.email },
    });
    await replaceTeamMember(postFinalReplaceCtx.req, postFinalReplaceCtx.res, postFinalReplaceCtx.next);
    assert(postFinalReplaceCtx.getStatus() === 400, "Ordinary student replacing member after finalization strictly rejected with 400");

    // Verify student cannot change team leader after finalization (400)
    const postFinalLeaderCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { newLeaderId: registeredMember2._id.toString() },
    });
    await changeTeamLeader(postFinalLeaderCtx.req, postFinalLeaderCtx.res, postFinalLeaderCtx.next);
    assert(postFinalLeaderCtx.getStatus() === 400, "Changing team leader after finalization strictly rejected with 400");

    // Verify student cannot join finalized team via 6-digit invite code (400)
    let postFinalJoinError = null;
    try {
      await wizardService.joinByInviteCode(hackathon._id, nonLeaderStudent._id, createdTeam.inviteCode);
    } catch (err) {
      postFinalJoinError = err;
    }
    assert(postFinalJoinError !== null, "Joining a finalized team via wizard joinByInviteCode strictly rejected");
    assert(postFinalJoinError?.message?.includes("locked"), "Join error explains team membership is locked");

    // Verify joinTeamByCode controller directly rejects finalized team join (400)
    const postFinalJoinCtx = mockReqRes({
      user: nonLeaderStudent,
      params: { hackathonId: hackathon._id.toString() },
      body: { inviteCode: createdTeam.inviteCode },
    });
    await joinTeamByCode(postFinalJoinCtx.req, postFinalJoinCtx.res, postFinalJoinCtx.next);
    assert(postFinalJoinCtx.getStatus() === 400, "joinTeamByCode controller strictly rejects joining finalized team with 400");

    // Verify leader cannot regenerate invite code for finalized team (400)
    const postFinalRegenCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
    });
    await regenerateInviteCode(postFinalRegenCtx.req, postFinalRegenCtx.res, postFinalRegenCtx.next);
    assert(postFinalRegenCtx.getStatus() === 400, "Regenerating invite code after finalization strictly rejected with 400");

    // Verify leader cannot revoke invite code for finalized team (400)
    const postFinalRevokeCtx = mockReqRes({
      user: leader,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
    });
    await revokeInviteCode(postFinalRevokeCtx.req, postFinalRevokeCtx.res, postFinalRevokeCtx.next);
    assert(postFinalRevokeCtx.getStatus() === 400, "Revoking invite code after finalization strictly rejected with 400");

    // Verify organizer override fails if reason is missing (400)
    const organizerNoReasonCtx = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: {
        oldMemberId: registeredMember2._id.toString(),
        newMemberEmail: registeredMember1.email,
        reason: "", // missing reason
      },
    });
    await replaceTeamMember(organizerNoReasonCtx.req, organizerNoReasonCtx.res, organizerNoReasonCtx.next);
    assert(organizerNoReasonCtx.getStatus() === 400, "Organizer override rejected if explicit reason is missing");

    // Verify organizer CAN perform post-finalization override if reason provided (Requirement 4C)
    const organizerOverrideCtx = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: {
        oldMemberId: registeredMember2._id.toString(),
        newMemberEmail: registeredMember1.email,
        reason: "Emergency medical substitution approved by organizer",
      },
    });
    await replaceTeamMember(organizerOverrideCtx.req, organizerOverrideCtx.res, organizerOverrideCtx.next);
    assert(organizerOverrideCtx.getStatus() === 200, "Authorized organizer override replacement after finalization succeeds");

    const overrideAudit = await AuditLog.findOne({
      hackathon: hackathon._id,
      action: "ORGANIZER_OVERRIDE",
    });
    assert(overrideAudit !== null, "AuditLog recorded ORGANIZER_OVERRIDE for post-finalization change");

    // -----------------------------------------------------------------
    // SUITE 8: Participant Reassignment, Empty Team Management & Preview Finalization
    // -----------------------------------------------------------------
    console.log("\n--- SUITE 8: Participant Reassignment, Empty Team Management & Preview Finalization ---");

    const reassignTs = Date.now();
    const reassignOrg = await User.create({
      name: `Reassign Organizer ${reassignTs}`,
      email: `reassign_org_${reassignTs}@test.com`,
      role: "organizer",
    });

    const reassignHackathon = await Hackathon.create({
      title: `Reassignment Test Hackathon ${reassignTs}`,
      description: "Reassignment and empty team test hackathon",
      organizer: reassignOrg._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 50,
      lifecycleStage: "registration_open",
      teamsFormed: false,
      registrationStartAt: new Date(Date.now() - 3600000),
      registrationDeadline: new Date(Date.now() + 86400000),
      hackathonStart: new Date(Date.now() + 172800000),
      hackathonEnd: new Date(Date.now() + 259200000),
    });

    const studentM1 = await User.create({ name: "Alice", email: `alice_${reassignTs}@test.com`, role: "student" });
    const studentM2 = await User.create({ name: "Bob", email: `bob_${reassignTs}@test.com`, role: "student" });
    const studentM3 = await User.create({ name: "Charlie", email: `charlie_${reassignTs}@test.com`, role: "student" });
    const studentKarthik = await User.create({ name: "Karthik", email: `karthik_${reassignTs}@test.com`, role: "student" });

    // Team A ("Byte Builders") starts with 3 members
    const teamA = await Team.create({
      hackathon: reassignHackathon._id,
      teamNumber: 1,
      teamName: "Byte Builders",
      formationMode: "manual",
      isFinalized: false,
      status: "forming",
      inviteCode: "111111",
      leader: studentM1._id,
      members: [studentM1._id, studentM2._id, studentM3._id],
    });

    // Team B ("codo") starts with 1 member (Karthik) -> undersized
    const teamB = await Team.create({
      hackathon: reassignHackathon._id,
      teamNumber: 2,
      teamName: "codo",
      formationMode: "manual",
      isFinalized: false,
      status: "forming",
      inviteCode: "222222",
      leader: studentKarthik._id,
      members: [studentKarthik._id],
    });

    // Create registration documents
    await Registration.create({
      hackathon: reassignHackathon._id,
      student: studentM1._id,
      team: teamA._id,
      status: "registered",
    });
    await Registration.create({
      hackathon: reassignHackathon._id,
      student: studentM2._id,
      team: teamA._id,
      status: "registered",
    });
    await Registration.create({
      hackathon: reassignHackathon._id,
      student: studentM3._id,
      team: teamA._id,
      status: "registered",
    });
    const karthikReg = await Registration.create({
      hackathon: reassignHackathon._id,
      student: studentKarthik._id,
      team: teamB._id,
      status: "registered",
    });

    // 1. Initial finalization rejection because codo has 1 member (< minTeamSize 2)
    const initialFinalizeCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
    });
    await finalizeRoster(initialFinalizeCtx.req, initialFinalizeCtx.res, initialFinalizeCtx.next);
    assert(initialFinalizeCtx.getStatus() === 400, "Initial finalizeRoster rejected with 400 due to undersized codo team");
    const initialInv = initialFinalizeCtx.getData()?.invalidTeams || [];
    assert(initialInv.some((t) => t.teamName === "codo"), "invalidTeams list explicitly identifies undersized codo team");

    // 2. Student cannot reassign members (403 Forbidden)
    const studentReassignCtx = mockReqRes({
      user: studentKarthik,
      params: { hackathonId: reassignHackathon._id.toString() },
      body: {
        sourceTeamId: teamB._id.toString(),
        destinationTeamId: teamA._id.toString(),
        participantId: studentKarthik._id.toString(),
      },
    });
    await reassignTeamMember(studentReassignCtx.req, studentReassignCtx.res, studentReassignCtx.next);
    assert(studentReassignCtx.getStatus() === 403, "Non-organizer student attempting reassignment rejected with 403 Forbidden");

    // 3. Reassignment with participant not in source team rejected (400)
    const invalidParticipantCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
      body: {
        sourceTeamId: teamB._id.toString(),
        destinationTeamId: teamA._id.toString(),
        participantId: studentM1._id.toString(), // Alice is in team A, not team B
      },
    });
    await reassignTeamMember(invalidParticipantCtx.req, invalidParticipantCtx.res, invalidParticipantCtx.next);
    assert(invalidParticipantCtx.getStatus() === 400, "Reassignment rejected with 400 when participant is not in source team");

    // 4. Organizer reassigns Karthik from codo (Team B) to Byte Builders (Team A)
    const successfulReassignCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
      body: {
        sourceTeamId: teamB._id.toString(),
        destinationTeamId: teamA._id.toString(),
        participantId: studentKarthik._id.toString(),
        reason: "Organizer moving participant from undersized team to Byte Builders",
      },
    });
    await reassignTeamMember(successfulReassignCtx.req, successfulReassignCtx.res, successfulReassignCtx.next);
    assert(successfulReassignCtx.getStatus() === 200, "Organizer reassigning participant succeeds with 200");

    // Verify database state after reassignment
    const updatedTeamA = await Team.findById(teamA._id);
    const updatedTeamB = await Team.findById(teamB._id);
    const updatedKarthikReg = await Registration.findById(karthikReg._id);

    assert(updatedTeamA.members.length === 4, "Byte Builders now has 4 members after reassignment");
    assert(
      updatedTeamA.members.some((m) => m.toString() === studentKarthik._id.toString()),
      "Karthik is now present in Byte Builders members array"
    );
    assert(updatedTeamB.members.length === 0, "codo now has 0 members after Karthik moved");
    assert(updatedTeamB !== null, "codo team document was NOT silently deleted; remains in database with 0 members");
    assert(updatedTeamB.leader === null, "codo leader set to null when 0 members remain");
    assert(
      updatedKarthikReg.team.toString() === teamA._id.toString(),
      "Karthik's Registration record updated with Byte Builders team ID"
    );

    // Verify AuditLog recorded
    const reassignAudit = await AuditLog.findOne({
      hackathon: reassignHackathon._id,
      action: "TEAM_MEMBER_REASSIGNED",
    });
    assert(reassignAudit !== null, "AuditLog recorded TEAM_MEMBER_REASSIGNED event");
    assert(
      reassignAudit.details?.sourceTeamName === "codo" &&
        reassignAudit.details?.destinationTeamName === "Byte Builders",
      "AuditLog captures source and destination team names accurately"
    );

    // 5. Attempting to reassign another member to Byte Builders when it is now at capacity (4/4) rejected (400)
    const extraStudent = await User.create({ name: "David", email: `david_${reassignTs}@test.com`, role: "student" });
    const teamC = await Team.create({
      hackathon: reassignHackathon._id,
      teamNumber: 3,
      teamName: "Third Team",
      formationMode: "manual",
      isFinalized: false,
      status: "forming",
      inviteCode: "333333",
      leader: extraStudent._id,
      members: [extraStudent._id],
    });

    const fullDestCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
      body: {
        sourceTeamId: teamC._id.toString(),
        destinationTeamId: teamA._id.toString(),
        participantId: extraStudent._id.toString(),
      },
    });
    await reassignTeamMember(fullDestCtx.req, fullDestCtx.res, fullDestCtx.next);
    assert(fullDestCtx.getStatus() === 400, "Reassignment rejected with 400 when destination team is already full (4/4)");
    assert(fullDestCtx.getData()?.message?.includes("maximum allowed size"), "Error message explains destination team reached max size");

    // 6. Delete empty team validation
    // Attempting to delete Team A (has 4 members) rejected with 400
    const deleteNonEmptyCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString(), teamId: teamA._id.toString() },
    });
    await deleteEmptyTeam(deleteNonEmptyCtx.req, deleteNonEmptyCtx.res, deleteNonEmptyCtx.next);
    assert(deleteNonEmptyCtx.getStatus() === 400, "Attempting to delete non-empty team rejected with 400");

    // Student attempting to delete empty team rejected with 403
    const studentDeleteCtx = mockReqRes({
      user: studentKarthik,
      params: { hackathonId: reassignHackathon._id.toString(), teamId: teamB._id.toString() },
    });
    await deleteEmptyTeam(studentDeleteCtx.req, studentDeleteCtx.res, studentDeleteCtx.next);
    assert(studentDeleteCtx.getStatus() === 403, "Non-organizer student attempting to delete empty team rejected with 403 Forbidden");

    // Organizer deleting empty team codo succeeds (200)
    const deleteEmptyCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString(), teamId: teamB._id.toString() },
    });
    await deleteEmptyTeam(deleteEmptyCtx.req, deleteEmptyCtx.res, deleteEmptyCtx.next);
    assert(deleteEmptyCtx.getStatus() === 200, "Organizer deleting empty team succeeds with 200");

    const deletedTeamCheck = await Team.findById(teamB._id);
    assert(deletedTeamCheck === null, "codo team document successfully removed from database");

    const deleteAudit = await AuditLog.findOne({
      hackathon: reassignHackathon._id,
      action: "TEAM_DELETED",
    });
    assert(deleteAudit !== null, "AuditLog recorded TEAM_DELETED event");

    // Clean up teamC for finalization test
    await Team.deleteOne({ _id: teamC._id });

    // 7. Now finalize the roster (Byte Builders is valid with 4 members)
    const validFinalizeCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
    });
    await finalizeRoster(validFinalizeCtx.req, validFinalizeCtx.res, validFinalizeCtx.next);
    assert(validFinalizeCtx.getStatus() === 200, "Roster finalization succeeds with 200 when all remaining teams are valid");

    const finalizedTeamA = await Team.findById(teamA._id);
    assert(finalizedTeamA.isFinalized === true, "Byte Builders is now finalized and locked");

    // 8. Reassignment after finalization lock rejected (400)
    const postFinalReassignCtx = mockReqRes({
      user: reassignOrg,
      params: { hackathonId: reassignHackathon._id.toString() },
      body: {
        sourceTeamId: teamA._id.toString(),
        destinationTeamId: teamA._id.toString(),
        participantId: studentKarthik._id.toString(),
      },
    });
    await reassignTeamMember(postFinalReassignCtx.req, postFinalReassignCtx.res, postFinalReassignCtx.next);
    assert(postFinalReassignCtx.getStatus() === 400, "Reassignment after finalization strictly rejected with 400");

  } catch (error) {
    console.error("Test Suite Error:", error);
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
