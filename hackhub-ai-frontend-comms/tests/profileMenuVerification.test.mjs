import fs from "fs";
import path from "path";
import assert from "assert";

console.log("========================================================================");
console.log("🧪 TESTING: HACKHUB PROFILE MENU INTEGRATION & ACCESSIBILITY SUITE");
console.log("========================================================================");

let passed = 0;

const baseDir = fs.existsSync(path.resolve("hackhub-ai-frontend-comms"))
  ? path.resolve("hackhub-ai-frontend-comms")
  : path.resolve(".");

// 1. Verify ProfileDropdown component implementation
console.log("\n--- 1. ProfileDropdown Component Implementation ---");
{
  const profileDropdownPath = path.join(
    baseDir,
    "src/components/layout/ProfileDropdown.tsx"
  );
  assert.ok(fs.existsSync(profileDropdownPath), "ProfileDropdown.tsx must exist");
  const content = fs.readFileSync(profileDropdownPath, "utf-8");

  // Verify exported component and props
  assert.ok(content.includes("export function ProfileDropdown"), "Must export ProfileDropdown component");
  assert.ok(content.includes('variant = "pill"'), "Default variant should be pill");
  assert.ok(content.includes('variant === "avatar"'), "Must support avatar variant");
  assert.ok(content.includes('variant === "judge-pill"'), "Must support judge-pill variant");

  // Verify accessibility attributes
  assert.ok(content.includes('aria-haspopup="menu"'), "Trigger button must have aria-haspopup='menu'");
  assert.ok(content.includes('aria-expanded={open}'), "Trigger button must dynamically bind aria-expanded");
  assert.ok(content.includes('role="menu"'), "Menu dropdown container must have role='menu'");
  assert.ok(content.includes('role="menuitem"'), "Menu action links must have role='menuitem'");

  // Verify keyboard navigation & outside click handlers
  assert.ok(content.includes('e.key === "Escape"'), "Must handle Escape key to dismiss dropdown");
  assert.ok(content.includes('mousedown'), "Must attach mousedown event listener for outside click dismissal");

  // Verify role-based navigation mapping
  assert.ok(content.includes("student: ["), "Must define student navigation items");
  assert.ok(content.includes("organizer: ["), "Must define organizer navigation items");
  assert.ok(content.includes("judge: ["), "Must define judge navigation items");
  assert.ok(content.includes("admin: ["), "Must define admin navigation items");

  // Verify quick links
  assert.ok(content.includes("/student/hackathons"), "Student menu must include /student/hackathons");
  assert.ok(content.includes("/student/my-hackathons"), "Student menu must include /student/my-hackathons");
  assert.ok(content.includes("/settings`"), "Menu must link to /settings for the active role");
  assert.ok(content.includes("/organizer/hackathons"), "Organizer menu must include /organizer/hackathons");
  assert.ok(content.includes("/judge/hackathons"), "Judge menu must include /judge/hackathons");

  // Verify Sign out action
  assert.ok(content.includes("handleLogout"), "Must handle logout cleanly");
  assert.ok(content.includes("logout()"), "Must call logout from AuthContext");
  assert.ok(content.includes('navigate("/login")'), "Must navigate to /login on logout");

  console.log("  ✅ [PASS] ProfileDropdown component implements all required variants, roles, and accessibility attributes");
  passed++;
}

// 2. Verify DashboardLayout (Used on /student/hackathons, /organizer/hackathons, /judge/hackathons)
console.log("\n--- 2. DashboardLayout Profile Menu Integration ---");
{
  const dashboardLayoutPath = path.join(
    baseDir,
    "src/components/layout/DashboardLayout.tsx"
  );
  assert.ok(fs.existsSync(dashboardLayoutPath), "DashboardLayout.tsx must exist");
  const content = fs.readFileSync(dashboardLayoutPath, "utf-8");

  assert.ok(content.includes('import { ProfileDropdown } from "@/components/layout/ProfileDropdown";'), "DashboardLayout must import ProfileDropdown");
  assert.ok(content.includes('<ProfileDropdown variant="pill" />'), "DashboardLayout must render ProfileDropdown with pill variant");

  console.log("  ✅ [PASS] DashboardLayout (shared header for Hackathons listing pages) renders interactive ProfileDropdown pill");
  passed++;
}

// 3. Verify WorkspaceNavbar (Used in Student Hackathon Workspace & Hackathon Base page)
console.log("\n--- 3. WorkspaceNavbar (Student Hackathon Base) Integration ---");
{
  const workspaceNavbarPath = path.join(
    baseDir,
    "src/components/student-workspace/WorkspaceNavbar.tsx"
  );
  assert.ok(fs.existsSync(workspaceNavbarPath), "WorkspaceNavbar.tsx must exist");
  const content = fs.readFileSync(workspaceNavbarPath, "utf-8");

  assert.ok(content.includes('import { ProfileDropdown } from "@/components/layout/ProfileDropdown";'), "WorkspaceNavbar must import ProfileDropdown");
  assert.ok(content.includes('<ProfileDropdown variant="avatar" />'), "WorkspaceNavbar must render ProfileDropdown with avatar variant");

  // Ensure old direct navigate("/student/settings") on click is replaced with dropdown
  assert.ok(!content.includes('onClick={() => navigate("/student/settings")}'), "Old non-dropdown direct settings redirect must be replaced");

  console.log("  ✅ [PASS] WorkspaceNavbar renders interactive ProfileDropdown with circular avatar and dropdown menu");
  passed++;
}

// 4. Verify OrganizerWorkspaceNavbar
console.log("\n--- 4. OrganizerWorkspaceNavbar Integration ---");
{
  const organizerNavbarPath = path.join(
    baseDir,
    "src/components/organizer-workspace/OrganizerWorkspaceNavbar.tsx"
  );
  assert.ok(fs.existsSync(organizerNavbarPath), "OrganizerWorkspaceNavbar.tsx must exist");
  const content = fs.readFileSync(organizerNavbarPath, "utf-8");

  assert.ok(content.includes('import { ProfileDropdown } from "@/components/layout/ProfileDropdown";'), "OrganizerWorkspaceNavbar must import ProfileDropdown");
  assert.ok(content.includes('<ProfileDropdown variant="avatar" />'), "OrganizerWorkspaceNavbar must render ProfileDropdown");

  console.log("  ✅ [PASS] OrganizerWorkspaceNavbar renders interactive ProfileDropdown");
  passed++;
}

// 5. Verify JudgeWorkspaceNavbar
console.log("\n--- 5. JudgeWorkspaceNavbar Integration ---");
{
  const judgeNavbarPath = path.join(
    baseDir,
    "src/components/judge-workspace/JudgeWorkspaceNavbar.tsx"
  );
  assert.ok(fs.existsSync(judgeNavbarPath), "JudgeWorkspaceNavbar.tsx must exist");
  const content = fs.readFileSync(judgeNavbarPath, "utf-8");

  assert.ok(content.includes('import { ProfileDropdown } from "@/components/layout/ProfileDropdown";'), "JudgeWorkspaceNavbar must import ProfileDropdown");
  assert.ok(content.includes('<ProfileDropdown variant="judge-pill" />'), "JudgeWorkspaceNavbar must render ProfileDropdown with judge-pill variant");

  console.log("  ✅ [PASS] JudgeWorkspaceNavbar renders interactive ProfileDropdown");
  passed++;
}

// 6. Verify StudentHackathonDetailPage
console.log("\n--- 6. StudentHackathonDetailPage Integration ---");
{
  const detailPagePath = path.join(
    baseDir,
    "src/pages/student/StudentHackathonDetailPage.tsx"
  );
  assert.ok(fs.existsSync(detailPagePath), "StudentHackathonDetailPage.tsx must exist");
  const content = fs.readFileSync(detailPagePath, "utf-8");

  assert.ok(content.includes('import { ProfileDropdown } from "@/components/layout/ProfileDropdown";'), "StudentHackathonDetailPage must import ProfileDropdown");
  assert.ok(content.includes('<ProfileDropdown variant="avatar" />'), "StudentHackathonDetailPage must render ProfileDropdown");

  console.log("  ✅ [PASS] StudentHackathonDetailPage renders interactive ProfileDropdown in persistent header");
  passed++;
}

console.log("\n========================================================================");
console.log(`Summary: ${passed} Passed, 0 Failed`);
console.log("========================================================================\n");
