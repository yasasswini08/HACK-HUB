/**
 * =========================================================================
 *   HACKHUB AI — AI-ASSISTED SOLO PARTICIPANT TEAM FORMATION
 *   & AUTOMATIC RANDOM TEAM LEADER ASSIGNMENT FRONTEND VERIFICATION SUITE
 * =========================================================================
 * Tests:
 * 1. API client defines generateAiProposals, recalculateAiProposal, applyAiProposals, and updateTeamName
 * 2. React Query hooks export useGenerateAiProposals, useRecalculateAiProposal, useApplyAiProposals
 * 3. Team & StudentWorkspaceData interfaces include isNamePending and namingStatus
 * 4. Organizer Workspace connects Open AI Matching button from Roster and Solo sections
 * 5. Organizer Workspace implements comprehensive review, editing, move member, and unmatched participants
 * 6. Configured Teams renders Team Leader badges and Naming status (Pending / Completed)
 * 7. Student Workspace TeamSection implements Section 16 Leader Team Setup & Name Submission form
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
console.log("  HACKHUB AI — AI TEAM MATCHING & LEADER WORKSPACE FRONTEND SUITE        ");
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

// 1. Teams API Client
runTest("Test 1: teamsApi implements generateAiProposals, recalculateAiProposal, and applyAiProposals", () => {
  const apiPath = path.join(srcDir, "api/teams.ts");
  assert.ok(fs.existsSync(apiPath), "api/teams.ts must exist");
  const content = fs.readFileSync(apiPath, "utf-8");

  assert.ok(content.includes("generateAiProposals:"), "Must declare generateAiProposals method");
  assert.ok(content.includes("recalculateAiProposal:"), "Must declare recalculateAiProposal method");
  assert.ok(content.includes("applyAiProposals:"), "Must declare applyAiProposals method");
  assert.ok(content.includes("updateTeamName:"), "Must declare updateTeamName method");
});

// 2. React Query Hooks
runTest("Test 2: useTeams exports useGenerateAiProposals, useRecalculateAiProposal, and useApplyAiProposals", () => {
  const hooksPath = path.join(srcDir, "hooks/useTeams.ts");
  assert.ok(fs.existsSync(hooksPath), "hooks/useTeams.ts must exist");
  const content = fs.readFileSync(hooksPath, "utf-8");

  assert.ok(content.includes("export function useGenerateAiProposals"), "Must export useGenerateAiProposals");
  assert.ok(content.includes("export function useRecalculateAiProposal"), "Must export useRecalculateAiProposal");
  assert.ok(content.includes("export function useApplyAiProposals"), "Must export useApplyAiProposals");
});

// 3. Types
runTest("Test 3: Team and StudentWorkspaceData interfaces include isNamePending and namingStatus", () => {
  const typesPath = path.join(srcDir, "types/index.ts");
  const wsTypesPath = path.join(srcDir, "api/studentWorkspace.ts");

  const typesContent = fs.readFileSync(typesPath, "utf-8");
  assert.ok(typesContent.includes("isNamePending?: boolean;"), "Team interface must declare isNamePending");
  assert.ok(typesContent.includes('namingStatus?: "pending" | "completed";'), "Team interface must declare namingStatus");

  const wsTypesContent = fs.readFileSync(wsTypesPath, "utf-8");
  assert.ok(wsTypesContent.includes("isNamePending?: boolean;"), "StudentWorkspaceData team must declare isNamePending");
  assert.ok(wsTypesContent.includes('namingStatus?: "pending" | "completed";'), "StudentWorkspaceData team must declare namingStatus");
});

// 4. Organizer Workspace Matching Workflow
runTest("Test 4: TeamFormationPanel connects AI matching actions & Solo Match with AI button", () => {
  const panelPath = path.join(srcDir, "components/organizer-workspace/TeamFormationAndFinalisation.tsx");
  assert.ok(fs.existsSync(panelPath), "TeamFormationAndFinalisation.tsx must exist");
  const content = fs.readFileSync(panelPath, "utf-8");

  assert.ok(content.includes("handleGenerateAiProposals"), "Must implement handleGenerateAiProposals");
  assert.ok(content.includes("Generate AI Proposals"), "Must include Generate AI Proposals button");
  assert.ok(content.includes("Match with AI"), "Must include Match with AI button in solo section");
});

// 5. Organizer Workspace Candidate Review & Unmatched Section
runTest("Test 5: Organizer Workspace implements candidate proposal cards, move/remove, and unmatched participants", () => {
  const panelPath = path.join(srcDir, "components/organizer-workspace/TeamFormationAndFinalisation.tsx");
  const content = fs.readFileSync(panelPath, "utf-8");

  assert.ok(content.includes("handleRemoveMemberFromProposal"), "Must implement removing member from proposed team");
  assert.ok(content.includes("handleConfirmMoveMember"), "Must implement moving member between proposed teams");
  assert.ok(content.includes("handleApproveAllValidProposals"), "Must implement Approve All Valid Proposals");
  assert.ok(content.includes("Unmatched Participants"), "Must display Unmatched Participants section");
  assert.ok(content.includes("Model Weights:"), "Must display explanatory model factor weights");
});

// 6. Configured Teams Leader and Naming Status
runTest("Test 6: Configured Teams renders Team Leader badges and team naming status", () => {
  const panelPath = path.join(srcDir, "components/organizer-workspace/TeamFormationAndFinalisation.tsx");
  const content = fs.readFileSync(panelPath, "utf-8");

  assert.ok(content.includes("Team Leader"), "Must display Team Leader badge on leader member");
  assert.ok(content.includes("Name Pending"), "Must display Name Pending badge when naming is pending");
  assert.ok(content.includes("Naming:"), "Must display Naming status indicator on team card");
});

// 7. Student Workspace TeamSection
runTest("Test 7: TeamSection displays Leader Team Setup banner and Name Submission form (Requirement 16)", () => {
  const teamSectionPath = path.join(srcDir, "components/student-workspace/TeamSection.tsx");
  assert.ok(fs.existsSync(teamSectionPath), "TeamSection.tsx must exist");
  const content = fs.readFileSync(teamSectionPath, "utf-8");

  assert.ok(
    content.includes("Choose a name for your team to complete your team setup"),
    "Must display exact actionable message for selected Team Leader"
  );
  assert.ok(content.includes("Save Team Name"), "Must provide Save Team Name action for leader");
  assert.ok(
    content.includes("Your team was formed by AI. Your Team Leader"),
    "Must display informational banner for ordinary teammates"
  );
});

console.log("\n========================================================================");
console.log(`Summary: ${passed} Passed, ${failed} Failed`);
console.log("========================================================================\n");

if (failed > 0) process.exit(1);
