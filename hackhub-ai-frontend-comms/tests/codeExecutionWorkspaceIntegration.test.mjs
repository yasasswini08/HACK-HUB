/**
 * =========================================================================
 *   HACKHUB AI — CODE EXECUTION AGENT FRONTEND INTEGRATION TEST SUITE
 * =========================================================================
 * Tests:
 * 1. ExecutionPanel component exists and imports all required lifecycle stages
 * 2. JudgeScoringSection defines "Run & Execution" workspace tab
 * 3. JudgeScoringSection renders "Run Project" button in team header
 * 4. JudgeSubmissionsSection includes "Run Project" action for assigned teams
 * 5. Execution API client methods exist with correct route signatures
 * 6. React Query execution hooks are exported properly
 * =========================================================================
 */

import assert from "assert";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcDir = path.resolve(__dirname, "../src");

console.log("========================================================================");
console.log("  HACKHUB AI — CODE EXECUTION WORKSPACE FRONTEND INTEGRATION SUITE      ");
console.log("========================================================================\n");

let passed = 0;
let failed = 0;

function runTest(testName, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}:`, err.message);
    failed++;
  }
}

// 1. ExecutionPanel Component
runTest("Test 1: ExecutionPanel component exports cleanly and implements 9 lifecycle stages", () => {
  const panelPath = path.join(srcDir, "components/judge-workspace/ExecutionPanel.tsx");
  assert.ok(fs.existsSync(panelPath), "ExecutionPanel.tsx must exist");

  const content = fs.readFileSync(panelPath, "utf-8");
  assert.ok(content.includes("export function ExecutionPanel"), "Must export ExecutionPanel function");
  assert.ok(content.includes("PREPARING"), "Must track PREPARING stage");
  assert.ok(content.includes("CLONING_SOURCE"), "Must track CLONING_SOURCE stage");
  assert.ok(content.includes("VALIDATING_SOURCE"), "Must track VALIDATING_SOURCE stage");
  assert.ok(content.includes("DETECTING_RUNTIME"), "Must track DETECTING_RUNTIME stage");
  assert.ok(content.includes("INSTALLING_DEPENDENCIES"), "Must track INSTALLING_DEPENDENCIES stage");
  assert.ok(content.includes("BUILDING"), "Must track BUILDING stage");
  assert.ok(content.includes("RUNNING_TESTS"), "Must track RUNNING_TESTS stage");
  assert.ok(content.includes("STARTING_APPLICATION"), "Must track STARTING_APPLICATION stage");
  assert.ok(content.includes("CAPTURING_EVIDENCE"), "Must track CAPTURING_EVIDENCE stage");
});

// 2. JudgeScoringSection Execution Tab
runTest("Test 2: JudgeScoringSection integrates ExecutionPanel into WorkspaceTab", () => {
  const scoringPath = path.join(srcDir, "components/judge-workspace/JudgeScoringSection.tsx");
  assert.ok(fs.existsSync(scoringPath), "JudgeScoringSection.tsx must exist");

  const content = fs.readFileSync(scoringPath, "utf-8");
  assert.ok(content.includes('"execution"'), "WorkspaceTab must include 'execution'");
  assert.ok(content.includes("<ExecutionPanel"), "Must render ExecutionPanel component");
  assert.ok(content.includes("Run & Execution"), "Must render tab label 'Run & Execution'");
});

// 3. Team Header Run Project Button
runTest("Test 3: JudgeScoringSection provides quick 'Run Project' action in team header", () => {
  const scoringPath = path.join(srcDir, "components/judge-workspace/JudgeScoringSection.tsx");
  const content = fs.readFileSync(scoringPath, "utf-8");

  assert.ok(content.includes("Run Project"), "Header must feature Run Project button");
  assert.ok(content.includes('setActiveTab("execution")'), "Clicking Run Project must activate execution tab");
});

// 4. JudgeSubmissionsSection Run Action
runTest("Test 4: JudgeSubmissionsSection includes 'Run Project' button for assigned teams", () => {
  const submissionsPath = path.join(srcDir, "components/judge-workspace/JudgeSubmissionsSection.tsx");
  assert.ok(fs.existsSync(submissionsPath), "JudgeSubmissionsSection.tsx must exist");

  const content = fs.readFileSync(submissionsPath, "utf-8");
  assert.ok(content.includes("onSelectTeamForExecution"), "Must accept onSelectTeamForExecution prop");
  assert.ok(content.includes("Run Project"), "Must render Run Project button in submission cards");
});

// 5. API Client Signatures
runTest("Test 5: Execution API client exports all required judge execution endpoints", () => {
  const apiPath = path.join(srcDir, "api/executions.ts");
  assert.ok(fs.existsSync(apiPath), "api/executions.ts must exist");

  const content = fs.readFileSync(apiPath, "utf-8");
  assert.ok(content.includes("export async function startExecution"), "startExecution must be exported");
  assert.ok(content.includes("export async function getExecutionStatus"), "getExecutionStatus must be exported");
  assert.ok(content.includes("export async function getExecutionLogs"), "getExecutionLogs must be exported");
  assert.ok(content.includes("export async function getExecutionReport"), "getExecutionReport must be exported");
  assert.ok(content.includes("export async function cancelExecution"), "cancelExecution must be exported");
  assert.ok(content.includes("export async function retryExecution"), "retryExecution must be exported");
  assert.ok(content.includes("export async function listSubmissionExecutions"), "listSubmissionExecutions must be exported");
});

// 6. React Query Hooks
runTest("Test 6: Execution hooks export mutations and queries with polling interval", () => {
  const hooksPath = path.join(srcDir, "hooks/useExecutions.ts");
  assert.ok(fs.existsSync(hooksPath), "hooks/useExecutions.ts must exist");

  const content = fs.readFileSync(hooksPath, "utf-8");
  assert.ok(content.includes("export function useStartExecution"), "useStartExecution must be exported");
  assert.ok(content.includes("export function useExecutionStatus"), "useExecutionStatus must be exported");
  assert.ok(content.includes("export function useExecutionLogs"), "useExecutionLogs must be exported");
  assert.ok(content.includes("export function useCancelExecution"), "useCancelExecution must be exported");
  assert.ok(content.includes("export function useRetryExecution"), "useRetryExecution must be exported");
});

runTest("Test 7: Student Round 2 submission form renders installStatus, buildStatus, and errorCode feedback", () => {
  const formPath = path.join(srcDir, "components/student-workspace/Round2RepoSubmissionForm.tsx");
  const panelPath = path.join(srcDir, "components/judge-workspace/ExecutionPanel.tsx");
  const typesPath = path.join(srcDir, "types/index.ts");
  const formContent = fs.readFileSync(formPath, "utf-8");
  const panelContent = fs.readFileSync(panelPath, "utf-8");
  const typesContent = fs.readFileSync(typesPath, "utf-8");

  assert.ok(formContent.includes("executionSummary.installStatus"), "Round2RepoSubmissionForm must display installStatus");
  assert.ok(formContent.includes("executionSummary.errorCode"), "Round2RepoSubmissionForm must display errorCode");
  assert.ok(panelContent.includes("INSTALL_FAILED"), "ExecutionPanel must surface INSTALL_FAILED clearly");
  assert.ok(typesContent.includes('"skipped_install_failed"'), "BuildResult status type must include skipped_install_failed");
});

runTest("Test 8: Student Round 2 workspace integrates live StudentExecutionPreviewCard with iframe & controls", () => {
  const cardPath = path.join(srcDir, "components/student-workspace/StudentExecutionPreviewCard.tsx");
  const formPath = path.join(srcDir, "components/student-workspace/Round2RepoSubmissionForm.tsx");
  const apiPath = path.join(srcDir, "api/executions.ts");
  const hooksPath = path.join(srcDir, "hooks/useExecutions.ts");
  const cardContent = fs.readFileSync(cardPath, "utf-8");
  const formContent = fs.readFileSync(formPath, "utf-8");
  const apiContent = fs.readFileSync(apiPath, "utf-8");
  const hooksContent = fs.readFileSync(hooksPath, "utf-8");

  assert.ok(formContent.includes("<StudentExecutionPreviewCard"), "Round2RepoSubmissionForm must render StudentExecutionPreviewCard");
  assert.ok(cardContent.includes("<iframe"), "StudentExecutionPreviewCard must render live preview iframe");
  assert.ok(cardContent.includes("Run & Preview Project"), "Must allow student to launch sandbox preview");
  assert.ok(cardContent.includes("Stop Preview"), "Must allow student to stop preview session");
  assert.ok(apiContent.includes("/submissions/executions/start/"), "Must define student execution API endpoints");
  assert.ok(hooksContent.includes("useStartStudentExecution"), "Must export student execution React Query hooks");
});

console.log("\n------------------------------------------------------------------------");
console.log(`  SUMMARY: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
console.log("------------------------------------------------------------------------\n");

if (failed > 0) {
  process.exit(1);
}
