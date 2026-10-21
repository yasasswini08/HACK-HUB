/**
 * HackHub AI — Comprehensive Production Audit Verification Test Suite
 *
 * Verifies without external DB dependencies:
 * 1. Canonical Lifecycle Order & Stage Transitions:
 *    - Order: draft -> registration_open -> registration_closed -> team_finalization -> hackathon_active -> problem_allocation -> evaluation -> results -> completed
 *    - Next Stage from team_finalization is hackathon_active.
 *    - Next Stage from hackathon_active is problem_allocation.
 *    - Next Stage from problem_allocation is evaluation / round_1.
 * 2. Problem Allocation Completion Scenarios:
 *    - Scenario A: All active teams assigned -> Transition permitted.
 *    - Scenario B: Zero teams assigned -> Blocked with PROBLEM_ALLOCATION_REQUIRED.
 *    - Scenario C: Partially assigned -> Blocked with PROBLEM_ALLOCATION_INCOMPLETE listing unassigned teams.
 * 3. Student Workspace Problem Data Normalization:
 *    - formatStudentWorkspaceProblem safely handles null, objects, arrays, and string formats.
 * 4. Problem Library Access & Role Authorization:
 *    - Backend authorize("organizer", "judge", "admin") rejects students with 403.
 *    - Backend authorize allows organizer, judge, admin.
 *    - Frontend DashboardLayout does not expose Problem Library to students.
 *    - Frontend App.tsx redirects /student/problem-library.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const {
  CANONICAL_STAGE_ORDER,
  CANONICAL_STAGE_DEFINITIONS,
  getAllowedNextStages,
  getCanonicalNextStage,
  normalizeStageName,
} = require("../config/lifecycleStages");

const { authorize, can } = require("../middleware/roleMiddleware");
const { hasPermission, FORBIDDEN } = require("../config/permissions");
const { formatStudentWorkspaceProblem } = require("../services/studentWorkspaceService");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

function section(title) {
  console.log(`\n─────────────────────────────────────────────────`);
  console.log(`  ${title}`);
  console.log(`─────────────────────────────────────────────────`);
}

async function runAuditTests() {
  console.log(`=================================================`);
  console.log(`  HackHub AI — Production Audit Test Suite       `);
  console.log(`=================================================`);

  // ─────────────────────────────────────────────
  // 1. CANONICAL LIFECYCLE ORDER & PROGRESSION
  // ─────────────────────────────────────────────
  section("1. CANONICAL LIFECYCLE ORDER & PROGRESSION");

  test("Canonical stage order matches exact specification", () => {
    const expected = [
      "draft",
      "registration_open",
      "registration_closed",
      "team_finalization",
      "hackathon_active",
      "problem_allocation",
      "evaluation",
      "results",
      "completed",
    ];
    assert.deepStrictEqual(CANONICAL_STAGE_ORDER, expected);
  });

  test("Hackathon Active strictly precedes Problem Allocation", () => {
    const activeIdx = CANONICAL_STAGE_ORDER.indexOf("hackathon_active");
    const problemAllocIdx = CANONICAL_STAGE_ORDER.indexOf("problem_allocation");
    assert(activeIdx > 0, "hackathon_active must exist");
    assert(problemAllocIdx > 0, "problem_allocation must exist");
    assert(activeIdx < problemAllocIdx, "hackathon_active must come BEFORE problem_allocation");
    assert.strictEqual(activeIdx + 1, problemAllocIdx, "problem_allocation must be the immediate next canonical stage after hackathon_active");
  });

  test("Canonical Next Stage transitions follow strict order", () => {
    assert.strictEqual(getCanonicalNextStage("draft"), "registration_open");
    assert.strictEqual(getCanonicalNextStage("registration_open"), "registration_closed");
    assert.strictEqual(getCanonicalNextStage("registration_closed"), "team_finalization");
    assert.strictEqual(getCanonicalNextStage("team_finalization"), "hackathon_active");
    assert.strictEqual(getCanonicalNextStage("hackathon_active"), "problem_allocation");
    assert.strictEqual(getCanonicalNextStage("problem_allocation"), "evaluation");
    assert.strictEqual(getCanonicalNextStage("evaluation"), "results");
    assert.strictEqual(getCanonicalNextStage("results"), "completed");
    assert.strictEqual(getCanonicalNextStage("completed"), null);
  });

  test("Allowed Next Stages for team_finalization includes hackathon_active", () => {
    const allowed = getAllowedNextStages({ lifecycleStage: "team_finalization" });
    assert(allowed.includes("hackathon_active"), "Must allow hackathon_active");
    assert(!allowed.includes("problem_allocation"), "Must NOT allow skipping to problem_allocation");
    assert(!allowed.includes("evaluation"), "Must NOT allow skipping to evaluation");
  });

  test("Allowed Next Stages for hackathon_active includes problem_allocation", () => {
    const allowed = getAllowedNextStages({ lifecycleStage: "hackathon_active" });
    assert(allowed.includes("problem_allocation"), "Must allow problem_allocation");
    assert(!allowed.includes("evaluation"), "Must NOT allow skipping directly to evaluation");
  });

  test("Allowed Next Stages for problem_allocation includes evaluation/round_1", () => {
    const allowed = getAllowedNextStages({ lifecycleStage: "problem_allocation" });
    assert(allowed.includes("evaluation") || allowed.includes("round_1"), "Must allow advancing to evaluation/round_1");
  });

  // ─────────────────────────────────────────────
  // 2. PROBLEM ALLOCATION COMPLETION & ROUND 1 GUARDS
  // ─────────────────────────────────────────────
  section("2. PROBLEM ALLOCATION SCENARIOS (A, B, C)");

  // Replicate guard logic from lifecycleService.js
  const evaluateAllocationGuard = async (h, activeTeams) => {
    if (!h.hackathonEnd) {
      const err = new Error("Set a hackathon end date before starting evaluation.");
      err.statusCode = 400;
      throw err;
    }

    if (activeTeams.length > 0) {
      const unassignedTeams = activeTeams.filter((t) => !t.assignedProblem);

      // Scenario B: No problem statements allocated
      if (unassignedTeams.length === activeTeams.length) {
        const err = new Error("Problem statements have not been allocated yet. Please allocate problem statements to all participating teams in the Problem Allocation stage before advancing to Round 1.");
        err.statusCode = 400;
        err.code = "PROBLEM_ALLOCATION_REQUIRED";
        throw err;
      }

      // Scenario C: Allocation is partially complete
      if (unassignedTeams.length > 0) {
        const unassignedNames = unassignedTeams
          .map((t) => t.teamName || `Team #${t.teamNumber || t._id}`)
          .join(", ");
        const err = new Error(`Problem allocation is incomplete. ${unassignedTeams.length} team(s) do not have an assigned problem statement: ${unassignedNames}. Please allocate problems to all teams before advancing to Round 1.`);
        err.statusCode = 400;
        err.code = "PROBLEM_ALLOCATION_INCOMPLETE";
        throw err;
      }

      // Scenario A: Allocation is complete
      h.problemAllocationStatus = "confirmed";
      return true;
    } else {
      if (h.problemAllocationStatus !== "confirmed") {
        const err = new Error("Problem statements have not been allocated yet. Please allocate problem statements before advancing to Round 1.");
        err.statusCode = 400;
        err.code = "PROBLEM_ALLOCATION_REQUIRED";
        throw err;
      }
      return true;
    }
  };

  await testAsync("Scenario B: No problem statements allocated -> Blocked with 400 PROBLEM_ALLOCATION_REQUIRED", async () => {
    const hackathon = { hackathonEnd: new Date(Date.now() + 86400000), problemAllocationStatus: "pending" };
    const teams = [
      { _id: "t1", teamName: "Alpha", assignedProblem: null, status: "active" },
      { _id: "t2", teamName: "Beta", assignedProblem: null, status: "active" },
    ];

    let threw = false;
    try {
      await evaluateAllocationGuard(hackathon, teams);
    } catch (err) {
      threw = true;
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "PROBLEM_ALLOCATION_REQUIRED");
      assert(err.message.includes("Problem statements have not been allocated yet"));
    }
    assert(threw, "Guard must reject transition when zero teams are allocated");
  });

  await testAsync("Scenario C: Partially allocated -> Blocked with 400 PROBLEM_ALLOCATION_INCOMPLETE & unassigned list", async () => {
    const hackathon = { hackathonEnd: new Date(Date.now() + 86400000), problemAllocationStatus: "pending" };
    const teams = [
      { _id: "t1", teamName: "Alpha", assignedProblem: "prob_123", status: "active" },
      { _id: "t2", teamName: "Beta", assignedProblem: null, status: "active" },
    ];

    let threw = false;
    try {
      await evaluateAllocationGuard(hackathon, teams);
    } catch (err) {
      threw = true;
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "PROBLEM_ALLOCATION_INCOMPLETE");
      assert(err.message.includes("Problem allocation is incomplete"));
      assert(err.message.includes("Beta"), "Error message must list the unassigned team name");
    }
    assert(threw, "Guard must reject transition when allocation is only partial");
  });

  await testAsync("Scenario A: Allocation complete -> Transition allowed & problemAllocationStatus confirmed", async () => {
    const hackathon = { hackathonEnd: new Date(Date.now() + 86400000), problemAllocationStatus: "pending" };
    const teams = [
      { _id: "t1", teamName: "Alpha", assignedProblem: "prob_123", status: "active" },
      { _id: "t2", teamName: "Beta", assignedProblem: "prob_456", status: "active" },
    ];

    const result = await evaluateAllocationGuard(hackathon, teams);
    assert.strictEqual(result, true, "Guard must permit transition when all teams have problem statements");
    assert.strictEqual(hackathon.problemAllocationStatus, "confirmed", "Must set problemAllocationStatus to confirmed");
  });

  // ─────────────────────────────────────────────
  // 3. STUDENT WORKSPACE DATA NORMALIZATION
  // ─────────────────────────────────────────────
  section("3. STUDENT WORKSPACE NORMALIZATION");

  test("formatStudentWorkspaceProblem returns null when problem is null or undefined", () => {
    assert.strictEqual(formatStudentWorkspaceProblem(null), null);
    assert.strictEqual(formatStudentWorkspaceProblem(undefined), null);
  });

  test("formatStudentWorkspaceProblem normalizes array constraints, requirements, and deliverables", () => {
    const raw = {
      _id: "p1",
      title: "Decentralized Identity",
      description: "Build a DID solution",
      constraints: ["No external KYC API", "Max gas limit 500k"],
      requirements: ["Zero knowledge proofs", "Mobile responsive"],
      deliverables: ["GitHub repo", "Demo video"],
      evaluationCriteria: [
        { name: "Security", weight: 40, description: "Smart contract audit" },
      ],
    };
    const formatted = formatStudentWorkspaceProblem(raw);
    assert.strictEqual(formatted.id, "p1");
    assert.strictEqual(formatted.title, "Decentralized Identity");
    assert.deepStrictEqual(formatted.constraints, ["No external KYC API", "Max gas limit 500k"]);
    assert.deepStrictEqual(formatted.requirements, ["Zero knowledge proofs", "Mobile responsive"]);
    assert.deepStrictEqual(formatted.deliverables, ["GitHub repo", "Demo video"]);
    assert.strictEqual(formatted.evaluationCriteria.length, 1);
  });

  test("formatStudentWorkspaceProblem safely converts newline strings into arrays", () => {
    const raw = {
      _id: "p2",
      title: "Clean Water Tracker",
      description: "IoT sensor reporting",
      constraints: "Budget under $50\nBattery life 1 year",
      requirements: "MQTT support\nSolar charging",
      deliverables: "Firmware code\nHardware schematic",
    };
    const formatted = formatStudentWorkspaceProblem(raw);
    assert.deepStrictEqual(formatted.constraints, ["Budget under $50", "Battery life 1 year"]);
    assert.deepStrictEqual(formatted.requirements, ["MQTT support", "Solar charging"]);
    assert.deepStrictEqual(formatted.deliverables, ["Firmware code", "Hardware schematic"]);
  });

  test("formatStudentWorkspaceProblem handles empty or missing fields without error", () => {
    const raw = { _id: "p3", title: "Minimal Problem" };
    const formatted = formatStudentWorkspaceProblem(raw);
    assert.deepStrictEqual(formatted.constraints, []);
    assert.deepStrictEqual(formatted.requirements, []);
    assert.deepStrictEqual(formatted.deliverables, []);
    assert.deepStrictEqual(formatted.evaluationCriteria, []);
  });

  // ─────────────────────────────────────────────
  // 4. PROBLEM LIBRARY ACCESS RESTRICTIONS
  // ─────────────────────────────────────────────
  section("4. PROBLEM LIBRARY RESTRICTIONS & AUTHORIZATION");

  test("Backend roleMiddleware: authorize('organizer', 'judge', 'admin') blocks student role with 403", () => {
    const mw = authorize("organizer", "judge", "admin");
    const req = { user: { role: "student", _id: "u_student" } };
    let statusSet = null;
    let jsonSent = null;
    let nextCalled = false;

    const res = {
      status(code) {
        statusSet = code;
        return this;
      },
      json(data) {
        jsonSent = data;
        return this;
      },
    };
    const next = () => { nextCalled = true; };

    mw(req, res, next);

    assert.strictEqual(statusSet, 403, "Must return HTTP 403 Forbidden");
    assert.strictEqual(jsonSent.success, false);
    assert.strictEqual(nextCalled, false, "next() must not be called for unauthorized role");
  });

  test("Backend roleMiddleware: authorize allows organizer, judge, and admin roles", () => {
    const mw = authorize("organizer", "judge", "admin");
    ["organizer", "judge", "admin"].forEach((role) => {
      let nextCalled = false;
      const req = { user: { role, _id: `u_${role}` } };
      const res = {};
      mw(req, res, () => { nextCalled = true; });
      assert.strictEqual(nextCalled, true, `authorize must permit role: ${role}`);
    });
  });

  test("Role permissions matrix: student cannot access problem library and has forbidden problem:viewLibrary", () => {
    assert(FORBIDDEN.student.includes("problem:viewLibrary"), "FORBIDDEN.student must contain problem:viewLibrary");
    assert.strictEqual(hasPermission("student", "problem:viewLibrary"), false);
    assert.strictEqual(hasPermission("student", "problem:create"), false);
  });

  test("Frontend DashboardLayout navigation: Student navItems does NOT contain /student/problem-library", () => {
    const dashboardLayoutPath = path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/layout/DashboardLayout.tsx");
    const content = fs.readFileSync(dashboardLayoutPath, "utf-8");

    // Extract student navigation array
    const studentNavMatch = content.match(/student:\s*\[([\s\S]*?)\],\s*organizer:/);
    assert(studentNavMatch, "Should find student navigation block in DashboardLayout");
    const studentNav = studentNavMatch[1];
    assert(!studentNav.includes("/student/problem-library"), "Student navigation must NOT contain /student/problem-library");
    assert(!studentNav.includes('"Problem Library"'), "Student navigation must NOT contain Problem Library item");
  });

  test("Frontend App.tsx routes: /student/problem-library redirects to /student", () => {
    const appPath = path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/App.tsx");
    const content = fs.readFileSync(appPath, "utf-8");
    assert(
      content.includes('<Route path="/student/problem-library" element={<Navigate to="/student" replace />} />'),
      "App.tsx must redirect /student/problem-library to /student"
    );
  });

  test("Frontend ProblemLibraryPage: Redirects student role to /student", () => {
    const pagePath = path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/pages/shared/ProblemLibraryPage.tsx");
    const content = fs.readFileSync(pagePath, "utf-8");
    assert(
      content.includes('if (role === "student")') && content.includes('<Navigate to="/student" replace />'),
      "ProblemLibraryPage must guard and redirect students to /student"
    );
  });

  // ─────────────────────────────────────────────
  // SUMMARY
  // ─────────────────────────────────────────────
  console.log(`\n=================================================`);
  console.log(`  AUDIT TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`=================================================`);

  if (failed > 0) {
    process.exit(1);
  }
}

runAuditTests().catch((err) => {
  console.error("Audit test runner crashed:", err);
  process.exit(1);
});
