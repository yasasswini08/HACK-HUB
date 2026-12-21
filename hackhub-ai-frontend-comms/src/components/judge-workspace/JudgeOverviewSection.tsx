import {
  Calendar,
  Layers,
  Users,
  CheckCircle2,
  Clock,
  AlertCircle,
  Gavel,
  ArrowRight,
  Sparkles,
  BookOpen,
  Target,
  FileText,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/common/StatusBadge";
import { formatDate, resolveHackathonTimezone } from "@/lib/utils";
import type { Hackathon, ReviewRound } from "@/types";
import type { JudgeWorkspaceSection } from "./JudgeWorkspaceSidebar";

interface JudgeOverviewSectionProps {
  hackathon: Hackathon;
  activeRound?: ReviewRound | null;
  roundRole?: "mentor" | "judge" | "jury";
  counts?: {
    assignedTeams: number;
    finalizedJudgments: number;
    draftJudgments: number;
    pendingJudgments: number;
    aiReportsCount: number;
  };
  onNavigateSection: (section: JudgeWorkspaceSection) => void;
}

export function JudgeOverviewSection({
  hackathon,
  activeRound,
  roundRole = "judge",
  counts,
  onNavigateSection,
}: JudgeOverviewSectionProps) {
  const organizerName =
    typeof hackathon.organizer === "string"
      ? "Organizer"
      : hackathon.organizer?.name || "Organizer";

  const totalAssigned = counts?.assignedTeams ?? 0;
  const finalizedCount = counts?.finalizedJudgments ?? 0;
  const draftCount = counts?.draftJudgments ?? 0;
  const pendingCount = counts?.pendingJudgments ?? 0;
  const progressPct = totalAssigned > 0 ? Math.round((finalizedCount / totalAssigned) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* 1. Hero Card */}
      <div className="relative overflow-hidden rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white p-6 sm:p-8 shadow-[0_6px_0_var(--hackhub-ink)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={hackathon.status} />
            <Badge tone="muted">
              {hackathon.reviewRoundsCreated}/{hackathon.numberOfRounds} rounds configured
            </Badge>
            {activeRound && (
              <Badge tone="primary">
                Round {activeRound.roundNumber}: {activeRound.title} Active
              </Badge>
            )}
          </div>
          <p className="text-xs text-[var(--hackhub-ink)]/60">Organized by <strong className="text-[var(--hackhub-ink)]">{organizerName}</strong></p>
        </div>

        <h2 className="mt-3 text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          {hackathon.title}
        </h2>

        <p className="mt-2 text-sm sm:text-base text-[var(--hackhub-ink)]/75 max-w-3xl leading-relaxed">
          {hackathon.description || "Welcome to the dedicated Judge Workspace for evaluating hackathon submissions."}
        </p>

        {/* Quick action strip */}
        <div className="mt-6 flex flex-wrap items-center gap-3 pt-4 border-t-2 border-[var(--hackhub-ink)]/10">
          {roundRole === "mentor" ? (
            <>
              <Button
                className="gap-2 font-bold bg-[#0284C7] hover:bg-[#0369A1] text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("mentor-teams")}
              >
                <Users className="h-4 w-4" /> View Mentored Teams
              </Button>
              <Button
                variant="outline"
                className="gap-2 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("mentor-queries")}
              >
                Answer Team Queries
              </Button>
              <Button
                variant="outline"
                className="gap-2 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("mentor-feedback")}
              >
                Record Guidance &amp; Feedback
              </Button>
            </>
          ) : (
            <>
              <Button
                className="gap-2 font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("submissions")}
              >
                <Users className="h-4 w-4" />
                {roundRole === "jury" ? "Review Assigned Finalists" : "Review Assigned Submissions"}
              </Button>
              <Button
                variant="outline"
                className="gap-2 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("scoring")}
              >
                <Gavel className="h-4 w-4 text-[var(--hackhub-orange)]" />
                {roundRole === "jury" ? "Submit Final Jury Scores" : "Enter Evaluation Scores"}
              </Button>
              <Button
                variant="outline"
                className="gap-2 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                onClick={() => onNavigateSection("rounds")}
              >
                <Layers className="h-4 w-4 text-purple-600" /> View Evaluation Criteria
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 2. Key Evaluation Statistics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Total Assigned */}
        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-[var(--hackhub-ink)]/60">Assigned Teams</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-800">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-black text-[var(--hackhub-ink)] font-mono">{totalAssigned}</p>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60">Eligible teams for your review</p>
        </Card>

        {/* Completed */}
        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-[var(--hackhub-ink)]/60">Evaluated</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-black text-emerald-700 font-mono">{finalizedCount}</p>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60">{progressPct}% completion rate</p>
        </Card>

        {/* Drafts */}
        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-[var(--hackhub-ink)]/60">Draft In-Progress</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-black text-amber-700 font-mono">{draftCount}</p>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60">Saved drafts needing finalization</p>
        </Card>

        {/* Pending */}
        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-[var(--hackhub-ink)]/60">Pending Review</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-800">
              <AlertCircle className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-black text-rose-700 font-mono">{pendingCount}</p>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60">Awaiting your evaluation</p>
        </Card>
      </div>

      {/* 3. Active Review Round & Criteria Instructions */}
      {activeRound ? (
        <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_5px_0_var(--hackhub-ink)] bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--hackhub-ink)]/10 pb-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)]">Active Review Round</p>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Round {activeRound.roundNumber} — {activeRound.title}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="primary" className="capitalize">{activeRound.roundType} Round</Badge>
              <Badge tone="muted" className="capitalize">Evaluates {activeRound.submissionType}</Badge>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60 mb-2">
              Configured Evaluation Criteria & Scoring Rubric
            </h4>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {activeRound.evaluationCriteria.map((c, i) => (
                <div
                  key={c.key || i}
                  className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50/80 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-[var(--hackhub-ink)]">{c.name}</span>
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                      Max {c.maxScore} pts
                    </span>
                  </div>
                  {c.description && (
                    <p className="text-xs text-[var(--hackhub-ink)]/70">{c.description}</p>
                  )}
                  {c.mandatory && (
                    <span className="inline-block text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                      Mandatory (Passing: {c.passingScore} pts)
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </Card>
      ) : (
        <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_5px_0_var(--hackhub-ink)] bg-white text-center space-y-3">
          <Layers className="h-8 w-8 text-[var(--hackhub-ink)]/40 mx-auto" />
          <h3 className="text-lg font-bold text-[var(--hackhub-ink)]">No Active Review Round Currently</h3>
          <p className="text-sm text-[var(--hackhub-ink)]/60 max-w-md mx-auto">
            Once a review round is activated by the organizer or judge committee, round-specific evaluation rubrics will appear here.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="border-2 border-[var(--hackhub-ink)] font-bold"
            onClick={() => onNavigateSection("rounds")}
          >
            View Review Rounds
          </Button>
        </Card>
      )}

      {/* 4. Guidelines & Important Dates */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white space-y-3">
          <div className="flex items-center gap-2 font-bold text-[var(--hackhub-ink)]">
            <BookOpen className="h-4 w-4 text-purple-700" />
            <span>Judging Guidelines & Code of Conduct</span>
          </div>
          <ul className="space-y-2 text-xs text-[var(--hackhub-ink)]/75 list-disc list-inside">
            <li>Evaluate each project impartially based on the configured criteria rubric.</li>
            <li>AI Evaluation recommendations are advisory tools — your human judgment is authoritative.</li>
            <li>If overriding an AI recommendation, provide clear qualitative reasoning.</li>
            <li>Do not disclose confidential scores or comments prior to official results publication.</li>
          </ul>
        </Card>

        <Card className="p-5 border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] bg-white space-y-3">
          <div className="flex items-center gap-2 font-bold text-[var(--hackhub-ink)]">
            <Calendar className="h-4 w-4 text-[var(--hackhub-orange)]" />
            <span>Important Hackathon Dates</span>
          </div>
          <div className="space-y-2 text-xs text-[var(--hackhub-ink)]/75">
            <div className="flex justify-between py-1 border-b border-[var(--hackhub-ink)]/10">
              <span>Registration Deadline:</span>
              <span className="font-semibold text-[var(--hackhub-ink)]">
                {formatDate(hackathon.registrationDeadline, true, resolveHackathonTimezone((hackathon as any)?.timezone))}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-[var(--hackhub-ink)]/10">
              <span>Submission Deadline:</span>
              <span className="font-semibold text-[var(--hackhub-ink)]">
                {hackathon.submissionDeadline ? formatDate(hackathon.submissionDeadline, true, resolveHackathonTimezone((hackathon as any)?.timezone)) : "TBD"}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span>Current Lifecycle Stage:</span>
              <span className="font-semibold text-[var(--hackhub-ink)] capitalize">
                {hackathon.lifecycleStage?.replace(/_/g, " ") || "Active"}
              </span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
