import { CheckCircle2, Circle } from "lucide-react";
import { cn } from "@/lib/utils";

interface JourneyStep {
  label: string;
  completed: boolean;
  active: boolean;
}

interface HackathonJourneyProps {
  steps: JourneyStep[];
  className?: string;
}

export function HackathonJourney({ steps, className }: HackathonJourneyProps) {
  return (
    <div className={cn("flex items-center gap-2 overflow-x-auto py-2", className)}>
      {steps.map((step, i) => (
        <div key={step.label} className="flex items-center gap-2">
          {/* Step */}
          <div className="flex items-center gap-2 shrink-0">
            {step.completed ? (
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--hackhub-green)] border-2 border-[var(--hackhub-ink)]">
                <CheckCircle2 className="h-4 w-4 text-[var(--hackhub-ink)]" />
              </div>
            ) : step.active ? (
              <div className="relative">
                <div className="absolute inset-0 rounded-full bg-[var(--hackhub-orange)] animate-pulse-ring" />
                <div className="relative flex h-6 w-6 items-center justify-center rounded-full bg-[var(--hackhub-orange)] border-2 border-[var(--hackhub-ink)]">
                  <Circle className="h-3 w-3 text-white fill-white" />
                </div>
              </div>
            ) : (
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-white border-2 border-[var(--hackhub-ink)]">
                <Circle className="h-3 w-3 text-[var(--hackhub-ink)]/30" />
              </div>
            )}
            <span
              className={cn(
                "text-xs font-bold whitespace-nowrap",
                step.completed ? "text-[var(--hackhub-ink)]/70" :
                step.active ? "text-[var(--hackhub-ink)]" :
                "text-[var(--hackhub-ink)]/30"
              )}
            >
              {step.label}
            </span>
          </div>

          {/* Connector */}
          {i < steps.length - 1 && (
            <div
              className={cn(
                "h-[3px] w-6 shrink-0 rounded-full",
                step.completed ? "bg-[var(--hackhub-green-dark)]" : "bg-[var(--hackhub-ink)]/15"
              )}
            />
          )}
        </div>
      ))}
    </div>
  );
}
