import { useState } from "react";
import {
  Trophy,
  CheckCircle2,
  Clock,
  Sparkles,
  BarChart3,
  Gavel,
  Shield,
  Layers,
  ArrowRight,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useLeaderboard } from "@/hooks/useAIReports";
import { AiVsHumanComparison } from "@/components/analytics/AiVsHumanComparison";

interface JudgeResultsSectionProps {
  hackathonId: string;
  onNavigateToScoring: (team: any) => void;
}

export function JudgeResultsSection({
  hackathonId,
  onNavigateToScoring,
}: JudgeResultsSectionProps) {
  const [tab, setTab] = useState<"rankings" | "comparison">("rankings");

  const { data: judgmentsData, isLoading: judgmentsLoading } = useJudgmentsForRound(hackathonId);
  const { data: leaderboardData, isLoading: leaderboardLoading } = useLeaderboard(hackathonId);

  const judgments = judgmentsData?.judgments || [];
  const summary = judgmentsData?.summary || { total: 0, finalized: 0, draft: 0, overridden: 0 };
  const rankings = leaderboardData?.rankings || [];

  const finalizedJudgments = judgments.filter((j) => j.status === "finalized");

  if (judgmentsLoading || leaderboardLoading) {
    return <Spinner label="Loading evaluation results and rankings..." />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-500" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Results & Evaluation Progress
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            Live review round rankings, evaluation completion metrics, and AI vs Human scoring calibration.
          </p>
        </div>

        {/* View toggle */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-[var(--hackhub-ink)]/15">
          <button
            onClick={() => setTab("rankings")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              tab === "rankings"
                ? "bg-white text-[var(--hackhub-ink)] shadow-sm"
                : "text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
            }`}
          >
            Rankings & Evaluations
          </button>
          <button
            onClick={() => setTab("comparison")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              tab === "comparison"
                ? "bg-white text-[var(--hackhub-ink)] shadow-sm"
                : "text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
            }`}
          >
            AI vs Human Analysis
          </button>
        </div>
      </div>

      {/* Advisory & Authority Banner */}
      <div className="flex items-center gap-3 p-3.5 bg-slate-50 border-2 border-[var(--hackhub-ink)] rounded-xl shadow-[2px_2px_0_var(--hackhub-ink)] text-xs text-slate-700">
        <Shield className="h-5 w-5 text-indigo-600 shrink-0" />
        <span>
          <strong>Judge Evaluation & Qualification Authority:</strong> Human judge evaluations provide authoritative scores and feedback for this round. Final team qualification, advancement, and disqualification decisions are confirmed and published exclusively by the hackathon organizer.
        </span>
      </div>

      {/* Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">Total Evaluations</span>
          <p className="mt-1 text-2xl font-bold font-mono text-[var(--hackhub-ink)]">{summary.total}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-emerald-700">Finalized Decisions</span>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-700">{summary.finalized}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-amber-700">Draft In-Progress</span>
          <p className="mt-1 text-2xl font-bold font-mono text-amber-700">{summary.draft}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-purple-700">AI Overrides</span>
          <p className="mt-1 text-2xl font-bold font-mono text-purple-700">{summary.overridden}</p>
        </Card>
      </div>

      {tab === "rankings" ? (
        <div className="space-y-4">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)]">
            Evaluated Submissions ({finalizedJudgments.length})
          </h3>

          {finalizedJudgments.length === 0 ? (
            <EmptyState
              icon={<Gavel className="h-8 w-8 text-[var(--hackhub-ink)]" />}
              title="No Finalized Evaluations Yet"
              description="Once you finalize your evaluations for teams in the Scoring section, they will appear ranked here."
            />
          ) : (
            <div className="grid gap-3">
              {finalizedJudgments.map((j) => {
                const team = typeof j.team === "string" ? null : j.team;
                return (
                  <div
                    key={j._id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border-2 border-[var(--hackhub-ink)] rounded-xl shadow-[2px_2px_0_var(--hackhub-ink)]"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--hackhub-ink)]/70">
                          #{team?.teamNumber ?? ""}
                        </span>
                        <h4 className="text-sm font-bold text-[var(--hackhub-ink)]">
                          {team?.teamName || "Team"}
                        </h4>
                        <StatusBadge status={j.decision} />
                        {j.overridden && (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300">
                            AI Overridden
                          </span>
                        )}
                      </div>
                      {j.notes && (
                        <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 line-clamp-1 max-w-xl">
                          "{j.notes}"
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs font-bold border border-[var(--hackhub-ink)]"
                        onClick={() => onNavigateToScoring(team)}
                      >
                        Inspect Decision
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <AiVsHumanComparison hackathonId={hackathonId} />
      )}
    </div>
  );
}
