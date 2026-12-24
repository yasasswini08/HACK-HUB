import React from "react";
import {
  Lock,
  Unlock,
  CheckCircle2,
  Clock,
  Bot,
  UserCheck,
  FileText,
  CheckSquare,
  BarChart2,
  Circle,
  AlertCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { cn, formatDate, resolveHackathonTimezone, resolveRoundTimezone } from "@/lib/utils";
import type { ReviewRound, Team, Submission } from "@/types";

interface RoundStatusInfo {
  isLocked: boolean;
  lockReason: string;
  isQualified: boolean;
  roundSub: any;
  currentStanding: any;
}

export function getRoundStatusInfoHelper(
  round: ReviewRound,
  rounds: ReviewRound[],
  team: Team | null,
  submission: Submission | null
): RoundStatusInfo {
  const currentQualifiedRound = team?.currentQualifiedRound || 1;
  const isTeamDisqualified = team?.status === "disqualified";
  const isTeamEliminated = team?.status === "eliminated" || isTeamDisqualified;
  const roundNum = round.roundNumber;
  const isQualified = currentQualifiedRound >= roundNum && !isTeamEliminated;

  const roundSub =
    submission?.roundSubmissions?.find((rs) => rs.roundNumber === roundNum) ||
    (submission?.roundNumber === roundNum ? submission : null);

  const prevRound = rounds.find((r) => r.roundNumber === roundNum - 1);
  const prevStanding = (team?.roundStatus || []).find((rs) => rs.roundNumber === roundNum - 1);
  const currentStanding = (team?.roundStatus || []).find((rs) => rs.roundNumber === roundNum);

  let isLocked = false;
  let lockReason = "";

  if (isTeamDisqualified) {
    isLocked = true;
    lockReason = currentStanding?.decisionReason || "Team has been disqualified by the organizer.";
  } else if (isTeamEliminated) {
    isLocked = true;
    lockReason = "Team has been eliminated from the hackathon.";
  } else if ((round as any).lifecycleState === "blocked") {
    isLocked = true;
    lockReason =
      (round as any).blockedReason ||
      `Round ${roundNum} is blocked until Round ${roundNum - 1} completes evaluation, qualification, and results publication.`;
  } else if (roundNum > currentQualifiedRound) {
    isLocked = true;
    if (prevStanding && prevStanding.status === "not_qualified") {
      lockReason = `Your team did not qualify in Round ${roundNum - 1}.`;
    } else if (prevRound && prevRound.status !== "completed" && (prevRound as any).lifecycleState !== "completed") {
      lockReason = `Waiting for Round ${roundNum - 1} evaluation & qualification results.`;
    } else {
      lockReason = `Qualify in Round ${roundNum - 1} to unlock this round.`;
    }
  } else if (round.status === "upcoming") {
    isLocked = false;
    lockReason =
      roundNum === 1
        ? "Round 1 is scheduled. Waiting for opening time or organizer activation."
        : "Waiting for organizer or scheduled start to open this round.";
  }

  return {
    isLocked,
    lockReason,
    isQualified,
    roundSub,
    currentStanding,
  };
}

// ========================================================
// 1. Horizontal Round Tabs (Matches Left Side of Reference)
// ========================================================
interface StudentRoundTabsProps {
  rounds: ReviewRound[];
  team: Team | null;
  submission: Submission | null;
  selectedRoundNumber: number;
  onSelectRound: (roundNumber: number) => void;
  onLockedClick?: (reason: string) => void;
  isLoading?: boolean;
}

export function StudentRoundTabs({
  rounds,
  team,
  submission,
  selectedRoundNumber,
  onSelectRound,
  onLockedClick,
  isLoading,
}: StudentRoundTabsProps) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 animate-pulse">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="h-[76px] rounded-2xl border-2 border-slate-200 bg-white p-3.5 flex items-center gap-3.5"
          >
            <div className="h-10 w-10 rounded-xl bg-slate-200" />
            <div className="space-y-2 flex-1">
              <div className="h-3 w-16 bg-slate-200 rounded" />
              <div className="h-4 w-32 bg-slate-100 rounded" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (rounds.length === 0) {
    return (
      <div className="p-4 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-xs text-amber-900 font-semibold flex items-center gap-2">
        <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
        <span>No evaluation rounds configured yet for this hackathon.</span>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
      {rounds.map((round) => {
        const roundNum = round.roundNumber;
        const { isLocked, lockReason } = getRoundStatusInfoHelper(round, rounds, team, submission);
        const isSelected = selectedRoundNumber === roundNum;

        return (
          <button
            key={round._id || roundNum}
            type="button"
            onClick={() => {
              if (isLocked) {
                if (onLockedClick) onLockedClick(lockReason);
              } else {
                onSelectRound(roundNum);
              }
            }}
            className={cn(
              "flex items-center gap-3.5 p-3.5 sm:p-4 rounded-2xl border-2.5 transition-all text-left select-none",
              isSelected
                ? "border-[var(--hackhub-ink)] bg-[#FF6534] text-white shadow-[3px_3px_0_var(--hackhub-ink)]"
                : isLocked
                ? "border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] opacity-90 cursor-not-allowed"
                : "border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-slate-50 cursor-pointer"
            )}
          >
            <div
              className={cn(
                "flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border-2 transition-colors",
                isSelected
                  ? "border-white/50 bg-white text-[#FF6534]"
                  : isLocked
                  ? "border-[var(--hackhub-ink)]/20 bg-slate-100 text-slate-700"
                  : "border-[var(--hackhub-ink)] bg-slate-50 text-[var(--hackhub-ink)]"
              )}
            >
              {isLocked ? (
                <Lock className="h-5 w-5" />
              ) : (
                <FileText className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p
                  className={cn(
                    "text-[11px] sm:text-xs font-extrabold uppercase tracking-wide",
                    isSelected ? "text-white" : "text-[var(--hackhub-ink)]"
                  )}
                >
                  Round {roundNum}
                </p>
                {round.roundMode === "offline" && (
                  <span
                    className={cn(
                      "text-[9px] font-extrabold uppercase tracking-wider px-1 py-0.5 rounded",
                      isSelected ? "bg-white/20 text-white" : "bg-blue-100 text-blue-800"
                    )}
                  >
                    Offline
                  </span>
                )}
              </div>
              <p
                className={cn(
                  "text-xs sm:text-sm font-bold truncate mt-0.5",
                  isSelected ? "text-white/95" : "text-slate-600"
                )}
              >
                {round.title}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ========================================================
// 2. Vertical Round Progress Card (Matches Left Side Stepper)
// ========================================================
interface StudentRoundProgressCardProps {
  rounds: ReviewRound[];
  team: Team | null;
  submission: Submission | null;
  selectedRoundNumber: number;
  isLoading?: boolean;
}

export function StudentRoundProgressCard({
  rounds,
  team,
  submission,
  selectedRoundNumber,
  isLoading,
}: StudentRoundProgressCardProps) {
  return (
    <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)]">
      <div className="flex items-center gap-2 mb-1">
        <BarChart2 className="h-5 w-5 text-[#FF6534]" />
        <h3 className="font-extrabold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Round Progress
        </h3>
      </div>
      <p className="text-xs text-slate-500 mb-5">
        Your progress through the hackathon rounds.
      </p>

      {isLoading ? (
        <div className="space-y-6 animate-pulse py-2">
          {[1, 2, 3].map((n) => (
            <div key={n} className="flex items-start gap-3.5">
              <div className="h-8 w-8 rounded-full bg-slate-200 shrink-0" />
              <div className="space-y-2 flex-1">
                <div className="h-3 w-20 bg-slate-200 rounded" />
                <div className="h-3 w-36 bg-slate-100 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : rounds.length === 0 ? (
        <div className="py-6 text-center text-slate-500">
          <AlertCircle className="h-6 w-6 mx-auto mb-2 text-slate-400" />
          <p className="text-xs font-semibold">No configured rounds yet.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {rounds.map((round, idx) => {
            const roundNum = round.roundNumber;
            const { isLocked, lockReason, roundSub, currentStanding } = getRoundStatusInfoHelper(
              round,
              rounds,
              team,
              submission
            );
          const isSubmitted = roundSub && roundSub.status !== "draft";
          const isQualified = currentStanding?.status === "qualified";
          const isNotQualified = currentStanding?.status === "not_qualified";
          const lState = (round as any).lifecycleState as string | undefined;
          const isQualPending = lState === "qualification_pending";
          const isEvaluating = lState === "evaluating";
          const isResultsPublished = lState === "results_published" || Boolean(round.isPublished);
          const isActive = round.status === "active";
          const isCompleted = round.status === "completed" || lState === "completed";
          const isLast = idx === rounds.length - 1;

          const nowMs = Date.now();
          const startAtMs = round.startAt ? new Date(round.startAt).getTime() : 0;
          const deadlineMs = round.deadline ? new Date(round.deadline).getTime() : 0;
          const isPendingOpen = round.submissionStatus === "open" && startAtMs > 0 && nowMs < startAtMs;
          const isPastDeadline = deadlineMs > 0 && nowMs > deadlineMs;
          const isSubOpen = typeof round.isSubmissionOpen === "boolean"
            ? round.isSubmissionOpen
            : (round.submissionStatus === "open" && !isPendingOpen && !isPastDeadline);

          return (
            <div key={round._id || roundNum} className="relative flex items-start gap-3.5">
              {/* Connecting vertical line */}
              {!isLast && (
                <div
                  className="absolute left-[15px] top-[32px] bottom-[-24px] w-[2px] bg-slate-200"
                  aria-hidden="true"
                />
              )}

              {/* Step Circle Badge */}
              <div
                className={cn(
                  "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold border-2 border-[var(--hackhub-ink)] shadow-[1px_1px_0_var(--hackhub-ink)]",
                  isQualified
                    ? "bg-emerald-500 text-white"
                    : isNotQualified
                    ? "bg-rose-500 text-white"
                    : isActive || selectedRoundNumber === roundNum
                    ? "bg-[#FF6534] text-white"
                    : isLocked
                    ? "bg-slate-200 text-slate-600"
                    : "bg-white text-[var(--hackhub-ink)]"
                )}
              >
                {roundNum}
              </div>

              {/* Step Content */}
              <div className="flex-1 min-w-0 pt-0.5">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-xs text-[var(--hackhub-ink)]">
                        Round {roundNum}
                      </span>
                      {round.roundMode === "offline" && (
                        <span className="text-[9px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 px-1 py-0.2 rounded">
                          Offline
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-slate-700 truncate">
                      {round.title}
                    </p>
                  </div>
                  <div>
                    {isLocked ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-300">
                        <Lock className="h-2.5 w-2.5" /> {lState === "blocked" ? "Blocked" : "Locked"}
                      </span>
                    ) : isCompleted ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D1E9FF] text-[#175CD3] border border-blue-300">
                        Completed
                      </span>
                    ) : isQualPending ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FEF0C7] text-[#B54708] border border-amber-300">
                        Qualification Pending
                      </span>
                    ) : isEvaluating ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEAD5] text-[#C2410C] border border-orange-300">
                        Evaluating
                      </span>
                    ) : isActive ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D1FADF] text-[#027A48] border border-emerald-300">
                        {isSubOpen ? "Open" : "Active"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEAD5] text-[#B54708] border border-amber-300">
                        {lState === "scheduled" ? "Scheduled" : "Upcoming"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Bullets under the round */}
                {isLocked ? (
                  <p className="text-[11px] text-slate-500 italic mt-1">{lockReason}</p>
                ) : (
                  <div className="space-y-1 text-[11px] text-slate-600 font-medium mt-1">
                    <div className="flex items-center gap-1.5">
                      {isSubOpen ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      ) : isPendingOpen ? (
                        <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      )}
                      <span>
                        Submission {isSubOpen ? "Open" : isPendingOpen ? "Scheduled" : "Closed"}
                      </span>
                    </div>

                    <div className="flex items-start gap-1.5 text-[10px] text-slate-500 font-mono">
                      <Clock className="h-3 w-3 shrink-0 mt-0.5 text-slate-400" />
                      <span>
                        {round.startAt && (round.endAt || round.deadline)
                          ? `${formatDate(round.startAt, true, resolveRoundTimezone(round.timezone))} – ${formatDate(
                              round.endAt || round.deadline!,
                              true,
                              resolveRoundTimezone(round.timezone)
                            )}`
                          : "Schedule: Not Configured"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isSubmitted ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      )}
                      <span>
                        {roundNum === 1
                          ? (isSubmitted ? "Project proposal submitted" : "Submit your proposal")
                          : (isSubmitted ? "Project deliverables submitted" : "Submit project deliverables")}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isQualified || isNotQualified || isCompleted ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      ) : isEvaluating ? (
                        <Clock className="h-3.5 w-3.5 text-[#FF6534] shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      )}
                      <span>
                        {isQualified
                          ? "Qualified for next round"
                          : isNotQualified
                          ? "Evaluation complete — not qualified"
                          : isQualPending
                          ? "Evaluation complete — qualification pending"
                          : isEvaluating
                          ? "Evaluation in progress"
                          : isResultsPublished
                          ? "Results published"
                          : "Awaiting evaluation"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}

// ========================================================
// 3. Readiness Checklist Card (Matches Left Side Bottom)
// ========================================================
interface StudentReadinessChecklistCardProps {
  team: Team | null;
  submission: Submission | null;
  form: {
    title: string;
    description: string;
    githubLink: string;
    demoLink: string;
    problemStatementText?: string;
    proposedSolution?: string;
    coreInnovation?: string;
  };
  selectedRoundNumber?: number;
  round1Readiness?: {
    completedCount: number;
    totalCount: number;
    percentage: number;
    isReady: boolean;
    items: import("@/types").Round1ReadinessItem[];
  } | null;
}

export function StudentReadinessChecklistCard({
  team,
  submission,
  form,
  selectedRoundNumber = 1,
  round1Readiness,
}: StudentReadinessChecklistCardProps) {
  const memberCount = team?.members?.length || 0;
  const hasTitle =
    !!form.title?.trim() || !!(submission as any)?.title || !!(submission as any)?.projectTitle;
  const hasDescription = !!form.description?.trim() || !!submission?.description;
  const hasRepo = !!form.githubLink?.trim() || !!submission?.githubLink;
  const hasDemo = !!form.demoLink?.trim() || !!submission?.demoLink;

  const statusLabelMap: Record<string, string> = {
    completed: "Completed",
    pending: "Pending",
    action_required: "Action Required",
    failed_validation: "Failed Validation",
  };

  // For Round 1, bind directly to authoritative backend readiness state
  const r1BackendItems = round1Readiness?.items || [];
  const checklist: Array<{
    label: string;
    value: string;
    completed: boolean;
    status?: "completed" | "pending" | "action_required" | "failed_validation";
  }> =
    selectedRoundNumber === 1 && r1BackendItems.length > 0
      ? r1BackendItems.map((item) => ({
          label: item.label,
          value: statusLabelMap[item.status] || item.details,
          completed: item.completed,
          status: item.status,
        }))
      : selectedRoundNumber === 1
      ? [
          { label: "Team Formation Completed", value: team && memberCount >= 1 ? "Completed" : "Action Required", completed: !!team && memberCount >= 1, status: team && memberCount >= 1 ? "completed" : "action_required" },
          { label: "Project Title Added", value: hasTitle ? "Completed" : "Pending", completed: hasTitle, status: hasTitle ? "completed" : "pending" },
          { label: "Idea Presentation Uploaded", value: submission?.presentationFile?.fileId ? "Completed" : "Action Required", completed: !!submission?.presentationFile?.fileId, status: submission?.presentationFile?.fileId ? "completed" : "action_required" },
          { label: "Presentation Format Validated", value: submission?.presentationFile?.fileId ? "Completed" : "Pending", completed: !!submission?.presentationFile?.fileId, status: submission?.presentationFile?.fileId ? "completed" : "pending" },
          { label: "Submission Authorization Valid", value: "Pending", completed: false, status: "pending" },
        ]
      : selectedRoundNumber === 2
      ? [
          { label: "Team Qualified", value: "Round 2", completed: (team?.currentQualifiedRound || 1) >= 2 },
          { label: "Project Title", value: hasTitle ? "Ready" : "Pending", completed: hasTitle },
          { label: "Model Architecture & Description", value: hasDescription ? "Ready" : "Pending", completed: hasDescription },
          { label: "GitHub Code Repository", value: hasRepo ? "Ready" : "Required", completed: hasRepo },
        ]
      : [
          { label: "Team Qualified", value: "Round 3 Finalist", completed: (team?.currentQualifiedRound || 1) >= 3 },
          { label: "Project Title", value: hasTitle ? "Ready" : "Pending", completed: hasTitle },
          { label: "Full Integration Description", value: hasDescription ? "Ready" : "Pending", completed: hasDescription },
          { label: "GitHub Code Repository", value: hasRepo ? "Ready" : "Required", completed: hasRepo },
          { label: "Live Demo / Working App URL", value: hasDemo ? "Ready" : "Required", completed: hasDemo },
        ];

  const completedCount = checklist.filter((c) => c.completed).length;
  const totalCount = checklist.length;
  const percent = Math.round((completedCount / totalCount) * 100);

  return (
    <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3.5">
      <div>
        <div className="flex items-center gap-2 mb-1">
          <CheckSquare className="h-5 w-5 text-[#FF6534]" />
          <h3 className="font-extrabold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {selectedRoundNumber === 1 ? "Round 1 Idea Readiness" : `Round ${selectedRoundNumber} Deliverables`}
          </h3>
        </div>
        <p className="text-xs text-slate-500">
          {completedCount} of {totalCount} requirements completed
        </p>
      </div>

      {/* Progress Bar */}
      <div className="h-2 w-full rounded-full bg-slate-100 border border-[var(--hackhub-ink)]/15 overflow-hidden">
        <div
          className="h-full bg-[#FF6534] rounded-full transition-all duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>

      {/* Checklist items */}
      <div className="space-y-2 pt-1 text-xs">
        {checklist.map((item, i) => (
          <div key={i} className="flex items-center justify-between gap-2 text-slate-700">
            <span className="flex items-center gap-2 font-semibold min-w-0">
              {item.completed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : item.status === "failed_validation" ? (
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
              ) : item.status === "action_required" ? (
                <Clock className="h-4 w-4 text-amber-600 shrink-0" />
              ) : (
                <Circle className="h-4 w-4 text-slate-400 shrink-0" />
              )}
              <span className="truncate">{item.label}</span>
            </span>
            {item.value && (
              <span
                className={cn(
                  "text-[10px] font-bold font-mono shrink-0 px-1.5 py-0.5 rounded",
                  item.completed
                    ? "text-emerald-700 bg-emerald-50"
                    : item.status === "failed_validation"
                    ? "text-rose-700 bg-rose-50"
                    : item.status === "action_required"
                    ? "text-amber-800 bg-amber-50"
                    : "text-slate-500 bg-slate-100"
                )}
              >
                {item.value}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Backward compatibility default
export function StudentRoundTimeline(props: any) {
  return (
    <StudentRoundTabs
      rounds={props.rounds || []}
      team={props.team}
      submission={props.submission}
      selectedRoundNumber={props.selectedRoundNumber}
      onSelectRound={props.onSelectRound}
    />
  );
}
