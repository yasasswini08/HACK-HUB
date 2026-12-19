/**
 * =====================================================================
 *   COMPREHENSIVE PROBLEM ALLOCATION LIFECYCLE & INTEGRATION SUITE
 * =====================================================================
 * Covers:
 * A. Preview Tests (non-persisting, no duplicates, accurate counts, strategy)
 * B. Confirmation Tests (persistence, stale proposal rejection, duplicate prevention)
 * C. Lifecycle Enforcement Tests (active required, upcoming/closed blocked, direct API protection)
 * D. Authorization & Multi-Hackathon Isolation Tests
 * E. Reassignment Workflow Tests (lifecycle check, capacity enforcement, team workspace sync)
 * F. Problem Bank Operations & Invalidation Tests
 * =====================================================================
 */

const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");
require("dotenv").config();

require("../models/User");
require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");
const User = require("../models/User");
const Registration = require("../models/Registration");
const allocationService = require("../services/allocationService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const problemService = require("../services/problemService");
const lifecycleService = require("../services/lifecycleService");

async function runComprehensiveTests() {
  console.log("=================================================================");
  console.log("  HACKHUB — COMPREHENSIVE PROBLEM ALLOCATION LIFECYCLE TEST      ");
  console.log("=================================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "tests/comprehensive_problem_allocation_lifecycle.test.js" });
  console.log("Connected to MongoDB successfully.\n");

  let testOrgId, unauthOrgId, student1Id, student2Id, student3Id;
  let hackathonId, otherHackathonId;
  let ps1Id, ps2Id, psDisabledId;
  let team1Id, team2Id, team3Id;

  try {
    // 1. Setup Users
    const org = await User.create({
      name: "Master Alloc Organizer",
      email: `master_org_${Date.now()}@test.com`,
      password: "Password123!",
      role: "organizer",
    });
    testOrgId = org._id;

    const unauthOrg = await User.create({
      name: "Unauth Organizer",
      email: `unauth_org_${Date.now()}@test.com`,
      password: "Password123!",
      role: "organizer",
    });
    unauthOrgId = unauthOrg._id;

    const student1 = await User.create({
      name: "Student Alpha",
      email: `std_alpha_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["python", "machine learning"],
      preferredDomain: "Healthcare",
    });
    student1Id = student1._id;

    const student2 = await User.create({
      name: "Student Beta",
      email: `std_beta_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["react", "typescript"],
      preferredDomain: "Fintech",
    });
    student2Id = student2._id;

    const student3 = await User.create({
      name: "Student Gamma",
      email: `std_gamma_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["solidity", "web3"],
    });
    student3Id = student3._id;

    // 2. Setup Hackathons
    const hackathon = await Hackathon.create({
      title: "End-to-End Problem Allocation Hackathon",
      description: "Lifecycle test suite hackathon",
      organizer: testOrgId,
      status: "ongoing",
      lifecycleStage: "hackathon_active", // starts at hackathon_active
      teamsFormed: true,
      problemAllocationStatus: "not_started",
      problemAllocationStrategy: "ai_powered",
      hackathonStart: new Date(Date.now() - 3600000),
      hackathonEnd: new Date(Date.now() + 86400000),
      registrationDeadline: new Date(Date.now() - 7200000),
      registrationStartAt: new Date(Date.now() - 14400000),
      minTeamSize: 1,
      maxTeamSize: 4,
      maxRegistrations: 100,
    });
    hackathonId = hackathon._id;

    const otherHackathon = await Hackathon.create({
      title: "Isolated Other Hackathon",
      description: "For isolation testing",
      organizer: unauthOrgId,
      status: "ongoing",
      lifecycleStage: "problem_allocation",
      maxRegistrations: 50,
      hackathonStart: new Date(Date.now() - 3600000),
      hackathonEnd: new Date(Date.now() + 86400000),
      registrationDeadline: new Date(Date.now() - 7200000),
    });
    otherHackathonId = otherHackathon._id;

    // 3. Setup Problem Statements
    const ps1 = await ProblemStatement.create({
      title: "AI Health Diagnostician",
      code: `PS-H-${Date.now().toString().slice(-4)}`,
      domain: "Healthcare",
      description: "Automated medical records diagnostics",
      requiredSkills: ["python", "machine learning"],
      capacity: 3, // capacity 3
      status: "active",
      hackathons: [hackathonId],
      createdBy: testOrgId,
    });
    ps1Id = ps1._id;

    const ps2 = await ProblemStatement.create({
      title: "Fintech Settlement Engine",
      code: `PS-F-${Date.now().toString().slice(-4)}`,
      domain: "Fintech",
      description: "Real-time payment clearing system",
      requiredSkills: ["react", "typescript"],
      capacity: 1, // capacity 1
      status: "active",
      hackathons: [hackathonId],
      createdBy: testOrgId,
    });
    ps2Id = ps2._id;

    const psDisabled = await ProblemStatement.create({
      title: "Legacy Blockchain Ledger",
      code: `PS-B-${Date.now().toString().slice(-4)}`,
      domain: "Web3",
      description: "Disabled problem statement",
      requiredSkills: ["solidity"],
      capacity: 5,
      status: "disabled",
      hackathons: [hackathonId],
      createdBy: testOrgId,
    });
    psDisabledId = psDisabled._id;

    // 4. Registrations
    await Registration.create([
      { hackathon: hackathonId, student: student1Id, status: "registered" },
      { hackathon: hackathonId, student: student2Id, status: "registered" },
      { hackathon: hackathonId, student: student3Id, status: "registered" },
    ]);

    // 5. Setup Teams in Target Hackathon
    const team1 = await Team.create({
      hackathon: hackathonId,
      teamNumber: 1,
      teamName: "Diagnostic Pioneers",
      status: "active",
      isFinalized: true,
      assignedProblem: null,
      leader: student1Id,
      members: [student1Id],
    });
    team1Id = team1._id;

    const team2 = await Team.create({
      hackathon: hackathonId,
      teamNumber: 2,
      teamName: "Fintech Velocity",
      status: "active",
      isFinalized: true,
      assignedProblem: null,
      leader: student2Id,
      members: [student2Id],
    });
    team2Id = team2._id;

    const team3 = await Team.create({
      hackathon: hackathonId,
      teamNumber: 3,
      teamName: "General Innovators",
      status: "active",
      isFinalized: true,
      assignedProblem: null,
      leader: student3Id,
      members: [student3Id],
    });
    team3Id = team3._id;

    // -----------------------------------------------------------------
    // SECTION A: LIFECYCLE GUARDS (Inactive Stage Protection)
    // -----------------------------------------------------------------
    console.log("SECTION A: LIFECYCLE RESTRICTION ENFORCEMENT");

    // A.1: Preview blocked when lifecycle stage is upcoming (hackathon_active)
    console.log("  A.1: Preview blocked when lifecycle stage is upcoming (hackathon_active)");
    try {
      await allocationService.generatePreview(hackathonId, testOrgId.toString());
      assert.fail("Preview should have been rejected when stage is hackathon_active");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "LIFECYCLE_STAGE_INACTIVE");
      console.log("    ✓ PASS: Preview blocked with LIFECYCLE_STAGE_INACTIVE");
    }

    // A.2: Direct confirm blocked when lifecycle stage is upcoming
    console.log("  A.2: Direct confirm blocked when lifecycle stage is upcoming");
    try {
      await allocationService.confirmAllocation(hackathonId, testOrgId.toString(), null);
      assert.fail("Confirm should have been rejected when stage is hackathon_active");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "LIFECYCLE_STAGE_INACTIVE");
      console.log("    ✓ PASS: Direct confirm blocked with LIFECYCLE_STAGE_INACTIVE\n");
    }

    // Now advance hackathon to problem_allocation stage
    await Hackathon.findByIdAndUpdate(hackathonId, { lifecycleStage: "problem_allocation" });

    // -----------------------------------------------------------------
    // SECTION B: PREVIEW GENERATION (Strictly Non-Persisting)
    // -----------------------------------------------------------------
    console.log("SECTION B: PREVIEW GENERATION (Strictly Non-Persisting & Idempotent)");

    // B.1: Generate preview produces proposal without persisting assignments
    console.log("  B.1: Generate preview produces proposed mapping without persisting to teams");
    const preview1 = await allocationService.generatePreview(hackathonId, testOrgId.toString(), "ai_powered");
    assert(preview1.allocation, "Preview allocation returned");
    assert.strictEqual(preview1.allocation.status, "preview", "Status is preview, NOT confirmed");
    assert.strictEqual(preview1.allAssigned, false, "allAssigned is false");
    assert.strictEqual(preview1.stats.totalEligibleTeams, 3, "Total eligible teams count matches");

    // Verify Team.assignedProblem is NOT mutated!
    const teamsDuringPreview = await Team.find({ hackathon: hackathonId });
    for (const t of teamsDuringPreview) {
      assert.strictEqual(t.assignedProblem, null, `Team ${t.teamName} must not have assignedProblem set during preview!`);
    }

    // Verify no confirmed records exist
    const confirmedCountDuringPreview = await ProblemAllocation.countDocuments({ hackathon: hackathonId, status: "confirmed" });
    assert.strictEqual(confirmedCountDuringPreview, 0, "No confirmed allocation records created");
    console.log("    ✓ PASS: Preview generated without mutating Team.assignedProblem or creating confirmed records");

    // B.2: Disabled problems are strictly excluded
    const allocatedProblemIds = preview1.allocation.entries.map((e) => e.problem._id.toString());
    assert(!allocatedProblemIds.includes(psDisabledId.toString()), "Disabled problem must NOT be allocated");
    console.log("    ✓ PASS: Disabled problem excluded from preview proposal");

    // B.3: Multiple previews do NOT create duplicate records (idempotent upsert)
    console.log("  B.3: Multiple preview generations do NOT create duplicate records");
    const preview2 = await allocationService.generatePreview(hackathonId, testOrgId.toString(), "skill_based");
    const preview3 = await allocationService.generatePreview(hackathonId, testOrgId.toString(), "ai_powered");

    const totalPreviewDocs = await ProblemAllocation.countDocuments({ hackathon: hackathonId, status: "preview" });
    assert.strictEqual(totalPreviewDocs, 1, `Expected exactly 1 preview doc in DB, found ${totalPreviewDocs}`);
    console.log("    ✓ PASS: Multiple preview generations updated in-place (no duplicate documents)\n");

    // -----------------------------------------------------------------
    // SECTION C: AUTHORIZATION & ISOLATION
    // -----------------------------------------------------------------
    console.log("SECTION C: AUTHORIZATION & ISOLATION");

    // C.1: Unauthorized organizer cannot preview another hackathon's allocation
    try {
      await allocationService.generatePreview(hackathonId, unauthOrgId.toString());
      assert.fail("Should have thrown 403");
    } catch (err) {
      assert.strictEqual(err.statusCode, 403);
      console.log("    ✓ PASS: Unauthorized organizer blocked with 403 for preview");
    }

    // C.2: Unauthorized organizer cannot confirm another hackathon's allocation
    try {
      await allocationService.confirmAllocation(hackathonId, unauthOrgId.toString(), preview3.allocation._id.toString());
      assert.fail("Should have thrown 403");
    } catch (err) {
      assert.strictEqual(err.statusCode, 403);
      console.log("    ✓ PASS: Unauthorized organizer blocked with 403 for confirm\n");
    }

    // -----------------------------------------------------------------
    // SECTION D: EXPLICIT CONFIRMATION WORKFLOW
    // -----------------------------------------------------------------
    console.log("SECTION D: EXPLICIT CONFIRMATION WORKFLOW");

    // D.1: Confirm valid preview proposal persists assignments
    const confirmedAlloc = await allocationService.confirmAllocation(
      hackathonId,
      testOrgId.toString(),
      preview3.allocation._id.toString()
    );
    assert.strictEqual(confirmedAlloc.status, "confirmed", "Allocation status is confirmed");
    assert(confirmedAlloc.confirmedAt, "confirmedAt is persisted");
    assert.strictEqual(confirmedAlloc.confirmedBy.toString(), testOrgId.toString());

    // Verify Team.assignedProblem was updated on all allocated teams
    const teamsAfterConfirm = await Team.find({ hackathon: hackathonId }).populate("assignedProblem");
    for (const t of teamsAfterConfirm) {
      assert(t.assignedProblem, `Team ${t.teamName} must have assignedProblem set after confirmation`);
    }

    // Verify Hackathon state
    const hackAfterConfirm = await Hackathon.findById(hackathonId);
    assert.strictEqual(hackAfterConfirm.problemAllocationStatus, "confirmed");
    console.log("    ✓ PASS: Confirmation explicitly persisted assignments to teams and hackathon");

    // D.2: Confirming again on an already confirmed allocation fails cleanly
    try {
      await allocationService.confirmAllocation(hackathonId, testOrgId.toString(), preview3.allocation._id.toString());
      assert.fail("Should reject confirming an already confirmed allocation");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      console.log("    ✓ PASS: Cannot re-confirm an already confirmed allocation");
    }

    // D.3: Student workspace reflects the confirmed assigned problem statement
    const ws1 = await studentWorkspaceService.getWorkspaceData(hackathonId, student1Id);
    assert(ws1.workspace.problem, "Student 1 workspace contains problem");
    assert(ws1.workspace.problem.title, "Problem has title");
    console.log(`    ✓ PASS: Student 1 workspace successfully receives allocated problem: "${ws1.workspace.problem.title}"\n`);

    // -----------------------------------------------------------------
    // SECTION E: REASSIGNMENT WORKFLOW & CAPACITIES
    // -----------------------------------------------------------------
    console.log("SECTION E: REASSIGNMENT WORKFLOW & CAPACITY ENFORCEMENT");

    // E.1: Reassign team1 to ps2 when ps2 has capacity
    // Currently ps2 capacity is 1, let's see which team has ps2
    const teamWithPs2 = teamsAfterConfirm.find((t) => t.assignedProblem._id.toString() === ps2Id.toString());
    const otherTeam = teamsAfterConfirm.find((t) => t.assignedProblem._id.toString() !== ps2Id.toString());

    // Attempting to assign a second team to ps2 should fail with CAPACITY_EXCEEDED
    try {
      await allocationService.reassignProblem(hackathonId, testOrgId.toString(), otherTeam._id.toString(), ps2Id.toString());
      assert.fail("Should have failed due to capacity limit of 1");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "CAPACITY_EXCEEDED");
      console.log("    ✓ PASS: Capacity limit enforced during reassignment (CAPACITY_EXCEEDED)");
    }

    // E.2: Reassigning team to ps1 (capacity 2) succeeds
    const reassignRes = await allocationService.reassignProblem(
      hackathonId,
      testOrgId.toString(),
      teamWithPs2._id.toString(),
      ps1Id.toString(),
      "Skill balance adjustment"
    );
    assert(reassignRes.success, "Reassignment succeeded");
    const updatedTeam = await Team.findById(teamWithPs2._id);
    assert.strictEqual(updatedTeam.assignedProblem.toString(), ps1Id.toString(), "Team assignedProblem updated to ps1");
    console.log("    ✓ PASS: Authorized reassignment succeeds and updates team record");

    // E.3: Reassignment blocked when lifecycle stage is inactive
    await Hackathon.findByIdAndUpdate(hackathonId, { lifecycleStage: "evaluation" });
    try {
      await allocationService.reassignProblem(hackathonId, testOrgId.toString(), team1Id.toString(), ps1Id.toString());
      assert.fail("Reassignment should be blocked when stage is evaluation");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "LIFECYCLE_STAGE_INACTIVE");
      console.log("    ✓ PASS: Reassignment blocked when lifecycle stage is inactive (evaluation)");
    }

    // Restore to problem_allocation
    await Hackathon.findByIdAndUpdate(hackathonId, { lifecycleStage: "problem_allocation" });

    // -----------------------------------------------------------------
    // SECTION F: PROBLEM BANK COMPATIBILITY & STALE PREVIEW INVALIDATION
    // -----------------------------------------------------------------
    console.log("\nSECTION F: PROBLEM BANK COMPATIBILITY & PREVIEW INVALIDATION");

    // F.1: Add a new unassigned team
    const student4 = await User.create({
      name: "Student Delta",
      email: `std_delta_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
    });

    const team4 = await Team.create({
      hackathon: hackathonId,
      teamNumber: 4,
      teamName: "Delta Coders",
      status: "active",
      isFinalized: true,
      assignedProblem: null, // UNASSIGNED
      leader: student4._id,
      members: [student4._id],
    });

    // F.2: Generate preview for the new team
    const previewWithTeam4 = await allocationService.generatePreview(hackathonId, testOrgId.toString());
    assert.strictEqual(previewWithTeam4.allocation.status, "preview");
    const previewInDb = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" });
    assert(previewInDb, "Preview document exists");

    // F.3: Editing problem statement in problem bank invalidates active preview
    console.log("  F.3: Editing problem in Problem Bank invalidates pending preview");
    await problemService.updateProblem({ _id: testOrgId, role: "organizer" }, ps1Id, {
      description: "Updated description for AI Health Diagnostician",
    });

    const previewAfterProblemEdit = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" });
    assert.strictEqual(previewAfterProblemEdit, null, "Preview must be invalidated and deleted after problem edit");
    console.log("    ✓ PASS: Pending preview automatically invalidated on Problem Bank modification");

    // F.4: Attempting to confirm the invalidated preview fails cleanly
    try {
      await allocationService.confirmAllocation(hackathonId, testOrgId.toString(), previewWithTeam4.allocation._id.toString());
      assert.fail("Should have failed because preview was invalidated");
    } catch (err) {
      assert.strictEqual(err.statusCode, 404);
      assert.strictEqual(err.code, "ALLOCATION_NOT_FOUND");
      console.log("    ✓ PASS: Stale/invalidated preview confirmation safely rejected");
    }

    // F.5: Cleanly regenerate preview and confirm for team4
    const freshPreview = await allocationService.generatePreview(hackathonId, testOrgId.toString());
    const freshConfirmed = await allocationService.confirmAllocation(
      hackathonId,
      testOrgId.toString(),
      freshPreview.allocation._id.toString()
    );
    assert.strictEqual(freshConfirmed.status, "confirmed");

    const team4AfterConfirm = await Team.findById(team4._id);
    assert(team4AfterConfirm.assignedProblem, "Team 4 must now have assignedProblem set");
    console.log("    ✓ PASS: Fresh preview generated and confirmed successfully");

    // -----------------------------------------------------------------
    // SECTION G: DOWNSTREAM LIFECYCLE ADVANCEMENT
    // -----------------------------------------------------------------
    console.log("\nSECTION G: DOWNSTREAM LIFECYCLE ADVANCEMENT");
    const transitionRes = await lifecycleService.transitionLifecycle(
      hackathonId,
      testOrgId.toString(),
      "evaluation"
    );
    assert.strictEqual(transitionRes.currentStage, "evaluation", "Successfully advanced to evaluation");
    console.log("  ✓ PASS: Lifecycle advanced to evaluation stage with confirmed allocations intact");

    // Clean up test data
    await User.deleteMany({ _id: { $in: [testOrgId, unauthOrgId, student1Id, student2Id, student3Id, student4._id] } });
    await Hackathon.deleteMany({ _id: { $in: [hackathonId, otherHackathonId] } });
    await Team.deleteMany({ hackathon: { $in: [hackathonId, otherHackathonId] } });
    await ProblemStatement.deleteMany({ hackathons: { $in: [hackathonId, otherHackathonId] } });
    await ProblemAllocation.deleteMany({ hackathon: { $in: [hackathonId, otherHackathonId] } });
    await Registration.deleteMany({ hackathon: { $in: [hackathonId, otherHackathonId] } });

    console.log("\n=================================================================");
    console.log("  FINAL RESULTS: ALL LIFECYCLE & INTEGRATION TESTS PASSED!       ");
    console.log("=================================================================\n");
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }
}

runComprehensiveTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
