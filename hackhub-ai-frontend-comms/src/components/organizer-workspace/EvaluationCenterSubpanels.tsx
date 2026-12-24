import { useState, useEffect, useMemo } from "react";
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldAlert,
  Cpu,
  Users,
  Plus,
  FileText,
  Sliders,
  X,
  Clock,
  Play,
  Eye,
  Download,
  ArrowRight,
  Wand2,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Dialog } from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import { cn, formatDate, resolveHackathonTimezone, resolveRoundTimezone } from "@/lib/utils";
import {
  useRubricTemplates,
  useConfigureRound1Rubric,
  useEvaluationCenterOverview,
  useRetryTeamEvaluation,
  useEvaluationExceptions,
  useReviewException,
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
import { submissionsApi } from "@/api/submissions";
import { PresentationPreviewModal, type PreviewFileTarget } from "@/components/student-workspace/PresentationPreviewModal";
import { Round1AIReportModal } from "./Round1AIReportModal";
import { resolveRound1ExtractionDisplay } from "./round1ExtractionDisplay";
import { Round2AIReportModal } from "./Round2AIReportModal";
import { evaluationCenterApi } from "@/api/evaluationCenter";
import type { Hackathon } from "@/types";
import type { Round1RubricCriterionInput, EvaluationCenterRow } from "@/api/evaluationCenter";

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
      const rawScale = (round1 as any).scoringScale;
      setScaleMax(typeof rawScale === "number" ? rawScale : rawScale?.max || 10);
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
  selectedRoundId,
  selectedRoundNumber,
  toast,
  onNavigateToQualification,
}: {
  hackathon: Hackathon;
  selectedRoundId?: string;
  selectedRoundNumber?: number;
  toast: ToastFn;
  onNavigateToQualification?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [allowEarlyEval, setAllowEarlyEval] = useState(false);
  const [forceRegenerate, setForceRegenerate] = useState(false);
  const [showInboxTable, setShowInboxTable] = useState(false);
  const [logsModalTeam, setLogsModalTeam] = useState<{ teamId: string; teamName: string } | null>(null);
  const [logsModalContent, setLogsModalContent] = useState<Array<{ stage?: string; level?: string; message: string }>>([]);
  const [logsModalLoading, setLogsModalLoading] = useState(false);

  const { data: overviewData, isLoading, refetch } = useEvaluationCenterOverview(hackathon._id, {
    roundId: selectedRoundId || undefined,
    search: search || undefined,
    status: statusFilter || undefined,
    onlyExceptions: onlyExceptions || undefined,
  });
  const roundId = selectedRoundId || overviewData?.round?._id;
  const activeRoundNumber = Number(overviewData?.round?.roundNumber || selectedRoundNumber || 1);
  const isRound2Plus = activeRoundNumber >= 2;
  const { data: readinessData, refetch: refetchReadiness } = useEvaluationReadiness(hackathon._id, roundId);
  const { data: batchData, refetch: refetchBatch } = useLatestEvaluationBatch(hackathon._id, roundId);
  const { data: excData, refetch: refetchExc } = useEvaluationExceptions(hackathon._id, {
    roundId: roundId || undefined,
  });

  const handleOpenLogsModal = async (teamId: string, teamName: string) => {
    setLogsModalTeam({ teamId, teamName });
    setLogsModalLoading(true);
    try {
      const res = await evaluationCenterApi.getTeamExecutionLogs(hackathon._id, teamId, activeRoundNumber);
      setLogsModalContent(res.logs || []);
    } catch (e) {
      setLogsModalContent([]);
      toast(e instanceof Error ? e.message : "Failed to load execution logs", "error");
    } finally {
      setLogsModalLoading(false);
    }
  };

  const startBatchMut = useStartAIEvaluationBatch(hackathon._id);
  const retryMut = useRetryTeamEvaluation(hackathon._id);
  const reviewExcMut = useReviewException();

  const metrics = overviewData?.overview;
  const rows = useMemo(() => overviewData?.evaluations || [], [overviewData?.evaluations]);
  const selectedRow: EvaluationCenterRow | null = useMemo(
    () => rows.find((r) => r.teamId === selectedTeamId) || null,
    [rows, selectedTeamId]
  );

  const handleDownloadPresentation = async (fileId: string, fileName: string) => {
    try {
      const blob = await submissionsApi.fetchSubmissionFileBlob(hackathon._id, fileId, "download");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName || "presentation";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to download original file", "error");
    }
  };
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
        roundNumber: activeRoundNumber,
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
      await retryMut.mutateAsync({
        teamId,
        roundId: overviewData?.round?._id,
        roundNumber: activeRoundNumber,
      } as { teamId: string; roundId?: string });
      toast(
        isRound2Plus
          ? "Repository execution & 8-agent Round 2 AI evaluation re-run succeeded."
          : "Document intelligence & 8-agent AI evaluation re-run succeeded.",
        "success"
      );
      refetch();
      refetchReadiness();
      refetchBatch();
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
          {
            label: isRound2Plus ? "Submitted Repos" : "Submitted Decks",
            val: `${metrics?.totalSubmissions ?? 0} / ${metrics?.totalRegisteredTeams ?? 0}`,
          },
          { label: "Completed Evals", val: metrics?.completedEvaluations ?? 0 },
          {
            label: isRound2Plus ? "Pending / Exec Queue" : "Pending / Doc Queue",
            val: (metrics?.pendingEvaluations ?? 0) + (metrics?.pendingDocumentProcessing ?? 0),
          },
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
                {isRound2Plus
                  ? `Round ${activeRoundNumber} AI Repository Execution & Evaluation Launch`
                  : "Organizer AI Evaluation Control — Submission Validation & Launch"}
              </h3>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isRound2Plus
                ? "Executes qualified teams' pinned GitHub commits in isolated environments, runs 8 specialized technical agents, and incorporates non-scoring mentor observations."
                : "Round 1 AI evaluation runs ONLY when explicitly started by the Organizer. Mentors and judges cannot start AI runs or score Round 1."}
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
              disabled={
                batchRunning ||
                startBatchMut.isPending ||
                !readiness ||
                readiness.criteriaCount === 0 ||
                readiness.totalSubmissions === 0 ||
                (readiness.eligibleForEvaluation === 0 && readiness.validSubmissions === 0)
              }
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
              <span className="text-[10px] font-bold uppercase text-slate-500">Round Schedule</span>
              {(() => {
                const sched = readiness.schedule;
                const schedConfigured = Boolean(sched?.configured ?? readiness.scheduleConfigured);
                const schedTz = resolveRoundTimezone(
                  sched?.timezone || overviewData?.round?.timezone,
                  (hackathon as any)?.timezone
                );
                return (
                  <>
                    <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                      {schedConfigured ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      )}
                      <span>{schedConfigured ? `Configured (${schedTz})` : "Not Configured"}</span>
                    </div>
                    {schedConfigured && sched?.startAt && sched?.endAt ? (
                      <p className="text-[10px] font-mono text-slate-600 leading-tight">
                        {formatDate(sched.startAt, true, schedTz)} → {formatDate(sched.endAt, true, schedTz)}
                      </p>
                    ) : (
                      <p className="text-[10px] text-amber-700">
                        Configure round opening &amp; closing times in Schedule or Rounds &amp; Submissions.
                      </p>
                    )}
                  </>
                );
              })()}
            </div>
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
              <span className="text-[10px] font-bold uppercase text-slate-500">
                {isRound2Plus ? "Valid Repos / Verified Commits" : "Valid Decks / Registered"}
              </span>
              <div className="flex items-center gap-1.5 font-bold text-[#1F2937]">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>
                  {readiness.validSubmissions} valid · {readiness.eligibleForEvaluation} eligible
                </span>
              </div>
              {isRound2Plus ? (
                <p className="text-[10px] text-slate-600">
                  {readiness.verifiedCommits ?? 0} verified commit(s) · {readiness.missingRepositories ?? 0} missing repo ·{" "}
                  {readiness.mentorObservationsCount ?? 0} mentor obs.
                </p>
              ) : (
                (readiness.invalidSubmissions > 0 || readiness.missingPresentations > 0) && (
                  <p className="text-[10px] text-amber-700">
                    {readiness.invalidSubmissions} invalid · {readiness.missingPresentations} missing PPT/PDF
                  </p>
                )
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
              {isRound2Plus && readiness.executionWorkerStatus && (
                <p
                  className={cn(
                    "text-[10px] font-semibold mt-1",
                    readiness.executionWorkerStatus.canExecuteUntrustedCode
                      ? "text-emerald-700"
                      : "text-amber-700"
                  )}
                >
                  Worker:{" "}
                  {readiness.executionWorkerStatus.canExecuteUntrustedCode
                    ? `Ready (${readiness.executionWorkerStatus.mode})`
                    : `Blocked (${readiness.executionWorkerStatus.mode})`}
                </p>
              )}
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
                  const tName = typeof job.team === "object" ? (job.team.teamName || job.team.name || String(job.team._id || "")) : String(job.team);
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
                  <th className="py-2 px-3">Assigned Problem</th>
                  <th className="py-2 px-3">Project / Original Presentation</th>
                  <th className="py-2 px-3">Extraction</th>
                  <th className="py-2 px-3">Validation</th>
                  <th className="py-2 px-3">AI Report</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inboxSubmissions.map((item) => (
                  <tr key={item.teamId}>
                    <td className="py-2 px-3 font-bold text-[#1F2937]">{item.teamName}</td>
                    <td className="py-2 px-3 max-w-[200px]">
                      {item.assignedProblem ? (
                        <div>
                          <span className="text-[10px] font-mono font-bold text-blue-800">
                            {item.assignedProblem.code || "PS"}
                          </span>
                          <p className="font-semibold text-slate-800 truncate" title={item.assignedProblem.title}>
                            {item.assignedProblem.title}
                          </p>
                        </div>
                      ) : (
                        <span className="text-[11px] font-semibold text-amber-700">Unassigned</span>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <p className="font-semibold text-slate-800">{item.projectTitle || "—"}</p>
                      {item.fileName && item.fileId ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewFile({
                              fileId: item.fileId!,
                              name: item.fileName!,
                              mimeType:
                                item.mimeType ||
                                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                              fileType: item.fileType || undefined,
                              sizeBytes: item.fileSize || undefined,
                              uploadedAt: item.uploadedAt || null,
                              documentVersion: item.version || 1,
                            })
                          }
                          className="text-[10px] font-semibold text-[#0284C7] hover:underline text-left"
                        >
                          {item.fileName} ({item.fileType || "file"} · Preview)
                        </button>
                      ) : (
                        <p className="text-[10px] text-slate-500">
                          {item.fileName ? `${item.fileName} (${item.fileType || "file"})` : "No file uploaded"}
                        </p>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <Badge
                        tone={
                          item.extractionStatus === "completed" || item.extractionStatus === "processed"
                            ? "success"
                            : item.extractionStatus === "failed" || item.extractionStatus === "unsupported_ocr"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {item.extractionStatus === "partial" ? "partial extraction" : item.extractionStatus}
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
                      {item.aiStatus === "failed"
                        ? "Failed"
                        : item.aiScore !== null && item.aiScore !== undefined
                          ? `${item.aiScore}/100`
                          : item.aiStatus}
                    </td>
                    <td className="py-2 px-3 text-right space-x-1 whitespace-nowrap">
                      {item.fileId && item.fileName && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Download Original"
                          onClick={() => handleDownloadPresentation(item.fileId!, item.fileName!)}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {item.hasSubmitted && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Retry Extraction & AI Evaluation"
                          onClick={() => handleRetryTeam(item.teamId)}
                          disabled={retryMut.isPending}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                      )}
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
        title={isRound2Plus ? `Start Round ${activeRoundNumber} AI Repository Evaluation?` : "Start Round 1 AI Evaluation?"}
        description={
          isRound2Plus
            ? `Confirm cloning, executing, and running the 8-agent technical evaluation batch for validated Round ${activeRoundNumber} submissions.`
            : "Confirm launching the multi-agent AI evaluation batch for all validated Round 1 team submissions."
        }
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
            <option value="partial">Partial Extraction</option>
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
                <th className="py-2 pr-3">{isRound2Plus ? "Team / Repo" : "Team / Idea"}</th>
                <th className="py-2 pr-3">Assigned Problem</th>
                <th className="py-2 pr-3">{isRound2Plus ? "Build & Execution" : "Doc Intel & 7-Req"}</th>
                <th className="py-2 pr-3">{isRound2Plus ? "Tests & Completeness" : "Alignment & Feasibility"}</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Score</th>
                <th className="py-2 pr-3">Confidence</th>
                <th className="py-2 pr-3">Exceptions</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const compSummary = row.presentationCompleteness;
                const align = row.problemAlignment;
                const feas = row.technicalFeasibility;
                const extDisplay = resolveRound1ExtractionDisplay(row);
                return (
                  <tr key={row.teamId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">
                      <p className="font-bold text-[#1F2937]">{row.teamName}</p>
                      <p className="text-[11px] text-slate-500">{row.projectTitle}</p>
                      {isRound2Plus && row.githubLink ? (
                        <div className="space-y-0.5 mt-0.5">
                          <a
                            href={row.githubLink}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] font-mono text-[#0284C7] hover:underline block truncate max-w-[200px]"
                          >
                            {row.githubLink.replace(/^https?:\/\/github\.com\//, "")}
                          </a>
                          {(row.branch || row.commitSha) && (
                            <span className="text-[10px] font-mono text-slate-500">
                              {row.branch || "main"} {row.commitSha ? `@ ${row.commitSha.slice(0, 7)}` : ""}
                            </span>
                          )}
                        </div>
                      ) : (
                        row.presentationFileName &&
                        row.fileId && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewFile({
                                fileId: row.fileId!,
                                name: row.presentationFileName!,
                                mimeType:
                                  row.mimeType ||
                                  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                                fileType: row.presentationFormat || undefined,
                                sizeBytes: row.sizeBytes || undefined,
                                uploadedAt: row.uploadedAt || null,
                                documentVersion: row.documentVersion || 1,
                                warnings: row.extractionWarnings || [],
                              })
                            }
                            className="text-[10px] font-semibold text-[#0284C7] hover:underline"
                          >
                            {row.presentationFileName}
                          </button>
                        )
                      )}
                    </td>
                    <td className="py-2.5 pr-3 max-w-[180px]">
                      {row.assignedProblem ? (
                        <div>
                          {row.assignedProblem.code && (
                            <span className="text-[10px] font-mono font-bold text-blue-800">
                              {row.assignedProblem.code}
                            </span>
                          )}
                          <p className="text-[11px] font-semibold text-slate-700 truncate" title={row.assignedProblem.title}>
                            {row.assignedProblem.title}
                          </p>
                        </div>
                      ) : (
                        <Badge tone="warning">Missing Problem</Badge>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 space-y-1">
                      {isRound2Plus ? (
                        (() => {
                          const execUpper = String(row.executionStatus || "").toUpperCase();
                          const execTone =
                            execUpper === "COMPLETED"
                              ? "success"
                              : ["FAILED", "TIMED_OUT", "SECURITY_BLOCKED"].includes(execUpper)
                                ? "danger"
                                : "warning";
                          return (
                            <>
                              <Badge tone={execTone}>
                                Exec: {row.executionStatus || "not run"}
                              </Badge>
                              <p className="text-[10px] text-slate-600">
                                Build: <strong>{row.buildStatus || "—"}</strong> · Runtime:{" "}
                                <strong>{row.runtimeStatus || "—"}</strong>
                              </p>
                            </>
                          );
                        })()
                      ) : (
                        (() => {
                          const fCode = String(row.failureCode || "").toLowerCase();
                          const ocrSt = String(row.ocrStatus || "").toLowerCase();

                          return (
                            <>
                              <Badge tone={extDisplay.tone}>
                                {row.presentationFormat ? row.presentationFormat.toUpperCase() : "TEXT"} · {extDisplay.badgeLabel}
                              </Badge>
                              {extDisplay.isFullFailure && typeof row.recoverable === "boolean" && (
                                <p className="text-[10px] font-semibold text-slate-600">
                                  {row.recoverable ? "Recoverable on retry" : "Re-upload required"}
                                </p>
                              )}
                              {row.ocrActivated && (
                                <p className="text-[10px] text-slate-600">
                                  OCR pages/slides:{" "}
                                  <strong>
                                    {row.pagesProcessedWithOcr?.length ?? 0}/{row.pagesRequiringOcr?.length ?? 0}
                                  </strong>
                                  {extDisplay.failedPages.length > 0
                                    ? ` (failed: ${extDisplay.failedPages.join(", ")})`
                                    : ""}
                                </p>
                              )}
                              {!row.ocrActivated && extDisplay.partialOcrNotice && (
                                <p className="text-[10px] font-semibold text-amber-800">
                                  {extDisplay.partialOcrNotice}
                                </p>
                              )}
                              {!isRound2Plus && extDisplay.totalSlides > 0 && (
                                <p className="text-[10px] text-slate-500">
                                  Extracted: {extDisplay.extractedCount}/{extDisplay.totalSlides} slides
                                  {!row.ocrActivated && extDisplay.failedPages.length > 0
                                    ? ` · failed: ${extDisplay.failedPages.join(", ")}`
                                    : ""}
                                  {(row.extractionDurationMs || 0) > 0
                                    ? ` · ${(row.extractionDurationMs! / 1000).toFixed(1)}s`
                                    : ""}
                                </p>
                              )}
                              {compSummary && (
                                <p className="text-[10px] font-bold text-slate-600">
                                  {!extDisplay.isPartialExtraction && (compSummary.notAssessedCount === 7 || extDisplay.isFullFailure)
                                    ? extDisplay.isStorageError
                                      ? "7/7 Not Assessed (storage error)"
                                      : fCode && ["ocr_timeout", "ocr_rate_limited", "ocr_failed", "ocr_disabled"].includes(fCode) === false && ["archive_entry_limit_exceeded", "archive_decompressed_size_exceeded", "archive_entry_size_exceeded", "archive_compression_ratio_exceeded", "archive_path_traversal", "corrupted_archive", "encrypted_archive", "unsupported_presentation", "extraction_failed"].includes(fCode)
                                      ? `7/7 Not Assessed (${extDisplay.badgeLabel})`
                                      : ocrSt === "ocr_timeout"
                                      ? "7/7 Not Assessed (OCR timeout)"
                                      : ocrSt === "ocr_rate_limited"
                                      ? "7/7 Not Assessed (OCR quota exceeded)"
                                      : row.documentStatus === "unsupported_ocr" || ocrSt === "ocr_disabled"
                                      ? "7/7 Not Assessed (OCR unavailable)"
                                      : "7/7 Not Assessed (extraction failed)"
                                    : `${compSummary.foundCount}/7 Found · ${compSummary.partiallyFoundCount} Partial · ${compSummary.missingCount} Missing`}
                                </p>
                              )}
                              {(row.extractionErrors?.[0] ||
                                row.extractionWarnings?.[0] ||
                                (row.evaluationStatus === "failed" && row.failureReason)) && (
                                <p
                                  className={cn(
                                    "text-[10px] truncate max-w-[200px]",
                                    extDisplay.isFullFailure && (row.extractionErrors?.[0] || row.evaluationStatus === "failed")
                                      ? "text-rose-700"
                                      : "text-amber-700"
                                  )}
                                  title={
                                    row.extractionErrors?.[0] ||
                                    row.failureReason ||
                                    row.extractionWarnings?.[0] ||
                                    ""
                                  }
                                >
                                  {row.extractionErrors?.[0] || row.failureReason || row.extractionWarnings?.[0]}
                                </p>
                              )}
                            </>
                          );
                        })()
                      )}
                    </td>
                    <td className="py-2.5 pr-3 space-y-1">
                      {isRound2Plus ? (
                        <>
                          <Badge
                            tone={
                              row.evaluationCompleteness === "full"
                                ? "success"
                                : row.evaluationCompleteness === "insufficient_evidence"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {(row.evaluationCompleteness || "pending").replace(/_/g, " ")}
                          </Badge>
                          <p className="text-[10px] text-slate-600">
                            Tests: <strong>{row.testStatus || "none"}</strong> · Mentor Obs:{" "}
                            <strong>{row.mentorObservationsCount ?? 0}</strong>
                          </p>
                        </>
                      ) : (
                        <>
                          {align ? (
                            <div className="space-y-0.5">
                              <Badge
                                tone={
                                  align.overallRelevance === "aligned"
                                    ? "success"
                                    : align.overallRelevance === "unrelated"
                                      ? "danger"
                                      : "warning"
                                }
                              >
                                {(align.relevanceCategory || align.overallRelevance).replace(/_/g, " ")}
                              </Badge>
                              {(typeof align.solutionRelevance === "number" || align.documentGenre) && (
                                <p className="text-[10px] text-slate-500 font-mono">
                                  {align.documentGenre ? align.documentGenre.replace(/_/g, " ") : ""}
                                  {typeof align.solutionRelevance === "number"
                                    ? ` · Sol ${Math.round(align.solutionRelevance * 100)}%`
                                    : ""}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                          {feas && (
                            <p className="text-[10px] font-semibold text-slate-600">{feas.verdict}</p>
                          )}
                        </>
                      )}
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
                      {row.overallScore !== null && ["completed", "partial"].includes(row.evaluationStatus)
                        ? isRound2Plus && (row.unverifiedMax || 0) > 0
                          ? `${row.overallScore}/${row.scoredMax ?? 100} (partial)`
                          : row.evaluationStatus === "partial" || row.evaluationCompleteness === "partial_extraction"
                          ? `${row.overallScore}/100 (partial)`
                          : `${row.overallScore}/100`
                        : row.evaluationStatus === "failed"
                        ? "Not Assessed"
                        : "—"}
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.confidence !== null && ["completed", "partial"].includes(row.evaluationStatus)
                        ? `${Math.round(row.confidence * 100)}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.exceptionFlags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {row.exceptionFlags.map((f) => (
                            <Badge
                              key={f}
                              tone={
                                extDisplay.isPartialExtraction &&
                                ["ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed"].includes(f)
                                  ? "warning"
                                  : "danger"
                              }
                            >
                              {f.replace(/_/g, " ")}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                      {isRound2Plus && row.hasSubmitted && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="View Sandbox Logs"
                          onClick={() => handleOpenLogsModal(row.teamId, row.teamName)}
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {row.aiReportId && (
                        <Button size="sm" variant="outline" onClick={() => setSelectedTeamId(row.teamId)}>
                          View Report
                        </Button>
                      )}
                      {row.hasSubmitted && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title={isRound2Plus ? "Retry Execution & AI Evaluation" : "Retry Extraction & AI Evaluation"}
                          onClick={() => handleRetryTeam(row.teamId)}
                          disabled={retryMut.isPending}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-500">
                    No matching evaluation records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {isRound2Plus ? (
        <Round2AIReportModal
          open={Boolean(selectedRow)}
          onClose={() => setSelectedTeamId(null)}
          hackathonId={hackathon._id}
          roundNumber={activeRoundNumber}
          row={selectedRow}
          onRetryTeam={handleRetryTeam}
          retrying={retryMut.isPending}
        />
      ) : (
        <Round1AIReportModal
          open={Boolean(selectedRow)}
          onClose={() => setSelectedTeamId(null)}
          hackathonId={hackathon._id}
          row={selectedRow}
          onRetryTeam={handleRetryTeam}
          retrying={retryMut.isPending}
          onPreviewPresentation={(f) => setPreviewFile(f)}
          onDownloadPresentation={handleDownloadPresentation}
        />
      )}

      <Dialog
        open={Boolean(logsModalTeam)}
        onClose={() => setLogsModalTeam(null)}
        title={`Execution Logs — ${logsModalTeam?.teamName || ""}`}
        description={`Redacted sandbox execution logs for Round ${activeRoundNumber}.`}
      >
        <div className="space-y-3 text-xs">
          {logsModalLoading ? (
            <Spinner label="Loading execution logs..." />
          ) : logsModalContent.length > 0 ? (
            <pre className="max-h-96 overflow-y-auto rounded-lg border border-slate-300 bg-slate-950 p-3 text-[11px] font-mono text-slate-200 whitespace-pre-wrap">
              {logsModalContent
                .map((l) => `[${l.stage || "run"}][${l.level || "info"}] ${l.message}`)
                .join("\n")}
            </pre>
          ) : (
            <p className="text-slate-500 py-4 text-center">No execution logs found for this team yet.</p>
          )}
        </div>
      </Dialog>

      <PresentationPreviewModal
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        hackathonId={hackathon._id}
        file={previewFile}
        onDownloadOriginal={handleDownloadPresentation}
      />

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
                  {exc.resolutionNotes && (
                    <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                      <strong>Resolution note:</strong> {exc.resolutionNotes}
                    </p>
                  )}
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
                        {isRound2Plus ? "Retry Execution + AI" : "Retry Extraction + AI"}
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
// 3. ORGANIZER MENTORSHIP MANAGEMENT PANEL
// =============================================
export function OrganizerMentorshipPanel({
  hackathon,
  roundId,
  roundNumber,
  toast,
}: {
  hackathon: Hackathon;
  roundId?: string;
  roundNumber?: number;
  toast: ToastFn;
}) {
  const { data: overview, refetch } = useOrganizerMentorshipOverview(hackathon._id, roundId);
  const activeRoundNumber = Number(roundNumber || overview?.round?.roundNumber || 1);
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
        roundId,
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
        roundId,
      });
      toast(`Assigned ${res.assignedCount ?? res.proposals?.length ?? 0} team(s) to Round ${activeRoundNumber} mentors.`, "success");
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
        roundId,
        reassign,
      });
      toast(`Round ${activeRoundNumber} mentor assigned to team.`, "success");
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
