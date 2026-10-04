import { useMemo } from "react";
import { Sparkles, Gavel, ArrowUpDown, AlertCircle, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { useLeaderboard } from "@/hooks/useAIReports";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useReviewRounds } from "@/hooks/useReviewRounds";

interface AiVsHumanComparisonProps {
  hackathonId: string;
}

export function AiVsHumanComparison({ hackathonId }: AiVsHumanComparisonProps) {
  const { data: roundsData } = useReviewRounds(hackathonId);
  const activeRound = roundsData?.reviewRounds.find((r) => r.status === "active") ?? roundsData?.reviewRounds[0];

  const { data: aiLeaderboard, isLoading: aiLoading } = useLeaderboard(hackathonId);
  const { data: judgmentsData, isLoading: judgeLoading } = useJudgmentsForRound(hackathonId);

  const aiRankings = aiLeaderboard?.rankings ?? [];
  const judgments = judgmentsData?.judgments ?? [];

  // Combine AI and human evaluations by team
  const comparisons = useMemo(() => {
    // Map judgments by team ID
    const judgeMap = new Map<string, {
      decision: string;
      notes: string;
      status: string;
      overridden: boolean;
      judgeName?: string;
    }>();

    for (const j of judgments) {
      const tId = typeof j.team === "string" ? j.team : j.team?._id;
      if (tId) {
        judgeMap.set(tId, {
          decision: j.decision,
          notes: j.notes || "",
          status: j.status,
          overridden: j.overridden,
        });
      }
    }

    return aiRankings.map((ai) => {
      const tId = typeof ai.team === "string" ? ai.team : (ai.team as { _id?: string })?._id ?? "";
      const teamName = typeof ai.team === "string" ? "Team" : (ai.team as { teamName?: string })?.teamName ?? "Team";
      const teamNumber = typeof ai.team === "string" ? 0 : (ai.team as { teamNumber?: number })?.teamNumber ?? 0;
      const judge = judgeMap.get(tId);

      // Determine agreement:
      // AI "advance" vs Judge "advance" → agree
      // AI "eliminate" vs Judge "eliminate" → agree
      // Otherwise → disagree/partial
      let agreement: "agree" | "disagree" | "pending" = "pending";
      if (judge) {
        if (ai.recommendation === judge.decision) {
          agreement = "agree";
        } else {
          agreement = "disagree";
        }
      }

      return {
        teamId: tId,
        teamName,
        teamNumber,
        aiScore: ai.totalScore,
        aiRecommendation: ai.recommendation,
        aiFeedback: ai.overallFeedback,
        criterionScores: ai.criterionScores || [],
        judgeDecision: judge?.decision ?? null,
        judgeNotes: judge?.notes ?? null,
        judgeStatus: judge?.status ?? null,
        overridden: judge?.overridden ?? false,
        agreement,
      };
    });
  }, [aiRankings, judgments]);

  const stats = useMemo(() => {
    const total = comparisons.length;
    const evaluatedByBoth = comparisons.filter((c) => c.judgeDecision !== null).length;
    const agreed = comparisons.filter((c) => c.agreement === "agree").length;
    const disagreed = comparisons.filter((c) => c.agreement === "disagree").length;
    const agreementRate = evaluatedByBoth > 0 ? Math.round((agreed / evaluatedByBoth) * 100) : 0;

    return { total, evaluatedByBoth, agreed, disagreed, agreementRate };
  }, [comparisons]);

  const isLoading = aiLoading || judgeLoading;

  if (isLoading) {
    return (
      <div className="p-8 text-center">
        <Spinner label="Loading AI vs Human comparison..." />
      </div>
    );
  }

  if (comparisons.length === 0) {
    return (
      <EmptyState
        icon={<ArrowUpDown className="h-6 w-6" />}
        title="No comparison data yet"
        description="Run AI screening and submit judge evaluations to compare assessments."
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* ─── Metric Cards ─── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3.5 text-center">
          <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {stats.agreementRate}%
          </span>
          <span className="text-xs text-[var(--hackhub-ink)]/60 font-medium block">Agreement Rate</span>
        </Card>
        <Card className="p-3.5 text-center">
          <span className="text-2xl font-bold text-[var(--hackhub-green)] font-[var(--font-display)]">
            {stats.agreed}
          </span>
          <span className="text-xs text-[var(--hackhub-ink)]/60 font-medium block">Agreed Decisions</span>
        </Card>
        <Card className="p-3.5 text-center">
          <span className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">
            {stats.disagreed}
          </span>
          <span className="text-xs text-[var(--hackhub-ink)]/60 font-medium block">Disagreements</span>
        </Card>
        <Card className="p-3.5 text-center">
          <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {stats.evaluatedByBoth} / {stats.total}
          </span>
          <span className="text-xs text-[var(--hackhub-ink)]/60 font-medium block">Both Evaluated</span>
        </Card>
      </div>

      {/* ─── Comparison Table ─── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <ArrowUpDown className="h-4 w-4" /> AI vs Human Evaluation Breakdown
          </CardTitle>
          <CardDescription>
            Side-by-side comparison of AI screening recommendations and human judge decisions.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y-2 divide-[var(--hackhub-ink)]/10">
            {comparisons.map((c) => (
              <div key={c.teamId} className="p-4 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                      {c.teamName}
                    </span>
                    <span className="text-xs text-[var(--hackhub-ink)]/40 font-bold">#{c.teamNumber}</span>
                    {c.agreement === "agree" && (
                      <Badge tone="success" className="flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" /> Consensus
                      </Badge>
                    )}
                    {c.agreement === "disagree" && (
                      <Badge tone="warning" className="flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" /> Divergence
                      </Badge>
                    )}
                    {c.agreement === "pending" && (
                      <Badge tone="muted">Pending Judge</Badge>
                    )}
                  </div>

                  {/* Side-by-side badges */}
                  <div className="flex items-center gap-3 text-xs">
                    {/* AI Assessment */}
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                      <span className="font-bold text-[var(--hackhub-ink)]">{c.aiScore} pts</span>
                      <Badge tone={c.aiRecommendation === "advance" ? "success" : c.aiRecommendation === "eliminate" ? "danger" : "warning"}>
                        {c.aiRecommendation}
                      </Badge>
                    </div>

                    <span className="text-[var(--hackhub-ink)]/30">vs</span>

                    {/* Judge Assessment */}
                    <div className="flex items-center gap-1.5">
                      <Gavel className="h-3.5 w-3.5 text-[var(--hackhub-blue)]" />
                      {c.judgeDecision ? (
                        <Badge tone={c.judgeDecision === "advance" ? "success" : c.judgeDecision === "eliminate" ? "danger" : "warning"}>
                          {c.judgeDecision}
                        </Badge>
                      ) : (
                        <span className="text-xs text-[var(--hackhub-ink)]/40 italic">Not judged</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Notes and criterion scores */}
                {(c.aiFeedback || c.judgeNotes) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                    {c.aiFeedback && (
                      <div className="rounded-xl bg-[var(--hackhub-cream)]/70 p-2.5 border border-[var(--hackhub-ink)]/15">
                        <span className="font-bold text-[var(--hackhub-ink)]/50 uppercase block text-[10px] mb-0.5">
                          AI Observation
                        </span>
                        <p className="text-[var(--hackhub-ink)]/80 line-clamp-2">{c.aiFeedback}</p>
                      </div>
                    )}
                    {c.judgeNotes && (
                      <div className="rounded-xl bg-white p-2.5 border border-[var(--hackhub-ink)]/15">
                        <span className="font-bold text-[var(--hackhub-ink)]/50 uppercase block text-[10px] mb-0.5">
                          Judge Notes
                        </span>
                        <p className="text-[var(--hackhub-ink)]/80 line-clamp-2">{c.judgeNotes}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
