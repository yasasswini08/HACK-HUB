import { motion } from "framer-motion";
import {
  FileText, UserPlus, UserX, Users, Puzzle, Rocket,
  ClipboardCheck, Trophy, Flag, CheckCircle2, Circle, ArrowRight, Lock, Layers
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useMotion } from "@/components/motion/MotionConfig";
import type { DynamicLifecycleTimeline } from "@/api/reviewRounds";

const STAGES = [
  { key: "draft", label: "Draft", icon: FileText, description: "Hackathon created, configuring details" },
  { key: "registration_open", label: "Registration Open", icon: UserPlus, description: "Students can register" },
  { key: "registration_closed", label: "Registration Closed", icon: UserX, description: "Registration window ended" },
  { key: "team_finalization", label: "Team Finalization", icon: Users, description: "Forming and finalizing teams" },
  { key: "hackathon_active", label: "Hackathon Active", icon: Rocket, description: "Teams are building" },
  { key: "problem_allocation", label: "Problem Allocation", icon: Puzzle, description: "Assigning problems to teams" },
  { key: "evaluation", label: "Evaluation", icon: ClipboardCheck, description: "Judging submissions" },
  { key: "results", label: "Results", icon: Trophy, description: "Publishing outcomes" },
  { key: "completed", label: "Completed", icon: Flag, description: "Hackathon concluded" },
] as const;

interface LifecycleJourneyProps {
  currentStage: string;
  timeline?: DynamicLifecycleTimeline | null;
  /** Show transition button for organizers */
  onTransition?: (targetStage: string) => void;
  className?: string;
}

export function LifecycleJourney({ currentStage, timeline, onTransition, className }: LifecycleJourneyProps) {
  const { reducedMotion } = useMotion();
  const currentIndex = STAGES.findIndex((s) => s.key === currentStage);

  const dynamicItems = timeline
    ? [
        ...timeline.preStages.map((st, idx) => ({
          key: st.key,
          label: st.label,
          description: st.description || "",
          status: st.status,
          badgeText: st.stateLabel || st.status,
          icon: [FileText, UserPlus, UserX, Users, Rocket, Puzzle][idx] || FileText,
          transitionKey: st.key,
        })),
        ...timeline.rounds.map((r) => {
          const isComp = r.lifecycleState === "completed";
          const isAct = ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
            r.lifecycleState
          );
          const isBlk = r.lifecycleState === "blocked";
          return {
            key: `round_${r.roundNumber}`,
            label: `Round ${r.roundNumber} — ${r.title}`,
            description: `${r.evaluationMethod || "Evaluation"} · ${r.statusExplanation || ""}`,
            status: (isComp ? "completed" : isAct ? "active" : isBlk ? "blocked" : "upcoming") as
              | "completed"
              | "active"
              | "upcoming"
              | "blocked",
            badgeText: r.lifecycleState.replace(/_/g, " "),
            icon: Layers,
            transitionKey: "evaluation",
          };
        }),
        ...timeline.postStages.map((ps) => ({
          key: ps.key,
          label: ps.label,
          description: ps.description || "All configured hackathon rounds concluded.",
          status: ps.status,
          badgeText: ps.stateLabel || ps.status,
          icon: Flag,
          transitionKey: "completed",
        })),
      ]
    : STAGES.map((stage, index) => ({
        key: stage.key,
        label: stage.label,
        description: stage.description,
        status: (index < currentIndex ? "completed" : index === currentIndex ? "active" : "upcoming") as
          | "completed"
          | "active"
          | "upcoming"
          | "blocked",
        badgeText: index === currentIndex ? "Current" : index < currentIndex ? "Completed" : "Upcoming",
        icon: stage.icon,
        transitionKey: stage.key,
      }));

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
              {/* Vertical connector line — 3px dark ink */}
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

              {/* Node */}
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

              {/* Content */}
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

                {/* Transition CTA for organizers */}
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
