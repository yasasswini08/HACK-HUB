import {
  LayoutDashboard,
  Users,
  Sparkles,
  Gavel,
  Trophy,
  Target,
  Layers,
  X,
  CheckCircle2,
  MessageSquareHeart,
  Calendar,
  History,
  MessageSquare,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Hackathon } from "@/types";

export type JudgeWorkspaceSection =
  | "overview"
  | "mentorship"
  | "mentor-teams"
  | "mentor-queries"
  | "mentor-sessions"
  | "mentor-feedback"
  | "mentor-history"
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
  roundRole?: "mentor" | "judge" | "jury";
  openQueriesCount?: number;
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
  roundRole = "judge",
  openQueriesCount = 0,
  counts,
  mobileOpen,
  onCloseMobile,
}: JudgeWorkspaceSidebarProps) {
  const pendingCount = counts?.pendingJudgments ?? 0;
  const finalizedCount = counts?.finalizedJudgments ?? 0;
  const totalCount = counts?.assignedTeams ?? 0;
  const progressPct = totalCount > 0 ? Math.round((finalizedCount / totalCount) * 100) : 0;

  const navItems =
    roundRole === "mentor"
      ? [
          {
            id: "overview" as JudgeWorkspaceSection,
            label: "Overview",
            icon: LayoutDashboard,
            badge: null,
          },
          {
            id: "mentor-teams" as JudgeWorkspaceSection,
            label: "Assigned Teams",
            icon: Users,
            badge: (
              <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
                {totalCount}
              </span>
            ),
          },
          {
            id: "mentor-queries" as JudgeWorkspaceSection,
            label: "Team Queries",
            icon: MessageSquare,
            badge:
              openQueriesCount > 0 ? (
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700 border border-orange-200">
                  {openQueriesCount} open
                </span>
              ) : null,
          },
          {
            id: "mentor-sessions" as JudgeWorkspaceSection,
            label: "Mentorship Sessions",
            icon: Calendar,
            badge: null,
          },
          {
            id: "mentor-feedback" as JudgeWorkspaceSection,
            label: "Feedback & Suggestions",
            icon: MessageSquareHeart,
            badge: null,
          },
          {
            id: "mentor-history" as JudgeWorkspaceSection,
            label: "Mentorship History",
            icon: History,
            badge: null,
          },
          {
            id: "problems" as JudgeWorkspaceSection,
            label: "Problem Bank",
            icon: Target,
            badge: null,
          },
        ]
      : roundRole === "jury"
      ? [
          {
            id: "overview" as JudgeWorkspaceSection,
            label: "Jury Overview",
            icon: LayoutDashboard,
            badge: null,
          },
          {
            id: "submissions" as JudgeWorkspaceSection,
            label: "Assigned Finalists",
            icon: Users,
            badge: pendingCount > 0 ? (
              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700 border border-orange-200">
                {pendingCount} pending
              </span>
            ) : finalizedCount > 0 ? (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                Completed
              </span>
            ) : null,
          },
          {
            id: "scoring" as JudgeWorkspaceSection,
            label: "Final Evaluation Queue",
            icon: Gavel,
            badge: null,
          },
          {
            id: "rounds" as JudgeWorkspaceSection,
            label: "Final Rubric & Criteria",
            icon: Layers,
            badge: (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 border border-slate-200">
                {hackathon.reviewRoundsCreated}/{hackathon.numberOfRounds}
              </span>
            ),
          },
          {
            id: "problems" as JudgeWorkspaceSection,
            label: "Problem Bank",
            icon: Target,
            badge: null,
          },
        ]
      : [
          {
            id: "overview" as JudgeWorkspaceSection,
            label: "Overview",
            icon: LayoutDashboard,
            badge: null,
          },
          {
            id: "submissions" as JudgeWorkspaceSection,
            label: "Assigned Teams",
            icon: Users,
            badge: pendingCount > 0 ? (
              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700 border border-orange-200">
                {pendingCount} pending
              </span>
            ) : finalizedCount > 0 ? (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                All evaluated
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
            id: "rounds" as JudgeWorkspaceSection,
            label: "Evaluation Criteria",
            icon: Layers,
            badge: (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 border border-slate-200">
                {hackathon.reviewRoundsCreated}/{hackathon.numberOfRounds}
              </span>
            ),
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
        ];

  const content = (
    <div className="flex h-full flex-col justify-between bg-white p-4">
      <div className="space-y-6">
        {/* Workspace Brand / Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-600 text-white shadow-2xs">
              <Gavel className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {roundRole === "mentor"
                  ? "Mentor Portal"
                  : roundRole === "jury"
                  ? "Jury Portal"
                  : "Judge Portal"}
              </p>
              <p className="text-sm font-bold text-slate-900 tracking-tight">
                {roundRole === "mentor"
                  ? "Mentorship Navigation"
                  : roundRole === "jury"
                  ? "Independent Jury"
                  : "Judge Navigation"}
              </p>
            </div>
          </div>
          {mobileOpen && (
            <button
              onClick={onCloseMobile}
              className="lg:hidden flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1" aria-label="Judge Workspace Sections">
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
                  "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs sm:text-sm font-medium transition-all duration-150",
                  isActive
                    ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      isActive ? "text-purple-600" : "text-slate-400"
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
      {roundRole === "mentor" ? (
        <div className="rounded-xl border border-[#0284C7]/25 bg-[#F0F9FF] p-3 space-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-[#0284C7]">
            <MessageSquareHeart className="h-3.5 w-3.5" /> Round 1 Guidance Only
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            AI evaluates Round 1 ideas. Your mentorship guides teams cleanly without affecting scores.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span className="flex items-center gap-1.5 text-[11px]">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              {roundRole === "jury" ? "Jury Progress" : "Evaluation Progress"}
            </span>
            <span className="font-mono text-emerald-700 text-xs font-bold">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>{finalizedCount} of {totalCount} evaluated</span>
            <span>{pendingCount} remaining</span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200/90 h-[calc(100vh-4rem)] sticky top-16">
        {content}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
            onClick={onCloseMobile}
          />
          <div className="relative flex w-72 max-w-xs flex-1 flex-col bg-white shadow-xl">
            {content}
          </div>
        </div>
      )}
    </>
  );
}
