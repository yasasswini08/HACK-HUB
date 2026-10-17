import React from "react";
import {
  Lock,
  Unlock,
  CheckCircle2,
  Clock,
  Bot,
  UserCheck,
  AlertCircle,
  FileText,
  GitBranch,
  Video,
  Presentation,
  ArrowRight,
  ShieldAlert,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { ReviewRound, Team, Submission } from "@/types";

interface StudentRoundTimelineProps {
  hackathonId: string;
  rounds: ReviewRound[];
  team: Team | null;
  submission: Submission | null;
  selectedRoundNumber: number;
  onSelectRound: (roundNumber: number) => void;
}

export function StudentRoundTimeline({
  hackathonId,
  rounds,
  team,
  submission,
  selectedRoundNumber,
  onSelectRound,
}: StudentRoundTimelineProps) {
  const currentQualifiedRound = team?.currentQualifiedRound || 1;
  const isTeamEliminated = team?.status === "eliminated";

  const getRoundSubmission = (roundNum: number) => {
    if (!submission) return null;
    if (submission.roundSubmissions && submission.roundSubmissions.length > 0) {
      return submission.roundSubmissions.find((rs) => rs.roundNumber === roundNum) || null;
    }
    if (submission.roundNumber === roundNum) {
      return submission;
    }
    return null;
  };

  const getRoundStatusInfo = (round: ReviewRound) => {
    const roundNum = round.roundNumber;
    const isQualified = currentQualifiedRound >= roundNum && !isTeamEliminated;
    const roundSub = getRoundSubmission(roundNum);
    const prevRound = rounds.find((r) => r.roundNumber === roundNum - 1);
    const prevStanding = (team?.roundStatus || []).find((rs) => rs.roundNumber === roundNum - 1);
    const currentStanding = (team?.roundStatus || []).find((rs) => rs.roundNumber === roundNum);

    let isLocked = false;
    let lockReason = "";

    if (isTeamEliminated) {
      isLocked = true;
      lockReason = "Team has been eliminated from the hackathon.";
    } else if (roundNum > currentQualifiedRound) {
      isLocked = true;
      if (prevStanding && prevStanding.status === "not_qualified") {
        lockReason = `Your team did not qualify in Round ${roundNum - 1}.`;
      } else if (prevRound?.status === "active" && (!roundSub || roundSub.status === "draft")) {
        lockReason = `Complete and submit Round ${roundNum - 1} (${prevRound.title}) first.`;
      } else if (prevRound?.status === "active") {
        lockReason = `Round ${roundNum - 1} evaluation is currently pending.`;
      } else if (prevRound?.status === "completed" && (!prevStanding || prevStanding.status === "pending")) {
        lockReason = `Organizer qualification decisions are pending for Round ${roundNum - 1}.`;
      } else {
        lockReason = `Qualify in Round ${roundNum - 1} to unlock this round.`;
      }
    } else if (round.status === "upcoming") {
      isLocked = false;
      lockReason = "Qualified! Waiting for Organizer to activate this round.";
    }

    return {
      isLocked,
      lockReason,
      isQualified,
      roundSub,
      currentStanding,
    };
  };

  return (
    <Card className="border-3 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[4px_4px_0_var(--hackhub-ink)]">
      <CardHeader className="border-b-2 border-[var(--hackhub-ink)]/10 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
              <Presentation className="h-5 w-5 text-[var(--hackhub-orange)]" />
              Configured Round Progression & Lock Status
            </CardTitle>
            <p className="text-xs text-[#64748B]">
              Each round unlocks strictly based on your team's finalized qualification in the preceding round.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="primary" className="text-xs font-bold">
              Qualified through Round {currentQualifiedRound}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {rounds.length === 0 ? (
          <p className="text-xs text-[#64748B]">No rounds configured for this hackathon.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {rounds.map((round) => {
              const { isLocked, lockReason, isQualified, roundSub, currentStanding } =
                getRoundStatusInfo(round);
              const isSelected = selectedRoundNumber === round.roundNumber;
              const isSubmissionOpen = round.submissionStatus === "open";
              const isRoundActive = round.status === "active";
              const isRoundCompleted = round.status === "completed";
              const isAiEvaluator = round.evaluatorType === "ai";

              return (
                <div
                  key={round._id}
                  onClick={() => {
                    if (!isLocked) onSelectRound(round.roundNumber);
                  }}
                  className={`relative p-4 rounded-xl border-3 transition-all cursor-pointer ${
                    isSelected
                      ? "border-[var(--hackhub-orange)] bg-amber-50/60 shadow-[3px_3px_0_var(--hackhub-orange)]"
                      : isLocked
                      ? "border-slate-300 bg-slate-50/80 opacity-85 cursor-not-allowed"
                      : "border-[var(--hackhub-ink)] bg-white hover:bg-slate-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                  }`}
                >
                  {/* Header: Round & Lock Icon */}
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Round {round.roundNumber}
                    </span>
                    {isLocked ? (
                      <span className="flex items-center gap-1 text-[11px] font-bold text-slate-500 bg-slate-200 px-2 py-0.5 rounded-full border border-slate-300">
                        <Lock className="h-3 w-3" /> Locked
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                        <Unlock className="h-3 w-3" /> Unlocked
                      </span>
                    )}
                  </div>

                  {/* Title & Evaluator */}
                  <h4 className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] line-clamp-1 mb-1">
                    {round.title}
                  </h4>

                  {/* Evaluator Badge */}
                  <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                    {isAiEvaluator ? (
                      <Badge tone="primary" className="text-[10px] font-bold gap-1 py-0.5 px-2 bg-indigo-100 text-indigo-800 border-indigo-200">
                        <Bot className="h-3 w-3" /> Evaluator: AI
                      </Badge>
                    ) : (
                      <Badge tone="success" className="text-[10px] font-bold gap-1 py-0.5 px-2 bg-purple-100 text-purple-800 border-purple-200">
                        <UserCheck className="h-3 w-3" /> Evaluator: Judge
                      </Badge>
                    )}

                    {isRoundActive && (
                      <Badge tone="primary" className="text-[10px] font-bold bg-amber-100 text-amber-800 border-amber-300">
                        Active
                      </Badge>
                    )}
                    {isRoundCompleted && (
                      <Badge tone="success" className="text-[10px] font-bold bg-emerald-100 text-emerald-800 border-emerald-300">
                        Completed
                      </Badge>
                    )}
                    {round.status === "upcoming" && (
                      <Badge tone="muted" className="text-[10px] font-medium bg-slate-100 text-slate-600 border-slate-200">
                        Upcoming
                      </Badge>
                    )}
                  </div>

                  {/* Submission Window Status */}
                  <div className="text-[11px] font-medium text-[#475569] mb-2 flex items-center gap-1">
                    {isSubmissionOpen ? (
                      <span className="text-emerald-700 font-bold flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Submissions Open
                      </span>
                    ) : (
                      <span className="text-slate-500 flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> Submissions Closed
                      </span>
                    )}
                  </div>

                  {/* Lock Reason or Standing */}
                  {isLocked ? (
                    <div className="p-2 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-600 flex items-start gap-1.5 mt-2">
                      <AlertCircle className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span>{lockReason}</span>
                    </div>
                  ) : currentStanding ? (
                    <div
                      className={`p-2 rounded-lg border text-[11px] flex items-start gap-1.5 mt-2 ${
                        currentStanding.status === "qualified"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                          : currentStanding.status === "not_qualified"
                          ? "bg-rose-50 border-rose-200 text-rose-800"
                          : "bg-amber-50 border-amber-200 text-amber-800"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <div>
                        <strong className="capitalize">
                          {currentStanding.status.replace("_", " ")}
                        </strong>
                        {currentStanding.score !== undefined && currentStanding.score > 0 && ` — Score: ${currentStanding.score}/100`}
                        {currentStanding.decisionReason && (
                          <p className="mt-0.5 text-[10px] text-slate-600">{currentStanding.decisionReason}</p>
                        )}
                      </div>
                    </div>
                  ) : roundSub ? (
                    <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-800 flex items-center justify-between gap-1.5 mt-2">
                      <span className="font-semibold capitalize">
                        {roundSub.status === "submitted" ? "✓ Submitted" : "Draft Saved"}
                      </span>
                      <span className="text-[10px] text-blue-600">v{roundSub.version || 1}</span>
                    </div>
                  ) : (
                    <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-1 mt-2">
                      <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Ready for submission</span>
                    </div>
                  )}

                  {/* Requirements Hint */}
                  {round.submissionRequirements?.instructions && (
                    <p className="text-[10px] text-[#64748B] mt-2 italic line-clamp-1">
                      Req: {round.submissionRequirements.instructions}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
