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
import { cn } from "@/lib/utils";

export interface HackathonStatusTimerProps {
  hackathon?: Hackathon | any;
  activeRound?: ReviewRound | null;
  deadline?: WorkspaceDeadline | null;
  role?: "student" | "organizer" | "judge";
  className?: string;
  variant?: "default" | "compact";
}

export function HackathonStatusTimer({
  hackathon,
  activeRound: passedRound,
  deadline: passedDeadline,
  role = "organizer",
  className,
  variant = "default",
}: HackathonStatusTimerProps) {
  // Live tick every second for real-time countdown updates
  const [now, setNow] = useState<number>(Date.now());
  const qc = useQueryClient();

  const hackathonId = hackathon?._id || hackathon?.id;

  // React Query deduplicated query — reuses existing cache with zero extra network requests
  const { data: roundsData } = useReviewRounds(hackathonId);
  const reviewRounds: ReviewRound[] = roundsData?.reviewRounds || [];

  // Determine active round
  const activeRound =
    passedRound !== undefined
      ? passedRound
      : reviewRounds.find((r) => r.status === "active") ||
        (hackathon?.currentReviewRound
          ? reviewRounds.find((r) => r._id === hackathon.currentReviewRound)
          : null) ||
        reviewRounds[0] ||
        null;

  useEffect(() => {
    const startMs = activeRound?.startAt ? new Date(activeRound.startAt).getTime() : null;
    const endMs = activeRound?.deadline || activeRound?.endAt ? new Date(activeRound.deadline || activeRound.endAt!).getTime() : null;
    const timer = setInterval(() => {
      const tick = Date.now();
      setNow((prev) => {
        if (hackathonId) {
          if ((startMs !== null && prev < startMs && tick >= startMs) || (endMs !== null && prev <= endMs && tick > endMs)) {
            qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
            qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
            qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
          }
        }
        return tick;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeRound?.startAt, activeRound?.deadline, activeRound?.endAt, hackathonId, qc]);

  // Lifecycle Stage
  const lifecycleStage: LifecycleStage = hackathon?.lifecycleStage || "draft";
  const status: string = hackathon?.status || "upcoming";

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
    if (lifecycleStage === "evaluation" || (activeRound && (activeRound.status === "active" || activeRound.status === "completed"))) {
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
        const isFutureOpening = roundStartMs !== null && now < roundStartMs && !isManuallyOpened;
        const isPassedDeadline = roundEndMs !== null && now > roundEndMs;

        // 1. During valid active window: check organizer submissionStatus when not future-scheduled
        if (!isFutureOpening && !isPassedDeadline && activeRound.submissionStatus === "open") {
          return {
            label: `Round ${activeRound.roundNumber} Submissions Open`,
            tone: "orange",
            icon: Unlock,
          };
        }

        // 2. Scheduled future opening (when not manually opened)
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

        // 3. During valid submission window: check organizer submissionStatus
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

    // 6. Registration Closed
    if (lifecycleStage === "registration_closed" || hackathon?.registrationStatus === "closed") {
      return {
        label: "Registration Closed",
        tone: "gray",
        icon: Lock,
      };
    }

    // 7. Registration Open
    if (lifecycleStage === "registration_open" || hackathon?.registrationStatus === "open") {
      return {
        label: "Registration Open",
        tone: "orange",
        icon: Unlock,
      };
    }

    // 8. Created (Never display "Draft")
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
    // 1. Active Round Context takes priority over stale outer deadline strings
    if (activeRound) {
      const roundStartMs = activeRound.startAt ? new Date(activeRound.startAt).getTime() : null;
      const isManuallyOpened = Boolean((activeRound as any).manualOpenOverride);
      const isFutureOpening = roundStartMs !== null && now < roundStartMs && !isManuallyOpened;

      // If round is active with submissions open
      if (activeRound.submissionStatus === "open") {
        if (isFutureOpening) {
          return activeRound.startAt || null;
        }
        return activeRound.deadline || activeRound.endAt || hackathon?.submissionDeadline || passedDeadline?.deadline || null;
      }
      // If upcoming round with future scheduled opening
      if ((activeRound.status === "upcoming" || activeRound.status === "pending") && isFutureOpening && activeRound.startAt) {
        return activeRound.startAt;
      }
      // If submissions closed and in evaluation -> evaluation deadline or endAt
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
      case "registration_open":
        return hackathon?.registrationDeadline || null;
      case "registration_closed":
      case "team_finalization":
        return hackathon?.hackathonStart || hackathon?.registrationDeadline || null;
      case "hackathon_active":
      case "problem_allocation":
        return hackathon?.hackathonEnd || hackathon?.submissionDeadline || null;
      case "evaluation":
        return hackathon?.hackathonEnd || null;
      case "results":
        return hackathon?.hackathonEnd || null;
      case "completed":
        return null;
      case "draft":
      default:
        return hackathon?.registrationStartAt || null;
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

    const diff = target - now;

    // Deadline Passed / Expired
    if (diff <= 0) {
      return {
        targetDate: targetStr,
        countdownText: "Deadline Passed",
        isUrgent: false,
        isCompleted: true,
        accessibleLabel: "Configured deadline has passed",
      };
    }

    // Positive Remaining Time
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const isUrgent = diff < 6 * 60 * 60 * 1000; // < 6 hours

    const pad = (n: number) => String(n).padStart(2, "0");

    const isManuallyOpened = Boolean((activeRound as any)?.manualOpenOverride);
    const isFutureOpening = Boolean(
      activeRound &&
      !isManuallyOpened &&
      activeRound.startAt &&
      now < new Date(activeRound.startAt).getTime()
    );

    let formattedTime = "";
    if (isFutureOpening) {
      if (days > 0) {
        formattedTime = `Opens in ${pad(days)}d ${pad(hours)}h ${pad(minutes)}m`;
      } else if (hours > 0) {
        formattedTime = `Opens in ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
      } else {
        formattedTime = `Opens in ${pad(minutes)}m ${pad(seconds)}s`;
      }
    } else {
      if (days > 0) {
        formattedTime = `${pad(days)}d ${pad(hours)}h ${pad(minutes)}m`;
      } else if (hours > 0) {
        formattedTime = `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s remaining`;
      } else {
        formattedTime = `${pad(minutes)}m ${pad(seconds)}s remaining`;
      }
    }

    return {
      targetDate: targetStr,
      countdownText: formattedTime,
      isUrgent,
      isCompleted: false,
      accessibleLabel: `${formattedTime} remaining until ${new Date(targetStr).toLocaleString()}`,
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
