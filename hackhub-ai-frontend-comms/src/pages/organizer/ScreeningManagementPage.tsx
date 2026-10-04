import { useState, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import {
  Shield,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Search,
  ArrowRight,
  FileText,
  Check,
  AlertCircle,
  ExternalLink,
  ChevronLeft,
  Filter,
  History,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  useOriginalityReports,
  useScreenAllSubmissions,
  useUpdateOriginalityDecision,
  useScreenSubmission,
} from "@/hooks/useOriginality";
import { useAdvancementStatus, useAdvanceTeams } from "@/hooks/useAdvancement";
import { useGenerateAllReports, useLeaderboard } from "@/hooks/useAIReports";
import { useHackathon } from "@/hooks/useHackathons";
import type { OriginalityReport } from "@/api/originality";

export function ScreeningManagementPage() {
  const { id: hackathonId, teamId: urlTeamId } = useParams<{ id: string; teamId?: string }>();
  const { data: hackathonData } = useHackathon(hackathonId);
  const hackathon = hackathonData?.hackathon;

  const { data: originalityData, isLoading: origLoading } = useOriginalityReports(hackathonId);
  const { data: advancementData, isLoading: advLoading } = useAdvancementStatus(hackathonId);
  const { data: aiLeaderboard, isLoading: aiLoading } = useLeaderboard(hackathonId);

  const screenAllOrigMut = useScreenAllSubmissions(hackathonId!);
  const screenSingleOrigMut = useScreenSubmission(hackathonId!);
  const generateAllAIMut = useGenerateAllReports(hackathonId!);
  const advanceTeamsMut = useAdvanceTeams(hackathonId!);
  const updateDecisionMut = useUpdateOriginalityDecision(hackathonId!);

  const [selectedTeamIds, setSelectedTeamIds] = useState<Set<string>>(new Set());
  const [confirmAdvanceOpen, setConfirmAdvanceOpen] = useState(false);
  const [selectedReport, setSelectedReport] = useState<OriginalityReport | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [filter, setFilter] = useState<
    "all" | "high_risk" | "medium_risk" | "clear" | "manual_review" | "ai_advance" | "eliminated"
  >("all");
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: "success" | "error" | "info" } | null>(null);

  const showToast = (text: string, tone: "success" | "error" | "info" = "info") => {
    setToastMessage({ text, tone });
    setTimeout(() => setToastMessage(null), 4000);
  };

  const reports = originalityData?.reports ?? [];
  const teams = advancementData?.teams ?? [];
  const aiRankings = aiLeaderboard?.rankings ?? [];

  // Map AI scores by teamId
  const aiScoreMap = useMemo(() => {
    const map = new Map<string, { totalScore: number; recommendation: string }>();
    for (const r of aiRankings) {
      const tId = typeof r.team === "string" ? r.team : (r.team as { _id?: string })?._id;
      if (tId) {
        map.set(tId, { totalScore: r.totalScore, recommendation: r.recommendation });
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

  // Combined teams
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
        report: orig,
      };
    });
  }, [teams, aiScoreMap, origReportMap]);

  // Auto-select report if urlTeamId is present
  useMemo(() => {
    if (urlTeamId && reports.length > 0 && !selectedReport) {
      const rep = reports.find((r) => {
        const tId = typeof r.team === "string" ? r.team : r.team?._id;
        return tId === urlTeamId;
      });
      if (rep) setSelectedReport(rep);
    }
  }, [urlTeamId, reports, selectedReport]);

  // Filtered & searched teams
  const filteredTeams = useMemo(() => {
    return combinedTeams.filter((t) => {
      // Search filter
      const matchesSearch =
        searchTerm === "" ||
        t.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        String(t.teamNumber).includes(searchTerm);

      if (!matchesSearch) return false;

      // Status/Risk filter
      if (filter === "high_risk") return t.riskLevel === "high";
      if (filter === "medium_risk") return t.riskLevel === "medium";
      if (filter === "clear") return t.riskLevel === "clear" || t.riskLevel === "low";
      if (filter === "manual_review") return t.riskLevel === "manual_review" || t.organizerDecision === "manual_review";
      if (filter === "ai_advance") return t.aiRecommendation === "advance";
      if (filter === "eliminated") return t.status === "eliminated";

      return true;
    });
  }, [combinedTeams, filter, searchTerm]);

  // Handlers
  const handleToggleSelect = (teamId: string) => {
    setSelectedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedTeamIds(new Set(filteredTeams.map((t) => t._id)));
  };

  const handleDeselectAll = () => {
    setSelectedTeamIds(new Set());
  };

  const handleSelectAIRecommended = () => {
    const recIds = combinedTeams.filter((t) => t.aiRecommendation === "advance").map((t) => t._id);
    setSelectedTeamIds(new Set(recIds));
    showToast(`Selected ${recIds.length} AI-recommended teams`, "info");
  };

  const handleRunAIScreening = async () => {
    try {
      const result = await generateAllAIMut.mutateAsync();
      showToast(result.message || "AI screening completed", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "AI screening failed", "error");
    }
  };

  const handleRunOriginalityScreening = async () => {
    try {
      const result = await screenAllOrigMut.mutateAsync();
      showToast(`Originality screening complete: ${result.results.screened} screened`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Originality screening failed", "error");
    }
  };

  const handleRunSingleScreening = async (teamId: string) => {
    try {
      const result = await screenSingleOrigMut.mutateAsync(teamId);
      showToast("Single team screening completed", "success");
      if (result.report) setSelectedReport(result.report);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Screening failed", "error");
    }
  };

  const handleConfirmAdvance = async () => {
    const ids = Array.from(selectedTeamIds);
    try {
      const result = await advanceTeamsMut.mutateAsync(ids);
      showToast(`Advanced ${result.advanced} teams, eliminated ${result.eliminated}`, "success");
      setConfirmAdvanceOpen(false);
      setSelectedTeamIds(new Set());
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Advancement failed", "error");
    }
  };

  const handleDecision = async (teamId: string, decision: "advance" | "manual_review" | "eliminate" | "cleared") => {
    try {
      const updated = await updateDecisionMut.mutateAsync({
        teamId,
        decision,
        notes: decisionNotes,
      });
      showToast(`Team decision updated to ${decision.toUpperCase()}`, "success");
      if (updated.report) setSelectedReport(updated.report);
      setDecisionNotes("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to record decision", "error");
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
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Toast */}
      {toastMessage && (
        <div
          className={`fixed top-4 right-4 z-50 rounded-2xl border-3 border-[var(--hackhub-ink)] px-4 py-3 font-bold text-sm shadow-[4px_4px_0px_#1F2937] ${
            toastMessage.tone === "success"
              ? "bg-[var(--hackhub-green)] text-white"
              : toastMessage.tone === "error"
              ? "bg-[var(--hackhub-red)] text-white"
              : "bg-[var(--hackhub-orange)] text-white"
          }`}
        >
          {toastMessage.text}
        </div>
      )}

      {/* Navigation Breadcrumb */}
      <div className="flex items-center gap-2 text-xs font-bold text-[var(--hackhub-ink)]/60">
        <Link to={`/organizer/hackathons/${hackathonId}`} className="hover:underline flex items-center gap-1">
          <ChevronLeft className="h-3.5 w-3.5" /> Back to Hackathon Manage
        </Link>
        <span>/</span>
        <span className="text-[var(--hackhub-ink)]">Screening Management</span>
      </div>

      {/* Top Banner */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Shield className="h-6 w-6 text-[var(--hackhub-orange)]" />
                <CardTitle className="text-xl font-[var(--font-display)]">
                  Screening & Advancement Center
                </CardTitle>
              </div>
              <CardDescription className="mt-1">
                {hackathon?.title} — Review AI screening, examine code-provenance evidence, and advance qualified teams.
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

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {teams.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Total Registered</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-green)] font-[var(--font-display)]">
            {aiRankings.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">AI Evaluated</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">
            {reports.length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Originality Screened</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-red)] font-[var(--font-display)]">
            {reports.filter((r) => r.riskLevel === "high" || r.riskLevel === "medium").length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Attention Required</p>
        </Card>
      </div>

      {/* Control & Filter Bar */}
      <Card className="p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          {/* Search Input */}
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--hackhub-ink)]/40" />
            <input
              type="text"
              placeholder="Search team name or number..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white pl-9 pr-3 py-1.5 text-xs font-medium text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937] placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)]"
            />
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: "All" },
              { id: "high_risk", label: "High Risk" },
              { id: "medium_risk", label: "Medium Risk" },
              { id: "manual_review", label: "Under Review" },
              { id: "clear", label: "Clear" },
              { id: "ai_advance", label: "AI Advance" },
              { id: "eliminated", label: "Eliminated" },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id as typeof filter)}
                className={`px-3 py-1 text-xs font-bold rounded-xl border-2 border-[var(--hackhub-ink)] transition-all ${
                  filter === f.id
                    ? "bg-[var(--hackhub-orange)] text-white shadow-[2px_2px_0px_#1F2937]"
                    : "bg-white text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Advance Actions */}
          <div className="flex items-center gap-2">
            <Button
              disabled={selectedTeamIds.size === 0}
              onClick={() => setConfirmAdvanceOpen(true)}
            >
              <ArrowRight className="mr-1.5 h-4 w-4" /> Advance Selected ({selectedTeamIds.size})
            </Button>
          </div>
        </div>

        {/* Selection Shortcuts */}
        <div className="flex items-center gap-2 mt-3 pt-3 border-t-2 border-[var(--hackhub-ink)]/10 text-xs">
          <span className="font-bold text-[var(--hackhub-ink)]/60">
            {selectedTeamIds.size} of {filteredTeams.length} selected
          </span>
          <button onClick={handleSelectAll} className="text-[var(--hackhub-orange)] font-bold hover:underline">
            Select All
          </button>
          <span>•</span>
          <button onClick={handleDeselectAll} className="text-[var(--hackhub-ink)]/60 font-bold hover:underline">
            Deselect All
          </button>
          <span>•</span>
          <button onClick={handleSelectAIRecommended} className="text-[var(--hackhub-green)] font-bold hover:underline flex items-center gap-1">
            <Sparkles className="h-3 w-3" /> Select AI Recommended
          </button>
        </div>
      </Card>

      {/* Main Team Table Card */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-12 text-center">
              <Spinner label="Loading screening center data..." />
            </div>
          ) : filteredTeams.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon={<Shield className="h-6 w-6" />}
                title="No teams found"
                description="Try clearing your search query or changing filters."
              />
            </div>
          ) : (
            <div className="divide-y-2 divide-[var(--hackhub-ink)]/10">
              {filteredTeams.map((team) => {
                const isSelected = selectedTeamIds.has(team._id);
                const report = team.report;

                return (
                  <div
                    key={team._id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 gap-3 transition-colors ${
                      isSelected ? "bg-[var(--hackhub-cream)]/50" : "hover:bg-white"
                    }`}
                  >
                    {/* Checkbox & Team Info */}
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
                          {team.organizerDecision !== "pending" && (
                            <Badge tone="primary" className="text-[10px]">
                              Decision: {team.organizerDecision}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-[var(--hackhub-ink)]/60">
                          {"members" in team && Array.isArray(team.members) ? team.members.length : 0} members
                        </p>
                      </div>
                    </div>

                    {/* Scores, Badges, & Actions */}
                    <div className="flex flex-wrap items-center gap-4">
                      {/* AI Score */}
                      <div className="text-right">
                        <span className="text-[10px] text-[var(--hackhub-ink)]/50 font-bold uppercase block">AI Score</span>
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
                          <span className="text-xs text-[var(--hackhub-ink)]/40 italic">Not evaluated</span>
                        )}
                      </div>

                      {/* Originality Score */}
                      <div className="text-right">
                        <span className="text-[10px] text-[var(--hackhub-ink)]/50 font-bold uppercase block">Originality</span>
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
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-xs h-7 px-2"
                            onClick={() => handleRunSingleScreening(team._id)}
                          >
                            Run Check
                          </Button>
                        )}
                      </div>

                      {/* Action buttons */}
                      {report ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedReport(report)}
                        >
                          <FileText className="h-3.5 w-3.5 mr-1" /> View Report
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={screenSingleOrigMut.isPending}
                          onClick={() => handleRunSingleScreening(team._id)}
                        >
                          <Shield className="h-3.5 w-3.5 mr-1" /> Screen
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

      {/* ── Detailed Originality Report Dialog ── */}
      <Dialog
        open={!!selectedReport}
        onClose={() => setSelectedReport(null)}
        title={`Screening Report — ${selectedReport?.team?.teamName || "Team"}`}
        description="Comprehensive code provenance analysis, 5-signal metrics, and decision management."
      >
        {selectedReport && (
          <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-2">
            {/* Top Score Summary */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Originality</span>
                <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  {selectedReport.originalityScore}%
                </span>
              </div>
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Risk Level</span>
                <Badge tone={riskBadgeTone(selectedReport.riskLevel)} className="mt-1">
                  {selectedReport.riskLevel}
                </Badge>
              </div>
              <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-3 text-center">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Confidence</span>
                <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  {selectedReport.confidence || 85}%
                </span>
              </div>
            </div>

            {/* Summary Text */}
            <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-3.5">
              <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block mb-1">Executive Summary</span>
              <p className="text-sm text-[var(--hackhub-ink)] leading-relaxed">{selectedReport.summary}</p>
            </div>

            {/* 5-Signal Breakdown */}
            {selectedReport.signalBreakdown && (
              <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-4 space-y-3">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">5-Signal Dimensional Analysis</span>
                <div className="space-y-3">
                  {renderBreakdownRow("Code & Token Similarity", selectedReport.signalBreakdown.codeSimilarity)}
                  {renderBreakdownRow("Repository Provenance", selectedReport.signalBreakdown.provenance)}
                  {renderBreakdownRow("Commit History & Timeline", selectedReport.signalBreakdown.commitHistory)}
                  {renderBreakdownRow("Documentation / README", selectedReport.signalBreakdown.documentation)}
                  {renderBreakdownRow("AST Structural Signatures", selectedReport.signalBreakdown.structural)}
                </div>
              </div>
            )}

            {/* Provenance Details */}
            <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-3.5 space-y-2">
              <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Repository Metadata</span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Repo Age:</span>{" "}
                  <span className="font-bold">{selectedReport.provenance?.repoAgeDays ?? 0} days</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Commit Count:</span>{" "}
                  <span className="font-bold">{selectedReport.provenance?.commitCount ?? 0}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Contributors:</span>{" "}
                  <span className="font-bold">{selectedReport.provenance?.contributorCount ?? 0}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Is Fork:</span>{" "}
                  <span className="font-bold">{selectedReport.provenance?.isFork ? "Yes (Fork)" : "No"}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Pre-Hackathon Commits:</span>{" "}
                  <span className="font-bold">{selectedReport.provenance?.preHackathonCommits ?? 0}</span>
                </div>
                <div>
                  <span className="text-[var(--hackhub-ink)]/50">Analyzed Commit:</span>{" "}
                  <span className="font-mono">{selectedReport.analyzedCommit?.substring(0, 7) || "HEAD"}</span>
                </div>
              </div>
            </div>

            {/* Concrete Findings */}
            {selectedReport.findings && selectedReport.findings.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">
                  Findings & Reproducible Evidence ({selectedReport.findings.length})
                </span>
                {selectedReport.findings.map((f) => (
                  <div
                    key={f.id || f.title}
                    className={`rounded-2xl border-2 border-[var(--hackhub-ink)] p-3 text-xs space-y-1 ${
                      f.severity === "critical"
                        ? "bg-red-50 text-[var(--hackhub-red)]"
                        : f.severity === "warning"
                        ? "bg-amber-50 text-amber-900"
                        : "bg-white text-[var(--hackhub-ink)]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{f.title}</span>
                      <Badge tone={f.severity === "critical" ? "danger" : f.severity === "warning" ? "warning" : "muted"}>
                        {f.severity}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed">{f.message}</p>
                    {f.evidence?.submittedFile && (
                      <p className="text-[11px] font-mono text-gray-600">
                        Target: {f.evidence.submittedFile} • Matched: {f.evidence.matchedSource}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Decision History */}
            {selectedReport.decisionHistory && selectedReport.decisionHistory.length > 0 && (
              <div className="rounded-2xl bg-white border-2 border-[var(--hackhub-ink)] p-3.5 space-y-2">
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" /> Decision Audit Trail
                </span>
                <div className="space-y-2">
                  {selectedReport.decisionHistory.map((dh, i) => (
                    <div key={i} className="text-xs border-b border-[var(--hackhub-ink)]/10 pb-1.5 last:border-0">
                      <div className="flex items-center justify-between">
                        <span className="font-bold capitalize">{dh.decision}</span>
                        <span className="text-[10px] text-gray-500">
                          {new Date(dh.decidedAt).toLocaleString()}
                        </span>
                      </div>
                      {dh.notes && <p className="text-[11px] text-gray-600 mt-0.5">{dh.notes}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Organizer Decision Controls */}
            <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-4 space-y-3">
              <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Record Organizer Decision</span>
              <textarea
                placeholder="Optional notes or rationale for team members..."
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                className="w-full rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-2.5 text-xs text-[var(--hackhub-ink)] focus:outline-none"
                rows={2}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleDecision(selectedReport.team._id, "advance")}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-green)]" /> Advance Team
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleDecision(selectedReport.team._id, "manual_review")}
                >
                  <AlertCircle className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-orange)]" /> Manual Review
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleDecision(selectedReport.team._id, "eliminate")}
                >
                  <XCircle className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-red)]" /> Eliminate Team
                </Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* ── Confirm Advancement Dialog ── */}
      <Dialog
        open={confirmAdvanceOpen}
        onClose={() => setConfirmAdvanceOpen(false)}
        title="Confirm Advancement Selection"
        description="Advance chosen teams to the judging round. Teams not selected will be eliminated."
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] p-4">
            <p className="text-sm font-bold text-[var(--hackhub-ink)]">
              {selectedTeamIds.size} team(s) will ADVANCE to judging
            </p>
            <p className="text-xs text-[var(--hackhub-ink)]/60 mt-1">
              {filteredTeams.length - selectedTeamIds.size} team(s) will be eliminated and receive notification updates.
            </p>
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

function renderBreakdownRow(label: string, item: { score: number; confidence: number; description: string }) {
  const origPercent = Math.max(0, 100 - item.score);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-[var(--hackhub-ink)]">{label}</span>
        <span className="font-bold text-[var(--hackhub-ink)]">{origPercent}% Original</span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--hackhub-cream)] border border-[var(--hackhub-ink)] overflow-hidden">
        <div
          className={`h-full ${
            origPercent >= 75 ? "bg-[var(--hackhub-green)]" : origPercent >= 50 ? "bg-[var(--hackhub-orange)]" : "bg-[var(--hackhub-red)]"
          }`}
          style={{ width: `${origPercent}%` }}
        />
      </div>
    </div>
  );
}
