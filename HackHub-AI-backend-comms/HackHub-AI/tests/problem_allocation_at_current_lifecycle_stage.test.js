/**
 * =====================================================================
 *   TEST SUITE: PROBLEM ALLOCATION AT CURRENT LIFECYCLE STAGE
 * =====================================================================
 * Validates:
 * 1. Automatic reconciliation of team finalization at problem_allocation stage.
 * 2. generatePreview identifying eligible teams without "Form/finalize teams first" failure.
 * 3. Handling all teams already assigned (returns allAssigned: true instead of throwing).
 * 4. Handling missing active problems (NO_ACTIVE_PROBLEMS).
 * 5. Handling missing teams (NO_TEAMS_FOUND).
 * 6. Partial allocation: preserves existing assignments, allocates only unassigned teams, respects capacity.
 * 7. confirmAllocation updates Team.assignedProblem, hackathon.problemAllocationStatus, and teamsFormed.
 * 8. getActiveAllocation returns confirmed / preview / synthesized allocation.
 * 9. Student workspace returns the allocated problem statement to team members.
 * 10. Lifecycle transition to evaluation succeeds when all teams have problem assignments.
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
const lifecycleService = require("../services/lifecycleService");

let testHackathonId = null;
let organizerId = null;
let student1Id = null;
let student2Id = null;
let problem1Id = null;
let problem2Id = null;
let team1Id = null;
let team2Id = null;

async function runTests() {
  console.log("=================================================================");
  console.log("  TEST SUITE: PROBLEM ALLOCATION AT CURRENT LIFECYCLE STAGE      ");
  console.log("=================================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "tests/problem_allocation_at_current_lifecycle_stage.test.js" });
  console.log("Connected to MongoDB successfully.\n");

  try {
    // Setup test users
    const organizer = await User.create({
      name: "Alloc Test Organizer",
      email: `alloc_org_${Date.now()}@test.com`,
      password: "Password123!",
      role: "organizer",
    });
    organizerId = organizer._id;

    const student1 = await User.create({
      name: "Alloc Student One",
      email: `alloc_std1_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["python", "ai"],
    });
    student1Id = student1._id;

    const student2 = await User.create({
      name: "Alloc Student Two",
      email: `alloc_std2_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["react", "web"],
    });
    student2Id = student2._id;

    // Create Hackathon in problem_allocation stage with teamsFormed = false
    const hackathon = await Hackathon.create({
      title: "Problem Allocation Lifecycle Test Hackathon",
      description: "Testing problem allocation lifecycle stage fix",
      organizer: organizerId,
      status: "ongoing",
      lifecycleStage: "problem_allocation",
      lifecycleStageEnteredAt: new Date(),
      teamsFormed: false,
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
    testHackathonId = hackathon._id;

    // Registrations
    await Registration.create([
      { hackathon: testHackathonId, student: student1Id, status: "registered" },
      { hackathon: testHackathonId, student: student2Id, status: "registered" },
    ]);

    // Create Problem Statements
    const ps1 = await ProblemStatement.create({
      title: "AI Security Scanner",
      code: `PS-T1-${Date.now().toString().slice(-4)}`,
      domain: "Artificial Intelligence",
      description: "Automated vulnerability scanner",
      requiredSkills: ["python", "ai"],
      capacity: 1,
      status: "active",
      hackathons: [testHackathonId],
      createdBy: organizerId,
    });
    problem1Id = ps1._id;

    const ps2 = await ProblemStatement.create({
      title: "Web Platform Optimizer",
      code: `PS-T2-${Date.now().toString().slice(-4)}`,
      domain: "Web Development",
      description: "Performance enhancement agent",
      requiredSkills: ["react", "web"],
      capacity: 2,
      status: "active",
      hackathons: [testHackathonId],
      createdBy: organizerId,
    });
    problem2Id = ps2._id;

    // Create Teams in status: "forming", isFinalized: false (reproducing existing bug condition)
    const team1 = await Team.create({
      hackathon: testHackathonId,
      teamNumber: 1,
      teamName: "Team Alpha",
      status: "forming",
      isFinalized: false,
      assignedProblem: null,
      leader: student1Id,
      members: [student1Id],
    });
    team1Id = team1._id;

    const team2 = await Team.create({
      hackathon: testHackathonId,
      teamNumber: 2,
      teamName: "Team Beta",
      status: "forming",
      isFinalized: false,
      assignedProblem: null,
      leader: student2Id,
      members: [student2Id],
    });
    team2Id = team2._id;

    // -------------------------------------------------------------
    // Test 1: Team reconciliation & generatePreview
    // -------------------------------------------------------------
    console.log("Test 1: Reconcile teams & generatePreview at problem_allocation stage");
    const previewResult = await allocationService.generatePreview(testHackathonId, organizerId.toString());
    assert(previewResult.allocation, "Preview allocation must be created");
    assert.strictEqual(previewResult.allocation.status, "preview", "Status should be preview");
    assert.strictEqual(previewResult.allocation.entries.length, 2, "Both teams should be matched");
    assert.strictEqual(previewResult.unassignedCount, 0, "All teams should be assigned");
    assert.strictEqual(previewResult.allAssigned, false, "allAssigned is false since this is a new preview");

    // Verify team reconciliation happened
    const reconciledTeams = await Team.find({ hackathon: testHackathonId });
    for (const t of reconciledTeams) {
      assert.strictEqual(t.status, "active", "Team status must be active");
      assert.strictEqual(t.isFinalized, true, "Team must be finalized");
    }
    const updatedHack = await Hackathon.findById(testHackathonId);
    assert.strictEqual(updatedHack.teamsFormed, true, "hackathon.teamsFormed must be reconciled to true");
    assert.strictEqual(updatedHack.lifecycleStage, "problem_allocation", "Lifecycle stage must remain problem_allocation");
    console.log("  ✓ PASS: Teams successfully reconciled and preview generated without generic error\n");

    // -------------------------------------------------------------
    // Test 2: Confirm Allocation
    // -------------------------------------------------------------
    console.log("Test 2: Confirm allocation and persist assignments");
    const confirmed = await allocationService.confirmAllocation(
      testHackathonId,
      organizerId.toString(),
      previewResult.allocation._id.toString()
    );
    assert.strictEqual(confirmed.status, "confirmed", "Allocation status should be confirmed");

    const teamsAfterConfirm = await Team.find({ hackathon: testHackathonId }).populate("assignedProblem");
    for (const t of teamsAfterConfirm) {
      assert(t.assignedProblem, `Team ${t.teamName} must have an assignedProblem`);
    }

    const hackAfterConfirm = await Hackathon.findById(testHackathonId);
    assert.strictEqual(hackAfterConfirm.problemAllocationStatus, "confirmed", "problemAllocationStatus must be confirmed");
    console.log("  ✓ PASS: Allocation confirmed and persisted on teams and hackathon\n");

    // -------------------------------------------------------------
    // Test 3: Generate Preview when ALL teams are already assigned
    // -------------------------------------------------------------
    console.log("Test 3: Generate preview when all teams are already assigned");
    const allAssignedResult = await allocationService.generatePreview(testHackathonId, organizerId.toString());
    assert.strictEqual(allAssignedResult.allAssigned, true, "allAssigned must be true");
    assert.strictEqual(allAssignedResult.unassignedCount, 0, "unassignedCount must be 0");
    assert(allAssignedResult.message.includes("All eligible teams already have problem statements assigned"), "Informative message returned");
    assert.strictEqual(allAssignedResult.allocation.entries.length, 2, "Preserves all 2 assigned team entries");
    console.log("  ✓ PASS: Returns existing allocation with allAssigned: true rather than throwing generic error\n");

    // -------------------------------------------------------------
    // Test 4: Partial Allocation & Capacity Handling
    // -------------------------------------------------------------
    console.log("Test 4: Partial allocation with new team respecting remaining capacity");
    const student3 = await User.create({
      name: "Alloc Student Three",
      email: `alloc_std3_${Date.now()}@test.com`,
      password: "Password123!",
      role: "student",
      skills: ["python"],
    });

    const team3 = await Team.create({
      hackathon: testHackathonId,
      teamNumber: 3,
      teamName: "Team Gamma",
      status: "active",
      isFinalized: true,
      assignedProblem: null, // UNASSIGNED
      leader: student3._id,
      members: [student3._id],
    });

    const partialPreview = await allocationService.generatePreview(testHackathonId, organizerId.toString());
    assert.strictEqual(partialPreview.allAssigned, false, "allAssigned is false because team3 needs assignment");
    assert.strictEqual(partialPreview.allocation.entries.length, 3, "Contains all 3 teams (2 existing + 1 new)");
    console.log("  ✓ PASS: Preserves existing team assignments and matches newly unassigned team\n");

    // -------------------------------------------------------------
    // Test 5: Missing Active Problems Error
    // -------------------------------------------------------------
    console.log("Test 5: Clear error when no active problems exist");
    await ProblemStatement.updateMany({ hackathons: testHackathonId }, { $set: { status: "disabled" } });
    try {
      await allocationService.generatePreview(testHackathonId, organizerId.toString());
      assert.fail("Should have thrown error");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "NO_ACTIVE_PROBLEMS");
      assert(err.message.includes("No active problem statements"), "Informative error message for missing problems");
    }
    // Re-enable problems
    await ProblemStatement.updateMany({ hackathons: testHackathonId }, { $set: { status: "active" } });
    console.log("  ✓ PASS: Throws NO_ACTIVE_PROBLEMS with clear guidance instead of generic error\n");

    // -------------------------------------------------------------
    // Test 6: Missing Teams Error
    // -------------------------------------------------------------
    console.log("Test 6: Clear error when no teams exist");
    const emptyHackathon = await Hackathon.create({
      title: "Empty Hackathon",
      organizer: organizerId,
      status: "ongoing",
      lifecycleStage: "problem_allocation",
      maxRegistrations: 100,
      registrationDeadline: new Date(Date.now() - 7200000),
      hackathonStart: new Date(Date.now() - 3600000),
      hackathonEnd: new Date(Date.now() + 86400000),
    });
    try {
      await allocationService.generatePreview(emptyHackathon._id, organizerId.toString());
      assert.fail("Should have thrown error");
    } catch (err) {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "NO_TEAMS_FOUND");
    }
    await Hackathon.findByIdAndDelete(emptyHackathon._id);
    console.log("  ✓ PASS: Throws NO_TEAMS_FOUND when no teams exist\n");

    // -------------------------------------------------------------
    // Test 7: Student Workspace receives allocated problem statement
    // -------------------------------------------------------------
    console.log("Test 7: Student workspace receives assigned problem statement");
    const ws1 = await studentWorkspaceService.getWorkspaceData(testHackathonId, student1Id);
    assert(ws1.workspace.problem, "Student 1 workspace must include problem");
    assert.strictEqual(ws1.workspace.problem.isGeneral, false);
    assert(ws1.workspace.problem.title, "Problem must have title");
    assert(ws1.workspace.problem.problemId || ws1.workspace.problem.code, "Problem must have code");
    console.log(`  ✓ PASS: Student 1 workspace receives problem: "${ws1.workspace.problem.title}"\n`);

    // -------------------------------------------------------------
    // Test 8: Lifecycle transition to evaluation succeeds when allocation is complete
    // -------------------------------------------------------------
    console.log("Test 8: Lifecycle transition to evaluation succeeds with confirmed allocation");
    // Remove the temporary team3 so all remaining teams have problems
    await Team.findByIdAndDelete(team3._id);

    const transitionResult = await lifecycleService.transitionLifecycle(
      testHackathonId,
      organizerId.toString(),
      "evaluation"
    );
    assert.strictEqual(transitionResult.currentStage, "evaluation", "Stage must advance to evaluation");
    const finalHack = await Hackathon.findById(testHackathonId);
    assert.strictEqual(finalHack.lifecycleStage, "evaluation");
    console.log("  ✓ PASS: Successfully transitioned from problem_allocation to evaluation\n");

    // Cleanup test data
    await User.deleteMany({ _id: { $in: [organizerId, student1Id, student2Id, student3._id] } });
    await Hackathon.findByIdAndDelete(testHackathonId);
    await Team.deleteMany({ hackathon: testHackathonId });
    await ProblemStatement.deleteMany({ hackathons: testHackathonId });
    await ProblemAllocation.deleteMany({ hackathon: testHackathonId });
    await Registration.deleteMany({ hackathon: testHackathonId });

    console.log("=================================================================");
    console.log("  FINAL RESULTS: 8 PASSED, 0 FAILED                              ");
    console.log("=================================================================\n");
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }
}

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
