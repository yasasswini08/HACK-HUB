import {
  Home,
  Calendar,
  Users,
  Target,
  Rocket,
  BookOpen,
  Megaphone,
  Scale,
  Trophy,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

export type WorkspaceSection =
  | "overview"
  | "timeline"
  | "team"
  | "problem"
  | "base"
  | "resources"
  | "announcements"
  | "judges"
  | "results";

interface WorkspaceSidebarProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  workspaceData?: StudentWorkspaceData;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function WorkspaceSidebar({
  activeSection,
  onSelectSection,
  workspaceData,
  mobileOpen,
  onCloseMobile,
}: WorkspaceSidebarProps) {
  const announcementsCount = workspaceData?.announcements?.length || 0;
  const teamStatus = workspaceData?.team ? "Ready" : "Pending";
  const submissionStatus = workspaceData?.submission?.status;
  const authInfo = workspaceData?.submissionAuthorization;
  const isTeamLeader = Boolean(authInfo?.isLeader ?? workspaceData?.isLeader ?? workspaceData?.team?.isLeader);
  const isDelegatedMember = Boolean(!isTeamLeader && authInfo?.isDelegated);
  const leaderName = authInfo?.leaderName || workspaceData?.team?.leader?.name || "Team Leader";

  const navItems = [
    {
      id: "overview" as WorkspaceSection,
      label: "Overview",
      icon: Home,
      badge: null,
    },
    {
      id: "timeline" as WorkspaceSection,
      label: "Timeline & Status",
      icon: Calendar,
      badge: null,
    },
    {
      id: "team" as WorkspaceSection,
      label: "Team Details",
      icon: Users,
      badge: (
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
            workspaceData?.team
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-800"
          }`}
        >
          {teamStatus}
        </span>
      ),
    },
    {
      id: "problem" as WorkspaceSection,
      label: "Problem Statement",
      icon: Target,
      badge: workspaceData?.problem ? (
        <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
          Assigned
        </span>
      ) : null,
    },
    {
      id: "base" as WorkspaceSection,
      label: "Hackathon Base",
      icon: Rocket,
      badge: submissionStatus ? (
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
            submissionStatus === "submitted"
              ? "bg-emerald-100 text-emerald-800"
              : "bg-slate-100 text-slate-700"
          }`}
        >
          {submissionStatus}
        </span>
      ) : null,
    },
    {
      id: "resources" as WorkspaceSection,
      label: "Resources",
      icon: BookOpen,
      badge:
        (workspaceData?.hackathon?.resources?.length || 0) > 0 ? (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
            {workspaceData?.hackathon?.resources?.length}
          </span>
        ) : null,
    },
    {
      id: "announcements" as WorkspaceSection,
      label: "Announcements",
      icon: Megaphone,
      badge:
        announcementsCount > 0 ? (
          <span className="rounded-full bg-[var(--hackhub-orange)] px-2 py-0.5 text-[10px] font-bold text-white">
            {announcementsCount}
          </span>
        ) : null,
    },
    {
      id: "judges" as WorkspaceSection,
      label: "Connect with Judges",
      icon: Scale,
      badge:
        (workspaceData?.judges?.length || 0) > 0 ? (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
            {workspaceData?.judges?.length}
          </span>
        ) : null,
    },
    {
      id: "results" as WorkspaceSection,
      label: "Results",
      icon: Trophy,
      badge: workspaceData?.results?.published ? (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
          Live
        </span>
      ) : null,
    },
  ];

  const handleSelect = (id: WorkspaceSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[var(--hackhub-white)] p-3.5">
      <div className="space-y-2">
        <div className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          STUDENT DASHBOARD
        </div>
        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelect(item.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs sm:text-sm font-bold transition-all duration-150 text-left",
                  isActive
                    ? "border-2 border-[var(--hackhub-ink)] bg-[#FF6534] text-white shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] hover:translate-x-0.5"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-white" : "text-[var(--hackhub-ink)]")} />
                  <span className="truncate">{item.label}</span>
                </div>
                {item.badge && <div className="ml-2 shrink-0">{item.badge}</div>}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Mini status card at sidebar footer */}
      {workspaceData?.team && (
        <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-3.5 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            TEAM INFORMATION
          </p>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-[#FF6534] border border-orange-200">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--hackhub-ink)]">
                {workspaceData.team.teamName}
              </p>
              <p className="text-[11px] text-slate-500">
                {workspaceData.team.members?.length || 0} members
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
              Active
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold",
                isTeamLeader
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : isDelegatedMember
                  ? "border-blue-300 bg-blue-50 text-blue-800"
                  : "border-slate-300 bg-slate-100 text-slate-700"
              )}
            >
              {isTeamLeader
                ? "Team Leader"
                : isDelegatedMember
                ? "Delegated Submitter"
                : "Team Member"}
            </span>
          </div>
          <div className="border-t border-slate-100 pt-2 text-[11px] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-medium">Permission:</span>
              <span className="font-bold text-[var(--hackhub-ink)]">
                {isTeamLeader
                  ? "Direct Submit"
                  : isDelegatedMember
                  ? "Draft + Approval Req."
                  : "View Only"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-medium">Leader:</span>
              <span className="font-semibold text-slate-700 truncate">{leaderName}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)]">
        <div className="sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">
          {sidebarContent}
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm lg:hidden"
          onClick={onCloseMobile}
        >
          <div
            className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] shadow-2xl transition-transform"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-16 items-center justify-between border-b-3 border-[var(--hackhub-ink)] px-4">
              <span className="font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Hackathon Workspace
              </span>
              <button
                onClick={onCloseMobile}
                className="rounded-lg border-2 border-[var(--hackhub-ink)] p-1 text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-[calc(100vh-4rem)] overflow-y-auto">
              {sidebarContent}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
