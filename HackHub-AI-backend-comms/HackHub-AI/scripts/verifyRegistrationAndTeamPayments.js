// =============================================
// HackHub AI — Registration Improvements & Team Payment Verification
// =============================================
// Tests:
//   1. Registration Wizard Step Sequence & Navigation (Step 1 -> 2 -> 3 -> 4 -> 5).
//   2. Skills & Preferences snapshot persistence without modifying student User profile.
//   3. Step navigation backwards/forwards via setWizardStep.
//   4. Team Membership Management before finalization (Add, Replace, Remove).
//   5. Membership audit log in team.membershipHistory.
//   6. Non-leader cannot manage team membership (403).
//   7. Team membership locking after finalization (400 for Add, Replace, Remove).
//   8. One Payment Per Team — Leader pays fee, teammate inherits paid status without paying again.
//   9. Free hackathon skips payment entirely.
// =============================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");

const wizardService = require("../services/registrationWizardService");
const {
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
  finalizeTeam,
} = require("../controllers/teamController");

// Mock Express req/res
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

async function runVerification() {
  console.log("\n=======================================================");
  console.log("   HACKHUB AI — REGISTRATION & TEAM PAYMENT VERIFICATION ");
  console.log("=======================================================\n");

  const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017/hackhub";
  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyRegistrationAndTeamPayments.js" });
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

  const timestamp = Date.now();

  try {
    // -------------------------------------------------------------
    // Setup Test Fixtures: Organizer, Students, Hackathons
    // -------------------------------------------------------------
    const organizer = await User.create({
      name: `Org ${timestamp}`,
      email: `org_${timestamp}@test.com`,
      role: "organizer",
    });

    const studentLeader = await User.create({
      name: `Leader Student ${timestamp}`,
      email: `leader_${timestamp}@test.com`,
      role: "student",
      skills: ["Python", "Flask"],
      interests: ["AI", "Backend"],
      preferredDomain: "AI / Machine Learning",
      experienceLevel: "beginner",
    });

    const studentMember1 = await User.create({
      name: `Member 1 ${timestamp}`,
      email: `member1_${timestamp}@test.com`,
      role: "student",
      skills: ["React", "CSS"],
      interests: ["Frontend"],
      preferredDomain: "Web Development",
      experienceLevel: "intermediate",
    });

    const studentMember2 = await User.create({
      name: `Member 2 ${timestamp}`,
      email: `member2_${timestamp}@test.com`,
      role: "student",
      skills: ["Go", "Docker"],
      interests: ["DevOps"],
      preferredDomain: "Cloud Computing",
      experienceLevel: "advanced",
    });

    // Hackathon with Fee
    const hackathonWithFee = await Hackathon.create({
      title: `Fee Hackathon ${timestamp}`,
      organizer: organizer._id,
      registrationStartAt: new Date(Date.now() - 3600000),
      registrationDeadline: new Date(Date.now() + 86400000 * 5),
      hackathonStart: new Date(Date.now() + 86400000 * 6),
      hackathonEnd: new Date(Date.now() + 86400000 * 8),
      submissionDeadline: new Date(Date.now() + 86400000 * 7),
      registrationFee: 250,
      maxRegistrations: 100,
      minTeamSize: 2,
      maxTeamSize: 4,
      teamFormationModes: ["existing_team", "individual_ai"],
      registrationStatus: "open",
      status: "ongoing",
      paymentConfig: {
        upiId: "test@upi",
        instructions: "Scan & pay",
      },
    });

    // Free Hackathon
    const freeHackathon = await Hackathon.create({
      title: `Free Hackathon ${timestamp}`,
      organizer: organizer._id,
      registrationStartAt: new Date(Date.now() - 3600000),
      registrationDeadline: new Date(Date.now() + 86400000 * 5),
      hackathonStart: new Date(Date.now() + 86400000 * 6),
      hackathonEnd: new Date(Date.now() + 86400000 * 8),
      submissionDeadline: new Date(Date.now() + 86400000 * 7),
      registrationFee: 0,
      maxRegistrations: 100,
      minTeamSize: 1,
      maxTeamSize: 4,
      teamFormationModes: ["existing_team", "individual_ai"],
      registrationStatus: "open",
      status: "ongoing",
    });

    console.log("--- TEST SUITE 1: Registration Wizard Step Flow & Snapshot Independence ---");

    // 1. Start Wizard
    const startResult = await wizardService.startOrResume(hackathonWithFee._id, studentLeader._id);
    assert(startResult.registration && startResult.registration.currentStep === "team_choice", "Step 1 begins at team_choice");

    // 2. Team Choice
    const choiceResult = await wizardService.setTeamChoice(hackathonWithFee._id, studentLeader._id, "existing_team");
    assert(choiceResult.currentStep === "team_details", "setTeamChoice('existing_team') transitions to team_details");

    // 3. Team Details
    const teamDetailsResult = await wizardService.setTeamDetails(hackathonWithFee._id, studentLeader._id, {
      teamName: "Alpha Innovators",
      description: "Building the next big thing",
    });
    assert(teamDetailsResult.registration.currentStep === "skills", "setTeamDetails transitions to Step 2: skills");
    assert(teamDetailsResult.team && teamDetailsResult.team.teamName === "Alpha Innovators", "Team document created with leader");

    const createdTeamId = teamDetailsResult.team._id;

    // 4. Skills & Preferences (Requirement B)
    const newSkills = ["React", "TypeScript", "Tailwind", "Solidity"];
    const newInterests = ["Web3", "Decentralized Finance"];
    const newDomain = "Blockchain and Web3";
    const newExpLevel = "advanced";

    const skillsResult = await wizardService.setSkills(hackathonWithFee._id, studentLeader._id, {
      skills: newSkills,
      technologyPreferences: newSkills,
      domainInterests: newInterests,
      preferredDomain: newDomain,
      experienceLevel: newExpLevel,
    });

    assert(skillsResult.currentStep === "members", "setSkills in existing_team mode transitions to Step 3: members");
    assert(skillsResult.skills.includes("Solidity") && skillsResult.preferredDomain === newDomain, "Registration snapshot received updated skills & domain");

    // Verify User profile was NOT overwritten (Requirement B requirement)
    const freshLeaderProfile = await User.findById(studentLeader._id);
    assert(
      freshLeaderProfile.skills.length === 2 && freshLeaderProfile.skills.includes("Python") && freshLeaderProfile.preferredDomain === "AI / Machine Learning",
      "Student permanent User profile was NOT overwritten by registration wizard snapshot"
    );

    // 5. Navigation helper (setWizardStep)
    const backToSkills = await wizardService.setWizardStep(hackathonWithFee._id, studentLeader._id, "skills");
    assert(backToSkills.currentStep === "skills", "setWizardStep enables backward navigation to skills");

    const backToMembers = await wizardService.setWizardStep(hackathonWithFee._id, studentLeader._id, "members");
    assert(backToMembers.currentStep === "members", "setWizardStep resumes to members");

    console.log("\n--- TEST SUITE 2: Team Membership Locking & Replacement ---");

    // 6. Leader adds studentMember1
    {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: studentLeader,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { email: studentMember1.email },
      });
      await addTeamMember(req, res, next);
      assert(getStatus() === 200 && getData().success, "Team Leader can add new member before finalization");

      const teamDoc = await Team.findById(createdTeamId);
      assert(teamDoc.members.length === 2, "Team member count incremented to 2");
      assert(
        teamDoc.membershipHistory.some((h) => h.action === "add" && h.affectedMember.toString() === studentMember1._id.toString()),
        "Audit log recorded member addition in team.membershipHistory"
      );
    }

    // 7. Non-leader (studentMember1) attempts to add member -> Rejected 403
    {
      const { req, res, next, getStatus } = mockReqRes({
        user: studentMember1,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { email: studentMember2.email },
      });
      await addTeamMember(req, res, next);
      assert(getStatus() === 403, "Non-leader teammate cannot add members (403 Forbidden)");
    }

    // 8. Leader replaces studentMember1 with studentMember2
    {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: studentLeader,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { oldMemberId: studentMember1._id.toString(), newMemberEmail: studentMember2.email },
      });
      await replaceTeamMember(req, res, next);
      assert(getStatus() === 200 && getData().success, "Team Leader can replace teammate before finalization");

      const teamDoc = await Team.findById(createdTeamId);
      assert(teamDoc.members.some((m) => m.toString() === studentMember2._id.toString()), "Replaced member studentMember2 is in team");
      assert(!teamDoc.members.some((m) => m.toString() === studentMember1._id.toString()), "Old member studentMember1 was replaced");
      assert(
        teamDoc.membershipHistory.some(
          (h) =>
            h.action === "replace" &&
            h.affectedMember.toString() === studentMember2._id.toString() &&
            h.previousMember.toString() === studentMember1._id.toString()
        ),
        "Audit log recorded replace action with old and new member IDs"
      );
    }

    // 9. Leader removes studentMember2
    {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: studentLeader,
        params: {
          hackathonId: hackathonWithFee._id.toString(),
          teamId: createdTeamId.toString(),
          memberId: studentMember2._id.toString(),
        },
      });
      await removeTeamMember(req, res, next);
      assert(getStatus() === 200 && getData().success, "Team Leader can remove member before finalization");

      const teamDoc = await Team.findById(createdTeamId);
      assert(teamDoc.members.length === 1, "Team member count returned to 1");
      assert(
        teamDoc.membershipHistory.some((h) => h.action === "remove" && h.affectedMember.toString() === studentMember2._id.toString()),
        "Audit log recorded member removal"
      );
    }

    // Re-add studentMember1 to complete team formation
    {
      const { req, res, next, getStatus } = mockReqRes({
        user: studentLeader,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { email: studentMember1.email },
      });
      await addTeamMember(req, res, next);
      assert(getStatus() === 200, "Leader re-added studentMember1");
    }

    // 10. Organizer finalizes team
    {
      const { req, res, next, getStatus, getData } = mockReqRes({
        user: organizer,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
      });
      await finalizeTeam(req, res, next);
      assert(getStatus() === 200 && getData().success, "Organizer successfully finalized team");

      const teamDoc = await Team.findById(createdTeamId);
      assert(teamDoc.isFinalized === true && teamDoc.status === "active", "team.isFinalized is true and status is 'active'");
    }

    // 11. Post-finalization mutations MUST be rejected with 400
    {
      // Add member attempt
      const { req, res, next, getStatus } = mockReqRes({
        user: studentLeader,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { email: studentMember2.email },
      });
      await addTeamMember(req, res, next);
      assert(getStatus() === 400, "Adding member to finalized team rejected with 400 (Membership locked)");
    }
    {
      // Replace member attempt
      const { req, res, next, getStatus } = mockReqRes({
        user: studentLeader,
        params: { hackathonId: hackathonWithFee._id.toString(), teamId: createdTeamId.toString() },
        body: { oldMemberId: studentMember1._id.toString(), newMemberEmail: studentMember2.email },
      });
      await replaceTeamMember(req, res, next);
      assert(getStatus() === 400, "Replacing member in finalized team rejected with 400 (Membership locked)");
    }
    {
      // Remove member attempt
      const { req, res, next, getStatus } = mockReqRes({
        user: studentLeader,
        params: {
          hackathonId: hackathonWithFee._id.toString(),
          teamId: createdTeamId.toString(),
          memberId: studentMember1._id.toString(),
        },
      });
      await removeTeamMember(req, res, next);
      assert(getStatus() === 400, "Removing member from finalized team rejected with 400 (Membership locked)");
    }

    console.log("\n--- TEST SUITE 3: One Payment Per Team & Free Hackathons ---");

    // 12. Leader initiates payment
    const paymentInit = await wizardService.initiatePayment(hackathonWithFee._id, studentLeader._id);
    assert(paymentInit.payment && paymentInit.payment.status === "pending", "Team Leader initiated payment record");

    // Submit payment reference
    await wizardService.submitPaymentReference(hackathonWithFee._id, studentLeader._id, `UTR_${timestamp}`);

    // Organizer verifies payment
    const verifiedPayment = await wizardService.verifyPayment(
      hackathonWithFee._id,
      organizer._id,
      paymentInit.payment._id,
      { approve: true }
    );
    assert(verifiedPayment.status === "verified", "Organizer verified team fee payment");

    // Verify team was marked isPaid = true and linked to payment
    const paidTeamDoc = await Team.findById(createdTeamId);
    assert(paidTeamDoc.isPaid === true && paidTeamDoc.payment.toString() === paymentInit.payment._id.toString(), "Team marked isPaid = true and payment linked");

    // Leader finalizes registration
    const finalizedLeaderReg = await wizardService.finalizeRegistration(hackathonWithFee._id, studentLeader._id);
    assert(finalizedLeaderReg.status === "registered", "Team Leader finalized registration");

    // 13. Teammate (studentMember1) registers and inherits team payment
    const member1Start = await wizardService.startOrResume(hackathonWithFee._id, studentMember1._id);
    assert(member1Start.registration, "Teammate resumed wizard");

    // Teammate initiates payment -> Detects team is already paid!
    const member1Payment = await wizardService.initiatePayment(hackathonWithFee._id, studentMember1._id);
    assert(
      member1Payment.teamAlreadyPaid === true && member1Payment.registration.currentStep === "confirmation",
      "Teammate initiates payment -> detected teamAlreadyPaid: true, advanced directly to confirmation step"
    );

    // Teammate finalizes registration without having to pay fee again
    const member1Finalized = await wizardService.finalizeRegistration(hackathonWithFee._id, studentMember1._id);
    assert(member1Finalized.status === "registered", "Teammate completed registration with team's verified payment without separate charge");

    // 14. Free Hackathon skips payment completely
    await wizardService.startOrResume(freeHackathon._id, studentMember2._id);
    await wizardService.setTeamChoice(freeHackathon._id, studentMember2._id, "individual");
    await wizardService.setSkills(freeHackathon._id, studentMember2._id, {
      skills: ["Python"],
      technologyPreferences: ["Flask"],
      domainInterests: ["AI"],
    });

    const freePaymentInit = await wizardService.initiatePayment(freeHackathon._id, studentMember2._id);
    assert(
      freePaymentInit.payment === null && freePaymentInit.registration.currentStep === "confirmation",
      "Free hackathon initiatePayment returns payment: null and transitions directly to confirmation"
    );

    const freeFinalized = await wizardService.finalizeRegistration(freeHackathon._id, studentMember2._id);
    assert(freeFinalized.status === "registered", "Free hackathon student finalized registration without fee");

    // Cleanup test artifacts
    await Hackathon.deleteMany({ _id: { $in: [hackathonWithFee._id, freeHackathon._id] } });
    await Team.deleteMany({ _id: createdTeamId });
    await User.deleteMany({ _id: { $in: [organizer._id, studentLeader._id, studentMember1._id, studentMember2._id] } });
    await Registration.deleteMany({ hackathon: { $in: [hackathonWithFee._id, freeHackathon._id] } });
    await Payment.deleteMany({ hackathon: { $in: [hackathonWithFee._id, freeHackathon._id] } });
  } catch (err) {
    console.error("Test execution threw error:", err);
    failed++;
  } finally {
    await mongoose.disconnect();
    console.log("\n=======================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=======================================================\n");

    if (failed > 0) process.exit(1);
    process.exit(0);
  }
}

runVerification();
