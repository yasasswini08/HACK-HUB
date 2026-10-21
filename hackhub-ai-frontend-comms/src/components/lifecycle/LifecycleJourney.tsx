import { motion } from "framer-motion";
import {
  FileText, UserPlus, UserX, Users, Puzzle, Rocket,
  ClipboardCheck, Trophy, Flag, CheckCircle2, Circle, ArrowRight
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useMotion } from "@/components/motion/MotionConfig";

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
  /** Show transition button for organizers */
  onTransition?: (targetStage: string) => void;
  className?: string;
}

export function LifecycleJourney({ currentStage, onTransition, className }: LifecycleJourneyProps) {
  const { reducedMotion } = useMotion();
  const currentIndex = STAGES.findIndex((s) => s.key === currentStage);

  return (
    <div className={cn("relative", className)}>
      <div className="space-y-0">
        {STAGES.map((stage, index) => {
          const Icon = stage.icon;
          const isCompleted = index < currentIndex;
          const isCurrent = index === currentIndex;
          const isFuture = index > currentIndex;
          const isLast = index === STAGES.length - 1;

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
                    {/* Pulse ring */}
                    {!reducedMotion && (
                      <div className="absolute inset-0 rounded-full bg-[var(--hackhub-orange)] animate-pulse-ring" />
                    )}
                    <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--hackhub-orange)] border-3 border-[var(--hackhub-ink)] text-white shadow-[0_4px_0_var(--hackhub-ink)]">
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border-3 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)]/30">
                    <Icon className="h-4 w-4" />
                  </div>
                )}
              </div>

              {/* Content */}
              <div className={cn("flex-1 pb-8", isLast && "pb-0")}>
                <div className="flex items-center gap-3 pt-2">
                  <h3
                    className={cn(
                      "text-sm font-bold font-[var(--font-display)]",
                      isCurrent ? "text-[var(--hackhub-ink)]" :
                      isCompleted ? "text-[var(--hackhub-ink)]/70" :
                      "text-[var(--hackhub-ink)]/30"
                    )}
                  >
                    {stage.label}
                  </h3>
                  {isCurrent && (
                    <span className="rounded-full bg-[var(--hackhub-orange)] px-2.5 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider border-2 border-[var(--hackhub-ink)]">
                      Current
                    </span>
                  )}
                </div>
                <p
                  className={cn(
                    "mt-0.5 text-xs",
                    isCurrent ? "text-[var(--hackhub-ink)]/60" : "text-[var(--hackhub-ink)]/30"
                  )}
                >
                  {stage.description}
                </p>

                {/* Transition CTA for organizers */}
                {isCurrent && onTransition && index < STAGES.length - 1 && (
                  <button
                    onClick={() => onTransition(STAGES[index + 1].key)}
                    className={cn(
                      "mt-3 inline-flex items-center gap-1.5 rounded-full",
                      "bg-[var(--hackhub-orange)] border-2 border-[var(--hackhub-ink)] px-4 py-1.5",
                      "text-xs font-bold text-white shadow-[0_3px_0_var(--hackhub-ink)]",
                      "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_5px_0_var(--hackhub-ink)]",
                      "active:translate-y-[1px] active:shadow-[0_1px_0_var(--hackhub-ink)]"
                    )}
                  >
                    Move to {STAGES[index + 1].label}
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
