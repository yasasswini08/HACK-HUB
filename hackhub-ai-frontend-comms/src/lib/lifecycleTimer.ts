import type { ActiveStageTimer, Hackathon, HackathonTimer, LifecycleStage, ReviewRound } from "@/types";
import type { WorkspaceDeadline } from "@/api/studentWorkspace";
import {
  computeRegistrationStatus,
  formatDateTimeWithTz,
  formatDurationCompact,
  resolveHackathonTimezone,
} from "@/lib/utils";

export type TimerTone = "green" | "orange" | "amber" | "gray" | "blue" | "purple";

export interface ResolvedNavbarStageTimer {
  stageKey: string;
  badgeLabel: string;
  label: string;
  mode: "countdown" | "status";
  target: string | null;
  countdownText: string;
  statusText: string;
  accessibleLabel: string;
  tone: TimerTone;
  isUrgent: boolean;
  isCompleted: boolean;
  timezone: string;
  roundNumber: number | null;
}

export interface ResolveNavbarTimerInput {
  hackathon?: Partial<Hackathon> & Record<string, any> | null;
  activeRound?: Partial<ReviewRound> & Record<string, any> | null;
  reviewRounds?: (Partial<ReviewRound> & Record<string, any>)[];
  deadline?: (WorkspaceDeadline & Record<string, any>) | null;
  serverTimer?: Partial<HackathonTimer> | null;
  serverNowMs?: number;
  role?: "student" | "organizer" | "judge";
}

function toValidMs(value?: string | Date | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function pickToneForStage(stageKey: string, isClosed = false): TimerTone {
  if (stageKey === "completed" || stageKey === "results") return stageKey === "completed" ? "green" : "purple";
  if (stageKey === "problem_allocation") return "blue";
  if (stageKey === "hackathon_active") return "orange";
  if (stageKey === "team_finalization") return "orange";
  if (stageKey.startsWith("round_")) return isClosed ? "amber" : "orange";
  if (stageKey === "registration_open") return "orange";
  if (stageKey === "draft") return "blue";
  return "gray";
}

function isRoundOpenForSubmission(round: any, serverNowMs: number): boolean {
  if (!round || round.manualClosedOverride) return false;
  const startMs = toValidMs(round.startAt);
  const endMs = toValidMs(round.endAt || round.deadline);
  if (round.manualOpenOverride) {
    return endMs === null || serverNowMs < endMs;
  }
  if (round.submissionStatus !== "open") return false;
  if (startMs !== null && serverNowMs < startMs) return false;
  if (endMs !== null && serverNowMs >= endMs) return false;
  return true;
}

function buildCountdownDisplay(
  stageKey: string,
  badgeLabel: string,
  label: string,
  targetIso: string,
  diffMs: number,
  effectiveTz: string,
  statusText: string,
  roundNumber: number | null = null,
  toneOverride?: TimerTone
): ResolvedNavbarStageTimer {
  const safeDiff = Math.max(0, diffMs);
  const formatted = formatDurationCompact(safeDiff);
  const targetLabel = formatDateTimeWithTz(targetIso, effectiveTz);
  return {
    stageKey,
    badgeLabel,
    label,
    mode: "countdown",
    target: targetIso,
    countdownText: formatted,
    statusText,
    accessibleLabel: `${label} ${formatted} (${targetLabel})`,
    tone: toneOverride || pickToneForStage(stageKey, false),
    isUrgent: safeDiff < 6 * 60 * 60 * 1000,
    isCompleted: false,
    timezone: effectiveTz,
    roundNumber,
  };
}

function buildStatusDisplay(
  stageKey: string,
  badgeLabel: string,
  label: string,
  statusText: string,
  effectiveTz: string,
  options: { isCompleted?: boolean; roundNumber?: number | null; tone?: TimerTone } = {}
): ResolvedNavbarStageTimer {
  return {
    stageKey,
    badgeLabel,
    label,
    mode: "status",
    target: null,
    countdownText: statusText,
    statusText,
    accessibleLabel: `${label}: ${statusText}`,
    tone: options.tone || pickToneForStage(stageKey, true),
    isUrgent: false,
    isCompleted: Boolean(options.isCompleted),
    timezone: effectiveTz,
    roundNumber: options.roundNumber ?? null,
  };
}

/**
 * Single reusable stage-aware navbar timer resolver.
 * Never invents timers from past/missing timestamps or leaks pre-round stages into Round 1.
 */
export function resolveNavbarStageTimer(input: ResolveNavbarTimerInput): ResolvedNavbarStageTimer {
  const {
    hackathon,
    activeRound: passedRound,
    reviewRounds = [],
    deadline,
    serverTimer,
    serverNowMs = Date.now(),
    role = "organizer",
  } = input;

  const effectiveTz = resolveHackathonTimezone(
    serverTimer?.timezone || hackathon?.timezone
  );

  // Authoritative server activeStageTimer takes precedence while its state & future target remain valid
  const serverStageTimer: ActiveStageTimer | undefined =
    serverTimer?.activeStageTimer || (deadline as any)?.activeStageTimer;

  if (serverStageTimer) {
    if (serverStageTimer.mode === "countdown" && serverStageTimer.target) {
      const targetMs = toValidMs(serverStageTimer.target);
      if (targetMs !== null && targetMs > serverNowMs) {
        return buildCountdownDisplay(
          serverStageTimer.stageKey,
          serverStageTimer.badgeLabel,
          serverStageTimer.label,
          new Date(targetMs).toISOString(),
          targetMs - serverNowMs,
          effectiveTz,
          serverStageTimer.statusText || serverStageTimer.badgeLabel,
          serverStageTimer.roundNumber ?? null
        );
      }
      // Target crossed 0 locally between polls — fall through to live stage derivation so countdown never stays negative or shows "Expired"
    } else if (serverStageTimer.mode === "status") {
      // Only trust server status blindly if no round/hackathon field locally disagrees with stage
      const localStage = hackathon?.lifecycleStage;
      if (!localStage || localStage === serverStageTimer.stageKey || serverStageTimer.stageKey.startsWith("round_") || localStage === "draft" || localStage === "registration_open" || localStage === "registration_closed") {
        // Still verify live registration status didn't just open/close between polls
        if (!["draft", "registration_open"].includes(serverStageTimer.stageKey)) {
          return buildStatusDisplay(
            serverStageTimer.stageKey,
            serverStageTimer.badgeLabel,
            serverStageTimer.label,
            serverStageTimer.statusText || serverStageTimer.label,
            effectiveTz,
            {
              isCompleted: serverStageTimer.stageKey === "completed",
              roundNumber: serverStageTimer.roundNumber ?? null,
            }
          );
        }
      }
    }
  }

  const lifecycleStage: LifecycleStage = (hackathon?.lifecycleStage as LifecycleStage) || "draft";
  const status: string = hackathon?.status || "upcoming";
  const isEvalStage =
    lifecycleStage === "evaluation" ||
    lifecycleStage === "results" ||
    lifecycleStage === "completed" ||
    String(lifecycleStage).startsWith("round_");

  if (lifecycleStage === "completed" || status === "completed") {
    return buildStatusDisplay("completed", "Completed", "Hackathon Completed", "Event Concluded", effectiveTz, {
      isCompleted: true,
      tone: "green",
    });
  }

  if (lifecycleStage === "results" || deadline?.isResultsPublishingSoon) {
    return buildStatusDisplay("results", "Results", "Results Published", "Results Announced", effectiveTz, {
      tone: "purple",
    });
  }

  // Only inspect review rounds during evaluation stage or when a round is genuinely active
  const sortedRounds = [...reviewRounds].sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0));
  const candidateRound =
    (passedRound && (isEvalStage || passedRound.status === "active") ? passedRound : null) ||
    sortedRounds.find((r) => r.status === "active") ||
    (hackathon?.currentReviewRound
      ? sortedRounds.find((r) => String(r._id) === String(hackathon.currentReviewRound))
      : null) ||
    (isEvalStage
      ? sortedRounds.find((r) => r.status !== "completed") || sortedRounds[sortedRounds.length - 1] || null
      : null);

  if (isEvalStage || (candidateRound && candidateRound.status === "active")) {
    if (!candidateRound) {
      return buildStatusDisplay(
        "evaluation",
        "Evaluation",
        "Evaluation Phase",
        "Awaiting Round Activation",
        effectiveTz,
        { tone: "amber" }
      );
    }

    const rn = candidateRound.roundNumber || 1;
    const startMs = toValidMs(candidateRound.startAt);
    const endMs = toValidMs(candidateRound.endAt || candidateRound.deadline);
    const openNow = isRoundOpenForSubmission(candidateRound, serverNowMs);

    if (openNow && endMs !== null && endMs > serverNowMs) {
      return buildCountdownDisplay(
        `round_${rn}`,
        `Round ${rn}`,
        `Round ${rn} Closes In`,
        new Date(endMs).toISOString(),
        endMs - serverNowMs,
        effectiveTz,
        "Submissions Open",
        rn,
        "orange"
      );
    }

    if (openNow) {
      return buildStatusDisplay(`round_${rn}`, `Round ${rn}`, `Round ${rn}`, "Submissions Open", effectiveTz, {
        roundNumber: rn,
        tone: "orange",
      });
    }

    if (
      candidateRound.status === "upcoming" &&
      !candidateRound.manualClosedOverride &&
      startMs !== null &&
      startMs > serverNowMs
    ) {
      return buildCountdownDisplay(
        `round_${rn}`,
        `Round ${rn}`,
        `Round ${rn} Opens In`,
        new Date(startMs).toISOString(),
        startMs - serverNowMs,
        effectiveTz,
        "Scheduled",
        rn,
        "amber"
      );
    }

    const roundStateLabel =
      candidateRound.isPublished || (candidateRound as any).resultsPublished
        ? "Results Published"
        : candidateRound.status === "completed"
          ? "Completed"
          : role === "judge" || (candidateRound as any).lifecycleState === "evaluating"
            ? "Evaluation in Progress"
            : "Submissions Closed";

    return buildStatusDisplay(`round_${rn}`, `Round ${rn}`, `Round ${rn}`, roundStateLabel, effectiveTz, {
      isCompleted: candidateRound.status === "completed",
      roundNumber: rn,
      tone: candidateRound.status === "completed" ? "green" : role === "judge" ? "purple" : "amber",
    });
  }

  if (lifecycleStage === "problem_allocation") {
    const allocStatus = hackathon?.problemAllocationStatus || "not_started";
    const statusText =
      allocStatus === "confirmed"
        ? "Confirmed — Ready for Round 1"
        : allocStatus === "previewed"
          ? "Preview Ready"
          : "Pending Allocation";
    return buildStatusDisplay("problem_allocation", "Problem Allocation", "Problem Allocation", statusText, effectiveTz, {
      tone: "blue",
    });
  }

  if (lifecycleStage === "hackathon_active") {
    return buildStatusDisplay(
      "hackathon_active",
      "Hackathon Started",
      "Hackathon Started",
      "Awaiting Problem Allocation",
      effectiveTz,
      { tone: "orange" }
    );
  }

  if (lifecycleStage === "team_finalization") {
    const hackStartMs = toValidMs(hackathon?.hackathonStart);
    if (hackStartMs !== null && hackStartMs > serverNowMs && hackathon?.hackathonStart) {
      return buildCountdownDisplay(
        "team_finalization",
        "Team Formation & Finalisation",
        "Hackathon Starts In",
        new Date(hackStartMs).toISOString(),
        hackStartMs - serverNowMs,
        effectiveTz,
        hackathon?.teamsFormed ? "Teams Finalised" : "Finalising Teams",
        null,
        "orange"
      );
    }
    return buildStatusDisplay(
      "team_finalization",
      "Team Formation & Finalisation",
      "Team Formation & Finalisation",
      hackStartMs ? "Ready for Hackathon Start" : "Awaiting Hackathon Start",
      effectiveTz,
      { tone: "orange" }
    );
  }

  // Registration stages (draft / registration_open / registration_closed) strictly from server timestamps
  const liveRegStatus = computeRegistrationStatus(hackathon, serverNowMs);
  const regEndMs = toValidMs(hackathon?.registrationDeadline);
  const regStartMs = toValidMs(hackathon?.registrationStartAt);

  if (liveRegStatus === "open" && regEndMs !== null && regEndMs > serverNowMs && hackathon?.registrationDeadline) {
    return buildCountdownDisplay(
      "registration_open",
      "Registration Open",
      "Registration Closes In",
      new Date(regEndMs).toISOString(),
      regEndMs - serverNowMs,
      effectiveTz,
      "Open for Registration",
      null,
      "orange"
    );
  }

  if (liveRegStatus === "scheduled" && regStartMs !== null && regStartMs > serverNowMs && hackathon?.registrationStartAt) {
    return buildCountdownDisplay(
      "draft",
      "Registration Scheduled",
      "Registration Opens In",
      new Date(regStartMs).toISOString(),
      regStartMs - serverNowMs,
      effectiveTz,
      "Scheduled",
      null,
      "blue"
    );
  }

  if (liveRegStatus === "full") {
    return buildStatusDisplay("registration_closed", "Registration Full", "Registration Full", "Slots Filled", effectiveTz, {
      tone: "gray",
    });
  }

  if (liveRegStatus === "closed" || lifecycleStage === "registration_closed") {
    return buildStatusDisplay(
      "registration_closed",
      "Registration Closed",
      "Registration Closed",
      "Awaiting Team Finalisation",
      effectiveTz,
      { tone: "gray" }
    );
  }

  return buildStatusDisplay("draft", "Hackathon Setup", "Registration Setup", "Schedule Pending", effectiveTz, {
    tone: "gray",
  });
}
