import { useState, useMemo, useEffect } from "react";
import {
  Sparkles, Shield, AlertTriangle, CheckCircle2, XCircle, Search,
  ArrowRight, RefreshCw, FileText, Check, AlertCircle, ChevronDown,
  ChevronUp, ExternalLink, Clock, Play, Pause, Square, UserCheck,
  Scale, HelpCircle, Layers, Sliders, CheckSquare, Edit3, Trash2, Plus
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { useOriginalityReports, useScreenAllSubmissions, useUpdateOriginalityDecision } from "@/hooks/useOriginality";
import { useAdvancementStatus, useAdvanceTeams } from "@/hooks/useAdvancement";
import { useGenerateAllReports, useLeaderboard } from "@/hooks/useAIReports";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { reviewRoundsApi } from "@/api/reviewRounds";
import type { OriginalityReport } from "@/api/originality";
import type {
  ReviewRound,
  EvaluationCriterion,
  RoundTimerState,
  WhyNotFinalistExplanation,
  CalibrationItem,
  EvidenceType
} from "@/types";

interface ScreeningCenterTabProps {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ScreeningCenterTab({ hackathonId, toast }: ScreeningCenterTabProps) {
  // Queries
  const { data: roundsData, refetch: refetchRounds } = useReviewRounds(hackathonId);
  const { data: originalityData, isLoading: origLoading } = useOriginalityReports(hackathonId);
  const { data: advancementData, isLoading: advLoading } = useAdvancementStatus(hackathonId);
  const { data: aiLeaderboard, isLoading: aiLoading, refetch: refetchAi } = useLeaderboard(hackathonId);
  const { data: teamsData } = useHackathonTeams(hackathonId);

  // Active round selection
  const rounds = roundsData?.reviewRounds ?? [];
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const activeRound = useMemo(
    () => rounds.find((r) => r._id === selectedRoundId) || rounds[0] || null,
    [rounds, selectedRoundId]
  );

  // Authoritative Round Timer
  const [timerState, setTimerState] = useState<RoundTimerState | null>(null);
  const [isOperatingRound, setIsOperatingRound] = useState(false);

  const fetchTimer = async () => {
    if (!activeRound?._id) return;
    try {
      const res = await reviewRoundsApi.getTimer(hackathonId, activeRound._id);
      if (res.success && res.timer) {
        setTimerState(res.timer);
      }
    } catch (_) {
      // Fallback
    }
  };

  useEffect(() => {
    fetchTimer();
    const interval = setInterval(fetchTimer, 10000);
    return () => clearInterval(interval);
  }, [hackathonId, activeRound?._id]);

  // Round controls
  const handleStartRound = async () => {
    if (!activeRound) return;
    setIsOperatingRound(true);
    try {
      const res = await reviewRoundsApi.start(hackathonId, activeRound._id);
      toast(res.message || "Round started successfully", "success");
      await refetchRounds();
      await fetchTimer();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to start round", "error");
    } finally {
      setIsOperatingRound(false);
    }
  };

  const handlePauseRound = async () => {
    if (!activeRound) return;
    setIsOperatingRound(true);
    try {
      const res = await reviewRoundsApi.pause(hackathonId, activeRound._id);
      toast(res.message || "Round paused", "info");
      await refetchRounds();
      await fetchTimer();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to pause round", "error");
    } finally {
      setIsOperatingRound(false);
    }
  };

  const handleResumeRound = async () => {
    if (!activeRound) return;
    setIsOperatingRound(true);
    try {
      const res = await reviewRoundsApi.resume(hackathonId, activeRound._id);
      toast(res.message || "Round resumed", "success");
      await refetchRounds();
      await fetchTimer();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to resume round", "error");
    } finally {
      setIsOperatingRound(false);
    }
  };

  const handleStopRound = async () => {
    if (!activeRound) return;
    setIsOperatingRound(true);
    try {
      const res = await reviewRoundsApi.stop(hackathonId, activeRound._id);
      toast(res.message || "Round completed", "success");
      await refetchRounds();
      await fetchTimer();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to stop round", "error");
    } finally {
      setIsOperatingRound(false);
    }
  };

  // --- Dynamic Criteria Approval State ---
  const [criteriaModalOpen, setCriteriaModalOpen] = useState(false);
  const [problemText, setProblemText] = useState("");
  const [problemDomain, setProblemDomain] = useState("general");
  const [analyzingProblem, setAnalyzingProblem] = useState(false);
  const [editableCriteria, setEditableCriteria] = useState<EvaluationCriterion[]>([]);
  const [extractedRequirements, setExtractedRequirements] = useState<any[]>([]);
  const [approvingCriteria, setApprovingCriteria] = useState(false);

  const handleOpenCriteriaModal = () => {
    if (activeRound) {
      setProblemText(activeRound.problemStatement || activeRound.description || "");
      setEditableCriteria(activeRound.evaluationCriteria || []);
      setExtractedRequirements(activeRound.problemRequirements || []);
    }
    setCriteriaModalOpen(true);
  };

  const handleAnalyzeProblem = async () => {
    if (!problemText.trim() || !activeRound) {
      toast("Please enter a problem statement to analyze", "error");
      return;
    }
    setAnalyzingProblem(true);
    try {
      const res = await reviewRoundsApi.analyzeProblem(hackathonId, activeRound._id, {
        problemStatement: problemText,
        title: activeRound.title,
        domain: problemDomain,
      });
      if (res.success && res.analysis) {
        setExtractedRequirements(res.analysis.requirements || []);
        const suggestions: EvaluationCriterion[] = (res.analysis.suggestedCriteria || []).map((sc: any) => ({
          key: sc.key || sc.name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
          name: sc.name,
          description: sc.description || "",
          aiPrompt: sc.aiPrompt || `Evaluate ${sc.name} rigorously`,
          category: sc.category || "functional",
          weight: sc.weight || 20,
          evidenceExpected: sc.evidenceExpected || "",
          confidence: sc.confidence || 0.85,
          mandatory: Boolean(sc.mandatory),
          maxScore: sc.maxScore || 20,
          passingScore: sc.passingScore || 0,
        }));
        setEditableCriteria(suggestions);
        toast(`Generated ${suggestions.length} dynamic criteria based on problem statement`, "success");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "AI problem analysis failed", "error");
    } finally {
      setAnalyzingProblem(false);
    }
  };

  const handleApproveCriteria = async () => {
    if (!activeRound) return;
    if (editableCriteria.length === 0) {
      toast("At least one evaluation criterion is required", "error");
      return;
    }
    setApprovingCriteria(true);
    try {
      const res = await reviewRoundsApi.approveCriteria(hackathonId, activeRound._id, {
        criteria: editableCriteria,
        problemStatement: problemText,
        problemRequirements: extractedRequirements,
      });
      toast("Criteria approved & activated as official evaluation standard", "success");
      setCriteriaModalOpen(false);
      await refetchRounds();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to approve criteria", "error");
    } finally {
      setApprovingCriteria(false);
    }
  };

  // --- Top-N Finalists & Why Not Finalist ---
  const [finalistCount, setFinalistCount] = useState<number>(10);
  const [rankingData, setRankingData] = useState<any>(null);
  const [loadingRankings, setLoadingRankings] = useState(false);
  const [whyNotModalOpen, setWhyNotModalOpen] = useState(false);
  const [whyNotExplanation, setWhyNotExplanation] = useState<WhyNotFinalistExplanation | null>(null);
  const [whyNotLoading, setWhyNotLoading] = useState(false);

  const fetchRankings = async () => {
    if (!activeRound?._id) return;
    setLoadingRankings(true);
    try {
      const res = await reviewRoundsApi.getRankings(hackathonId, activeRound._id);
      if (res.success) {
        setRankingData(res.ranking);
      }
    } catch (_) {
      // ranking optional
    } finally {
      setLoadingRankings(false);
    }
  };

  useEffect(() => {
    fetchRankings();
  }, [hackathonId, activeRound?._id]);

  const handleExplainWhyNotFinalist = async (teamId: string) => {
    if (!activeRound) return;
    setWhyNotLoading(true);
    setWhyNotModalOpen(true);
    try {
      const res = await reviewRoundsApi.whyNotFinalist(hackathonId, activeRound._id, teamId);
      if (res.success) {
        setWhyNotExplanation(res.explanation);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to get explanation", "error");
      setWhyNotModalOpen(false);
    } finally {
      setWhyNotLoading(false);
    }
  };

  // --- Judge Auto-Assignment & Calibration ---
  const [autoAssigning, setAutoAssigning] = useState(false);
  const [calibrationData, setCalibrationData] = useState<CalibrationItem | null>(null);

  const handleAutoAssignJudges = async () => {
    if (!activeRound) return;
    setAutoAssigning(true);
    try {
      const res = await reviewRoundsApi.autoAssignJudges(hackathonId, activeRound._id, 1);
      if (!res || res.success === false) {
        throw new Error(res?.message || "Judge assignment failed");
      }
      const assignmentCount =
        res.assignments?.length ?? res.totalAssignments ?? res.proposals?.length ?? 0;
      if (assignmentCount === 0) {
        toast(res.message || "No new judge assignments were created.", "info");
      } else {
        toast(
          res.message || `Balanced judge assignment created: ${assignmentCount} assignments`,
          "success"
        );
      }
      await fetchCalibration();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Judge assignment failed", "error");
    } finally {
      setAutoAssigning(false);
    }
  };

  const fetchCalibration = async () => {
    if (!activeRound?._id) return;
    try {
      const res = await reviewRoundsApi.getCalibration(hackathonId, activeRound._id);
      if (res.success) {
        setCalibrationData(res.calibration);
      }
    } catch (_) {}
  };

  useEffect(() => {
    fetchCalibration();
  }, [hackathonId, activeRound?._id]);

  // Screening mutations
  const screenAllOrigMut = useScreenAllSubmissions(hackathonId);
  const generateAllAIMut = useGenerateAllReports(hackathonId);
  const advanceTeamsMut = useAdvanceTeams(hackathonId);
  const updateDecisionMut = useUpdateOriginalityDecision(hackathonId);

  // Selection state for advancement
  const [selectedTeamIds, setSelectedTeamIds] = useState<Set<string>>(new Set());
  const [confirmAdvanceOpen, setConfirmAdvanceOpen] = useState(false);
  const [detailTeam, setDetailTeam] = useState<any | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [filter, setFilter] = useState<"all" | "high_risk" | "ai_pass" | "conflicts">("all");

  const reports = originalityData?.reports ?? [];
  const teams = advancementData?.teams ?? teamsData?.teams ?? [];
  const aiRankings = aiLeaderboard?.rankings ?? [];

  // Map AI scores by teamId
  const aiScoreMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of aiRankings) {
      const tId = typeof r.team === "string" ? r.team : (r.team as { _id?: string })?._id;
      if (tId) {
        map.set(tId, r);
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
      const conflicts = ai?.conflicts || [];
      const hasConflict = conflicts.length > 0 || (orig?.riskLevel === "high" && (ai?.totalScore || 0) >= 80);

      return {
        ...team,
        aiScore: ai?.totalScore ?? null,
        aiRecommendation: ai?.recommendation ?? null,
        overallConfidence: ai?.overallConfidence ?? 0.9,
        failedCriterion: ai?.failedCriterion ?? null,
        failureReason: ai?.failureReason ?? null,
        howToFix: ai?.howToFix ?? null,
        criterionScores: ai?.criterionScores ?? [],
        conflicts,
        hasConflict,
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
    if (filter === "conflicts") {
      return combinedTeams.filter((t) => t.hasConflict);
    }
    return combinedTeams;
  }, [combinedTeams, filter]);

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
      await refetchAi();
      await fetchRankings();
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

  const handleRecordOverride = async (teamId: string, decision: "advance" | "eliminate" | "manual_review") => {
    if (!activeRound) return;
    try {
      await reviewRoundsApi.recordAdvancementDecision(
        hackathonId,
        activeRound._id,
        teamId,
        decision,
        decisionNotes || "Organizer override decision"
      );
      toast(`Organizer decision recorded: ${decision.toUpperCase()}`, "success");
      setDetailTeam(null);
      setDecisionNotes("");
      await refetchAi();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to record decision", "error");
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

  const evidenceTone = (type?: EvidenceType) => {
    switch (type) {
      case "verified":
        return "bg-emerald-100 text-emerald-800 border-emerald-300";
      case "observed":
        return "bg-blue-100 text-blue-800 border-blue-300";
      case "claimed":
        return "bg-amber-100 text-amber-800 border-amber-300";
      case "conflicting":
        return "bg-red-100 text-red-800 border-red-300";
      default:
        return "bg-slate-100 text-slate-700 border-slate-300";
    }
  };

  return (
    <div className="space-y-6">
      {/* ─── Active Round Banner & Server Timer ─── */}
      <Card className="border-3 border-[var(--hackhub-ink)] shadow-[4px_4px_0_var(--hackhub-ink)] overflow-hidden">
        <div className="bg-gradient-to-r from-orange-500/10 via-amber-500/5 to-purple-500/10 p-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="rounded-full bg-[var(--hackhub-orange)] text-white text-[11px] font-bold px-2.5 py-0.5 uppercase tracking-wider">
                  Round {activeRound?.roundNumber || 1}
                </span>
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border uppercase tracking-wider ${
                  activeRound?.status === "active"
                    ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                    : activeRound?.status === "paused"
                    ? "bg-amber-100 text-amber-800 border-amber-300"
                    : "bg-slate-100 text-slate-700 border-slate-300"
                }`}>
                  {activeRound?.status || "UPCOMING"}
                </span>
                {activeRound?.criteriaApproved ? (
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                    <Check className="h-3 w-3" /> Criteria Approved
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                    Criteria Draft
                  </span>
                )}
              </div>
              <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {activeRound?.title || "Review Round"}
              </h2>
              <p className="text-xs text-[var(--hackhub-ink)]/70 mt-0.5 max-w-xl">
                {activeRound?.purpose || activeRound?.description || "Evaluation and screening for this stage."}
              </p>
            </div>

            {/* Timer & Controls */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-center shadow-[2px_2px_0_var(--hackhub-ink)]">
                <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Clock className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" /> Server Timer
                </div>
                <div className="font-mono text-lg font-bold text-[var(--hackhub-ink)]">
                  {timerState ? timerState.remainingFormatted : "⏱ --:--:--"}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {activeRound?.status !== "active" && (
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    onClick={handleStartRound}
                    loading={isOperatingRound}
                  >
                    <Play className="h-3.5 w-3.5 mr-1" /> Start
                  </Button>
                )}
                {activeRound?.status === "active" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-amber-500 text-amber-700 hover:bg-amber-50"
                    onClick={handlePauseRound}
                    loading={isOperatingRound}
                  >
                    <Pause className="h-3.5 w-3.5 mr-1" /> Pause
                  </Button>
                )}
                {activeRound?.status === "paused" && (
                  <Button
                    size="sm"
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                    onClick={handleResumeRound}
                    loading={isOperatingRound}
                  >
                    <Play className="h-3.5 w-3.5 mr-1" /> Resume
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="border-red-400 text-red-600 hover:bg-red-50"
                  onClick={handleStopRound}
                  loading={isOperatingRound}
                >
                  <Square className="h-3.5 w-3.5 mr-1" /> Complete
                </Button>
              </div>
            </div>
          </div>

          {/* Quick Round Features Bar */}
          <div className="mt-4 pt-3 border-t border-[var(--hackhub-ink)]/10 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleOpenCriteriaModal} className="h-7 text-xs">
                <Sliders className="h-3 w-3 mr-1 text-[var(--hackhub-orange)]" />
                Problem Statement & Criteria ({activeRound?.evaluationCriteria?.length || 0})
              </Button>
              <Button size="sm" variant="outline" onClick={handleAutoAssignJudges} loading={autoAssigning} className="h-7 text-xs">
                <Scale className="h-3 w-3 mr-1 text-purple-600" /> Auto-Assign Judges
              </Button>
            </div>

            {calibrationData && calibrationData.flagsCount > 0 && (
              <div className="flex items-center gap-1.5 text-amber-700 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-300 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Judge Scoring Variance Detected on {calibrationData.flagsCount} team(s)</span>
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* ─── Actions Bar ─── */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-[var(--hackhub-orange)]" />
                Evidence-First Evaluation & Screening Center
              </CardTitle>
              <CardDescription>
                AI extracts requirements, tests evidence (Claimed vs Verified), and flags conflicts. Organizers retain final authority.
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
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">AI Evaluated</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">
            {rankingData?.finalists?.length || 0}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Top-{finalistCount} Recommended</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="text-2xl font-bold text-[var(--hackhub-red)] font-[var(--font-display)]">
            {combinedTeams.filter((t) => t.hasConflict).length}
          </p>
          <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">Conflict Signals</p>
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
                  filter === "conflicts" ? "bg-purple-600 text-white" : "text-[var(--hackhub-ink)]"
                }`}
                onClick={() => setFilter("conflicts")}
              >
                Conflicts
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
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold"
              onClick={() => setConfirmAdvanceOpen(true)}
            >
              Advance Selected ({selectedTeamIds.size})
            </Button>
          </div>
        </div>
      </Card>

      {/* ─── Team Evaluation Table ─── */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--hackhub-cream)] border-b-2 border-[var(--hackhub-ink)]/10 text-xs uppercase font-bold text-[var(--hackhub-ink)]/60">
              <tr>
                <th className="py-3 px-4 w-10">
                  <input
                    type="checkbox"
                    checked={selectedTeamIds.size === combinedTeams.length && combinedTeams.length > 0}
                    onChange={(e) => (e.target.checked ? handleSelectAll() : handleDeselectAll())}
                    className="h-4 w-4 rounded border-2 border-[var(--hackhub-ink)]"
                  />
                </th>
                <th className="py-3 px-4">Team</th>
                <th className="py-3 px-4 text-center">AI Score & Confidence</th>
                <th className="py-3 px-4 text-center">AI Recommendation</th>
                <th className="py-3 px-4 text-center">Originality</th>
                <th className="py-3 px-4 text-center">Signals & Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTeams.map((team) => {
                const isSelected = selectedTeamIds.has(team._id);
                return (
                  <tr key={team._id} className={`hover:bg-slate-50 transition-colors ${isSelected ? "bg-orange-50/40" : ""}`}>
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(team._id)}
                        className="h-4 w-4 rounded border-2 border-[var(--hackhub-ink)]"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-[var(--hackhub-ink)] flex items-center gap-1.5">
                        {team.teamName}
                        {team.hasConflict && (
                          <span className="h-2 w-2 rounded-full bg-purple-600 shrink-0" title="Conflict flag" />
                        )}
                      </div>
                      <span className="text-xs text-[var(--hackhub-ink)]/50">Team #{team.teamNumber}</span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      {team.aiScore !== null ? (
                        <div>
                          <span className="font-mono font-bold text-sm text-[var(--hackhub-ink)]">
                            {team.aiScore}/100
                          </span>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {Math.round(team.overallConfidence * 100)}% conf
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Not Screened</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {team.aiRecommendation ? (
                        <Badge tone={aiBadgeTone(team.aiRecommendation)} className="uppercase text-[10px]">
                          {team.aiRecommendation}
                        </Badge>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {team.originalityScore !== null ? (
                        <div>
                          <Badge tone={riskBadgeTone(team.riskLevel)} className="text-[10px]">
                            {team.originalityScore}%
                          </Badge>
                          <div className="text-[10px] capitalize text-slate-500">{team.riskLevel} risk</div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Unchecked</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          (team.status as string) === "advanced" || (team.status as string) === "evaluated"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : (team.status as string) === "eliminated"
                            ? "bg-red-50 text-red-700 border-red-200"
                            : "bg-slate-50 text-slate-700 border-slate-200"
                        }`}>
                          {team.status || "In Review"}
                        </span>
                        {team.failedCriterion && (
                          <span className="text-[10px] text-red-600 font-medium">
                            Failed: {team.failedCriterion}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs font-semibold"
                          onClick={() => setDetailTeam(team)}
                        >
                          Evidence Breakdown
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs text-slate-600 hover:text-slate-900"
                          onClick={() => handleExplainWhyNotFinalist(team._id)}
                        >
                          <HelpCircle className="h-3.5 w-3.5 mr-1" /> Why not Top {finalistCount}?
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ─── Problem Statement Analysis & Dynamic Criteria Approval Dialog ─── */}
      <Dialog
        open={criteriaModalOpen}
        onClose={() => setCriteriaModalOpen(false)}
        title="Problem Statement → Dynamic Evaluation Criteria"
        description="Python AI analyzes problem domain & extracts criteria. Organizer approves to make active."
      >
        <div className="max-w-3xl w-full p-6 space-y-5 max-h-[85vh] overflow-y-auto">
          <div className="flex items-center justify-between border-b pb-3">
            <div>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
                <Sliders className="h-5 w-5 text-[var(--hackhub-orange)]" />
                Problem Statement → Dynamic Evaluation Criteria
              </h3>
              <p className="text-xs text-[--color-muted] mt-0.5">
                Python AI analyzes problem domain & extracts criteria. Organizer approves to make active.
              </p>
            </div>
          </div>

          {/* Problem Statement input */}
          <div className="space-y-3">
            <Label className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
              Problem Statement
            </Label>
            <Textarea
              rows={3}
              placeholder="e.g. Build an AI-powered medical diagnostic triage system for rural health centers..."
              value={problemText}
              onChange={(e) => setProblemText(e.target.value)}
              className="text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 font-medium">Domain:</span>
                <select
                  value={problemDomain}
                  onChange={(e) => setProblemDomain(e.target.value)}
                  className="rounded-lg border text-xs px-2.5 py-1 bg-white"
                >
                  <option value="general">General Full-stack</option>
                  <option value="medical_ai">Medical / Healthcare AI</option>
                  <option value="frontend_ui">Frontend UI & Interactions</option>
                  <option value="backend_api">Backend & Distributed APIs</option>
                  <option value="ml_model">ML Model Development</option>
                </select>
              </div>

              <Button
                size="sm"
                onClick={handleAnalyzeProblem}
                loading={analyzingProblem}
                className="bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs"
              >
                <Sparkles className="h-3.5 w-3.5 mr-1" /> Analyze Problem & Suggest Criteria
              </Button>
            </div>
          </div>

          {/* Extracted Requirements preview */}
          {extractedRequirements.length > 0 && (
            <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3 space-y-2">
              <span className="text-xs font-bold text-purple-900 uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-purple-600" /> Extracted Requirements ({extractedRequirements.length})
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {extractedRequirements.map((req, i) => (
                  <div key={i} className="p-2 rounded-lg bg-white border border-purple-100 flex items-start gap-2">
                    <span className="font-bold text-purple-800 text-[10px] uppercase bg-purple-100 px-1.5 py-0.5 rounded">
                      {req.category || "req"}
                    </span>
                    <span className="text-slate-700 font-medium">{req.requirement || req}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Criteria Edit / Review Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Evaluation Criteria ({editableCriteria.length})
              </h4>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() =>
                  setEditableCriteria([
                    ...editableCriteria,
                    {
                      key: `criterion_${Date.now()}`,
                      name: "New Criterion",
                      description: "Organizer added criterion",
                      aiPrompt: "Evaluate submission rigorously",
                      category: "custom",
                      weight: 15,
                      evidenceExpected: "Code or architectural proof",
                      confidence: 0.9,
                      mandatory: false,
                      maxScore: 20,
                      passingScore: 10,
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Criterion
              </Button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {editableCriteria.map((c, idx) => (
                <div key={c.key || idx} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1">
                      <Input
                        value={c.name}
                        onChange={(e) => {
                          const updated = [...editableCriteria];
                          updated[idx] = { ...updated[idx], name: e.target.value };
                          setEditableCriteria(updated);
                        }}
                        className="h-8 font-bold text-xs"
                      />
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        Weight: {c.weight || 20}%
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={c.mandatory}
                          onChange={(e) => {
                            const updated = [...editableCriteria];
                            updated[idx] = { ...updated[idx], mandatory: e.target.checked };
                            setEditableCriteria(updated);
                          }}
                          className="h-3.5 w-3.5 rounded"
                        />
                        Mandatory
                      </label>

                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-red-500 hover:bg-red-50"
                        onClick={() => {
                          setEditableCriteria(editableCriteria.filter((_, i) => i !== idx));
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600">
                    <div>
                      <span className="font-semibold text-slate-500">Expected Evidence: </span>
                      {c.evidenceExpected || "Code verification"}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">Confidence baseline: </span>
                      {Math.round((c.confidence || 0.85) * 100)}%
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t">
            <Button variant="outline" onClick={() => setCriteriaModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              onClick={handleApproveCriteria}
              loading={approvingCriteria}
            >
              <Check className="h-4 w-4 mr-1.5" /> Approve & Activate Criteria
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ─── Evidence-First Detail & Override Modal ─── */}
      <Dialog
        open={!!detailTeam}
        onClose={() => setDetailTeam(null)}
        title={detailTeam ? `${detailTeam.teamName} — Evidence Breakdown` : "Evidence Breakdown"}
        description="Evidence-first evaluation verification and organizer decision override"
      >
        {detailTeam && (
          <div className="max-w-2xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
                  {detailTeam.teamName} — Evidence Breakdown
                </h3>
                <p className="text-xs text-[--color-muted]">
                  Evidence-first evaluation verification for Team #{detailTeam.teamNumber}
                </p>
              </div>
              <Badge tone={detailTeam.aiRecommendation === "advance" ? "success" : "warning"}>
                Score: {detailTeam.aiScore ?? "N/A"}/100
              </Badge>
            </div>

            {/* Fail-Fast Banner if applicable */}
            {detailTeam.failedCriterion && (
              <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3.5 space-y-1 text-xs">
                <span className="font-bold text-red-900 uppercase tracking-wider flex items-center gap-1.5">
                  <XCircle className="h-4 w-4 text-red-600" />
                  Failed Criterion: {detailTeam.failedCriterion}
                </span>
                <p className="text-red-800 font-medium">Why: {detailTeam.failureReason}</p>
                {detailTeam.howToFix && (
                  <p className="text-red-700 italic pt-1 border-t border-red-200">
                    How to fix: {detailTeam.howToFix}
                  </p>
                )}
              </div>
            )}

            {/* Conflicts Warning */}
            {detailTeam.conflicts && detailTeam.conflicts.length > 0 && (
              <div className="rounded-xl border border-purple-300 bg-purple-50 p-3 space-y-1.5 text-xs">
                <span className="font-bold text-purple-900 uppercase tracking-wider flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-purple-600" /> Conflict Signals ({detailTeam.conflicts.length})
                </span>
                {detailTeam.conflicts.map((conf: any, i: number) => (
                  <div key={i} className="text-purple-800 font-medium">
                    • [{conf.severity}] {conf.description} — <span className="italic">{conf.recommendation}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Criteria Breakdown with Evidence Chips */}
            <div className="space-y-3">
              <h4 className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Criterion Evaluations & Evidence Verification
              </h4>
              <div className="space-y-2">
                {detailTeam.criterionScores?.map((crit: any, i: number) => (
                  <div key={i} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800">{crit.key || crit.name}</span>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${evidenceTone(crit.evidenceType)}`}>
                          {crit.evidenceType || "CLAIMED"}
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {crit.score}/{crit.maxScore}
                        </span>
                      </div>
                    </div>

                    {crit.evidence && crit.evidence.length > 0 && (
                      <div className="text-[11px] text-slate-600 bg-white p-2 rounded-lg border border-slate-100">
                        <span className="font-semibold text-slate-500">Evidence: </span>
                        {crit.evidence.join("; ")}
                      </div>
                    )}

                    {crit.feedback && (
                      <p className="text-[11px] text-slate-600 italic">"{crit.feedback}"</p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Organizer Override Section */}
            <div className="pt-3 border-t space-y-3">
              <Label className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                Organizer Decision Override
              </Label>
              <Input
                placeholder="Reason for manual override..."
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                className="text-xs"
              />
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="text-red-600 border-red-300 hover:bg-red-50 text-xs"
                  onClick={() => handleRecordOverride(detailTeam._id, "eliminate")}
                >
                  Override: Eliminate
                </Button>
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                  onClick={() => handleRecordOverride(detailTeam._id, "advance")}
                >
                  Override: Advance Team
                </Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* ─── "Why Not Top 10?" Inspector Modal ─── */}
      <Dialog
        open={whyNotModalOpen}
        onClose={() => setWhyNotModalOpen(false)}
        title="Why Not Shortlisted? — Gap Analysis"
        description="Comprehensive evaluation deficit and score gap breakdown generated from backend evidence"
      >
        <div className="max-w-lg w-full p-6 space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
              <HelpCircle className="h-5 w-5 text-[var(--hackhub-orange)]" />
              "Why Not Shortlisted?" Gap Analysis
            </h3>
          </div>

          {whyNotLoading ? (
            <div className="py-8 flex justify-center">
              <Spinner label="Analyzing evaluation data..." />
            </div>
          ) : whyNotExplanation ? (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="flex justify-between font-mono">
                  <span className="text-slate-500">Candidate Score:</span>
                  <span className="font-bold text-slate-800">{whyNotExplanation.overallScore}</span>
                </div>
                <div className="flex justify-between font-mono">
                  <span className="text-slate-500">Cutoff Score:</span>
                  <span className="font-bold text-slate-800">{whyNotExplanation.cutoffScore}</span>
                </div>
                <div className="flex justify-between font-mono text-red-600 font-bold">
                  <span>Score Gap:</span>
                  <span>-{whyNotExplanation.scoreGap} pts</span>
                </div>
              </div>

              <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-1">
                <span className="font-bold text-amber-900 uppercase tracking-wider">Primary Reason</span>
                <p className="text-amber-900 font-semibold">{whyNotExplanation.primaryReason}</p>
              </div>

              {whyNotExplanation.criteriaGaps && whyNotExplanation.criteriaGaps.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <span className="font-bold text-slate-700">Criteria Deficits:</span>
                  {whyNotExplanation.criteriaGaps.map((gap, i) => (
                    <div key={i} className="flex justify-between p-2 rounded-lg bg-white border border-slate-100 text-[11px]">
                      <div>
                        <span className="font-semibold text-slate-800">{gap.criterion}</span>
                        <span className="text-slate-400 ml-1.5">({gap.evidenceType})</span>
                      </div>
                      <span className="font-mono text-red-600 font-bold">-{gap.gap} pts</span>
                    </div>
                  ))}
                </div>
              )}

              {whyNotExplanation.missingRequirements && whyNotExplanation.missingRequirements.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50/50 p-2.5 space-y-1 text-[11px]">
                  <span className="font-bold text-red-800">Missing Requirements:</span>
                  <p className="text-red-700">{whyNotExplanation.missingRequirements.join("; ")}</p>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 text-center py-4">No analysis available</p>
          )}

          <div className="flex justify-end pt-3 border-t">
            <Button size="sm" variant="outline" onClick={() => setWhyNotModalOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ─── Confirmation Modal for Batch Advancement ─── */}
      <Dialog
        open={confirmAdvanceOpen}
        onClose={() => setConfirmAdvanceOpen(false)}
        title="Confirm Round Advancement"
        description="Advance selected qualified teams and update status for next round"
      >
        <div className="max-w-md w-full p-6 space-y-4">
          <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Confirm Round Advancement
          </h3>
          <p className="text-xs text-[--color-muted]">
            You have selected <strong>{selectedTeamIds.size}</strong> teams to advance to the next round.
            Remaining teams will be marked eliminated.
          </p>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => setConfirmAdvanceOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold"
              onClick={handleConfirmAdvance}
              loading={advanceTeamsMut.isPending}
            >
              Confirm Advancement
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
