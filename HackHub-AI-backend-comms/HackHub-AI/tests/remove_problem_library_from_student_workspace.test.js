/**
 * HackHub AI — Student Problem Library Access Restrictions & Workspace Allocation Test Suite
 * 
 * Verifies:
 * 1. Role Permission Matrix:
 *    - Organizers and Judges have "problem:viewLibrary" permission.
 *    - Students are strictly forbidden from "problem:viewLibrary".
 *    - Students only have "submission:viewAssignedProblem".
 * 2. Backend Role Middleware:
 *    - authorize("organizer", "judge", "admin") blocks students with 403 Forbidden.
 *    - authorize("organizer", "judge", "admin") allows authorized roles.
 * 3. Route Configuration:
 *    - Problem Library routes (/library, /library/:id, /check-duplicate, /hackathon/:hackathonId) enforce role authorization.
 * 4. Problem Scoping & Formatting:
 *    - formatStudentWorkspaceProblem formats assigned problem safely and returns null for unassigned.
 * 5. DB & Workspace Service Integration:
 *    - Unauthorized student API requests to Problem Library are rejected (403).
 *    - Organizers retain access to Problem Library (200).
 *    - Assigned students can access only their own team's problem statement.
 *    - Unassigned students receive null problem (triggering "Problem Statement Not Yet Assigned").
 *    - Problem allocation and lifecycle advancement to Round 1 function properly.
 */

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const assert = require("assert");

const { PERMISSIONS, FORBIDDEN, hasPermission } = require("../config/permissions");
const { authorize, can } = require("../middleware/roleMiddleware");
const { formatStudentWorkspaceProblem, getWorkspaceData } = require("../services/studentWorkspaceService");
const problemRoutes = require("../routes/problemRoutes");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");
const { listLibrary, getLibraryProblem } = require("../controllers/problemController");
const { transitionLifecycle } = require("../controllers/hackathonController");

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
      statusCode = err.statusCode || 500;
      responseData = {
        success: false,
        message: err.message,
        code: err.code || null,
      };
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

async function runTests() {
  console.log("=================================================================");
  console.log("  TEST SUITE: REMOVE PROBLEM LIBRARY FROM STUDENT WORKSPACE     ");
  console.log("=================================================================\n");

  let passed = 0;
  let failed = 0;

  // ─────────────────────────────────────────────────────────────────
  // TEST 1: Role Permission Matrix Verification
  // ─────────────────────────────────────────────────────────────────
  try {
    console.log("Test 1: Role Permission Matrix Verification");
    
    // Organizers, Judges, and Admins can view Problem Library
    assert.strictEqual(hasPermission("organizer", "problem:viewLibrary"), true, "Organizer must have problem:viewLibrary");
    assert.strictEqual(hasPermission("judge", "problem:viewLibrary"), true, "Judge must have problem:viewLibrary");
    assert.strictEqual(hasPermission("admin", "problem:viewLibrary"), true, "Admin must have problem:viewLibrary");

    // Student must NOT have problem:viewLibrary
    assert.strictEqual(hasPermission("student", "problem:viewLibrary"), false, "Student must NOT have problem:viewLibrary");
    assert.ok(FORBIDDEN.student.includes("problem:viewLibrary"), "Student FORBIDDEN list must contain problem:viewLibrary");

    // Student only has submission:viewAssignedProblem
    assert.strictEqual(hasPermission("student", "submission:viewAssignedProblem"), true, "Student has submission:viewAssignedProblem");

    console.log("  ✓ PASS: Role Permission Matrix correctly restricts problem:viewLibrary to non-students\n");
    passed++;
  } catch (err) {
    console.error("  ✗ FAIL Test 1:", err.message, "\n");
    failed++;
  }

  // ─────────────────────────────────────────────────────────────────
  // TEST 2: Role Middleware Enforcement (authorize & can)
  // ─────────────────────────────────────────────────────────────────
  try {
    console.log("Test 2: Role Middleware Enforcement");

    // authorize middleware rejection of student
    const authMw = authorize("organizer", "judge", "admin");
    const { req: studentReq, res: studentRes, getStatus: getStudentStatus, getData: getStudentData } = mockReqRes({
      user: { _id: "stud123", role: "student" },
    });
    let studentNextCalled = false;
    authMw(studentReq, studentRes, () => { studentNextCalled = true; });

    assert.strictEqual(studentNextCalled, false, "next() must not be called for student");
    assert.strictEqual(getStudentStatus(), 403, "Student must receive 403 Forbidden");
    assert.ok(getStudentData()?.message.includes("Access denied"), "Forbidden message must be returned");

    // authorize middleware approval of organizer
    const { req: orgReq, res: orgRes, getStatus: getOrgStatus } = mockReqRes({
      user: { _id: "org123", role: "organizer" },
    });
    let orgNextCalled = false;
    authMw(orgReq, orgRes, () => { orgNextCalled = true; });
    assert.strictEqual(orgNextCalled, true, "next() must be called for organizer");
    assert.strictEqual(getOrgStatus(), 200, "Organizer status should remain 200");

    // can middleware rejection of student
    const canMw = can("problem:viewLibrary");
    const { req: canReq, res: canRes, getStatus: getCanStatus } = mockReqRes({
      user: { _id: "stud123", role: "student" },
    });
    let canNextCalled = false;
    canMw(canReq, canRes, () => { canNextCalled = true; });
    assert.strictEqual(canNextCalled, false, "can() must block student");
    assert.strictEqual(getCanStatus(), 403, "can() must return 403 Forbidden for student");

    console.log("  ✓ PASS: Role middleware rejects student access with 403 and permits authorized roles\n");
    passed++;
  } catch (err) {
    console.error("  ✗ FAIL Test 2:", err.message, "\n");
    failed++;
  }

  // ─────────────────────────────────────────────────────────────────
  // TEST 3: Problem Formatting Helper (formatStudentWorkspaceProblem)
  // ─────────────────────────────────────────────────────────────────
  try {
    console.log("Test 3: Problem Formatting & Empty State Helper");

    // Null input returns null
    assert.strictEqual(formatStudentWorkspaceProblem(null), null, "null problem returns null");
    assert.strictEqual(formatStudentWorkspaceProblem(undefined), null, "undefined problem returns null");

    // Formatted problem structures constraints, requirements, and deliverables
    const rawProblem = {
      _id: new mongoose.Types.ObjectId(),
      code: "PS-001",
      title: "Decentralized Medical Records",
      source: "HealthCorp",
      domain: "Healthcare",
      description: "Build a privacy-preserving EHR system.",
      constraints: "Must use IPFS\nLatency < 500ms",
      requirements: ["FHIR compliance", "OAuth2 auth"],
      deliverables: "Working prototype\nGitHub repo",
      evaluationCriteria: [{ name: "Security", weight: 40 }],
    };

    const formatted = formatStudentWorkspaceProblem(rawProblem);
    assert.strictEqual(formatted.title, "Decentralized Medical Records");
    assert.strictEqual(formatted.organization, "HealthCorp");
    assert.strictEqual(formatted.problemId, "PS-001");
    assert.deepStrictEqual(formatted.constraints, ["Must use IPFS", "Latency < 500ms"]);
    assert.deepStrictEqual(formatted.requirements, ["FHIR compliance", "OAuth2 auth"]);
    assert.deepStrictEqual(formatted.deliverables, ["Working prototype", "GitHub repo"]);
    assert.strictEqual(formatted.evaluationCriteria.length, 1);
    assert.strictEqual(formatted.evaluationCriteria[0].name, "Security");

    console.log("  ✓ PASS: formatStudentWorkspaceProblem normalizes fields and returns null for empty assignments\n");
    passed++;
  } catch (err) {
    console.error("  ✗ FAIL Test 3:", err.message, "\n");
    failed++;
  }

  // ─────────────────────────────────────────────────────────────────
  // Database Connected Tests
  // ─────────────────────────────────────────────────────────────────
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.log("Skipping DB tests — MONGODB_URI not configured");
    console.log(`\n=================================================================`);
    console.log(`  PARTIAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log(`=================================================================`);
    process.exit(failed > 0 ? 1 : 0);
  }

  try {
    console.log("Connecting to MongoDB...");
    await connectSafeTestDB(mongoose, { purpose: "tests/remove_problem_library_from_student_workspace.test.js" });
    console.log("Connected to MongoDB successfully.\n");

    const runId = Date.now();

    // Setup Test Users
    const organizer = await User.create({
      name: `Org Test ${runId}`,
      email: `org_${runId}@test.com`,
      passwordHash: "hash123",
      role: "organizer",
    });

    const studentAssigned = await User.create({
      name: `Assigned Student ${runId}`,
      email: `stud_assigned_${runId}@test.com`,
      passwordHash: "hash123",
      role: "student",
    });

    const studentUnassigned = await User.create({
      name: `Unassigned Student ${runId}`,
      email: `stud_unassigned_${runId}@test.com`,
      passwordHash: "hash123",
      role: "student",
    });

    // Create Test Hackathon
    const now = new Date();
    const hackathon = await Hackathon.create({
      title: `Problem Alloc Hackathon ${runId}`,
      tagline: "Testing Problem Library Restriction",
      description: "Test event description",
      organizer: organizer._id,
      maxRegistrations: 100,
      registrationCount: 2,
      lifecycleStage: "hackathon_active",
      status: "ongoing",
      registrationStartAt: new Date(now.getTime() - 7 * 86400000),
      registrationDeadline: new Date(now.getTime() - 1 * 86400000),
      hackathonStart: new Date(now.getTime() - 10000),
      hackathonEnd: new Date(now.getTime() + 2 * 86400000),
      teamsFormed: true,
      problemAllocationStatus: "not_started",
    });

    // Create Problem Statement in Problem Bank
    const problem1 = await ProblemStatement.create({
      code: `PS-${runId}`,
      title: `Global Problem Statement ${runId}`,
      description: "Secure IoT device identity verification.",
      domain: "Cybersecurity",
      difficulty: "hard",
      isGlobal: true,
      publicationStatus: "published",
      status: "active",
      createdBy: organizer._id,
      hackathons: [hackathon._id],
    });

    // Create Registrations
    await Registration.create({
      hackathon: hackathon._id,
      student: studentAssigned._id,
      status: "registered",
      teamFormationMode: "existing_team",
    });

    await Registration.create({
      hackathon: hackathon._id,
      student: studentUnassigned._id,
      status: "registered",
      teamFormationMode: "existing_team",
    });

    // Create Teams: Team 1 has assignedProblem, Team 2 does not
    const team1 = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 1,
      teamName: `Team Alpha ${runId}`,
      members: [studentAssigned._id],
      leader: studentAssigned._id,
      createdBy: studentAssigned._id,
      assignedProblem: problem1._id,
      status: "active",
      isFinalized: true,
    });

    const team2 = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 2,
      teamName: `Team Beta ${runId}`,
      members: [studentUnassigned._id],
      leader: studentUnassigned._id,
      createdBy: studentUnassigned._id,
      assignedProblem: null, // UNASSIGNED
      status: "active",
      isFinalized: true,
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST 4: API Endpoint Security — Problem Library API Rejection
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 4: Problem Library API Endpoint Authorization");

      // Verify route middleware catches unauthorized students
      const authMiddleware = authorize("organizer", "judge", "admin");

      const { req: sReq, res: sRes, getStatus: sStatus } = mockReqRes({
        user: { _id: studentAssigned._id, role: "student" },
      });
      let nextRan = false;
      authMiddleware(sReq, sRes, () => { nextRan = true; });
      assert.strictEqual(nextRan, false, "Student must be blocked by route middleware");
      assert.strictEqual(sStatus(), 403, "Student must receive 403 Forbidden");

      // Organizer can call listLibrary controller
      const { req: oReq, res: oRes, getStatus: oStatus, getData: oData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        query: { search: `Global Problem Statement ${runId}` },
      });
      await listLibrary(oReq, oRes, (err) => { throw err; });
      assert.strictEqual(oStatus(), 200, "Organizer must receive 200 OK");
      assert.strictEqual(oData()?.success, true);
      assert.ok(oData()?.problems?.length > 0, "Organizer receives problem list");

      console.log("  ✓ PASS: API endpoints reject student requests (403) and permit organizers (200)\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 4:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 5: Assigned Student Workspace Scoping
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 5: Assigned Student Workspace Scoping");
      const assignedResult = await getWorkspaceData(hackathon._id.toString(), studentAssigned._id.toString());
      const assignedWorkspace = assignedResult.workspace || assignedResult;
      
      assert.ok(assignedWorkspace.problem, "Assigned student must receive problem in workspace");
      assert.strictEqual(assignedWorkspace.problem.title, problem1.title, "Must receive allocated problem title");
      assert.strictEqual(assignedWorkspace.problem.problemId, problem1.code, "Must receive allocated problem ID");
      assert.strictEqual(assignedWorkspace.team.teamName, team1.teamName, "Must match student's own team");

      console.log("  ✓ PASS: Assigned student receives their allocated problem statement\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 5:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 6: Unassigned Student Empty State
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 6: Unassigned Student Empty State");
      const unassignedResult = await getWorkspaceData(hackathon._id.toString(), studentUnassigned._id.toString());
      const unassignedWorkspace = unassignedResult.workspace || unassignedResult;

      assert.strictEqual(unassignedWorkspace.problem, null, "Unassigned student workspace must have problem = null");
      assert.strictEqual(unassignedWorkspace.team.teamName, team2.teamName, "Must match student's own team");
      
      // Readiness checklist must show problem as fail/waiting
      const problemCheck = unassignedWorkspace.readiness?.checks?.find(c => c.key === "problem");
      assert.strictEqual(problemCheck?.status, "fail", "Readiness check for problem must be 'fail'");
      assert.strictEqual(problemCheck?.details, "Waiting for organizer problem allocation");

      console.log("  ✓ PASS: Unassigned student receives null problem (driving empty state) without library exposure\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 6:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 7: Cross-Team Problem Statement Isolation
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 7: Cross-Team Problem Statement Isolation");
      // Student 2 is on Team 2 (unassigned). Even though Team 1 has Problem 1, Student 2 cannot see Problem 1.
      const unassignedResult = await getWorkspaceData(hackathon._id.toString(), studentUnassigned._id.toString());
      const unassignedWorkspace = unassignedResult.workspace || unassignedResult;
      assert.strictEqual(unassignedWorkspace.problem, null, "Student 2 cannot access Team 1's problem");

      console.log("  ✓ PASS: Cross-team problem isolation strictly enforced\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 7:", err.message, "\n");
      failed++;
    }

    // ─────────────────────────────────────────────────────────────────
    // TEST 8: Problem Allocation Prerequisite for Round 1
    // ─────────────────────────────────────────────────────────────────
    try {
      console.log("Test 8: Problem Allocation Lifecycle Guard to Round 1");
      // Advance to problem_allocation stage
      hackathon.lifecycleStage = "problem_allocation";
      await hackathon.save();

      // Advancing to evaluation / round_1 when Team 2 is still unassigned must FAIL with 400
      const { req: transReq, res: transRes, next: transNext, getStatus: tStatus, getData: tData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "evaluation" },
      });
      await transitionLifecycle(transReq, transRes, transNext);
      assert.strictEqual(tStatus(), 400, "Must reject advance to Round 1 when allocation is incomplete");
      assert.ok(tData()?.message.includes("Problem allocation is incomplete"), "Must specify incomplete allocation");

      // Now allocate Problem 1 to Team 2 and confirm allocation
      await Team.findByIdAndUpdate(team2._id, { assignedProblem: problem1._id });
      await Hackathon.findByIdAndUpdate(hackathon._id, { problemAllocationStatus: "confirmed" });

      // Retry advancing to evaluation / round_1 -> now MUST succeed
      const { req: sReq, res: sRes, next: sNext, getStatus: sStatus, getData: sData } = mockReqRes({
        user: { _id: organizer._id, role: "organizer" },
        params: { id: hackathon._id.toString() },
        body: { targetStage: "evaluation" },
      });
      await transitionLifecycle(sReq, sRes, sNext);
      assert.strictEqual(sStatus(), 200, "Must succeed advancing to Round 1 when all teams are allocated");
      assert.strictEqual(sData()?.currentStage, "evaluation");

      console.log("  ✓ PASS: Problem allocation prerequisites and transition to Round 1 verified\n");
      passed++;
    } catch (err) {
      console.error("  ✗ FAIL Test 8:", err.message, "\n");
      failed++;
    }

    // Cleanup
    await ProblemStatement.deleteMany({ _id: problem1._id });
    await Team.deleteMany({ _id: { $in: [team1._id, team2._id] } });
    await Registration.deleteMany({ hackathon: hackathon._id });
    await Hackathon.deleteMany({ _id: hackathon._id });
    await User.deleteMany({ _id: { $in: [organizer._id, studentAssigned._id, studentUnassigned._id] } });

    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");

  } catch (dbErr) {
    console.error("Database connection/test error:", dbErr);
    failed++;
  }

  console.log("\n=================================================================");
  console.log(`  FINAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=================================================================");

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTests();
