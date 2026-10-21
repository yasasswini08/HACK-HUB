import fs from "fs";
import path from "path";
import assert from "assert";

console.log("========================================================================");
console.log("🧪 TESTING: REMOVE PROBLEM LIBRARY FROM STUDENT WORKSPACE (FRONTEND)");
console.log("========================================================================");

let passed = 0;
let failed = 0;

const baseDir = fs.existsSync(path.resolve("hackhub-ai-frontend-comms"))
  ? path.resolve("hackhub-ai-frontend-comms")
  : path.resolve(".");

// ─────────────────────────────────────────────────────────────────────────────
// 1. Problem Library is absent from Student Workspace navigation
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 1. Student Workspace Navigation & DashboardLayout ---");
try {
  const dashboardLayoutPath = path.join(baseDir, "src/components/layout/DashboardLayout.tsx");
  assert.ok(fs.existsSync(dashboardLayoutPath), "DashboardLayout.tsx must exist");
  const layoutContent = fs.readFileSync(dashboardLayoutPath, "utf-8");

  // Extract student nav items
  const studentNavMatch = layoutContent.match(/student:\s*\[([\s\S]*?)\]\s*,/);
  assert.ok(studentNavMatch, "student nav items must be defined in DashboardLayout");
  const studentNavBlock = studentNavMatch[1];

  // Must NOT include problem library
  assert.ok(
    !studentNavBlock.includes("/student/problem-library"),
    "Student nav must NOT include /student/problem-library link"
  );
  assert.ok(
    !studentNavBlock.includes("Problem Library"),
    "Student nav must NOT include Problem Library label"
  );

  // Student Workspace Sidebar
  const workspaceSidebarPath = path.join(baseDir, "src/components/student-workspace/WorkspaceSidebar.tsx");
  assert.ok(fs.existsSync(workspaceSidebarPath), "WorkspaceSidebar.tsx must exist");
  const sidebarContent = fs.readFileSync(workspaceSidebarPath, "utf-8");

  assert.ok(
    !sidebarContent.includes("Problem Library"),
    "WorkspaceSidebar must NOT contain Problem Library"
  );
  assert.ok(
    sidebarContent.includes('label: "Problem Statement"'),
    "WorkspaceSidebar must label section as 'Problem Statement'"
  );

  console.log("  ✅ [PASS] Problem Library is absent from Student navigation and sidebar");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 1:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Students cannot access restricted Problem Library routes directly
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 2. Direct Route Access Prevention ---");
try {
  const appPath = path.join(baseDir, "src/App.tsx");
  assert.ok(fs.existsSync(appPath), "App.tsx must exist");
  const appContent = fs.readFileSync(appPath, "utf-8");

  // Verify /student/problem-library redirects to /student
  assert.ok(
    appContent.includes('<Route path="/student/problem-library" element={<Navigate to="/student" replace />} />'),
    "Direct route /student/problem-library must redirect to /student"
  );

  // Verify ProblemLibraryPage itself guards against student role
  const pagePath = path.join(baseDir, "src/pages/shared/ProblemLibraryPage.tsx");
  assert.ok(fs.existsSync(pagePath), "ProblemLibraryPage.tsx must exist");
  const pageContent = fs.readFileSync(pagePath, "utf-8");

  assert.ok(
    pageContent.includes('if (role === "student")'),
    "ProblemLibraryPage must check if role === 'student'"
  );
  assert.ok(
    pageContent.includes('<Navigate to="/student" replace />'),
    "ProblemLibraryPage must redirect students to /student"
  );

  console.log("  ✅ [PASS] Direct route access to Problem Library redirects student users");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 2:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Organizers retain access to the Problem Library
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 3. Organizer Problem Library Access Preserved ---");
try {
  const dashboardLayoutPath = path.join(baseDir, "src/components/layout/DashboardLayout.tsx");
  const layoutContent = fs.readFileSync(dashboardLayoutPath, "utf-8");

  // Organizer nav items
  const organizerNavMatch = layoutContent.match(/organizer:\s*\[([\s\S]*?)\]\s*,/);
  assert.ok(organizerNavMatch, "organizer nav items must be defined in DashboardLayout");
  assert.ok(
    organizerNavMatch[1].includes("/organizer/problem-library"),
    "Organizer nav must include /organizer/problem-library"
  );
  assert.ok(
    organizerNavMatch[1].includes("Problem Library"),
    "Organizer nav must include 'Problem Library' label"
  );

  // Judge and Admin nav items
  const judgeNavMatch = layoutContent.match(/judge:\s*\[([\s\S]*?)\]\s*,/);
  assert.ok(judgeNavMatch[1].includes("/judge/problem-library"), "Judge nav must include /judge/problem-library");

  const adminNavMatch = layoutContent.match(/admin:\s*\[([\s\S]*?)\]\s*,/);
  assert.ok(adminNavMatch[1].includes("/admin/problem-library"), "Admin nav must include /admin/problem-library");

  // App routes
  const appPath = path.join(baseDir, "src/App.tsx");
  const appContent = fs.readFileSync(appPath, "utf-8");
  assert.ok(
    appContent.includes('<Route path="/organizer/problem-library" element={<ProblemLibraryPage />} />'),
    "Organizer route for problem library must be preserved"
  );

  console.log("  ✅ [PASS] Organizers, judges, and admins retain full access to Problem Library");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 3:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Assigned students can access their own problem statement
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 4. Assigned Student Problem Statement Rendering ---");
try {
  const problemSectionPath = path.join(baseDir, "src/components/student-workspace/ProblemSection.tsx");
  assert.ok(fs.existsSync(problemSectionPath), "ProblemSection.tsx must exist");
  const sectionContent = fs.readFileSync(problemSectionPath, "utf-8");

  // Check allocated problem header and details
  assert.ok(
    sectionContent.includes("Allocated Problem"),
    "ProblemSection must display 'Allocated Problem' badge"
  );
  assert.ok(
    sectionContent.includes("problem.title"),
    "ProblemSection must display assigned problem title"
  );
  assert.ok(
    sectionContent.includes("problem.description"),
    "ProblemSection must display problem description"
  );
  assert.ok(
    sectionContent.includes("Start Project Submission"),
    "ProblemSection must provide submission action"
  );

  console.log("  ✅ [PASS] Assigned problem statement rendering and submission actions verified");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 4:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Unassigned students see the correct empty state
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 5. Unassigned Student Empty State ---");
try {
  const problemSectionPath = path.join(baseDir, "src/components/student-workspace/ProblemSection.tsx");
  const sectionContent = fs.readFileSync(problemSectionPath, "utf-8");

  // Verify empty state checks
  assert.ok(
    sectionContent.includes("if (!problem)"),
    "ProblemSection must have a guard when problem is not assigned"
  );
  assert.ok(
    sectionContent.includes("Problem Statement Not Yet Assigned"),
    "ProblemSection must display 'Problem Statement Not Yet Assigned' headline"
  );
  assert.ok(
    sectionContent.includes("The organizer has not assigned a problem statement to your team yet"),
    "ProblemSection must explain organizer has not assigned problem statement yet"
  );
  assert.ok(
    !sectionContent.includes("ProblemLibraryBrowser"),
    "ProblemSection must NOT display or import ProblemLibraryBrowser"
  );

  console.log("  ✅ [PASS] Unassigned empty state headline and explanation verified without library leakage");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 5:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n========================================================================");
console.log(`Summary: ${passed} Passed, ${failed} Failed`);
console.log("========================================================================");

if (failed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
