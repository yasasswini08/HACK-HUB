import { useState, useMemo } from "react";
import {
  Sparkles, Shield, AlertTriangle, CheckCircle2, XCircle, Search,
  ArrowRight, RefreshCw, FileText, Check, AlertCircle, ChevronDown,
  ChevronUp, ExternalLink,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { useOriginalityReports, useScreenAllSubmissions, useUpdateOriginalityDecision } from "@/hooks/useOriginality";
import { useAdvancementStatus, useAdvanceTeams } from "@/hooks/useAdvancement";
import { useGenerateAllReports, useLeaderboard } from "@/hooks/useAIReports";
import { useHackathonTeams } from "@/hooks/useTeams";
import type { OriginalityReport } from "@/api/originality";

interface ScreeningCenterTabProps {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ScreeningCenterTab({ hackathonId, toast }: ScreeningCenterTabProps) {
  // Queries
  const { data: originalityData, isLoading: origLoading } = useOriginalityReports(hackathonId);
  const { data: advancementData, isLoading: advLoading } = useAdvancementStatus(hackathonId);
  const { data: aiLeaderboard, isLoading: aiLoading } = useLeaderboard(hackathonId);
  const { data: teamsData } = useHackathonTeams(hackathonId);

  // Mutations
  const screenAllOrigMut = useScreenAllSubmissions(hackathonId);
  const generateAllAIMut = useGenerateAllReports(hackathonId);
  const advanceTeamsMut = useAdvanceTeams(hackathonId);
  const updateDecisionMut = useUpdateOriginalityDecision(hackathonId);

  // Selection state for advancement
  const [selectedTeamIds, setSelectedTeamIds] = useState<Set<string>>(new Set());
  const [confirmAdvanceOpen, setConfirmAdvanceOpen] = useState(false);
  const [detailReport, setDetailReport] = useState<OriginalityReport | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [filter, setFilter] = useState<"all" | "high_risk" | "ai_pass">("all");

  const reports = originalityData?.reports ?? [];
  const teams = advancementData?.teams ?? teamsData?.teams ?? [];
  const aiRankings = aiLeaderboard?.rankings ?? [];

  // Map AI scores by teamId
  const aiScoreMap = useMemo(() => {
    const map = new Map<string, { totalScore: number; recommendation: string; feedback: string }>();
    for (const r of aiRankings) {
      const tId = typeof r.team === "string" ? r.team : (r.team as { _id?: string })?._id;
      if (tId) {
        map.set(tId, {
          totalScore: r.totalScore,
          recommendation: r.recommendation,
          overallFeedback: r.overallFeedback,
        } as unknown as { totalScore: number; recommendation: string; feedback: string });
      }
    }
    return map;
  }, [aiRankings]);

  // Map originality reports by teamId
  const origReportMap = useMemo(() => {
    const map = new Map<string, OriginalityReport>();
    for (const r of reports) {
      const tId = typeof r.team === "string" ? r.team : r.team?._id;
      if (tId) map.set(tId, r);
    }
    return map;
  }, [reports]);

  // Combined team rows
  const combinedTeams = useMemo(() => {
    return teams.map((team) => {
      const ai = aiScoreMap.get(team._id);
      const orig = origReportMap.get(team._id);
      return {
        ...team,
        aiScore: ai?.totalScore ?? null,
        aiRecommendation: ai?.recommendation ?? null,
        originalityScore: orig?.originalityScore ?? null,
        riskLevel: orig?.riskLevel ?? null,
        organizerDecision: orig?.organizerDecision ?? "pending",
        hasReport: !!orig,
      };
    });
  }, [teams, aiScoreMap, origReportMap]);

  // Filtered teams
  const filteredTeams = useMemo(() => {
    if (filter === "high_risk") {
      return combinedTeams.filter((t) => t.riskLevel === "high" || t.riskLevel === "medium");
    }
    if (filter === "ai_pass") {
      return combinedTeams.filter((t) => t.aiRecommendation === "advance");
    }
    return combinedTeams;
  }, [combinedTeams, filter]);

  // Selection handlers
  const handleToggleSelect = (teamId: string) => {
    setSelectedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedTeamIds(new Set(combinedTeams.map((t) => t._id)));
  };

  const handleDeselectAll = () => {
    setSelectedTeamIds(new Set());
  };

  const handleSelectAIRecommended = () => {
    const recIds = combinedTeams
      .filter((t) => t.aiRecommendation === "advance")
      .map((t) => t._id);
    setSelectedTeamIds(new Set(recIds));
    toast(`Selected ${recIds.length} AI-recommended teams`, "info");
  };

  const handleRunAIScreening = async () => {
    try {
      const result = await generateAllAIMut.mutateAsync();
      toast(result.message || "AI screening completed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "AI screening failed", "error");
    }
  };

  const handleRunOriginalityScreening = async () => {
    try {
      const result = await screenAllOrigMut.mutateAsync();
      toast(`Originality screening complete: ${result.results.screened} screened`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Originality screening failed", "error");
    }
  };

  // Advancement action
  const handleConfirmAdvance = async () => {
    const ids = Array.from(selectedTeamIds);
    try {
      const result = await advanceTeamsMut.mutateAsync(ids);
      toast(`Advanced ${result.advanced} teams, eliminated ${result.eliminated}`, "success");
      setConfirmAdvanceOpen(false);
      setSelectedTeamIds(new Set());
    } catch (err) {
      toast(err instanceof Error ? err.message : "Advancement failed", "error");
    }
  };

  // Organizer decision update
  const handleUpdateDecision = async (teamId: string, decision: string) => {
    try {
      await updateDecisionMut.mutateAsync({ teamId, decision, notes: decisionNotes });
      toast(`Decision updated: ${decision}`, "success");
      setDetailReport(null);
      setDecisionNotes("");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update decision", "error");
    }
  };

  const riskBadgeTone = (risk: string | null) => {
    if (!risk || risk === "clear") return "success" as const;
    if (risk === "low") return "muted" as const;
    if (risk === "medium") return "warning" as const;
    if (risk === "high") return "danger" as const;
    return "primary" as const;
  };

  const aiBadgeTone = (rec: string | null) => {
    if (rec === "advance") return "success" as const;
    if (rec === "hold") return "warning" as const;
    if (rec === "eliminate") return "danger" as const;
    return "muted" as const;
  };

  const isLoading = origLoading || advLoading || aiLoading;

  return (
    <div className="space-y-6">
      {/* ─── Header & Actions ─── */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-[var(--hackhub-orange)]" />
                Project Screening Center
              </CardTitle>
              <CardDescription>
                AI technical screening & originality analysis. AI advises — you decide which teams advance.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                loading={generateAllAIMut.isPending}
                onClick={handleRunAIScreening}
              >
                <Sparkles className="mr-1.5 h-4 w-4" /> Run AI Screening
              </Button>
              <Button
                variant="outline"
                loading={screenAllOrigMut.isPending}
                onClick={handleRunOriginalityScreening}
              >
                <Shield className="mr-1.5 h-4 w-4" /> Run Originality Screening
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* ─── Summary Counters ─── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {teams.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Total Teams</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-green)] font-[var(--font-display)]">
            {aiRankings.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">AI Screened</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">
            {reports.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Originality Checked</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-red)] font-[var(--font-display)]">
            {reports.filter((r) => r.riskLevel === "high" || r.riskLevel === "medium").length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Flagged Signals</p>
        </Card>
      </div>

      {/* ─── Advancement Controls Bar ─── */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              {selectedTeamIds.size} of {combinedTeams.length} selected
            </span>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" onClick={handleSelectAll}>
                Select All
              </Button>
              <Button size="sm" variant="outline" onClick={handleDeselectAll}>
                Deselect
              </Button>
              <Button size="sm" variant="outline" onClick={handleSelectAIRecommended}>
                <Sparkles className="mr-1 h-3.5 w-3.5" /> AI Recommended
              </Button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Filter buttons */}
            <div className="flex rounded-xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-0.5">
              <button
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                  filter === "all" ? "bg-[var(--hackhub-orange)] text-white" : "text-[var(--hackhub-ink)]"
                }`}
                onClick={() => setFilter("all")}
              >
                All
              </button>
              <button
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                  filter === "high_risk" ? "bg-[var(--hackhub-red)] text-white" : "text-[var(--hackhub-ink)]"
                }`}
                onClick={() => setFilter("high_risk")}
              >
                High Risk
              </button>
              <button
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                  filter === "ai_pass" ? "bg-[var(--hackhub-green)] text-white" : "text-[var(--hackhub-ink)]"
                }`}
                onClick={() => setFilter("ai_pass")}
              >
                AI Pass
              </button>
            </div>

            <Button
              disabled={selectedTeamIds.size === 0}
              onClick={() => setConfirmAdvanceOpen(true)}
            >
              <ArrowRight className="mr-1.5 h-4 w-4" /> Advance Selected ({selectedTeamIds.size})
            </Button>
          </div>
        </div>
      </Card>

      {/* ─── Team Screening List ─── */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-12 text-center">
              <Spinner label="Loading screening data..." />
            </div>
          ) : filteredTeams.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon={<Shield className="h-6 w-6" />}
                title="No teams match filter"
                description="Change your filter or run screening to see results."
              />
            </div>
          ) : (
            <div className="divide-y-2 divide-[var(--hackhub-ink)]/10">
              {filteredTeams.map((team) => {
                const isSelected = selectedTeamIds.has(team._id);
                const report = origReportMap.get(team._id);

                return (
                  <div
                    key={team._id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 gap-3 transition-colors ${
                      isSelected ? "bg-[var(--hackhub-cream)]/50" : "hover:bg-white"
                    }`}
                  >
                    {/* Checkbox + Team info */}
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(team._id)}
                        className="h-5 w-5 rounded-lg border-2 border-[var(--hackhub-ink)] accent-[var(--hackhub-orange)] cursor-pointer"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                            {team.teamName}
                          </span>
                          <span className="text-xs text-[var(--hackhub-ink)]/40 font-bold">
                            #{team.teamNumber}
                          </span>
                          <Badge tone={team.status === "active" ? "success" : team.status === "eliminated" ? "danger" : "muted"}>
                            {team.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-[var(--hackhub-ink)]/60">
                          {"members" in team && Array.isArray(team.members) ? team.members.length : 0} members
                        </p>
                      </div>
                    </div>

                    {/* Screening Scores & Badges */}
                    <div className="flex flex-wrap items-center gap-3">
                      {/* AI Score */}
                      <div className="text-right">
                        <span className="text-xs text-[var(--hackhub-ink)]/50 font-bold uppercase block">AI Score</span>
                        {team.aiScore !== null ? (
                          <div className="flex items-center gap-1.5 justify-end">
                            <span className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                              {team.aiScore}
                            </span>
                            <Badge tone={aiBadgeTone(team.aiRecommendation)}>
                              {team.aiRecommendation ?? "N/A"}
                            </Badge>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--hackhub-ink)]/40 italic">Not screened</span>
                        )}
                      </div>

                      {/* Originality Score */}
                      <div className="text-right">
                        <span className="text-xs text-[var(--hackhub-ink)]/50 font-bold uppercase block">Originality</span>
                        {team.originalityScore !== null ? (
                          <div className="flex items-center gap-1.5 justify-end">
                            <span className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                              {team.originalityScore}%
                            </span>
                            <Badge tone={riskBadgeTone(team.riskLevel)}>
                              {team.riskLevel ?? "Clear"}
                            </Badge>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--hackhub-ink)]/40 italic">Not checked</span>
                        )}
                      </div>

                      {/* View Report Button */}
                      {report && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDetailReport(report)}
                        >
                          <FileText className="h-3.5 w-3.5 mr-1" /> Report
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── Originality Detail Dialog ─── */}
      <Dialog
        open={!!detailReport}
        onClose={() => setDetailReport(null)}
        title={`Originality Report — ${detailReport?.team?.teamName ?? "Team"}`}
        description="Detailed screening signals, repository provenance, and similarity evidence."
      >
        {detailReport && (
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
            {/* Top metrics */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Originality</span>
                <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  {detailReport.originalityScore}%
                </span>
              </div>
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Risk Level</span>
                <Badge tone={riskBadgeTone(detailReport.riskLevel)} className="mt-1">
                  {detailReport.riskLevel}
                </Badge>
              </div>
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Max Similarity</span>
                <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  {Math.round(detailReport.maxSimilarity * 100)}%
                </span>
              </div>
            </div>

            {/* Summary */}
            <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-3.5">
              <p className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase mb-1">Summary</p>
              <p className="text-sm text-[var(--hackhub-ink)]">{detailReport.summary}</p>
            </div>

            {/* Provenance */}
            <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-3.5 space-y-2">
              <p className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase">Repository Provenance</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Repo Age:</span>{" "}
                  <span className="font-bold">{detailReport.provenance?.repoAgeDays ?? 0} days</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Commits:</span>{" "}
                  <span className="font-bold">{detailReport.provenance?.commitCount ?? 0}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Contributors:</span>{" "}
                  <span className="font-bold">{detailReport.provenance?.contributorCount ?? 0}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Is Fork:</span>{" "}
                  <span className="font-bold">{detailReport.provenance?.isFork ? "Yes" : "No"}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Pre-Hackathon Activity:</span>{" "}
                  <span className="font-bold">{detailReport.provenance?.hasPreHackathonActivity ? "Detected" : "None"}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Confidence:</span>{" "}
                  <span className="font-bold capitalize">{detailReport.provenance?.provenanceConfidence ?? "medium"}</span>
                </div>
              </div>
            </div>

            {/* Signals */}
            {(detailReport.signals?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase">Signals Detected ({detailReport.signals.length})</p>
                {detailReport.signals.map((sig, idx) => (
                  <div
                    key={idx}
                    className={`rounded-2xl border-2 border-[var(--hackhub-ink)] p-3 text-xs flex items-start gap-2 ${
                      sig.severity === "critical"
                        ? "bg-[var(--hackhub-red)]/10 text-[var(--hackhub-red)]"
                        : sig.severity === "warning"
                          ? "bg-[var(--hackhub-orange)]/10 text-[var(--hackhub-orange)]"
                          : "bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)]"
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{sig.description}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Similarity Matches */}
            {(detailReport.similarityMatches?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase">
                  Similarity Matches ({detailReport.similarityMatches.length})
                </p>
                {detailReport.similarityMatches.map((match, idx) => (
                  <div key={idx} className="rounded-2xl border-2 border-[var(--hackhub-ink)] p-3 bg-white space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">{match.matchedTeamName || match.matchedHackathonTitle || "External Source"}</span>
                      <Badge tone={match.overallSimilarity >= 0.7 ? "danger" : "warning"}>
                        {Math.round(match.overallSimilarity * 100)}% match
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--hackhub-ink)]/70">{match.explanation}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Organizer Decision Actions */}
            <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-4 space-y-3">
              <p className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase">Organizer Decision</p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleUpdateDecision(detailReport.team._id, "cleared")}
                >
                  <Check className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-green)]" /> Clear Project
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleUpdateDecision(detailReport.team._id, "under_investigation")}
                >
                  <AlertCircle className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-orange)]" /> Under Review
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleUpdateDecision(detailReport.team._id, "flagged")}
                >
                  <XCircle className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-red)]" /> Flag
                </Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* ─── Confirm Advancement Dialog ─── */}
      <Dialog
        open={confirmAdvanceOpen}
        onClose={() => setConfirmAdvanceOpen(false)}
        title="Confirm Team Advancement"
        description="Advance selected teams to the next round. All other teams will be eliminated."
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-4">
            <p className="text-sm font-bold text-[var(--hackhub-ink)]">
              {selectedTeamIds.size} team(s) will ADVANCE
            </p>
            <p className="text-xs text-[var(--hackhub-ink)]/60 mt-1">
              {combinedTeams.length - selectedTeamIds.size} team(s) will be ELIMINATED and will receive a notification.
            </p>
          </div>
          <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] p-3 text-xs text-[var(--hackhub-red)] flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>This action cannot be automatically undone. Eliminated teams will no longer be eligible for judge scoring.</span>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmAdvanceOpen(false)}>
              Cancel
            </Button>
            <Button loading={advanceTeamsMut.isPending} onClick={handleConfirmAdvance}>
              Confirm Advancement
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
