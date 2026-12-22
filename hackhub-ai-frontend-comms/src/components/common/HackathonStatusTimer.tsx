import React, { useState, useEffect } from "react";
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
  Flag,
  FileCheck,
} from "lucide-react";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import type { Hackathon, ReviewRound, LifecycleStage } from "@/types";
import type { WorkspaceDeadline } from "@/api/studentWorkspace";
import {
  cn,
  computeRegistrationStatus,
  computeRegistrationCountdown,
  formatDateTimeWithTz,
  formatDurationCompact,
  resolveHackathonTimezone,
} from "@/lib/utils";

export interface HackathonStatusTimerProps {
  hackathon?: Hackathon | any;
  activeRound?: ReviewRound | null;
  reviewRounds?: ReviewRound[];
  deadline?: WorkspaceDeadline | null;
  role?: "student" | "organizer" | "judge";
  className?: string;
  variant?: "default" | "compact";
}

export function HackathonStatusTimer({
  hackathon,
  activeRound: passedRound,
  reviewRounds: passedReviewRounds,
  deadline: passedDeadline,
  role = "organizer",
  className,
  variant = "default",
}: HackathonStatusTimerProps) {
  // Live tick every second for real-time countdown updates
  const [now, setNow] = useState<number>(Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const qc = useQueryClient();

  const hackathonId = hackathon?._id || hackathon?.id;
  const effectiveTz = resolveHackathonTimezone(hackathon?.timezone);

  // Skip fetching /review-rounds when caller already supplies reconciled rounds (e.g. Student Workspace)
  const { data: roundsData } = useReviewRounds(hackathonId, {
    enabled: passedReviewRounds === undefined,
  });
  const reviewRounds: ReviewRound[] = passedReviewRounds ?? roundsData?.reviewRounds ?? [];

  // Anchor countdown clock to server-authoritative time whenever provided
  const serverTimeStr: string | null =
    hackathon?.serverTime ||
    (passedDeadline as any)?.serverTime ||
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

  // Lifecycle Stage
  const lifecycleStage: LifecycleStage = hackathon?.lifecycleStage || "draft";
  const status: string = hackathon?.status || "upcoming";
  const isEvaluationStage =
    lifecycleStage === "evaluation" ||
    lifecycleStage === "results" ||
    lifecycleStage === "completed";

  // Determine active round — NEVER grab an upcoming Round 1 during registration/pre-evaluation
  const activeRound =
    passedRound !== undefined
      ? passedRound
      : reviewRounds.find((r) => r.status === "active") ||
        (hackathon?.currentReviewRound
          ? reviewRounds.find((r) => r._id === hackathon.currentReviewRound)
          : null) ||
        (isEvaluationStage
          ? reviewRounds.find((r) => r.status === "completed") || reviewRounds[0] || null
          : null);

  useEffect(() => {
    const regStartMs = hackathon?.registrationStartAt ? new Date(hackathon.registrationStartAt).getTime() : null;
    const regEndMs = hackathon?.registrationDeadline ? new Date(hackathon.registrationDeadline).getTime() : null;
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
            (startMs !== null && prevServer < startMs && tickServer >= startMs) ||
            (endMs !== null && prevServer < endMs && tickServer >= endMs);
          if (crossed) {
            qc.invalidateQueries({ queryKey: ["hackathons", hackathonId] });
            qc.invalidateQueries({ queryKey: ["hackathons"] });
            qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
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
    activeRound?.startAt,
    activeRound?.deadline,
    activeRound?.endAt,
    hackathonId,
    serverOffsetMs,
    qc,
  ]);

  const liveRegStatus = computeRegistrationStatus(hackathon, serverNow);
  const regCountdown = computeRegistrationCountdown(hackathon, serverNow);

  // ─────────────────────────────────────────────
  // 1. STATUS BADGE DERIVATION
  // ─────────────────────────────────────────────
  interface StatusBadgeData {
    label: string;
    tone: "green" | "orange" | "amber" | "gray" | "blue" | "purple";
    icon: React.ElementType;
  }

  const getStatusBadge = (): StatusBadgeData => {
    // 1. Results Stage / Completed
    if (lifecycleStage === "completed" || status === "completed") {
      return {
        label: "Results Announced",
        tone: "green",
        icon: Trophy,
      };
    }
    if (lifecycleStage === "results" || passedDeadline?.isResultsPublishingSoon) {
      return {
        label: "Results Upcoming",
        tone: "purple",
        icon: Trophy,
      };
    }

    // 2. Evaluation / Active Round Stage
    if (
      lifecycleStage === "evaluation" ||
      (activeRound && (activeRound.status === "active" || activeRound.status === "completed"))
    ) {
      if (activeRound) {
        if (activeRound.status === "completed") {
          return {
            label: `Round ${activeRound.roundNumber} Completed`,
            tone: "green",
            icon: CheckCircle2,
          };
        }

        if (activeRound.isPublished || (activeRound as any).resultsPublished || (activeRound as any).lifecycleState === "results_published") {
          return {
            label: `Round ${activeRound.roundNumber} Results Published`,
            tone: "green",
            icon: Trophy,
          };
        }

        if ((activeRound as any).lifecycleState === "qualification_pending") {
          return {
            label: `Round ${activeRound.roundNumber} Results Review`,
            tone: "purple",
            icon: Trophy,
          };
        }

        const roundStartMs = activeRound.startAt ? new Date(activeRound.startAt).getTime() : null;
        const roundEndMs = activeRound.deadline || activeRound.endAt ? new Date(activeRound.deadline || activeRound.endAt!).getTime() : null;
        const isManuallyOpened = Boolean((activeRound as any).manualOpenOverride);
        const isFutureOpening = roundStartMs !== null && serverNow < roundStartMs && !isManuallyOpened;
        const isPassedDeadline = roundEndMs !== null && serverNow >= roundEndMs;

        if (isFutureOpening) {
          return {
            label: `Round ${activeRound.roundNumber} Submissions Scheduled`,
            tone: "amber",
            icon: Clock,
          };
        }
        if (isPassedDeadline) {
          return {
            label: `Round ${activeRound.roundNumber} Submissions Closed`,
            tone: "amber",
            icon: Lock,
          };
        }
        if (activeRound.submissionStatus === "open") {
          return {
            label: `Round ${activeRound.roundNumber} Submissions Open`,
            tone: "orange",
            icon: Unlock,
          };
        }
        if (activeRound.submissionStatus === "closed") {
          if (role === "judge") {
            return {
              label: `Round ${activeRound.roundNumber} Evaluation`,
              tone: "purple",
              icon: Clock,
            };
          }
          return {
            label: `Round ${activeRound.roundNumber} Submissions Closed`,
            tone: "amber",
            icon: Lock,
          };
        }
      }

      if (role === "judge") {
        return {
          label: "Ongoing",
          tone: "orange",
          icon: Clock,
        };
      }
      return {
        label: "Round Active",
        tone: "amber",
        icon: Clock,
      };
    }

    // 3. Problem Allocation
    if (lifecycleStage === "problem_allocation") {
      return {
        label: "Problem Allocation",
        tone: "blue",
        icon: Layers,
      };
    }

    // 4. Hackathon Active
    if (lifecycleStage === "hackathon_active") {
      return {
        label: "Hackathon Active",
        tone: "orange",
        icon: Rocket,
      };
    }

    // 5. Team Finalization
    if (lifecycleStage === "team_finalization") {
      return {
        label: "Team Finalization",
        tone: "orange",
        icon: Users,
      };
    }

    // 6. Registration Window (single authoritative calculation from timestamps)
    if (liveRegStatus === "open") {
      return {
        label: "Registration Open",
        tone: "orange",
        icon: Unlock,
      };
    }
    if (liveRegStatus === "scheduled") {
      return {
        label: "Registration Upcoming",
        tone: "blue",
        icon: Clock,
      };
    }
    if (liveRegStatus === "full") {
      return {
        label: "Registration Full",
        tone: "gray",
        icon: Lock,
      };
    }
    if (
      liveRegStatus === "closed" &&
      (lifecycleStage === "registration_open" ||
        lifecycleStage === "registration_closed" ||
        hackathon?.registrationDeadline)
    ) {
      return {
        label: "Registration Closed",
        tone: "gray",
        icon: Lock,
      };
    }

    // 7. Created fallback (Never display "Draft")
    return {
      label: "Created",
      tone: "gray",
      icon: FileCheck,
    };
  };

  // ─────────────────────────────────────────────
  // 2. COUNTDOWN TIMER DERIVATION
  // ─────────────────────────────────────────────
  interface CountdownData {
    targetDate: string | null;
    countdownText: string;
    isUrgent: boolean;
    isCompleted: boolean;
    accessibleLabel: string;
  }

  const getTargetDeadline = (): string | null => {
    // 1. Active Round Context takes priority when a round is actually active/evaluating
    if (activeRound) {
      const roundStartMs = activeRound.startAt ? new Date(activeRound.startAt).getTime() : null;
      const isManuallyOpened = Boolean((activeRound as any).manualOpenOverride);
      const isFutureOpening = roundStartMs !== null && serverNow < roundStartMs && !isManuallyOpened;

      if (activeRound.submissionStatus === "open") {
        if (isFutureOpening) {
          return activeRound.startAt || null;
        }
        return activeRound.deadline || activeRound.endAt || hackathon?.submissionDeadline || passedDeadline?.deadline || null;
      }
      if ((activeRound.status === "upcoming" || activeRound.status === "pending") && isFutureOpening && activeRound.startAt) {
        return activeRound.startAt;
      }
      if (activeRound.submissionStatus === "closed" || lifecycleStage === "evaluation") {
        return activeRound.endAt || activeRound.deadline || hackathon?.hackathonEnd || passedDeadline?.deadline || null;
      }
      if (activeRound.status === "upcoming" && activeRound.startAt) {
        return activeRound.startAt;
      }
    }

    // 2. Explicit deadline fallback (e.g. when no activeRound object attached)
    if (passedDeadline?.deadline) {
      return passedDeadline.deadline;
    }

    // 3. Lifecycle Stage Context
    switch (lifecycleStage) {
      case "team_finalization":
      case "problem_allocation":
        return hackathon?.hackathonStart || null;
      case "hackathon_active":
        return hackathon?.hackathonEnd || hackathon?.submissionDeadline || null;
      case "evaluation":
      case "results":
        return hackathon?.hackathonEnd || null;
      case "completed":
        return null;
      default:
        return hackathon?.registrationDeadline || hackathon?.registrationStartAt || null;
    }
  };

  const computeCountdown = (): CountdownData => {
    // Completed state
    if (lifecycleStage === "completed" || status === "completed") {
      return {
        targetDate: null,
        countdownText: "Concluded",
        isUrgent: false,
        isCompleted: true,
        accessibleLabel: "Hackathon has concluded",
      };
    }

    // During registration stages without an active round, use unified registration countdown
    const isInRegistrationRange =
      !activeRound &&
      (lifecycleStage === "draft" ||
        lifecycleStage === "registration_open" ||
        lifecycleStage === "registration_closed");

    if (isInRegistrationRange) {
      if (liveRegStatus === "closed" && lifecycleStage === "registration_closed" && hackathon?.hackathonStart) {
        const startMs = new Date(hackathon.hackathonStart).getTime();
        if (!Number.isNaN(startMs) && startMs > serverNow) {
          const diff = startMs - serverNow;
          const text = `Starts in ${formatDurationCompact(diff)}`;
          return {
            targetDate: hackathon.hackathonStart,
            countdownText: text,
            isUrgent: diff < 6 * 60 * 60 * 1000,
            isCompleted: false,
            accessibleLabel: `${text} (${formatDateTimeWithTz(hackathon.hackathonStart, effectiveTz)})`,
          };
        }
      }
      return {
        targetDate: regCountdown.target,
        countdownText: regCountdown.text,
        isUrgent: regCountdown.isUrgent,
        isCompleted: regCountdown.isExpired,
        accessibleLabel: regCountdown.accessibleLabel,
      };
    }

    const targetStr = getTargetDeadline();

    if (!targetStr) {
      return {
        targetDate: null,
        countdownText: lifecycleStage === "draft" ? "Upcoming" : "Flexible",
        isUrgent: false,
        isCompleted: false,
        accessibleLabel: "No strict deadline set",
      };
    }

    const target = new Date(targetStr).getTime();
    if (isNaN(target)) {
      return {
        targetDate: null,
        countdownText: "Scheduled",
        isUrgent: false,
        isCompleted: false,
        accessibleLabel: "Scheduled milestone",
      };
    }

    const diff = target - serverNow;

    // Deadline Passed / Expired — never show negative countdown
    if (diff <= 0) {
      return {
        targetDate: targetStr,
        countdownText: "Expired",
        isUrgent: false,
        isCompleted: true,
        accessibleLabel: `Deadline passed (${formatDateTimeWithTz(targetStr, effectiveTz)})`,
      };
    }

    const isUrgent = diff < 6 * 60 * 60 * 1000; // < 6 hours
    const isManuallyOpened = Boolean((activeRound as any)?.manualOpenOverride);
    const isFutureOpening = Boolean(
      activeRound &&
      !isManuallyOpened &&
      activeRound.startAt &&
      serverNow < new Date(activeRound.startAt).getTime()
    );

    const formatted = formatDurationCompact(diff);
    const formattedTime = isFutureOpening
      ? `Opens in ${formatted}`
      : `${formatted} remaining`;

    return {
      targetDate: targetStr,
      countdownText: formattedTime,
      isUrgent,
      isCompleted: false,
      accessibleLabel: `${formattedTime} (${formatDateTimeWithTz(targetStr, effectiveTz)})`,
    };
  };

  const statusBadge = getStatusBadge();
  const countdown = computeCountdown();
  const StatusIcon = statusBadge.icon;

  // ─────────────────────────────────────────────
  // 3. TONE & COLOR STYLES
  // ─────────────────────────────────────────────
  const toneStyles: Record<string, string> = {
    green: "bg-emerald-100 text-emerald-800 border-emerald-300",
    orange: "bg-[#FF4D26] text-white border-[#FF4D26] shadow-xs",
    amber: "bg-amber-100 text-amber-900 border-amber-300",
    blue: "bg-sky-100 text-sky-800 border-sky-300",
    purple: "bg-purple-100 text-purple-800 border-purple-200",
    gray: "bg-gray-100 text-gray-700 border-gray-300",
  };

  const countdownToneStyle = countdown.isUrgent
    ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs animate-pulse"
    : countdown.isCompleted
    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
    : "border-amber-300/80 bg-amber-50/70 text-amber-900 shadow-2xs";

  return (
    <div
      className={cn("flex items-center gap-2 flex-wrap sm:flex-nowrap", className)}
      role="region"
      aria-label="Hackathon Status and Countdown Timer"
    >
      {/* 1. Status Badge */}
      <div
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border transition-colors select-none shrink-0",
          toneStyles[statusBadge.tone]
        )}
        title={`Status: ${statusBadge.label}`}
      >
        <StatusIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate max-w-[140px] sm:max-w-[200px]">{statusBadge.label}</span>
      </div>

      {/* 2. Live Countdown Timer */}
      <div
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-mono font-bold border transition-colors select-none shrink-0",
          countdownToneStyle
        )}
        title={countdown.accessibleLabel}
        aria-live="polite"
      >
        {countdown.isUrgent ? (
          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 animate-pulse shrink-0" />
        ) : countdown.isCompleted ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        ) : (
          <Clock className="h-3.5 w-3.5 text-amber-600 animate-pulse shrink-0" />
        )}
        <span className="truncate max-w-[160px] sm:max-w-[240px]">{countdown.countdownText}</span>
      </div>
    </div>
  );
}
