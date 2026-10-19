import {
  LayoutDashboard,
  Layers,
  UserCheck,
  Users,
  Target,
  FileCode,
  Gavel,
  Sliders,
  Sparkles,
  Trophy,
  X,
  CreditCard,
  AlertTriangle,
  Calendar,
  GitBranch,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Hackathon } from "@/types";

export type OrganizerWorkspaceSection =
  | "overview"
  | "management"
  | "registrations"
  | "teams"
  | "problems"
  | "submissions"
  | "judges"
  | "evaluation-config"
  | "ai-reports"
  | "results"
  | "github-requests";

interface OrganizerWorkspaceSidebarProps {
  activeSection: OrganizerWorkspaceSection;
  onSelectSection: (section: OrganizerWorkspaceSection) => void;
  hackathon: Hackathon;
  counts?: {
    totalRegistrations: number;
    pendingPayments: number;
    totalTeams: number;
    totalProblems: number;
    assignedJudges: number;
    aiReportsCount: number;
  };
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function OrganizerWorkspaceSidebar({
  activeSection,
  onSelectSection,
  hackathon,
  counts,
  mobileOpen,
  onCloseMobile,
}: OrganizerWorkspaceSidebarProps) {
  const pendingPayments = counts?.pendingPayments ?? 0;
  const totalTeams = counts?.totalTeams ?? 0;
  const totalRegistrations = counts?.totalRegistrations ?? 0;
  const totalProblems = counts?.totalProblems ?? 0;
  const assignedJudges = counts?.assignedJudges ?? 0;
  const aiReportsCount = counts?.aiReportsCount ?? 0;

  const navItems = [
    {
      id: "overview" as OrganizerWorkspaceSection,
      label: "Overview",
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: "management" as OrganizerWorkspaceSection,
      label: "Hackathon Lifecycle & Settings",
      icon: Layers,
      badge: null,
    },
    {
      id: "registrations" as OrganizerWorkspaceSection,
      label: "Registrations & Payments",
      icon: UserCheck,
      badge: pendingPayments > 0 ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300 flex items-center gap-1">
          <CreditCard className="h-2.5 w-2.5" /> {pendingPayments} pay
        </span>
      ) : totalRegistrations > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
          {totalRegistrations}
        </span>
      ) : null,
    },
    {
      id: "teams" as OrganizerWorkspaceSection,
      label: "Teams & Members",
      icon: Users,
      badge: totalTeams > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
          {totalTeams}
        </span>
      ) : null,
    },
    {
      id: "problems" as OrganizerWorkspaceSection,
      label: "Problem Bank & Allocation",
      icon: Target,
      badge: totalProblems > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
          {totalProblems}
        </span>
      ) : null,
    },
    {
      id: "submissions" as OrganizerWorkspaceSection,
      label: "Submissions & Rounds",
      icon: FileCode,
      badge: null,
    },
    {
      id: "judges" as OrganizerWorkspaceSection,
      label: "Judges & Assignments",
      icon: Gavel,
      badge: assignedJudges > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
          {assignedJudges} judges
        </span>
      ) : (
        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 border border-rose-300">
          0 assigned
        </span>
      ),
    },
    {
      id: "evaluation-config" as OrganizerWorkspaceSection,
      label: "Evaluation Rubric & Limits",
      icon: Sliders,
      badge: null,
    },
    {
      id: "ai-reports" as OrganizerWorkspaceSection,
      label: "Autonomous AI Evaluation",
      icon: Sparkles,
      badge: aiReportsCount > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
          {aiReportsCount} reports
        </span>
      ) : null,
    },
    {
      id: "results" as OrganizerWorkspaceSection,
      label: "Results & Finalists",
      icon: Trophy,
      badge: null,
    },
    {
      id: "github-requests" as OrganizerWorkspaceSection,
      label: "GitHub Account Requests",
      icon: GitBranch,
      badge: null,
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white border-r-3 border-[var(--hackhub-ink)] w-64 lg:w-72 shrink-0 p-4">
      <div className="space-y-6">
        {/* Workspace Brand / Header */}
        <div className="flex items-center justify-between pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#FF6534] text-white shadow-[2px_2px_0_var(--hackhub-ink)]">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50">ORGANIZER WORKSPACE</p>
              <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Control Center</p>
            </div>
          </div>
          {mobileOpen && (
            <button
              onClick={onCloseMobile}
              className="lg:hidden flex h-8 w-8 items-center justify-center rounded-lg border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)]"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1.5" aria-label="Organizer Workspace Sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  if (mobileOpen) onCloseMobile();
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-bold transition-all duration-150 select-none",
                  isActive
                    ? "bg-[#FF6534] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                    : "text-[var(--hackhub-ink)]/75 hover:bg-orange-50/50 hover:text-[var(--hackhub-ink)]"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0 transition-colors",
                      isActive ? "text-white" : "text-[var(--hackhub-ink)]/60"
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </div>
                {item.badge}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Progress Card */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-3.5 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2.5">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          EVENT STATUS
        </p>
        <div className="flex items-center justify-between text-xs font-bold text-[var(--hackhub-ink)]">
          <span className="flex items-center gap-1.5 text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            Registration Open
          </span>
          <span className="font-mono text-slate-500 text-[11px]">
            {totalTeams} / 100 teams
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-100 border border-[var(--hackhub-ink)]/20 overflow-hidden">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(15, totalTeams * 10))}%` }}
          />
        </div>
        <div className="pt-1.5 border-t border-[var(--hackhub-ink)]/10 text-[11px] text-[var(--hackhub-ink)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-0.5">
            Event Timeline
          </span>
          <div className="flex items-center gap-1.5 font-semibold text-slate-700 text-xs">
            <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <span className="truncate">May 10, 2025 – Jun 10, 2025</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-black/50 backdrop-blur-sm animate-in fade-in"
          onClick={onCloseMobile}
        >
          <div
            className="relative h-full w-72 max-w-[85vw] shadow-2xl animate-in slide-in-from-left duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
