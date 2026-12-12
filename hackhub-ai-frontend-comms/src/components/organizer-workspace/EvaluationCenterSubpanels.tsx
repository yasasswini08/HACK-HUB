import { useState, useEffect, useMemo } from "react";
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldAlert,
  Database,
  Cpu,
  Users,
  Plus,
  Rocket,
  RotateCcw,
  FileText,
  Sliders,
  Check,
  X,
  Clock,
  Play,
  Eye,
  ArrowRight,
  Wand2,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Dialog } from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/lib/utils";
import {
  useRubricTemplates,
  useConfigureRound1Rubric,
  useEvaluationCenterOverview,
  useRetryTeamEvaluation,
  useEvaluationExceptions,
  useReviewException,
  useBenchmarkSamples,
  useCreateBenchmarkSample,
  useSeedSyntheticSamples,
  useReviewDatasetSample,
  useModelVersions,
  useCreateModelVersion,
  useRunBlindBenchmark,
  useDeployModelVersion,
  useRollbackModelVersion,
  useEvaluationReadiness,
  useLatestEvaluationBatch,
  useStartAIEvaluationBatch,
} from "@/hooks/useEvaluationCenter";
import {
  useOrganizerMentorshipOverview,
  useAssignMentor,
  useUpdateMentorSettings,
  useRemoveMentorAssignment,
  useSmartAllocateMentors,
} from "@/hooks/useMentorship";
import { useJudgeAccounts } from "@/hooks/useJudgeAccounts";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import type { Hackathon, Round1RubricCriterionInput, EvaluationCenterRow } from "@/types";

type ToastFn = (msg: string, tone?: "success" | "error" | "info") => void;

// =============================================
// 1. ROUND 1 DOMAIN RUBRIC ENGINE PANEL
// =============================================
export function Round1RubricEnginePanel({
  hackathon,
  toast,
}: {
  hackathon: Hackathon;
  toast: ToastFn;
}) {
  const { data: roundsData, isLoading: roundsLoading } = useReviewRounds(hackathon._id);
  const { data: templatesData } = useRubricTemplates();

  const round1 = useMemo(
    () => (roundsData?.reviewRounds || []).find((r) => r.roundNumber === 1) || (roundsData?.reviewRounds || [])[0],
    [roundsData]
  );

  const [domain, setDomain] = useState("Full-stack Development");
  const [criteria, setCriteria] = useState<Round1RubricCriterionInput[]>([]);
  const [scaleMax, setScaleMax] = useState(10);
  const [mentorshipEnabled, setMentorshipEnabled] = useState(true);
  const [roundVisibility, setRoundVisibility] = useState<"public" | "participants_only" | "organizers_only">("participants_only");
  const [minConfidenceThreshold, setMinConfidenceThreshold] = useState(0.55);
  const [maxDisagreementSpread, setMaxDisagreementSpread] = useState(25);
  const [minEvidenceCoverage, setMinEvidenceCoverage] = useState(0.4);

  const configureMut = useConfigureRound1Rubric(hackathon._id, round1?._id || "");

  useEffect(() => {
    if (round1) {
      setDomain((round1 as any).evaluationDomain || "Full-stack Development");
      setScaleMax((round1 as any).scoringScale?.max || 10);
      setMentorshipEnabled((round1 as any).mentorshipEnabled !== false);
      setRoundVisibility((round1 as any).roundVisibility || "participants_only");
      const er = (round1 as any).exceptionRules;
      if (er) {
        if (typeof er.minConfidenceThreshold === "number") setMinConfidenceThreshold(er.minConfidenceThreshold);
        if (typeof er.maxDisagreementSpread === "number") setMaxDisagreementSpread(er.maxDisagreementSpread);
        if (typeof er.minEvidenceCoverage === "number") setMinEvidenceCoverage(er.minEvidenceCoverage);
      }
      if (Array.isArray(round1.evaluationCriteria) && round1.evaluationCriteria.length > 0) {
        setCriteria(
          round1.evaluationCriteria.map((c: any) => ({
            key: c.key || c.criterion?.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "criterion",
            criterion: c.criterion || c.name || "Criterion",
            description: c.description || "",
            scoringGuidance: c.scoringGuidance || "",
            weight: Number(c.weight ?? c.maxScore ?? 20),
            passingScore: Number(c.passingScore ?? 0),
            mandatory: Boolean(c.mandatory),
          }))
        );
      }
    }
  }, [round1]);

  useEffect(() => {
    if (criteria.length === 0 && templatesData?.templates?.[domain]) {
      setCriteria(templatesData.templates[domain]);
    }
  }, [templatesData, domain, criteria.length]);

  const totalWeight = useMemo(
    () => Math.round(criteria.reduce((sum, c) => sum + Number(c.weight || 0), 0) * 100) / 100,
    [criteria]
  );
  const weightsValid = Math.abs(totalWeight - 100) <= 0.01;

  const handleLoadTemplate = (selectedDomain: string) => {
    setDomain(selectedDomain);
    const tpl = templatesData?.templates?.[selectedDomain];
    if (tpl) {
      setCriteria(tpl.map((c) => ({ ...c })));
      toast(`Loaded ${selectedDomain} rubric template (100% weight).`, "info");
    }
  };

  const handleAddCriterion = () => {
    const idx = criteria.length + 1;
    setCriteria((prev) => [
      ...prev,
      {
        key: `custom_criterion_${idx}`,
        criterion: `Custom Criterion ${idx}`,
        description: "",
        scoringGuidance: "",
        weight: 0,
        passingScore: 3,
        mandatory: false,
      },
    ]);
  };

  const handleSave = async () => {
    if (!round1) {
      toast("Create Round 1 in Rounds & Submissions before configuring its rubric.", "error");
      return;
    }
    if (!weightsValid) {
      toast(`Criterion weights must total 100% (currently ${totalWeight}%).`, "error");
      return;
    }
    try {
      await configureMut.mutateAsync({
        evaluationDomain: domain,
        evaluationCriteria: criteria,
        scoringScale: { min: 0, max: scaleMax },
        roundVisibility,
        mentorshipEnabled,
        exceptionRules: {
          minConfidenceThreshold,
          maxDisagreementSpread,
          minEvidenceCoverage,
          flagExtractionFailure: true,
          flagMissingInfo: true,
        },
      });
      toast("Round 1 domain rubric & AI evaluation rules saved.", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save rubric configuration", "error");
    }
  };

  if (roundsLoading) return <Spinner label="Loading Round 1 configuration..." />;
  if (!round1) {
    return (
      <Card className="p-6 text-center text-sm text-[#64748B]">
        No review round found yet. Create Round 1 under Rounds &amp; Submissions first.
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#FF6534]" />
              Round 1 Domain Rubric &amp; Autonomous AI Configuration
            </h3>
            <p className="text-xs text-[#64748B]">
              Deterministic 0–{scaleMax} scoring normalized to 0–100. Weights must strictly total 100%.
            </p>
          </div>
          <Badge tone={weightsValid ? "success" : "danger"}>
            Total Weight: {totalWeight}% {weightsValid ? "(Valid)" : "(Must equal 100%)"}
          </Badge>
        </div>

        {/* Domain Profile Selector + Settings */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
              Evaluation Domain Profile
            </label>
            <select
              value={domain}
              onChange={(e) => handleLoadTemplate(e.target.value)}
              className="w-full rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-2 text-xs font-semibold text-[#1F2937]"
            >
              {(templatesData?.domains || ["Full-stack Development", "Frontend Development", "Model Development"]).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
              Criterion Scoring Scale Max
            </label>
            <Input
              type="number"
              min={5}
              max={100}
              value={scaleMax}
              onChange={(e) => setScaleMax(Number(e.target.value || 10))}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
              Round 1 Judge Role &amp; Visibility
            </label>
            <div className="flex items-center gap-2 rounded-xl border-2 border-slate-200 bg-slate-50 px-3 py-2">
              <input
                type="checkbox"
                id="r1-mentorship-toggle"
                checked={mentorshipEnabled}
                onChange={(e) => setMentorshipEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#FF6534]"
              />
              <label htmlFor="r1-mentorship-toggle" className="text-xs font-semibold text-slate-800 cursor-pointer">
                Round 1 Judges act as Mentors (Non-scoring)
              </label>
            </div>
          </div>
        </div>

        {/* Criteria Table */}
        <div className="space-y-2.5 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Evaluation Criteria ({criteria.length})
            </span>
            <Button size="sm" variant="outline" onClick={handleAddCriterion}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Criterion
            </Button>
          </div>

          {criteria.map((c, idx) => (
            <div
              key={`${c.key}-${idx}`}
              className="rounded-xl border-2 border-slate-200 bg-[#F8FAFC] p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start"
            >
              <div className="md:col-span-3 space-y-1">
                <Input
                  value={c.criterion}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCriteria((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? {
                              ...item,
                              criterion: val,
                              key: val.toLowerCase().replace(/[^a-z0-9]+/g, "_") || item.key,
                            }
                          : item
                      )
                    );
                  }}
                  placeholder="Criterion Name"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <input
                    type="checkbox"
                    checked={Boolean(c.mandatory)}
                    onChange={(e) =>
                      setCriteria((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, mandatory: e.target.checked } : item))
                      )
                    }
                  />
                  Mandatory minimum ({c.passingScore ?? 0}/{scaleMax})
                </label>
              </div>

              <div className="md:col-span-5 space-y-1">
                <Input
                  value={c.description}
                  onChange={(e) =>
                    setCriteria((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                    )
                  }
                  placeholder="Criterion description & expectation"
                />
                <Input
                  value={c.scoringGuidance || ""}
                  onChange={(e) =>
                    setCriteria((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, scoringGuidance: e.target.value } : item))
                    )
                  }
                  placeholder="Scoring guidance for AI & evidence validator"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-500">Weight %</label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={c.weight}
                  onChange={(e) =>
                    setCriteria((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, weight: Number(e.target.value || 0) } : item))
                    )
                  }
                />
              </div>

              <div className="md:col-span-2 flex items-end gap-1.5 justify-end pt-4">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600"
                  onClick={() => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        {/* Exception Thresholds */}
        <div className="rounded-xl border border-slate-200 bg-amber-50/40 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Min Confidence Threshold (0–1)
            </label>
            <Input
              type="number"
              step="0.05"
              min={0}
              max={1}
              value={minConfidenceThreshold}
              onChange={(e) => setMinConfidenceThreshold(Number(e.target.value || 0.55))}
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Max Agent Disagreement Spread (pts)
            </label>
            <Input
              type="number"
              min={5}
              max={100}
              value={maxDisagreementSpread}
              onChange={(e) => setMaxDisagreementSpread(Number(e.target.value || 25))}
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Min Evidence Coverage (0–1)
            </label>
            <Input
              type="number"
              step="0.05"
              min={0}
              max={1}
              value={minEvidenceCoverage}
              onChange={(e) => setMinEvidenceCoverage(Number(e.target.value || 0.4))}
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} disabled={configureMut.isPending || !weightsValid}>
            {configureMut.isPending ? "Saving..." : "Save Round 1 Rubric & Policies"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

// =============================================
// 2. EVALUATION CENTER OVERVIEW & EXCEPTIONS
// =============================================
export function EvaluationCenterAndExceptionsPanel({
  hackathon,
  toast,
  onNavigateToQualification,
}: {
  hackathon: Hackathon;
  toast: ToastFn;
  onNavigateToQualification?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [selectedRow, setSelectedRow] = useState<EvaluationCenterRow | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [allowEarlyEval, setAllowEarlyEval] = useState(false);
  const [forceRegenerate, setForceRegenerate] = useState(false);
  const [showInboxTable, setShowInboxTable] = useState(false);

  const { data: overviewData, isLoading, refetch } = useEvaluationCenterOverview(hackathon._id, {
    search: search || undefined,
    status: statusFilter || undefined,
    onlyExceptions: onlyExceptions || undefined,
  });
  const roundId = overviewData?.round?._id;
  const { data: readinessData, refetch: refetchReadiness } = useEvaluationReadiness(hackathon._id, roundId);
  const { data: batchData, refetch: refetchBatch } = useLatestEvaluationBatch(hackathon._id, roundId);
  const { data: excData, refetch: refetchExc } = useEvaluationExceptions(hackathon._id);

  const startBatchMut = useStartAIEvaluationBatch(hackathon._id);
  const retryMut = useRetryTeamEvaluation(hackathon._id);
  const reviewExcMut = useReviewException();

  const metrics = overviewData?.overview;
  const rows = overviewData?.evaluations || [];
  const exceptions = excData?.exceptions || [];
  const readiness = readinessData?.readiness;
  const inboxSubmissions = readinessData?.submissions || [];
  const latestBatch = batchData?.batch || readinessData?.latestBatch;
  const batchJobs = batchData?.jobs || [];
  const batchRunning = latestBatch?.status === "queued" || latestBatch?.status === "running" || readiness?.isBatchRunning;

  const handleConfirmStartBatch = async () => {
    try {
      const res = await startBatchMut.mutateAsync({
        roundId,
        allowEarlyEvaluation: allowEarlyEval,
        forceRegenerate,
      });
      toast(
        res.message ||
          `Started AI evaluation batch for ${res.batch?.eligibleTeamCount ?? readiness?.eligibleForEvaluation ?? 0} eligible submission(s).`,
        "success"
      );
      setConfirmOpen(false);
      refetch();
      refetchReadiness();
      refetchBatch();
      refetchExc();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to start AI evaluation batch", "error");
    }
  };

  const handleRetryTeam = async (teamId: string) => {
    try {
      await retryMut.mutateAsync({ teamId, roundId: overviewData?.round?._id });
      toast("Document intelligence & 8-agent AI evaluation re-run succeeded.", "success");
      refetch();
      refetchExc();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Retry failed", "error");
    }
  };

  const handleExceptionAction = async (exceptionId: string, action: "retry" | "resolve" | "waive") => {
    const note = (resolutionNotes[exceptionId] || "").trim();
    if ((action === "resolve" || action === "waive") && !note) {
      toast("Please enter an audit resolution note before resolving or waiving.", "info");
      return;
    }
    try {
      await reviewExcMut.mutateAsync({ exceptionId, action, resolutionNote: note });
      toast(`Exception action '${action}' completed.`, "success");
      refetch();
      refetchExc();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Exception action failed", "error");
    }
  };

  if (isLoading) return <Spinner label="Loading Evaluation Center..." />;

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: "Submitted Decks", val: `${metrics?.totalSubmissions ?? 0} / ${metrics?.totalRegisteredTeams ?? 0}` },
          { label: "Completed Evals", val: metrics?.completedEvaluations ?? 0 },
          { label: "Pending / Doc Queue", val: (metrics?.pendingEvaluations ?? 0) + (metrics?.pendingDocumentProcessing ?? 0) },
          { label: "Failed / Open Exc.", val: `${metrics?.failedEvaluations ?? 0} / ${metrics?.openExceptions ?? 0}` },
          {
            label: "Avg Score / Conf",
            val:
              metrics?.averageScore !== null && metrics?.averageScore !== undefined
                ? `${metrics.averageScore} (${Math.round((metrics.averageConfidence || 0) * 100)}%)`
                : "—",
          },
        ].map((kpi) => (
          <Card key={kpi.label} className="p-3.5 bg-white">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{kpi.label}</p>
            <p className="text-lg font-extrabold text-[#1F2937] mt-1">{kpi.val}</p>
          </Card>
        ))}
      </div>

      {/* Organizer-Controlled Evaluation Readiness & Batch Start */}
      <Card className="p-5 space-y-4 bg-[#F8FAFC]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#FF6534]" />
              <h3 className="text-base font-bold text-[#1F2937]">
                Organizer AI Evaluation Control — Submission Validation &amp; Launch
              </h3>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Round 1 AI evaluation runs ONLY when explicitly started by the Organizer. Mentors and judges cannot start AI runs or score Round 1.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onNavigateToQualification && (
              <Button size="sm" variant="outline" onClick={onNavigateToQualification}>
                Qualification Preview <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            )}
            <Button
              onClick={() => {
                setAllowEarlyEval(!readiness?.submissionClosed);
                setConfirmOpen(true);
              }}
              disabled={batchRunning || startBatchMut.isPending || !readiness || (readiness.eligibleForEvaluation === 0 && !forceRegenerate)}
              className="bg-[#FF6534] hover:bg-[#ea5222] text-white font-bold border-2 border-[var(--hackhub-ink)]"
            >
              <Play className="h-4 w-4 mr-1.5" />
              {batchRunning ? "AI Batch Running..." : "Start AI Evaluation"}
            </Button>
          </div>
        </div>

        {/* Readiness Checklist */}
        {readiness && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-slate-500">Submission Window</span>
              <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                {readiness.submissionClosed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                )}
                <span>{readiness.submissionClosed ? "Closed & Ready" : "Still Open (Early Override Allowed)"}</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-slate-500">Valid Decks / Registered</span>
              <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>
                  {readiness.validSubmissions} valid · {readiness.eligibleForEvaluation} eligible
                </span>
              </div>
              {(readiness.invalidSubmissions > 0 || readiness.missingPresentations > 0) && (
                <p className="text-[10px] text-amber-700">
                  {readiness.invalidSubmissions} invalid · {readiness.missingPresentations} missing PPT/PDF
                </p>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-slate-500">Rubric Configuration</span>
              <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                {readiness.rubricReady ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                )}
                <span>
                  {readiness.criteriaCount} criteria ({readiness.totalWeight}% weight)
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-slate-500">Pipeline Status</span>
              <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                <Cpu className="h-3.5 w-3.5 text-[#0284C7]" />
                <span>{readiness.configuredAgents} Specialized Agents Active</span>
              </div>
            </div>
          </div>
        )}

        {/* Live AI Batch Processing Monitor */}
        {latestBatch && (
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/20 bg-white p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge
                  tone={
                    latestBatch.status === "completed"
                      ? "success"
                      : latestBatch.status === "failed"
                        ? "danger"
                        : "warning"
                  }
                >
                  Batch: {latestBatch.status.replace(/_/g, " ").toUpperCase()}
                </Badge>
                <span className="font-bold text-[#1F2937]">
                  {batchData?.completionPercentage ?? 0}% complete ({latestBatch.completedCount}/{latestBatch.eligibleTeamCount} completed)
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-slate-600">
                <span>Queued: {latestBatch.queuedCount}</span>
                <span>Processing: {latestBatch.processingCount}</span>
                <span className="text-emerald-700">Completed: {latestBatch.completedCount}</span>
                {latestBatch.exceptionCount > 0 && (
                  <span className="text-amber-700">Exceptions: {latestBatch.exceptionCount}</span>
                )}
                {latestBatch.failedCount > 0 && (
                  <span className="text-rose-700">Failed: {latestBatch.failedCount}</span>
                )}
              </div>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200">
              <div
                className="h-full bg-[#FF6534] transition-all duration-500"
                style={{ width: `${Math.min(100, batchData?.completionPercentage ?? 0)}%` }}
              />
            </div>
            {batchJobs.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {batchJobs.slice(0, 12).map((job) => {
                  const tName = typeof job.team === "object" ? job.team.name : String(job.team);
                  return (
                    <span
                      key={job._id}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border",
                        job.status === "completed"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : job.status === "failed"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                      )}
                    >
                      {tName}: {job.currentStage || job.status}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Submission Inbox & Document Validation */}
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => setShowInboxTable((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0284C7] hover:underline"
          >
            <Eye className="h-3.5 w-3.5" />
            {showInboxTable ? "Hide" : "Inspect"} Submission Inbox &amp; Document Validation ({inboxSubmissions.length} teams)
          </button>
          <Button size="sm" variant="ghost" onClick={() => { refetchReadiness(); refetchBatch(); refetch(); }}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh Status
          </Button>
        </div>

        {showInboxTable && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="py-2 px-3">Team</th>
                  <th className="py-2 px-3">Project / File</th>
                  <th className="py-2 px-3">Extraction</th>
                  <th className="py-2 px-3">Validation</th>
                  <th className="py-2 px-3">AI Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inboxSubmissions.map((item) => (
                  <tr key={item.teamId}>
                    <td className="py-2 px-3 font-bold text-[#1F2937]">{item.teamName}</td>
                    <td className="py-2 px-3">
                      <p className="font-semibold text-slate-800">{item.projectTitle || "—"}</p>
                      <p className="text-[10px] text-slate-500">
                        {item.fileName ? `${item.fileName} (${item.fileType || "file"})` : "No file uploaded"}
                      </p>
                    </td>
                    <td className="py-2 px-3">
                      <Badge tone={item.extractionStatus === "completed" ? "success" : "warning"}>
                        {item.extractionStatus}
                      </Badge>
                    </td>
                    <td className="py-2 px-3">
                      {item.isValid ? (
                        <Badge tone="success">Eligible</Badge>
                      ) : (
                        <div className="space-y-0.5">
                          <Badge tone="danger">Blocked</Badge>
                          <p className="text-[10px] text-rose-600">{item.validationReasons.join(", ")}</p>
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-bold">
                      {item.aiScore !== null && item.aiScore !== undefined ? `${item.aiScore}/100` : item.aiStatus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Start AI Evaluation Confirmation Modal */}
      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Start Round 1 AI Evaluation?"
        description="Confirm launching the multi-agent AI evaluation batch for all validated Round 1 team submissions."
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border-2 border-[#FF6534]/30 bg-[#FFF7ED] p-3.5 text-[#1F2937] space-y-1">
            <p className="font-bold">
              Start AI evaluation for {readiness?.eligibleForEvaluation ?? 0} eligible team submission(s)?
            </p>
            <p className="text-slate-600">
              Evaluations will run across the configured specialized AI agents and generate evidence-backed scores and feedback using the active rubric.
            </p>
          </div>
          {!readiness?.submissionClosed && (
            <label className="flex items-center gap-2 font-semibold text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allowEarlyEval}
                onChange={(e) => setAllowEarlyEval(e.target.checked)}
                className="h-4 w-4 accent-[#FF6534]"
              />
              Submission window is still open — confirm early batch evaluation
            </label>
          )}
          <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={forceRegenerate}
              onChange={(e) => setForceRegenerate(e.target.checked)}
              className="h-4 w-4 accent-[#FF6534]"
            />
            Force re-evaluate teams that already have AI reports
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={startBatchMut.isPending}
              onClick={handleConfirmStartBatch}
              className="bg-[#FF6534] hover:bg-[#ea5222] text-white font-bold"
            >
              <Play className="h-3.5 w-3.5 mr-1" /> Confirm &amp; Start AI Evaluation
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Team Evaluation Monitoring Table */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#1F2937]">
              Multi-Agent Evaluation Reports ({overviewData?.round?.evaluationDomain || "Full-stack Development"})
            </h3>
            <p className="text-xs text-[#64748B]">
              Routine screening is automated across specialized agents. Flagged anomalies route cleanly to Exception Review.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5 items-center">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search team or project title..."
            className="max-w-xs"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
          >
            <option value="">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="not_started">Not Started</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyExceptions}
              onChange={(e) => setOnlyExceptions(e.target.checked)}
              className="h-4 w-4 accent-[#FF6534]"
            />
            Show Exceptions Only
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <th className="py-2 pr-3">Team / Idea</th>
                <th className="py-2 pr-3">Doc Intel</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Score</th>
                <th className="py-2 pr-3">Confidence</th>
                <th className="py-2 pr-3">Exceptions</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row.teamId} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pr-3">
                    <p className="font-bold text-[#1F2937]">{row.teamName}</p>
                    <p className="text-[11px] text-slate-500">{row.projectTitle}</p>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge tone={row.documentStatus === "completed" || row.documentStatus === "processed" ? "success" : "warning"}>
                      {row.presentationFormat ? row.presentationFormat.toUpperCase() : "TEXT"} · {row.documentStatus}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      tone={
                        row.evaluationStatus === "completed"
                          ? "success"
                          : row.evaluationStatus === "failed"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {row.evaluationStatus}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-extrabold text-[#1F2937]">
                    {row.overallScore !== null ? `${row.overallScore}/100` : "—"}
                  </td>
                  <td className="py-2.5 pr-3">
                    {row.confidence !== null ? `${Math.round(row.confidence * 100)}%` : "—"}
                  </td>
                  <td className="py-2.5 pr-3">
                    {row.exceptionFlags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {row.exceptionFlags.map((f) => (
                          <Badge key={f} tone="danger">
                            {f}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400">None</span>
                    )}
                  </td>
                  <td className="py-2.5 text-right space-x-1.5">
                    {row.aiReportId && (
                      <Button size="sm" variant="outline" onClick={() => setSelectedRow(row)}>
                        Inspect
                      </Button>
                    )}
                    {row.hasSubmitted && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRetryTeam(row.teamId)}
                        disabled={retryMut.isPending}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No matching evaluation records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Selected Report Deep Breakdown */}
      {selectedRow && (
        <Card className="p-5 bg-[#FFFBEB] space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-[#1F2937]">
              8-Agent Traceability &amp; Evidence: {selectedRow.teamName} ({selectedRow.overallScore ?? "—"}/100)
            </h4>
            <Button size="sm" variant="ghost" onClick={() => setSelectedRow(null)}>
              Close
            </Button>
          </div>
          {selectedRow.confidenceBreakdown && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] bg-white p-3 rounded-xl border border-slate-200">
              <span>Extraction: <strong>{Math.round((selectedRow.confidenceBreakdown.extractionQuality || 0) * 100)}%</strong></span>
              <span>Evidence Cov.: <strong>{Math.round((selectedRow.confidenceBreakdown.evidenceCoverage || 0) * 100)}%</strong></span>
              <span>Agent Agmt: <strong>{Math.round((selectedRow.confidenceBreakdown.agentAgreement || 0) * 100)}%</strong></span>
              <span>Completeness: <strong>{Math.round((selectedRow.confidenceBreakdown.informationCompleteness || 0) * 100)}%</strong></span>
              <span>Output Valid: <strong>{Math.round((selectedRow.confidenceBreakdown.outputValidation || 0) * 100)}%</strong></span>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {selectedRow.agentOutputs.map((ag) => (
              <div key={ag.agentName} className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1">
                <div className="flex justify-between font-bold text-[#1F2937]">
                  <span>{ag.agentName}</span>
                  <span className="text-[#FF6534]">{ag.scoreOutOf10}/10</span>
                </div>
                <p className="text-[11px] text-slate-600">{ag.reason}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Organizer Exception Review Queue */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            Organizer Exception Review Queue ({exceptions.length})
          </h3>
          <span className="text-xs text-slate-500">Technical &amp; policy exceptions only — never a manual judging bottleneck</span>
        </div>

        {exceptions.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No evaluation exceptions in queue.</p>
        ) : (
          <div className="space-y-3">
            {exceptions.map((exc) => {
              const teamLabel = typeof exc.team === "object" ? exc.team.teamName : exc.team;
              return (
                <div key={exc._id} className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={exc.severity === "high" || exc.severity === "critical" ? "danger" : "warning"}>
                        {exc.exceptionType.replace(/_/g, " ")}
                      </Badge>
                      <span className="font-bold text-[#1F2937]">{teamLabel}</span>
                    </div>
                    <Badge tone={exc.status === "resolved" || exc.status === "waived" ? "success" : "warning"}>
                      {exc.status}
                    </Badge>
                  </div>
                  <p className="text-slate-700">{exc.reason}</p>
                  {exc.status !== "resolved" && exc.status !== "waived" && (
                    <div className="flex flex-wrap gap-2 items-center pt-1">
                      <Input
                        value={resolutionNotes[exc._id] || ""}
                        onChange={(e) =>
                          setResolutionNotes((prev) => ({ ...prev, [exc._id]: e.target.value }))
                        }
                        placeholder="Organizer resolution / waiver reason (required to resolve or waive)"
                        className="max-w-md"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleExceptionAction(exc._id, "retry")}
                        disabled={reviewExcMut.isPending}
                      >
                        Retry Extraction + AI
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => handleExceptionAction(exc._id, "resolve")}
                        disabled={reviewExcMut.isPending}
                      >
                        Resolve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleExceptionAction(exc._id, "waive")}
                        disabled={reviewExcMut.isPending}
                      >
                        Waive
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

// =============================================
// 3. COMBINED DATASET & BENCHMARK PANEL
// =============================================
export function DatasetAndBenchmarkPanel({
  hackathon,
  toast,
}: {
  hackathon: Hackathon;
  toast: ToastFn;
}) {
  const { data: dsData, refetch: refetchDs } = useBenchmarkSamples(hackathon._id);
  const { data: mvData, refetch: refetchMv } = useModelVersions(hackathon._id);

  const createSampleMut = useCreateBenchmarkSample(hackathon._id);
  const seedMut = useSeedSyntheticSamples(hackathon._id);
  const reviewSampleMut = useReviewDatasetSample(hackathon._id);
  const createModelMut = useCreateModelVersion(hackathon._id);
  const runBenchMut = useRunBlindBenchmark(hackathon._id);
  const deployMut = useDeployModelVersion(hackathon._id);
  const rollbackMut = useRollbackModelVersion(hackathon._id);

  const [sampleTitle, setSampleTitle] = useState("");
  const [sampleDomain, setSampleDomain] = useState("Full-stack Development");
  const [sampleSource, setSampleSource] = useState<"real_expert_reviewed" | "synthetic_edge_case">("real_expert_reviewed");
  const [sampleSplit, setSampleSplit] = useState<"train" | "validation" | "blind_test">("blind_test");
  const [sampleRefScore, setSampleRefScore] = useState(78);
  const [sampleContent, setSampleContent] = useState("");
  const [newModelLabel, setNewModelLabel] = useState("hackhub-round1-8agent-v1.1");

  const samples = dsData?.samples || [];
  const models = mvData?.models || [];

  const handleCreateSample = async () => {
    if (!sampleTitle.trim() || !sampleContent.trim()) {
      toast("Sample title and extracted content are required.", "info");
      return;
    }
    try {
      await createSampleMut.mutateAsync({
        title: sampleTitle.trim(),
        domain: sampleDomain,
        sampleSource,
        datasetSplit: sampleSplit,
        referenceOverallScore: Number(sampleRefScore),
        extractedContent: sampleContent.trim(),
      });
      setSampleTitle("");
      setSampleContent("");
      toast("Reference sample created (awaiting organizer approval).", "success");
      refetchDs();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create sample", "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Combined Dataset Management */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Database className="h-4 w-4 text-[#0284C7]" />
              Combined Benchmark Dataset &amp; Reference Score Approval
            </h3>
            <p className="text-xs text-[#64748B]">
              Strict train / validation / blind_test isolation. Only organizer-approved <code>blind_test</code> samples execute in benchmarks.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const r = await seedMut.mutateAsync();
              toast(r.message, "success");
              refetchDs();
            }}
            disabled={seedMut.isPending}
          >
            Seed Synthetic Edge Cases
          </Button>
        </div>

        {/* Upload New Sample */}
        <div className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4 space-y-3">
          <p className="text-xs font-bold text-slate-700">Add Expert-Reviewed or Synthetic Reference Sample</p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <Input value={sampleTitle} onChange={(e) => setSampleTitle(e.target.value)} placeholder="Sample Title" />
            <select
              value={sampleDomain}
              onChange={(e) => setSampleDomain(e.target.value)}
              className="rounded-xl border-2 border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
            >
              <option value="Full-stack Development">Full-stack Development</option>
              <option value="Frontend Development">Frontend Development</option>
              <option value="Model Development">Model Development</option>
            </select>
            <select
              value={sampleSource}
              onChange={(e) => setSampleSource(e.target.value as any)}
              className="rounded-xl border-2 border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
            >
              <option value="real_expert_reviewed">Expert-Reviewed Real Sample</option>
              <option value="synthetic_edge_case">Synthetic Edge Case</option>
            </select>
            <div className="flex gap-2">
              <select
                value={sampleSplit}
                onChange={(e) => setSampleSplit(e.target.value as any)}
                className="rounded-xl border-2 border-slate-200 bg-white px-2 py-2 text-xs font-semibold flex-1"
              >
                <option value="blind_test">blind_test</option>
                <option value="validation">validation</option>
                <option value="train">train</option>
              </select>
              <Input
                type="number"
                min={0}
                max={100}
                value={sampleRefScore}
                onChange={(e) => setSampleRefScore(Number(e.target.value || 70))}
                className="w-20"
              />
            </div>
          </div>
          <Textarea
            rows={2}
            value={sampleContent}
            onChange={(e) => setSampleContent(e.target.value)}
            placeholder="Paste anonymized slide deck content (Slide 1: ..., Slide 2: ...)"
          />
          <div className="flex justify-end">
            <Button size="sm" onClick={handleCreateSample} disabled={createSampleMut.isPending}>
              Add Reference Sample
            </Button>
          </div>
        </div>

        {/* Sample List */}
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {samples.map((s) => (
            <div key={s._id} className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold text-[#1F2937]">{s.title}</p>
                <p className="text-[11px] text-slate-500">
                  {s.domain} · Source: <strong>{s.sampleSource}</strong> · Split: <code>{s.datasetSplit}</code> · Ref Score: <strong>{s.referenceOverallScore}/100</strong>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge tone={s.approvalStatus === "approved" ? "success" : s.approvalStatus === "rejected" ? "danger" : "warning"}>
                  {s.approvalStatus}
                </Badge>
                {s.approvalStatus !== "approved" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await reviewSampleMut.mutateAsync({ sampleId: s._id, decision: "approved" });
                      toast("Sample approved for reference dataset.", "success");
                      refetchDs();
                    }}
                  >
                    <Check className="h-3.5 w-3.5 mr-1" /> Approve
                  </Button>
                )}
                {s.approvalStatus !== "rejected" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-rose-600"
                    onClick={async () => {
                      await reviewSampleMut.mutateAsync({
                        sampleId: s._id,
                        decision: "rejected",
                        rejectionReason: "Excluded by organizer audit",
                      });
                      toast("Sample rejected.", "info");
                      refetchDs();
                    }}
                  >
                    Reject
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Model Calibration, Blind Benchmark & Release Governance */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#FF6534]" />
              Model Registry, Blind Benchmarking &amp; Deployment Governance
            </h3>
            <p className="text-xs text-[#64748B]">
              Deployment requires passing measured blind-test acceptance thresholds (MAE, rank correlation, false pass/reject, evidence validity).
            </p>
          </div>
          <div className="flex gap-2">
            <Input
              value={newModelLabel}
              onChange={(e) => setNewModelLabel(e.target.value)}
              placeholder="Model version label"
              className="w-52"
            />
            <Button
              size="sm"
              onClick={async () => {
                await createModelMut.mutateAsync({ modelVersion: newModelLabel });
                toast(`Registered ${newModelLabel}.`, "success");
                refetchMv();
              }}
              disabled={createModelMut.isPending}
            >
              Register Model
            </Button>
          </div>
        </div>

        <div className="space-y-3">
          {models.map((mv) => {
            const run = mv.latestBenchmarkRun;
            return (
              <div key={mv._id} className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-sm text-[#1F2937]">{mv.modelVersion}</span>
                    <span className="ml-2 text-[11px] text-slate-500">
                      Prompt: {mv.promptVersion} · Rubric: {mv.rubricVersion}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={mv.deploymentStatus === "deployed" ? "success" : mv.deploymentStatus === "validated" ? "info" : "warning"}>
                      {mv.deploymentStatus}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          const r = await runBenchMut.mutateAsync({ modelVersionId: mv._id });
                          toast(r.message, r.benchmarkRun.passedThresholds ? "success" : "info");
                          refetchMv();
                        } catch (e) {
                          toast(e instanceof Error ? e.message : "Benchmark failed", "error");
                        }
                      }}
                      disabled={runBenchMut.isPending}
                    >
                      Run Blind Benchmark
                    </Button>
                    <Button
                      size="sm"
                      disabled={!run?.passedThresholds || mv.deploymentStatus === "deployed"}
                      onClick={async () => {
                        await deployMut.mutateAsync(mv._id);
                        toast(`Deployed ${mv.modelVersion}.`, "success");
                        refetchMv();
                      }}
                    >
                      <Rocket className="h-3.5 w-3.5 mr-1" /> Deploy
                    </Button>
                    {mv.previousDeployedVersionId && mv.deploymentStatus === "deployed" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await rollbackMut.mutateAsync(mv._id);
                          toast("Rolled back to previous deployed model.", "info");
                          refetchMv();
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" /> Rollback
                      </Button>
                    )}
                  </div>
                </div>

                {run && (
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-white rounded-xl border border-slate-200 p-3">
                    <div>
                      <span className="text-[10px] text-slate-500 block">Samples</span>
                      <strong>{run.sampleCount}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">MAE</span>
                      <strong>{run.metrics.meanAbsoluteError ?? "—"}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Spearman Corr</span>
                      <strong>{run.metrics.spearmanRankCorrelation ?? "—"}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Agreement</span>
                      <strong>
                        {run.metrics.agreementWithinToleranceRate !== null
                          ? `${Math.round(run.metrics.agreementWithinToleranceRate * 100)}%`
                          : "—"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Evidence Valid</span>
                      <strong>
                        {run.metrics.evidenceValidityRate !== null
                          ? `${Math.round(run.metrics.evidenceValidityRate * 100)}%`
                          : "—"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Threshold Gate</span>
                      <Badge tone={run.passedThresholds ? "success" : "danger"}>
                        {run.passedThresholds ? "PASSED" : "BLOCKED"}
                      </Badge>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {models.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-4">
              No model versions registered yet. Register <code>hackhub-round1-8agent-v1.1</code> to benchmark on approved blind_test samples.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}

// =============================================
// 4. ORGANIZER MENTORSHIP MANAGEMENT PANEL
// =============================================
export function OrganizerMentorshipPanel({
  hackathon,
  toast,
}: {
  hackathon: Hackathon;
  toast: ToastFn;
}) {
  const { data: overview, refetch } = useOrganizerMentorshipOverview(hackathon._id);
  const { data: judgeData } = useJudgeAccounts(hackathon._id);

  const assignMut = useAssignMentor(hackathon._id);
  const updateSettingsMut = useUpdateMentorSettings(hackathon._id);
  const removeMut = useRemoveMentorAssignment(hackathon._id);
  const smartAllocateMut = useSmartAllocateMentors(hackathon._id);

  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [selectedMentorId, setSelectedMentorId] = useState("");
  const [reassign, setReassign] = useState(true);
  const [regenerateAll, setRegenerateAll] = useState(false);
  const [smartCapacity, setSmartCapacity] = useState(5);
  const [previewProposals, setPreviewProposals] = useState<Array<{
    teamId: string;
    teamName: string;
    teamDomain?: string;
    mentorId: string;
    mentorName: string;
    matchScore?: number;
    matchReason?: string;
  }> | null>(null);
  const [skippedPreview, setSkippedPreview] = useState<Array<{ teamId: string; teamName: string; reason: string }>>([]);

  const handlePreviewSmartAllocate = async () => {
    try {
      const res = await smartAllocateMut.mutateAsync({
        preview: true,
        regenerate: regenerateAll,
        defaultCapacity: smartCapacity,
      });
      setPreviewProposals(res.proposals || []);
      setSkippedPreview(res.skippedTeams || []);
      toast(
        `Previewed ${res.proposals?.length || 0} mentor pairing(s)${res.skippedTeams?.length ? ` (${res.skippedTeams.length} skipped)` : ""}.`,
        "info"
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to preview mentor allocation", "error");
    }
  };

  const handleConfirmSmartAllocate = async () => {
    try {
      const res = await smartAllocateMut.mutateAsync({
        preview: false,
        regenerate: regenerateAll,
        defaultCapacity: smartCapacity,
      });
      toast(`Assigned ${res.assignedCount ?? res.proposals?.length ?? 0} team(s) to Round 1 mentors.`, "success");
      setPreviewProposals(null);
      setSkippedPreview([]);
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Smart allocation failed", "error");
    }
  };

  const judges = judgeData?.judges || [];
  const teams = overview?.teams || [];
  const mentors = overview?.mentors || [];

  const handleAssign = async () => {
    if (!selectedTeamId || !selectedMentorId) {
      toast("Select both a team and a mentor.", "info");
      return;
    }
    try {
      await assignMut.mutateAsync({
        teamId: selectedTeamId,
        mentorId: selectedMentorId,
        reassign,
      });
      toast("Round 1 mentor assigned to team.", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to assign mentor", "error");
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: "Active Mentors", val: overview?.summary?.totalMentors ?? 0 },
          { label: "Assigned Teams", val: overview?.summary?.totalAssignedTeams ?? 0 },
          { label: "Mentorship Sessions", val: overview?.summary?.totalSessions ?? 0 },
          { label: "Open Team Queries", val: overview?.summary?.openQueries ?? 0 },
          { label: "Guidance Records", val: overview?.summary?.totalFeedbacks ?? 0 },
        ].map((k) => (
          <Card key={k.label} className="p-3.5 bg-white">
            <p className="text-[10px] font-bold uppercase text-slate-500">{k.label}</p>
            <p className="text-lg font-extrabold text-[#1F2937] mt-1">{k.val}</p>
          </Card>
        ))}
      </div>

      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
            <Users className="h-4 w-4 text-[#FF6534]" />
            Round 1 Mentor Assignment &amp; Smart Allocation
          </h3>
          <p className="text-xs text-[#64748B]">
            Assigned Round 1 accounts operate strictly as team mentors — feedback never modifies AI scores or qualification, and mentors have COI against judging those teams later.
          </p>
        </div>

        {/* Smart Random / Balanced Mentor Allocation */}
        <div className="rounded-xl border-2 border-[#0284C7]/25 bg-[#F0F9FF] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-bold text-[#0F172A] flex items-center gap-1.5">
                <Wand2 className="h-3.5 w-3.5 text-[#0284C7]" />
                Smart Random &amp; Domain-Balanced Mentor Allocation
              </p>
              <p className="text-[11px] text-slate-600">
                Randomly and evenly pairs unassigned Round 1 teams with available mentors respecting domain expertise and capacity.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600">Max/Mentor:</span>
                <Input
                  type="number"
                  min={1}
                  max={25}
                  value={smartCapacity}
                  onChange={(e) => setSmartCapacity(Math.max(1, Number(e.target.value) || 5))}
                  className="w-16 h-8 text-xs bg-white"
                />
              </div>
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={regenerateAll}
                  onChange={(e) => setRegenerateAll(e.target.checked)}
                  className="h-4 w-4 accent-[#FF6534]"
                />
                Regenerate all pairings
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={handlePreviewSmartAllocate}
                loading={smartAllocateMut.isPending}
                className="bg-white"
              >
                Preview Allocation
              </Button>
              <Button
                size="sm"
                onClick={handleConfirmSmartAllocate}
                loading={smartAllocateMut.isPending}
                className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold"
              >
                Smart Allocate Mentors
              </Button>
            </div>
          </div>

          {previewProposals && (
            <div className="rounded-xl border border-[#0284C7]/20 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#1F2937]">
                  Proposed Mentor Pairings ({previewProposals.length})
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={handlePreviewSmartAllocate}>
                    Regenerate
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleConfirmSmartAllocate}
                    loading={smartAllocateMut.isPending}
                  >
                    Confirm Allocation
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                {previewProposals.map((p) => (
                  <div
                    key={`${p.teamId}-${p.mentorId}`}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 bg-slate-50"
                  >
                    <div>
                      <span className="font-bold text-[#1F2937]">{p.teamName}</span>
                      {p.teamDomain && <span className="ml-1.5 text-[10px] text-slate-500">({p.teamDomain})</span>}
                    </div>
                    <span className="font-bold text-[#0284C7]">{p.mentorName}</span>
                  </div>
                ))}
              </div>
              {skippedPreview.length > 0 && (
                <p className="text-[11px] text-amber-700">
                  Skipped ({skippedPreview.length}): {skippedPreview.map((s) => `${s.teamName} (${s.reason})`).join(", ")}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Team</label>
            <select
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="">Select team...</option>
              {teams.map((t: any) => (
                <option key={t._id} value={t._id}>
                  {t.teamName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Mentor (Judge Account)</label>
            <select
              value={selectedMentorId}
              onChange={(e) => setSelectedMentorId(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="">Select judge/mentor...</option>
              {judges.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name} ({j.email})
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 pb-2">
            <input
              type="checkbox"
              checked={reassign}
              onChange={(e) => setReassign(e.target.checked)}
              className="h-4 w-4 accent-[#FF6534]"
            />
            Replace prior team mentor
          </label>
          <Button onClick={handleAssign} disabled={assignMut.isPending}>
            Assign Mentor
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {mentors.map((m) => (
            <div key={m.mentorId} className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-bold text-sm text-[#1F2937]">{m.name}</p>
                  <p className="text-[11px] text-slate-500">{m.email}</p>
                </div>
                <Badge tone={m.availabilityStatus === "available" ? "success" : "warning"}>
                  {m.assignedTeamsCount}/{m.capacity} teams · {m.availabilityStatus}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {m.assignedTeams.map((at) => (
                  <span
                    key={at.assignmentId}
                    className="inline-flex items-center gap-1 rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-bold text-[#0284C7]"
                  >
                    {at.teamName}
                    <button
                      type="button"
                      onClick={async () => {
                        await removeMut.mutateAsync(at.assignmentId);
                        toast(`Unassigned ${at.teamName}.`, "info");
                        refetch();
                      }}
                      className="hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">Capacity:</span>
                <Input
                  type="number"
                  min={1}
                  max={25}
                  defaultValue={m.capacity}
                  onBlur={(e) =>
                    updateSettingsMut.mutate({
                      mentorId: m.mentorId,
                      capacity: Number(e.target.value || 5),
                    })
                  }
                  className="w-16 h-7 text-xs"
                />
                <select
                  value={m.availabilityStatus}
                  onChange={(e) =>
                    updateSettingsMut.mutate({
                      mentorId: m.mentorId,
                      availabilityStatus: e.target.value,
                    })
                  }
                  className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold"
                >
                  <option value="available">Available</option>
                  <option value="busy">Busy</option>
                  <option value="unavailable">Unavailable</option>
                </select>
                <span className="ml-auto text-[11px] text-slate-500">
                  {m.sessionsCount} sessions · {m.queriesAnswered}/{m.queriesOpen + m.queriesAnswered} Q&amp;A
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
