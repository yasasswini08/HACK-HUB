import { useMemo } from "react";
import { Clock, AlertCircle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface RegistrationTimerProps {
  registrationStatus: string;
  registrationStartAt?: string;
  registrationDeadline?: string;
  /** Server-synced remaining time in ms (from useHackathonTimer) */
  remainingMs?: number;
  className?: string;
}

function formatCountdown(ms: number): { days: string; hours: string; minutes: string; seconds: string } {
  if (ms <= 0) return { days: "00", hours: "00", minutes: "00", seconds: "00" };
  const totalSeconds = Math.floor(ms / 1000);
  const days = String(Math.floor(totalSeconds / 86400)).padStart(2, "0");
  const hours = String(Math.floor((totalSeconds % 86400) / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return { days, hours, minutes, seconds };
}

export function RegistrationTimer({
  registrationStatus,
  remainingMs = 0,
  className,
}: RegistrationTimerProps) {
  const countdown = useMemo(() => formatCountdown(remainingMs), [remainingMs]);
  const showDays = parseInt(countdown.days) > 0;

  if (registrationStatus === "open") {
    if (remainingMs <= 0) {
      return (
        <div className={cn("rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_6px_0_var(--hackhub-ink)] p-5", className)}>
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--hackhub-ink)]/60 font-[var(--font-display)]">
            <AlertCircle className="h-4 w-4" />
            Expired — Registration Closed
          </div>
        </div>
      );
    }
    return (
      <div className={cn("rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_6px_0_var(--hackhub-ink)] p-5", className)}>
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--hackhub-green-dark)] font-[var(--font-display)]">
          <Clock className="h-4 w-4" />
          Registration closes in
        </div>
        <div className="mt-3 flex items-baseline gap-1">
          {showDays && (
            <>
              <TimeUnit value={countdown.days} label="d" />
              <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
            </>
          )}
          <TimeUnit value={countdown.hours} label="h" />
          <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
          <TimeUnit value={countdown.minutes} label="m" />
          <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
          <TimeUnit value={countdown.seconds} label="s" />
        </div>
      </div>
    );
  }

  if (registrationStatus === "scheduled") {
    if (remainingMs <= 0) {
      return (
        <div className={cn("rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_6px_0_var(--hackhub-ink)] p-5", className)}>
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--hackhub-green-dark)] font-[var(--font-display)]">
            <Clock className="h-4 w-4" />
            Opening now...
          </div>
        </div>
      );
    }
    return (
      <div className={cn("rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_6px_0_var(--hackhub-ink)] p-5", className)}>
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--hackhub-blue)] font-[var(--font-display)]">
          <Clock className="h-4 w-4" />
          Registration opens in
        </div>
        <div className="mt-3 flex items-baseline gap-1">
          {showDays && (
            <>
              <TimeUnit value={countdown.days} label="d" />
              <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
            </>
          )}
          <TimeUnit value={countdown.hours} label="h" />
          <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
          <TimeUnit value={countdown.minutes} label="m" />
          <span className="text-[var(--hackhub-ink)]/30 text-lg font-bold">:</span>
          <TimeUnit value={countdown.seconds} label="s" />
        </div>
      </div>
    );
  }

  // Closed states
  const statusConfig: Record<string, { icon: React.ReactNode; label: string; color: string }> = {
    closed: { icon: <AlertCircle className="h-4 w-4" />, label: "Registration Closed", color: "text-[var(--hackhub-ink)]/50" },
    closed_early: { icon: <AlertCircle className="h-4 w-4" />, label: "Registration Closed Early", color: "text-[var(--hackhub-yellow)]" },
    full: { icon: <CheckCircle2 className="h-4 w-4" />, label: "Registration Full", color: "text-[var(--hackhub-red)]" },
  };

  const config = statusConfig[registrationStatus] || statusConfig.closed;

  return (
    <div className={cn("rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_6px_0_var(--hackhub-ink)] p-5", className)}>
      <div className={cn("flex items-center gap-2 text-sm font-bold font-[var(--font-display)]", config.color)}>
        {config.icon}
        {config.label}
      </div>
    </div>
  );
}

function TimeUnit({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-baseline gap-0.5">
      <span className="font-[var(--font-display)] text-2xl font-bold text-[var(--hackhub-ink)] tabular-nums tracking-tight">
        {value}
      </span>
      <span className="text-xs font-bold text-[var(--hackhub-orange)]">{label}</span>
    </div>
  );
}
