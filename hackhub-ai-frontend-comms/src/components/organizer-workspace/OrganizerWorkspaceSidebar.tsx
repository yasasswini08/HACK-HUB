import {
  LayoutDashboard,
  Settings,
  Users,
  Layers,
  Gavel,
  Trophy,
  X,
  CreditCard,
  Calendar,
} from "lucide-react";
import { cn, formatDate, computeRegistrationStatus, resolveHackathonTimezone } from "@/lib/utils";
import type { Hackathon } from "@/types";

export type OrganizerWorkspaceSection =
  | "overview"
  | "configuration"
  | "participants-teams"
  | "rounds-submissions"
  | "evaluation"
  | "results-finalists";

interface OrganizerWorkspaceSidebarProps {
  activeSection: OrganizerWorkspaceSection;
  onSelectSection: (section: OrganizerWorkspaceSection) => void;
  hackathon: Hackathon;
  counts?: {
    totalRegistrations: number;
    pendingPayments: number;
    pendingGithubRequests?: number;
    totalTeams: number;
    totalProblems: number;
    totalRounds?: number;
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
  const pendingGithub = counts?.pendingGithubRequests ?? 0;
  const totalTeams = counts?.totalTeams ?? 0;
  const totalRegistrations = counts?.totalRegistrations ?? hackathon.registrationCount ?? 0;
  const totalRounds = counts?.totalRounds ?? hackathon.numberOfRounds ?? 0;
  const assignedJudges = counts?.assignedJudges ?? 0;
  const pendingParticipantsBadge = pendingPayments + pendingGithub;

  const navItems = [
    {
      id: "overview" as OrganizerWorkspaceSection,
      label: "Overview",
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: "configuration" as OrganizerWorkspaceSection,
      label: "Hackathon Configuration",
      icon: Settings,
      badge: null,
    },
    {
      id: "participants-teams" as OrganizerWorkspaceSection,
      label: "Participants & Teams",
      icon: Users,
      badge: pendingParticipantsBadge > 0 ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300 flex items-center gap-1 shrink-0">
          <CreditCard className="h-2.5 w-2.5" /> {pendingParticipantsBadge} action{pendingParticipantsBadge > 1 ? "s" : ""}
        </span>
      ) : totalTeams > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30 shrink-0">
          {totalTeams} teams
        </span>
      ) : totalRegistrations > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30 shrink-0">
          {totalRegistrations}
        </span>
      ) : null,
    },
    {
      id: "rounds-submissions" as OrganizerWorkspaceSection,
      label: "Rounds & Submissions",
      icon: Layers,
      badge: totalRounds > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30 shrink-0">
          {totalRounds} rd{totalRounds > 1 ? "s" : ""}
        </span>
      ) : null,
    },
    {
      id: "evaluation" as OrganizerWorkspaceSection,
      label: "Evaluation",
      icon: Gavel,
      badge: assignedJudges > 0 ? (
        <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30 shrink-0">
          {assignedJudges} judge{assignedJudges > 1 ? "s" : ""}
        </span>
      ) : (
        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 border border-rose-300 shrink-0">
          0 judges
        </span>
      ),
    },
    {
      id: "results-finalists" as OrganizerWorkspaceSection,
      label: "Results & Finalists",
      icon: Trophy,
      badge: null,
    },
  ];

  const regCapacityPct =
    hackathon.maxRegistrations > 0
      ? Math.min(100, Math.round((totalRegistrations / hackathon.maxRegistrations) * 100))
      : 0;

  const effectiveTz = resolveHackathonTimezone((hackathon as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(hackathon);

  const regStatusLabel =
    liveRegStatus === "open"
      ? "Registration Open"
      : liveRegStatus === "scheduled"
      ? "Registration Upcoming"
      : liveRegStatus === "full"
      ? "Capacity Full"
      : "Registration Closed";

  const regStatusColor =
    liveRegStatus === "open"
      ? "text-emerald-700"
      : liveRegStatus === "scheduled"
      ? "text-[#0284C7]"
      : "text-slate-600";

  const regDotColor =
    liveRegStatus === "open"
      ? "bg-emerald-500 animate-pulse"
      : liveRegStatus === "scheduled"
      ? "bg-[#0284C7]"
      : "bg-slate-400";

  const timelineText =
    hackathon.hackathonStart && hackathon.hackathonEnd
      ? `${formatDate(hackathon.hackathonStart, false, effectiveTz)} – ${formatDate(hackathon.hackathonEnd, false, effectiveTz)}`
      : hackathon.hackathonStart
      ? `Starts ${formatDate(hackathon.hackathonStart, false, effectiveTz)}`
      : hackathon.registrationDeadline
      ? `Reg closes ${formatDate(hackathon.registrationDeadline, false, effectiveTz)}`
      : "Schedule not set";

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

        {/* Navigation Links (Exactly 6 Primary Sections) */}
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
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-xs font-bold transition-all duration-150 select-none",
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
          <span className={cn("flex items-center gap-1.5", regStatusColor)}>
            <span className={cn("h-2 w-2 rounded-full", regDotColor)} />
            {regStatusLabel}
          </span>
          <span className="font-mono text-slate-500 text-[11px]">
            {totalRegistrations} / {hackathon.maxRegistrations}
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-100 border border-[var(--hackhub-ink)]/20 overflow-hidden">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-500"
            style={{ width: `${Math.max(regCapacityPct, totalRegistrations > 0 ? 8 : 0)}%` }}
          />
        </div>
        <div className="pt-1.5 border-t border-[var(--hackhub-ink)]/10 text-[11px] text-[var(--hackhub-ink)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-0.5">
            Event Timeline
          </span>
          <div className="flex items-center gap-1.5 font-semibold text-slate-700 text-xs">
            <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <span className="truncate">{timelineText}</span>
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
