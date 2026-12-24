import React, { useState, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Unlock,
  Layers,
  Rocket,
  Trophy,
  Users,
  FileCheck,
} from "lucide-react";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useHackathonTimer } from "@/hooks/useHackathons";
import type { Hackathon, ReviewRound, LifecycleStage } from "@/types";
import type { WorkspaceDeadline } from "@/api/studentWorkspace";
import { cn, computeRegistrationStatus, computeRegistrationCountdown } from "@/lib/utils";
import { resolveNavbarStageTimer } from "@/lib/lifecycleTimer";

export interface HackathonStatusTimerProps {
  hackathon?: Hackathon | any;
  activeRound?: ReviewRound | null;
  reviewRounds?: ReviewRound[];
  deadline?: WorkspaceDeadline | null;
  role?: "student" | "organizer" | "judge";
  className?: string;
  variant?: "default" | "compact";
}

function getIconForStage(stageKey: string, isClosedOrStatus: boolean): React.ElementType {
  if (stageKey === "completed") return CheckCircle2;
  if (stageKey === "results") return Trophy;
  if (stageKey === "problem_allocation") return Layers;
  if (stageKey === "hackathon_active") return Rocket;
  if (stageKey === "team_finalization") return Users;
  if (stageKey === "registration_closed") return Lock;
  if (stageKey === "registration_open") return Unlock;
  if (stageKey.startsWith("round_")) return isClosedOrStatus ? Lock : Clock;
  if (stageKey === "draft") return Clock;
  return FileCheck;
}

export function HackathonStatusTimer({
  hackathon,
  activeRound: passedRound,
  reviewRounds: passedReviewRounds,
  deadline: passedDeadline,
  role = "organizer",
  className,
}: HackathonStatusTimerProps) {
  const [now, setNow] = useState<number>(Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const lastInvalidatedTargetRef = useRef<string | null>(null);
  const qc = useQueryClient();

  const hackathonId = hackathon?._id || hackathon?.id;

  const { data: roundsData } = useReviewRounds(hackathonId, {
    enabled: passedReviewRounds === undefined,
  });
  const { data: timerData } = useHackathonTimer(hackathonId);
  const reviewRounds: ReviewRound[] = passedReviewRounds ?? roundsData?.reviewRounds ?? [];

  // Anchor countdown clock strictly to server-authoritative time whenever provided
  const serverTimeStr: string | null =
    timerData?.timer?.serverTime ||
    (passedDeadline as any)?.serverTime ||
    hackathon?.serverTime ||
    (roundsData as any)?.serverTime ||
    null;

  useEffect(() => {
    if (!serverTimeStr) return;
    const parsed = new Date(serverTimeStr).getTime();
    if (!Number.isNaN(parsed)) {
      setServerOffsetMs(parsed - Date.now());
    }
  }, [serverTimeStr]);

  const serverNow = now + serverOffsetMs;
  const liveRegStatus = computeRegistrationStatus(hackathon, serverNow);
  const regCountdown = computeRegistrationCountdown(hackathon, serverNow);
  const lifecycleStage: LifecycleStage = (hackathon?.lifecycleStage as LifecycleStage) || "draft";
  const isEvaluationStage =
    lifecycleStage === "evaluation" ||
    lifecycleStage === "results" ||
    lifecycleStage === "completed" ||
    String(lifecycleStage).startsWith("round_");

  // Resolve current active round ONLY when evaluation is active or a round is explicitly active
  const activeRound =
    passedRound !== undefined
      ? passedRound && (isEvaluationStage || passedRound.status === "active")
        ? passedRound
        : null
      : reviewRounds.find((r) => r.status === "active") ||
        (hackathon?.currentReviewRound
          ? reviewRounds.find((r) => String(r._id) === String(hackathon.currentReviewRound))
          : null) ||
        (isEvaluationStage ? reviewRounds.find((r) => r.status !== "completed") || reviewRounds[0] || null : null);

  const resolved = resolveNavbarStageTimer({
    hackathon,
    activeRound,
    reviewRounds,
    deadline: passedDeadline,
    serverTimer: timerData?.timer || null,
    serverNowMs: serverNow,
    role,
  });

  // Live 1s tick + auto-invalidation when any active countdown or scheduled boundary crosses 0
  useEffect(() => {
    const regStartMs = hackathon?.registrationStartAt ? new Date(hackathon.registrationStartAt).getTime() : null;
    const regEndMs = regCountdown?.target
      ? new Date(regCountdown.target).getTime()
      : hackathon?.registrationDeadline
        ? new Date(hackathon.registrationDeadline).getTime()
        : null;
    const hackStartMs = hackathon?.hackathonStart ? new Date(hackathon.hackathonStart).getTime() : null;
    const startMs = activeRound?.startAt ? new Date(activeRound.startAt).getTime() : null;
    const endMs = activeRound?.deadline || activeRound?.endAt ? new Date(activeRound.deadline || activeRound.endAt!).getTime() : null;

    const timer = setInterval(() => {
      const tick = Date.now();
      const tickServer = tick + serverOffsetMs;
      setNow((prev) => {
        const prevServer = prev + serverOffsetMs;
        if (hackathonId) {
          const crossed =
            (regStartMs !== null && prevServer < regStartMs && tickServer >= regStartMs) ||
            (regEndMs !== null && prevServer < regEndMs && tickServer >= regEndMs) ||
            (hackStartMs !== null && prevServer < hackStartMs && tickServer >= hackStartMs) ||
            (startMs !== null && prevServer < startMs && tickServer >= startMs) ||
            (endMs !== null && prevServer < endMs && tickServer >= endMs);
          if (crossed && lastInvalidatedTargetRef.current !== `${tickServer}`) {
            lastInvalidatedTargetRef.current = `${tickServer}`;
            qc.invalidateQueries({ queryKey: ["hackathons", hackathonId] });
            qc.invalidateQueries({ queryKey: ["hackathons"] });
            qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
            qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
            qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
            qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
          }
        }
        return tick;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [
    hackathon?.registrationStartAt,
    hackathon?.registrationDeadline,
    hackathon?.hackathonStart,
    activeRound?.startAt,
    activeRound?.deadline,
    activeRound?.endAt,
    hackathonId,
    serverOffsetMs,
    qc,
  ]);

  const StatusIcon = getIconForStage(resolved.stageKey, resolved.mode === "status");

  const toneStyles: Record<string, string> = {
    green: "bg-emerald-100 text-emerald-800 border-emerald-300",
    orange: "bg-[#FF4D26] text-white border-[#FF4D26] shadow-xs",
    amber: "bg-amber-100 text-amber-900 border-amber-300",
    blue: "bg-sky-100 text-sky-800 border-sky-300",
    purple: "bg-purple-100 text-purple-800 border-purple-200",
    gray: "bg-gray-100 text-gray-700 border-gray-300",
  };

  const countdownToneStyle = resolved.isUrgent
    ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs animate-pulse"
    : resolved.isCompleted
    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
    : resolved.mode === "status"
    ? "border-slate-300 bg-slate-50 text-slate-700"
    : "border-amber-300/80 bg-amber-50/70 text-amber-900 shadow-2xs";

  const pillOneLabel = resolved.mode === "countdown" ? resolved.label : resolved.badgeLabel;

  return (
    <div
      className={cn("flex items-center gap-2 flex-wrap sm:flex-nowrap", className)}
      role="region"
      aria-label="Hackathon Status and Countdown Timer"
      data-registration-status={liveRegStatus}
    >
      {/* 1. Stage-Aware Label / Status Pill */}
      <div
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border transition-colors select-none shrink-0",
          toneStyles[resolved.tone] || toneStyles.gray
        )}
        title={`Current Stage: ${resolved.badgeLabel}`}
      >
        <StatusIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate max-w-[160px] sm:max-w-[220px]">{pillOneLabel}</span>
      </div>

      {/* 2. Server-Authoritative Live Countdown / Status Pill */}
      <div
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-mono font-bold border transition-colors select-none shrink-0",
          countdownToneStyle
        )}
        title={resolved.accessibleLabel}
        aria-live="polite"
      >
        {resolved.isUrgent ? (
          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 animate-pulse shrink-0" />
        ) : resolved.isCompleted ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        ) : (
          <Clock
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              resolved.mode === "countdown" ? "text-amber-600 animate-pulse" : "text-slate-500"
            )}
          />
        )}
        <span className="truncate max-w-[160px] sm:max-w-[240px]">
          {resolved.mode === "countdown" ? resolved.countdownText : resolved.statusText}
        </span>
      </div>
    </div>
  );
}
