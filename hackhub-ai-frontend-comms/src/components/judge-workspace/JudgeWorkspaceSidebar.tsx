import {
  LayoutDashboard,
  Users,
  Sparkles,
  Gavel,
  Trophy,
  Target,
  Layers,
  X,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Hackathon } from "@/types";

export type JudgeWorkspaceSection =
  | "overview"
  | "submissions"
  | "ai-evaluation"
  | "scoring"
  | "results"
  | "problems"
  | "rounds";

interface JudgeWorkspaceSidebarProps {
  activeSection: JudgeWorkspaceSection;
  onSelectSection: (section: JudgeWorkspaceSection) => void;
  hackathon: Hackathon;
  counts?: {
    assignedTeams: number;
    finalizedJudgments: number;
    draftJudgments: number;
    pendingJudgments: number;
    aiReportsCount: number;
  };
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function JudgeWorkspaceSidebar({
  activeSection,
  onSelectSection,
  hackathon,
  counts,
  mobileOpen,
  onCloseMobile,
}: JudgeWorkspaceSidebarProps) {
  const pendingCount = counts?.pendingJudgments ?? 0;
  const finalizedCount = counts?.finalizedJudgments ?? 0;
  const totalCount = counts?.assignedTeams ?? 0;
  const progressPct = totalCount > 0 ? Math.round((finalizedCount / totalCount) * 100) : 0;

  const navItems = [
    {
      id: "overview" as JudgeWorkspaceSection,
      label: "Overview",
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: "submissions" as JudgeWorkspaceSection,
      label: "Assigned Teams / Submissions",
      icon: Users,
      badge: pendingCount > 0 ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">
          {pendingCount} pending
        </span>
      ) : finalizedCount > 0 ? (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 border border-emerald-300">
          All evaluated
        </span>
      ) : null,
    },
    {
      id: "ai-evaluation" as JudgeWorkspaceSection,
      label: "AI Evaluation Agent",
      icon: Sparkles,
      badge: counts?.aiReportsCount ? (
        <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-900 border border-purple-300">
          {counts.aiReportsCount} reports
        </span>
      ) : null,
    },
    {
      id: "scoring" as JudgeWorkspaceSection,
      label: "Scoring & Evaluation",
      icon: Gavel,
      badge: null,
    },
    {
      id: "results" as JudgeWorkspaceSection,
      label: "Results & Progress",
      icon: Trophy,
      badge: null,
    },
    {
      id: "problems" as JudgeWorkspaceSection,
      label: "Problem Bank",
      icon: Target,
      badge: null,
    },
    {
      id: "rounds" as JudgeWorkspaceSection,
      label: "Review Rounds",
      icon: Layers,
      badge: (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-800">
          {hackathon.reviewRoundsCreated}/{hackathon.numberOfRounds}
        </span>
      ),
    },
  ];

  const content = (
    <div className="flex h-full flex-col justify-between bg-white p-4">
      <div className="space-y-6">
        {/* Workspace Brand / Header */}
        <div className="flex items-center justify-between pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-purple-600 text-white shadow-[2px_2px_0_var(--hackhub-ink)]">
              <Gavel className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50">Workspace Portal</p>
              <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Judge Navigation</p>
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
        <nav className="space-y-1.5" aria-label="Judge Workspace Sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  onSelectSection(item.id);
                  if (mobileOpen) onCloseMobile();
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-bold transition-all duration-150 border-2",
                  isActive
                    ? "bg-purple-100 text-purple-900 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                    : "text-[var(--hackhub-ink)]/75 border-transparent hover:bg-slate-50 hover:text-[var(--hackhub-ink)]"
                )}
              >
                <div className="flex items-center gap-3">
                  <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-purple-700" : "text-[var(--hackhub-ink)]/60")} />
                  <span>{item.label}</span>
                </div>
                {item.badge}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Progress Card */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-3.5 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-[var(--hackhub-ink)]">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> My Evaluation Progress
          </span>
          <span className="font-mono text-emerald-700">{progressPct}%</span>
        </div>
        <div className="h-2 w-full rounded-full bg-white border border-[var(--hackhub-ink)]/20 overflow-hidden">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
          />
        </div>
        <p className="text-[11px] text-[var(--hackhub-ink)]/70">
          <span className="font-bold text-[var(--hackhub-ink)]">{finalizedCount}</span> of{" "}
          <span className="font-bold text-[var(--hackhub-ink)]">{totalCount}</span> submissions evaluated
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 border-r-3 border-[var(--hackhub-ink)] bg-white h-[calc(100vh-4rem)] sticky top-16 overflow-y-auto shadow-[2px_0_0_var(--hackhub-ink)]">
        {content}
      </aside>

      {/* Mobile Backdrop & Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[var(--hackhub-ink)]/60 backdrop-blur-sm" onClick={onCloseMobile} />
          <div className="relative flex w-80 max-w-[85vw] flex-col border-r-3 border-[var(--hackhub-ink)] bg-white shadow-2xl">
            {content}
          </div>
        </div>
      )}
    </>
  );
}
