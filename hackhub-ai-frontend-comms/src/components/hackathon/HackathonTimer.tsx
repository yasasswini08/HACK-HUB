// =============================================
// HackHub AI — Server-Authoritative Countdown Timer
// =============================================
// Spec Part G: "Use server timestamps... must survive
// refresh... never reset because the browser refreshed."
//
// How this stays honest:
//   1. On each fetch of /hackathons/:id/timer, the server
//      sends its own current time (serverTime) alongside
//      the target timestamp.
//   2. We compute `offset = serverTime - Date.now()` once
//      per fetch — this is the browser's clock skew vs the
//      server.
//   3. Every tick, the displayed remaining time is
//      `target - (Date.now() + offset)`, NOT anything
//      cached client-side. A refresh just re-fetches and
//      recomputes offset — nothing about the countdown
//      lives in localStorage or component state that
//      would let it silently drift or reset.
//   4. Polling the endpoint every 30s (see
//      useHackathonTimer) also picks up organizer deadline
//      extensions automatically, without the user doing
//      anything.
// =============================================
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { useHackathonTimer } from "@/hooks/useHackathons";

function formatDuration(ms: number) {
  if (ms <= 0) return "Expired";
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function HackathonTimer({ hackathonId, variant = "hackathon" }: { hackathonId: string; variant?: "registration" | "hackathon" }) {
  const { data, isLoading } = useHackathonTimer(hackathonId);
  const [offsetMs, setOffsetMs] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());

  const timer = data?.timer;
  const segment = variant === "registration" ? timer?.registration : timer?.hackathon;

  // Recompute clock-skew offset every time fresh server
  // data arrives (including the 30s poll).
  useEffect(() => {
    if (timer?.serverTime) {
      setOffsetMs(new Date(timer.serverTime).getTime() - Date.now());
    }
  }, [timer?.serverTime]);

  // Local 1-second tick for smooth countdown between polls
  // — purely cosmetic, never the source of truth.
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (isLoading || !segment || offsetMs === null) {
    return (
      <div className="flex items-center gap-1.5 text-sm text-[--color-muted]">
        <Clock className="h-3.5 w-3.5" /> Loading timer...
      </div>
    );
  }

  if (!segment.target || !segment.label) {
    return null;
  }

  const serverNow = now + offsetMs;
  const remaining = new Date(segment.target).getTime() - serverNow;

  return (
    <div className="flex items-center gap-2 rounded-xl border border-[--color-border] bg-white px-3 py-2">
      <Clock className="h-4 w-4 text-[--color-primary]" />
      <div>
        <p className="text-xs text-[--color-muted]">{segment.label}</p>
        <p className="font-mono text-sm font-semibold text-[--color-text]">{formatDuration(remaining)}</p>
      </div>
    </div>
  );
}
