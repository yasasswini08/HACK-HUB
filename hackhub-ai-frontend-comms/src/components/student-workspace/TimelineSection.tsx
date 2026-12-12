import {
  Calendar,
  Clock,
  CheckCircle2,
  Circle,
  ArrowRight,
  AlertCircle,
  Lock,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { WorkspaceSection } from "./WorkspaceSidebar";

interface TimelineSectionProps {
  data: StudentWorkspaceData;
  onNavigateSection: (section: WorkspaceSection) => void;
}

export function TimelineSection({ data, onNavigateSection }: TimelineSectionProps) {
  const lifecycleStages = data?.lifecycleStages || [];
  const hackathon = data?.hackathon || ({} as any);
  const deadline = data?.deadline;

  const currentStage = lifecycleStages.find((s) => s.status === "current");

  return (
    <div className="space-y-6">
      {/* 1. Top Callout of Active Stage */}
      {currentStage && (
        <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-gradient-to-r from-orange-50 to-amber-50 p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="flex h-2.5 w-2.5 rounded-full bg-[var(--hackhub-orange)] animate-ping" />
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)]">
                  Active Lifecycle Stage
                </span>
              </div>
              <h2 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {currentStage.name}
              </h2>
              {deadline?.deadline ? (
                <p className="text-sm font-semibold text-[var(--hackhub-ink-muted)]">
                  Deadline: {new Date(deadline.deadline).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                  <span className="ml-2 text-xs font-bold text-[var(--hackhub-orange)]">
                    ({deadline.timeRemainingText || "Active"})
                  </span>
                </p>
              ) : (
                <p className="text-sm text-[--color-muted]">
                  Stage currently in progress.
                </p>
              )}
            </div>

            {currentStage.actionSection && (
              <Button
                onClick={() => onNavigateSection(currentStage.actionSection as WorkspaceSection)}
                className="gap-2 shrink-0 font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <span>{currentStage.action || "Go to Stage"}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 2. Comprehensive Timeline Stage Cards */}
      <Card className="p-6">
        <div className="mb-6">
          <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Lifecycle Timeline
          </h3>
          <p className="text-xs text-[--color-muted]">
            Detailed stage schedule and execution history for {hackathon.title}
          </p>
        </div>

        <div className="relative border-l-2 border-[var(--hackhub-ink)] ml-4 sm:ml-6 space-y-6 pl-6 sm:pl-8 py-2">
          {lifecycleStages.map((stage, idx) => {
            const isCompleted = stage.status === "completed";
            const isCurrent = stage.status === "current";
            const isBlocked = stage.status === "blocked";
            const sStart = stage.startAt || stage.startDate;
            const sEnd = stage.endAt || stage.endDate;

            return (
              <div key={stage.key} className="relative group">
                {/* Node icon on timeline spine */}
                <div
                  className={`absolute -left-[35px] sm:-left-[43px] top-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-transform ${
                    isCurrent
                      ? "bg-[var(--hackhub-orange)] text-white scale-110"
                      : isCompleted
                      ? "bg-emerald-500 text-white"
                      : isBlocked
                      ? "bg-slate-200 text-slate-600"
                      : "bg-white text-slate-400"
                  }`}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : isCurrent ? (
                    <Clock className="h-4 w-4 animate-spin" style={{ animationDuration: "10s" }} />
                  ) : isBlocked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Circle className="h-3.5 w-3.5" />
                  )}
                </div>

                {/* Stage Content Card */}
                <div
                  className={`rounded-2xl border-2 p-5 transition-all ${
                    isCurrent
                      ? "border-[var(--hackhub-ink)] bg-orange-50/50 shadow-[3px_3px_0_var(--hackhub-ink)]"
                      : isCompleted
                      ? "border-emerald-200 bg-white"
                      : isBlocked
                      ? "border-slate-300 bg-slate-100/70"
                      : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[--color-muted]">
                          Stage {idx + 1}
                        </span>
                        <Badge
                          tone={
                            isCurrent
                              ? "primary"
                              : isCompleted
                              ? "success"
                              : isBlocked
                              ? "warning"
                              : "muted"
                          }
                          className="capitalize text-[10px]"
                        >
                          {stage.stateLabel ? stage.stateLabel.replace(/_/g, " ") : stage.status}
                        </Badge>
                        {stage.evaluationMethod && (
                          <Badge tone="info" className="text-[10px]">
                            {stage.evaluationMethod}
                          </Badge>
                        )}
                      </div>
                      <h4 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-0.5">
                        {stage.name}
                      </h4>
                      {(stage.subLabel || stage.description) && (
                        <p className="text-xs text-slate-600 mt-0.5">
                          {stage.subLabel || stage.description}
                        </p>
                      )}
                    </div>

                    {stage.actionSection && !isBlocked && (
                      <Button
                        size="sm"
                        variant={isCurrent ? "primary" : "outline"}
                        onClick={() => onNavigateSection(stage.actionSection as WorkspaceSection)}
                        className="self-start sm:self-auto gap-1 text-xs"
                      >
                        <span>{stage.action || "View"}</span>
                        <ArrowRight className="h-3 w-3" />
                      </Button>
                    )}
                  </div>

                  {isBlocked && stage.blockedReason && (
                    <div className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{stage.blockedReason}</span>
                    </div>
                  )}

                  {stage.subStages && stage.subStages.length > 0 && (
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {stage.subStages.map((sub) => (
                        <div
                          key={sub.key}
                          className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                            sub.status === "completed"
                              ? "border-emerald-300 bg-emerald-50/60 text-emerald-900"
                              : sub.status === "active"
                              ? "border-[var(--hackhub-orange)] bg-orange-50/70 text-[#9A3412]"
                              : sub.status === "blocked"
                              ? "border-slate-300 bg-slate-100 text-slate-500"
                              : "border-slate-200 bg-white text-slate-600"
                          }`}
                        >
                          <div className="font-bold leading-tight">{sub.label}</div>
                          <div className="text-[10px] font-semibold opacity-80 mt-0.5">
                            {sub.stateLabel || sub.status}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Dates & Deadlines */}
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[--color-muted] pt-3 border-t border-[--color-border]">
                    {sStart && (
                      <div className="flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          Starts: {new Date(sStart).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
                        </span>
                      </div>
                    )}
                    {sEnd && (
                      <div className="flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          Ends: {new Date(sEnd).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
                        </span>
                      </div>
                    )}
                    {stage.deadline && (
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--hackhub-ink)]">
                        <Clock className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                        <span>
                          Deadline: {new Date(stage.deadline).toLocaleDateString([], { month: "short", day: "numeric" })} • {new Date(stage.deadline).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                        </span>
                      </div>
                    )}
                    {!sStart && !sEnd && !stage.deadline && (
                      <span className="text-slate-400 italic">
                        Schedule dates managed by organizer.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
