import fs from "fs";
import path from "path";
import assert from "assert";

console.log("========================================================================");
console.log("🧪 TESTING: REMOVE EVALUATION RUBRIC CRITERIA SECTION (ORGANIZER WS)");
console.log("========================================================================");

let passed = 0;
let failed = 0;

const baseDir = fs.existsSync(path.resolve("hackhub-ai-frontend-comms"))
  ? path.resolve("hackhub-ai-frontend-comms")
  : path.resolve(".");

const rootDir = fs.existsSync(path.resolve("HackHub-AI-backend-comms"))
  ? path.resolve(".")
  : path.resolve("..");

// ─────────────────────────────────────────────────────────────────────────────
// 1. Evaluation Rubric Criteria Section is Completely Absent
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 1. Evaluation Rubric Criteria Section Removal ---");
try {
  const componentPath = path.join(
    baseDir,
    "src/components/organizer-workspace/OrganizerEvaluationConfigSection.tsx"
  );
  assert.ok(fs.existsSync(componentPath), "OrganizerEvaluationConfigSection.tsx must exist");
  const content = fs.readFileSync(componentPath, "utf-8");

  // Verify section heading is absent
  assert.ok(
    !content.includes("Evaluation Rubric Criteria"),
    "Section heading 'Evaluation Rubric Criteria' must be absent"
  );

  // Verify section description is absent
  assert.ok(
    !content.includes("Criteria used by human judges and recommended by the Autonomous AI Evaluation Agent"),
    "Section description must be absent"
  );

  // Verify Total Max Points and Weight indicators are absent
  assert.ok(
    !content.includes("Total Max:"),
    "Total Max Points indicator must be absent"
  );
  assert.ok(
    !content.includes("Weight:"),
    "Weight percentage indicator must be absent"
  );

  // Verify Add Criterion button is absent
  assert.ok(
    !content.includes("Add Criterion"),
    "Add Criterion button must be absent"
  );

  // Verify Criterion editor rows and inputs are absent
  assert.ok(
    !content.includes("Criterion Name"),
    "Criterion Name label must be absent"
  );
  assert.ok(
    !content.includes("Scoring Guidance & Description"),
    "Scoring Guidance & Description label must be absent"
  );
  assert.ok(
    !content.includes("Mandatory threshold"),
    "Mandatory threshold checkbox label must be absent"
  );
  assert.ok(
    !content.includes("Remove criterion"),
    "Remove criterion action must be absent"
  );
  assert.ok(
    !content.includes("Save Evaluation Rubric"),
    "Save Evaluation Rubric button must be absent"
  );

  // Verify unused criteria states and interfaces are removed
  assert.ok(
    !content.includes("interface CriterionItem"),
    "CriterionItem interface must be removed"
  );
  assert.ok(
    !content.includes("defaultCriteria"),
    "defaultCriteria state definition must be removed"
  );

  console.log("  ✅ [PASS] Entire Evaluation Rubric Criteria section and editor are completely removed");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 1:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Per-Judge Shortlist Quota and Overall Finalist Count Controls Preserved
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 2. Shortlist Quota and Finalist Count Controls Preserved ---");
try {
  const componentPath = path.join(
    baseDir,
    "src/components/organizer-workspace/OrganizerEvaluationConfigSection.tsx"
  );
  const content = fs.readFileSync(componentPath, "utf-8");

  // Per-Judge Shortlist Quota
  assert.ok(
    content.includes("Per-Judge Shortlist Quota"),
    "Per-Judge Shortlist Quota heading must be present"
  );
  assert.ok(
    content.includes("perJudgeShortlist"),
    "perJudgeShortlist state must be present"
  );
  assert.ok(
    content.includes("teams per judge"),
    "teams per judge label must be present"
  );

  // Overall Finalist Count
  assert.ok(
    content.includes("Overall Finalist Count"),
    "Overall Finalist Count heading must be present"
  );
  assert.ok(
    content.includes("overallFinalists"),
    "overallFinalists state must be present"
  );
  assert.ok(
    content.includes("total finalists overall"),
    "total finalists overall label must be present"
  );

  // Responsive Grid
  assert.ok(
    content.includes("grid gap-4 md:grid-cols-2"),
    "Responsive two-column grid must be preserved"
  );

  console.log("  ✅ [PASS] Per-Judge Shortlist Quota and Overall Finalist Count controls are intact and functional");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 2:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Navigation and Workspace Layout Preserved
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 3. Workspace Navigation & Layout Preserved ---");
try {
  const sidebarPath = path.join(
    baseDir,
    "src/components/organizer-workspace/OrganizerWorkspaceSidebar.tsx"
  );
  assert.ok(fs.existsSync(sidebarPath), "OrganizerWorkspaceSidebar.tsx must exist");
  const sidebarContent = fs.readFileSync(sidebarPath, "utf-8");

  assert.ok(
    sidebarContent.includes('id: "evaluation-config"'),
    "Sidebar must maintain evaluation-config section id"
  );
  assert.ok(
    sidebarContent.includes('label: "Evaluation Rubric & Limits"'),
    "Sidebar navigation item label 'Evaluation Rubric & Limits' must be preserved"
  );

  const managePagePath = path.join(
    baseDir,
    "src/pages/organizer/OrganizerHackathonManagePage.tsx"
  );
  const manageContent = fs.readFileSync(managePagePath, "utf-8");

  assert.ok(
    manageContent.includes('activeSection === "evaluation-config"'),
    "Manage page must render evaluation-config section"
  );
  assert.ok(
    manageContent.includes("<OrganizerEvaluationConfigSection"),
    "Manage page must render OrganizerEvaluationConfigSection"
  );

  console.log("  ✅ [PASS] Organizer workspace sidebar and manage page navigation preserved");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 3:", err.message);
  failed++;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Backend Dependencies and Other Evaluation Features Preserved
// ─────────────────────────────────────────────────────────────────────────────
console.log("\n--- 4. Backend & Autonomous AI Evaluation Preserved ---");
try {
  // Check backend model ReviewRound
  const reviewRoundModelPath = path.join(
    rootDir,
    "HackHub-AI-backend-comms/HackHub-AI/models/ReviewRound.js"
  );
  assert.ok(fs.existsSync(reviewRoundModelPath), "ReviewRound.js model must exist");
  const modelContent = fs.readFileSync(reviewRoundModelPath, "utf-8");
  assert.ok(
    modelContent.includes("evaluationCriteria"),
    "ReviewRound must still define evaluationCriteria"
  );
  assert.ok(
    modelContent.includes("criteriaApproved"),
    "ReviewRound must still define criteriaApproved"
  );

  // Check Autonomous AI Evaluation page (ScreeningCenterTab)
  const screeningTabPath = path.join(
    baseDir,
    "src/pages/organizer/ScreeningCenterTab.tsx"
  );
  assert.ok(fs.existsSync(screeningTabPath), "ScreeningCenterTab.tsx must exist");
  const screeningContent = fs.readFileSync(screeningTabPath, "utf-8");
  assert.ok(
    screeningContent.includes("approveCriteria"),
    "ScreeningCenterTab must retain criteria approval integration"
  );

  // Check review round API
  const apiPath = path.join(baseDir, "src/api/reviewRounds.ts");
  const apiContent = fs.readFileSync(apiPath, "utf-8");
  assert.ok(
    apiContent.includes("approveCriteria:"),
    "reviewRoundsApi must retain approveCriteria endpoint"
  );

  console.log("  ✅ [PASS] Shared backend models, APIs, and Autonomous AI Evaluation are preserved");
  passed++;
} catch (err) {
  console.error("  ❌ [FAIL] Test 4:", err.message);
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
}
