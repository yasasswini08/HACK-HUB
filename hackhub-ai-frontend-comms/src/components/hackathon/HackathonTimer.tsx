// =============================================
// HackHub AI — Server-Authoritative Countdown Timer
// =============================================
// Delegates stage mapping and countdown calculation to the
// single shared `resolveNavbarStageTimer` helper so card and
// navbar timers always display identical stage-aware state.
// =============================================
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { useHackathonTimer } from "@/hooks/useHackathons";
import { resolveNavbarStageTimer } from "@/lib/lifecycleTimer";

export function HackathonTimer({
  hackathonId,
  variant = "hackathon",
}: {
  hackathonId: string;
  variant?: "registration" | "hackathon";
}) {
  const { data, isLoading } = useHackathonTimer(hackathonId);
  const [offsetMs, setOffsetMs] = useState<number>(0);
  const [now, setNow] = useState(Date.now());

  const timer = data?.timer;

  useEffect(() => {
    if (timer?.serverTime) {
      const parsed = new Date(timer.serverTime).getTime();
      if (!Number.isNaN(parsed)) {
        setOffsetMs(parsed - Date.now());
      }
    }
  }, [timer?.serverTime]);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (isLoading || !timer) {
    return (
      <div className="flex items-center gap-1.5 text-sm text-[--color-muted]">
        <Clock className="h-3.5 w-3.5" /> Loading timer...
      </div>
    );
  }

  const serverNowMs = now + offsetMs;

  if (variant === "registration" && timer.registration?.label && timer.registration?.target) {
    const diff = Math.max(0, new Date(timer.registration.target).getTime() - serverNowMs);
    if (diff > 0) {
      const totalSeconds = Math.floor(diff / 1000);
      const d = Math.floor(totalSeconds / 86400);
      const h = Math.floor((totalSeconds % 86400) / 3600);
      const m = Math.floor((totalSeconds % 3600) / 60);
      const s = totalSeconds % 60;
      const text = d > 0 ? `${d}d ${h}h ${m}m` : h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`;
      return (
        <div className="flex items-center gap-2 rounded-xl border border-[--color-border] bg-white px-3 py-2">
          <Clock className="h-4 w-4 text-[--color-primary]" />
          <div>
            <p className="text-xs text-[--color-muted]">{timer.registration.label}</p>
            <p className="font-mono text-sm font-semibold text-[--color-text]">{text}</p>
          </div>
        </div>
      );
    }
  }

  const resolved = resolveNavbarStageTimer({
    hackathon: { lifecycleStage: timer.lifecycleStage, timezone: timer.timezone },
    serverTimer: timer,
    serverNowMs,
  });

  return (
    <div className="flex items-center gap-2 rounded-xl border border-[--color-border] bg-white px-3 py-2">
      <Clock className="h-4 w-4 text-[--color-primary]" />
      <div>
        <p className="text-xs text-[--color-muted]">{resolved.label}</p>
        <p className="font-mono text-sm font-semibold text-[--color-text]">
          {resolved.mode === "countdown" ? resolved.countdownText : resolved.statusText}
        </p>
      </div>
    </div>
  );
}
