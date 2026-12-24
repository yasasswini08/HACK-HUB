import {
  FileText, UserPlus, UserX, Users, Puzzle, Rocket,
  CheckCircle2, ArrowRight, Lock, Layers, Trophy, Flag
} from "lucide-react";
import { cn, formatDate, resolveHackathonTimezone, resolveRoundTimezone } from "@/lib/utils";
import { useMotion } from "@/components/motion/MotionConfig";
import type { DynamicLifecycleTimeline } from "@/api/reviewRounds";

interface LifecycleJourneyProps {
  currentStage: string;
  timeline?: DynamicLifecycleTimeline | null;
  /** Show transition button for organizers */
  onTransition?: (targetStage: string) => void;
  className?: string;
}

export function LifecycleJourney({ timeline, onTransition, className }: LifecycleJourneyProps) {
  const { reducedMotion } = useMotion();

  if (!timeline) {
    return (
      <div className={cn("space-y-3 py-2", className)}>
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse border border-slate-200" />
        ))}
      </div>
    );
  }

  const preIcons = [FileText, UserPlus, UserX, Users, Rocket, Puzzle];

  type JourneyNode = {
    key: string;
    label: string;
    description: string;
    status: "completed" | "active" | "upcoming" | "blocked";
    badgeText: string;
    icon: typeof FileText;
    transitionKey: string;
    subStages?: Array<{
      key: string;
      label: string;
      stateLabel?: string;
      status: "completed" | "active" | "upcoming" | "blocked";
    }>;
  };

  const dynamicItems: JourneyNode[] = [
    ...timeline.preStages.map((st, idx) => ({
      key: st.key,
      label: st.label,
      description: st.description || "",
      status: st.status,
      badgeText: st.stateLabel || st.status,
      icon: preIcons[idx] || FileText,
      transitionKey: st.key,
    })),
    ...timeline.rounds.flatMap((r) => {
      const isComp = r.lifecycleState === "completed";
      const isAct = ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
        r.lifecycleState
      );
      const isBlk = r.lifecycleState === "blocked";
      return [
        {
          key: `round_${r.roundNumber}`,
          label: `Round ${r.roundNumber} — ${r.title}`,
          description: `${r.evaluationMethod || "Evaluation"} · ${r.statusExplanation || ""}`,
          status: (isComp ? "completed" : isAct ? "active" : isBlk ? "blocked" : "upcoming") as JourneyNode["status"],
          badgeText: r.lifecycleState.replace(/_/g, " "),
          icon: Layers,
          transitionKey: "evaluation",
          subStages: r.subStages,
        },
        {
          key: `round_${r.roundNumber}_results_stage`,
          label: r.isFinalRound
            ? `Round ${r.roundNumber} — Final Results Publication`
            : `Round ${r.roundNumber} — Results Publication`,
          description: `State: ${r.resultsPublicationLabel || "Not Ready"}${
            r.resultsPublishedAt ? ` · Published ${formatDate(r.resultsPublishedAt, true, resolveRoundTimezone(r.timezone, timeline?.timezone))}` : ""
          }`,
          status: (r.resultsPublicationStatus === "completed" || r.resultsPublicationStatus === "published"
            ? "completed"
            : r.resultsPublicationStatus === "awaiting_approval" || r.resultsPublicationStatus === "preparing"
              ? "active"
              : isBlk
                ? "blocked"
                : "upcoming") as JourneyNode["status"],
          badgeText: r.resultsPublicationLabel || "Not Ready",
          icon: Trophy,
          transitionKey: "results",
        },
      ];
    }),
    ...timeline.postStages.map((ps) => ({
      key: ps.key,
      label: ps.label,
      description: ps.description || "Final submissions, evaluation, score consolidation, and final results published.",
      status: ps.status,
      badgeText: ps.stateLabel || ps.status,
      icon: Flag,
      transitionKey: "completed",
    })),
  ];

  return (
    <div className={cn("relative", className)}>
      <div className="space-y-0">
        {dynamicItems.map((stage, index) => {
          const Icon = stage.icon;
          const isCompleted = stage.status === "completed";
          const isCurrent = stage.status === "active";
          const isBlocked = stage.status === "blocked";
          const isLast = index === dynamicItems.length - 1;

          return (
            <div key={stage.key} className="relative flex gap-4">
              {!isLast && (
                <div className="absolute left-[19px] top-10 bottom-0 w-[3px]">
                  <div
                    className={cn(
                      "h-full w-full rounded-full",
                      isCompleted ? "bg-[var(--hackhub-green-dark)]" :
                      isCurrent ? "bg-[var(--hackhub-ink)]/20" :
                      "bg-[var(--hackhub-ink)]/10"
                    )}
                  />
                </div>
              )}

              <div className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center">
                {isCompleted ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--hackhub-green)] border-3 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)]">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                ) : isCurrent ? (
                  <div className="relative">
                    {!reducedMotion && (
                      <div className="absolute inset-0 rounded-full bg-[var(--hackhub-orange)] animate-pulse-ring" />
                    )}
                    <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--hackhub-orange)] border-3 border-[var(--hackhub-ink)] text-white shadow-[0_4px_0_var(--hackhub-ink)]">
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                ) : isBlocked ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border-3 border-slate-400 bg-slate-100 text-slate-500">
                    <Lock className="h-4 w-4" />
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border-3 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)]/30">
                    <Icon className="h-4 w-4" />
                  </div>
                )}
              </div>

              <div className={cn("flex-1 pb-6", isLast && "pb-0")}>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <h3
                    className={cn(
                      "text-sm font-bold font-[var(--font-display)]",
                      isCurrent ? "text-[var(--hackhub-ink)]" :
                      isCompleted ? "text-[var(--hackhub-ink)]/80" :
                      isBlocked ? "text-slate-500" :
                      "text-[var(--hackhub-ink)]/40"
                    )}
                  >
                    {stage.label}
                  </h3>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border",
                      isCurrent
                        ? "bg-[var(--hackhub-orange)] text-white border-[var(--hackhub-ink)]"
                        : isCompleted
                        ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                        : isBlocked
                        ? "bg-slate-100 text-slate-500 border-slate-300"
                        : "bg-slate-50 text-slate-500 border-slate-200"
                    )}
                  >
                    {stage.badgeText}
                  </span>
                </div>
                <p
                  className={cn(
                    "mt-0.5 text-xs",
                    isCurrent ? "text-[var(--hackhub-ink)]/75" : "text-[var(--hackhub-ink)]/50"
                  )}
                >
                  {stage.description}
                </p>

                {stage.subStages && stage.subStages.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {stage.subStages.map((sub) => (
                      <span
                        key={sub.key}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold",
                          sub.status === "completed"
                            ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                            : sub.status === "active"
                            ? "border-[#FF6534] bg-[#FFF5F2] text-[#C2410C]"
                            : sub.status === "blocked"
                            ? "border-slate-300 bg-slate-100 text-slate-500"
                            : "border-slate-200 bg-slate-50 text-slate-500"
                        )}
                      >
                        {sub.label}
                        {sub.stateLabel ? ` (${sub.stateLabel})` : ""}
                      </span>
                    ))}
                  </div>
                )}

                {isCurrent && onTransition && index < dynamicItems.length - 1 && (
                  <button
                    onClick={() => onTransition(dynamicItems[index + 1].transitionKey)}
                    className={cn(
                      "mt-3 inline-flex items-center gap-1.5 rounded-full",
                      "bg-[var(--hackhub-orange)] border-2 border-[var(--hackhub-ink)] px-4 py-1.5",
                      "text-xs font-bold text-white shadow-[0_3px_0_var(--hackhub-ink)]",
                      "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_5px_0_var(--hackhub-ink)]",
                      "active:translate-y-[1px] active:shadow-[0_1px_0_var(--hackhub-ink)]"
                    )}
                  >
                    Move to {dynamicItems[index + 1].label}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
