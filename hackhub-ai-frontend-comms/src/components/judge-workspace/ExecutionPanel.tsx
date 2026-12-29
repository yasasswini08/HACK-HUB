// =============================================
//   HackHub AI — Code Execution Panel Component
// =============================================
// Renders inside the Judge Workspace. Provides:
//   - "Run Project" initiation with sandbox confirmation
//   - 9-stage persistent lifecycle progress tracker
//   - Live interactive terminal log viewer with copy/download/search
//   - Verified build, test, and application runtime results
//   - Headless browser screenshot gallery with preview modal
//   - Advisory AI evidence analysis with criterion suggestions
//   - Multi-attempt execution history review
// =============================================

import { useState, useEffect, useRef, useMemo } from "react";
import {
  Play,
  RotateCcw,
  Square,
  Terminal,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Layers,
  Sparkles,
  ExternalLink,
  Copy,
  Download,
  Search,
  Maximize2,
  Minimize2,
  Cpu,
  ShieldCheck,
  FileCode,
  Image as ImageIcon,
  Check,
  ArrowRight,
  Info,
  Globe,
  RefreshCw,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/hooks/useToast";
import { resolveFullPreviewUrl } from "@/api/executions";
import {
  useSubmissionExecutions,
  useExecutionStatus,
  useExecutionLogs,
  useStartExecution,
  useCancelExecution,
  useRetryExecution,
  useStartPreviewSession,
  useStopPreviewSession,
  useWorkerPoolsStatus,
} from "@/hooks/useExecutions";
import type {
  ExecutionJob,
  ExecutionStatus,
  ExecutionLogEntry,
  Submission,
  Team,
} from "@/types";

interface ExecutionPanelProps {
  submission: Submission | any;
  team: Team | any;
  hackathonId: string;
  roundNumber?: number;
  onNavigateToRubric?: () => void;
}

const LIFECYCLE_STAGES = [
  { key: "PREPARING", label: "Preparing Source", short: "Prep" },
  { key: "CLONING_SOURCE", label: "Cloning Source", short: "Clone" },
  { key: "VALIDATING_SOURCE", label: "Validating Project", short: "Validate" },
  { key: "DETECTING_RUNTIME", label: "Detecting Runtime", short: "Runtime" },
  { key: "INSTALLING_DEPENDENCIES", label: "Installing Dependencies", short: "Install" },
  { key: "BUILDING", label: "Building Project", short: "Build" },
  { key: "RUNNING_TESTS", label: "Running Tests", short: "Tests" },
  { key: "STARTING_APPLICATION", label: "Starting Application", short: "Start" },
  { key: "CAPTURING_EVIDENCE", label: "Capturing Evidence", short: "Evidence" },
];

const ACTIVE_STATUSES: ExecutionStatus[] = [
  "QUEUED",
  "PREPARING",
  "CLONING_SOURCE",
  "VALIDATING_SOURCE",
  "DETECTING_RUNTIME",
  "INSTALLING_DEPENDENCIES",
  "BUILDING",
  "RUNNING_TESTS",
  "STARTING_APPLICATION",
  "CAPTURING_EVIDENCE",
  "ANALYZING_RESULTS",
];

export function ExecutionPanel({
  submission,
  team,
  hackathonId,
  roundNumber = 2,
  onNavigateToRubric,
}: ExecutionPanelProps) {
  const { toast } = useToast();
  const terminalBottomRef = useRef<HTMLDivElement>(null);

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [logSearchQuery, setLogSearchQuery] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [previewScreenshotUrl, setPreviewScreenshotUrl] = useState<string | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string>("");
  const [livePreviewExpiresAt, setLivePreviewExpiresAt] = useState<string | null>(null);
  const [livePreviewReason, setLivePreviewReason] = useState<string>("");
  const [previewIframeKey, setPreviewIframeKey] = useState<number>(0);

  const submissionId = submission?._id;
  const roundSub = useMemo(() => {
    const entries = Array.isArray(submission?.roundSubmissions) ? submission.roundSubmissions : [];
    return entries.find((r: any) => Number(r.roundNumber) === Number(roundNumber)) || null;
  }, [submission?.roundSubmissions, roundNumber]);

  const resolvedTitle =
    roundSub?.title || submission?.title || team?.teamName || "Project Submission";
  const resolvedGithubLink =
    roundSub?.githubLink ||
    (roundNumber === 1 || !submission?.roundSubmissions?.length ? submission?.githubLink : "") ||
    "";
  const resolvedVisibility = roundSub?.repoVisibility || "";
  const resolvedBranch = roundSub?.branch || "";
  const resolvedRevision = roundSub?.commitSha || "";

  // Query execution history for this submission
  const {
    data: historyData,
    isLoading: historyLoading,
    refetch: refetchHistory,
  } = useSubmissionExecutions(submissionId);

  const executions = historyData?.executions || [];
  const latestExecution = executions[0] || null;

  // Active or selected execution ID
  const activeJobId = selectedExecutionId || latestExecution?.jobId || null;

  // Real-time status query for active job
  const { data: statusData } = useExecutionStatus(activeJobId);
  const currentExecution: ExecutionJob | null = statusData?.execution || latestExecution;

  const isExecuting = currentExecution?.status && ACTIVE_STATUSES.includes(currentExecution.status);
  const isTerminal = Boolean(currentExecution?.status && !ACTIVE_STATUSES.includes(currentExecution.status));
  const resolvedRepoUrl = resolvedGithubLink || currentExecution?.sourceUrl || "";
  const resolvedSha = currentExecution?.sourceRevision || currentExecution?.targetCommitSha || resolvedRevision || "";

  // Real-time logs query for active job
  const { data: logsData } = useExecutionLogs(activeJobId, 0, !!isExecuting);
  const { data: workerPoolsData } = useWorkerPoolsStatus();

  // Mutations
  const startExecutionMut = useStartExecution();
  const cancelExecutionMut = useCancelExecution();
  const retryExecutionMut = useRetryExecution();
  const startPreviewMut = useStartPreviewSession();
  const stopPreviewMut = useStopPreviewSession();

  useEffect(() => {
    setLivePreviewUrl("");
    setLivePreviewExpiresAt(null);
    setLivePreviewReason("");
  }, [activeJobId]);

  const handleLaunchPreview = async () => {
    if (!activeJobId) return;
    try {
      const res = await startPreviewMut.mutateAsync(activeJobId);
      if (res.active && (res.apiPreviewUrl || res.previewUrl)) {
        setLivePreviewUrl(resolveFullPreviewUrl(res.apiPreviewUrl || res.previewUrl));
        setLivePreviewExpiresAt(res.expiresAt || null);
        setLivePreviewReason("");
        setPreviewIframeKey((k) => k + 1);
      } else {
        setLivePreviewUrl("");
        setLivePreviewExpiresAt(null);
        setLivePreviewReason(res.reason || "Live preview session is not active.");
        toast(res.reason || "Live preview is no longer active.", "info");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to launch live preview.";
      setLivePreviewReason(msg);
      toast(msg, "error");
    }
  };

  const handleStopPreview = async () => {
    if (!activeJobId) return;
    try {
      await stopPreviewMut.mutateAsync(activeJobId);
      setLivePreviewUrl("");
      setLivePreviewExpiresAt(null);
      setLivePreviewReason("Live preview session stopped cleanly.");
      toast("Live preview container stopped.", "info");
      refetchHistory();
    } catch (err: any) {
      toast(err?.response?.data?.message || err?.message || "Failed to stop preview.", "error");
    }
  };

  // Auto-scroll terminal when new logs arrive
  useEffect(() => {
    if (autoScroll && terminalBottomRef.current) {
      terminalBottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [logsData?.logs, autoScroll]);

  // Sync latest execution on mount or history update
  useEffect(() => {
    if (!selectedExecutionId && executions.length > 0) {
      setSelectedExecutionId(executions[0].jobId);
    }
  }, [executions, selectedExecutionId]);

  const handleStartRun = async () => {
    if (!submissionId) {
      toast("No submission ID available.", "error");
      return;
    }
    setConfirmModalOpen(false);

    try {
      const res = await startExecutionMut.mutateAsync({
        submissionId,
        payload: { roundNumber },
      });
      setSelectedExecutionId(res.jobId);
      toast(`Execution job ${res.jobId} started in isolated sandbox!`, "success");
      refetchHistory();
    } catch (err: any) {
      toast(err?.response?.data?.message || err.message || "Failed to start execution.", "error");
    }
  };

  const handleCancelRun = async () => {
    if (!activeJobId) return;
    try {
      await cancelExecutionMut.mutateAsync(activeJobId);
      toast("Execution job cancellation requested.", "info");
      refetchHistory();
    } catch (err: any) {
      toast(err?.response?.data?.message || err.message || "Failed to cancel execution.", "error");
    }
  };

  const handleRetryRun = async () => {
    if (!activeJobId) return;
    try {
      const res = await retryExecutionMut.mutateAsync(activeJobId);
      setSelectedExecutionId(res.jobId);
      toast(`Retry attempt #${res.execution.attemptNumber} queued!`, "success");
      refetchHistory();
    } catch (err: any) {
      toast(err?.response?.data?.message || err.message || "Failed to retry execution.", "error");
    }
  };

  const allLogs: ExecutionLogEntry[] = currentExecution?.logs || logsData?.logs || [];
  const filteredLogs = useMemo(() => {
    if (!logSearchQuery.trim()) return allLogs;
    const q = logSearchQuery.toLowerCase();
    return allLogs.filter(
      (l) => l.message.toLowerCase().includes(q) || l.stage.toLowerCase().includes(q)
    );
  }, [allLogs, logSearchQuery]);

  const handleCopyLogs = () => {
    const raw = allLogs.map((l) => `[${l.timestamp}] [${l.stage}] [${l.level.toUpperCase()}]: ${l.message}`).join("\n");
    navigator.clipboard.writeText(raw);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 2000);
    toast("Logs copied to clipboard.", "success");
  };

  const handleDownloadLogs = () => {
    const raw = allLogs.map((l) => `[${l.timestamp}] [${l.stage}] [${l.level.toUpperCase()}]: ${l.message}`).join("\n");
    const blob = new Blob([raw], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hackhub-execution-${activeJobId || "logs"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getStageStatus = (stageKey: string) => {
    if (!currentExecution) return "pending";
    const currentStatus = currentExecution.status;

    if (currentStatus === "COMPLETED") return "completed";
    if (["FAILED", "CANCELLED", "TIMED_OUT", "UNSUPPORTED"].includes(currentStatus)) {
      if (currentExecution.progressStage === stageKey) return "failed";
      const currentIndex = LIFECYCLE_STAGES.findIndex((s) => s.key === currentExecution.progressStage);
      const thisIndex = LIFECYCLE_STAGES.findIndex((s) => s.key === stageKey);
      if (currentIndex >= 0) {
        return thisIndex < currentIndex ? "completed" : "pending";
      }
      return thisIndex === 0 ? "failed" : "pending";
    }

    const currentIndex = LIFECYCLE_STAGES.findIndex((s) => s.key === currentExecution.progressStage);
    const thisIndex = LIFECYCLE_STAGES.findIndex((s) => s.key === stageKey);

    if (thisIndex < currentIndex) return "completed";
    if (thisIndex === currentIndex) return isExecuting ? "running" : "completed";
    return "pending";
  };

  return (
    <div className="space-y-6">
      {/* ── Top Summary & Action Card ── */}
      <div className="bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] p-5 shadow-[0_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="flex h-6 px-2.5 items-center justify-center rounded-md bg-[var(--hackhub-ink)] text-white font-mono text-xs font-bold">
                Round {roundNumber} Execution
              </span>
              <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {resolvedTitle}
              </h2>
              {currentExecution && (
                <Badge
                  tone={
                    currentExecution.status === "COMPLETED"
                      ? "success"
                      : currentExecution.status === "FAILED" || currentExecution.status === "TIMED_OUT"
                      ? "danger"
                      : currentExecution.status === "UNSUPPORTED" || currentExecution.status === "PARTIAL_SUCCESS" || isExecuting
                      ? "warning"
                      : "muted"
                  }
                  className="font-mono text-xs uppercase font-bold"
                >
                  {currentExecution.status.replace(/_/g, " ")}
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-[var(--hackhub-ink)]/70 flex-wrap">
              <span>Team #{team?.teamNumber || "N/A"}: <strong>{team?.teamName}</strong></span>
              <span>•</span>
              {resolvedRepoUrl ? (
                <a
                  href={resolvedRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline font-semibold"
                >
                  <FileCode className="h-3.5 w-3.5" />
                  Source: {resolvedRepoUrl.replace(/^https?:\/\/(www\.)?github\.com\//i, "")}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="text-amber-700">No repository URL linked for Round {roundNumber}</span>
              )}
              {resolvedVisibility && (
                <span className="inline-flex items-center gap-1 font-mono bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200 capitalize">
                  {resolvedVisibility === "private" && <Lock className="h-2.5 w-2.5 text-amber-700" />}
                  {resolvedVisibility}
                </span>
              )}
              {(resolvedBranch || currentExecution?.sourceBranch) && (
                <span className="font-mono bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200">
                  {resolvedBranch || currentExecution?.sourceBranch}
                </span>
              )}
              {resolvedSha && (
                <>
                  <span>•</span>
                  <span className="font-mono bg-slate-100 px-2 py-0.5 rounded text-[11px] border border-slate-200">
                    SHA: {resolvedSha.slice(0, 7)}
                  </span>
                </>
              )}
            </div>

            {workerPoolsData?.pools && (
              <div className="flex items-center gap-2 pt-1 flex-wrap text-[11px] text-slate-600">
                <span className="font-semibold text-slate-700">Worker Pools:</span>
                {(["standard", "scientific", "gpu"] as const).map((poolName) => {
                  const p = workerPoolsData.pools?.[poolName];
                  if (!p) return null;
                  const online = p.healthyWorkers > 0;
                  return (
                    <span
                      key={poolName}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[10px] ${
                        online
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                          : "bg-slate-50 border-slate-200 text-slate-500"
                      }`}
                    >
                      <span>{poolName}</span>
                      <span>
                        ({p.healthyWorkers} up{online ? `, ${p.availableSlots} free` : ""})
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {isExecuting ? (
              <Button
                variant="destructive"
                size="sm"
                className="font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                onClick={handleCancelRun}
                disabled={cancelExecutionMut.isPending}
              >
                <Square className="h-3.5 w-3.5 mr-1 fill-current" />
                Cancel Run
              </Button>
            ) : (
              <Button
                size="sm"
                className="font-bold bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange-dark)] text-white border-2 border-[var(--hackhub-ink)] shadow-[0_3px_0_var(--hackhub-ink)] active:translate-y-0.5"
                onClick={() => setConfirmModalOpen(true)}
                disabled={startExecutionMut.isPending}
              >
                <Play className="h-4 w-4 mr-1.5 fill-current" />
                Run Project
              </Button>
            )}

            {currentExecution && !isExecuting && (
              <Button
                variant="outline"
                size="sm"
                className="font-bold border-2 border-[var(--hackhub-ink)] hover:bg-slate-50"
                onClick={handleRetryRun}
                disabled={retryExecutionMut.isPending}
                title="Rerun project in a fresh disposable sandbox"
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1" />
                Rerun
              </Button>
            )}
          </div>
        </div>

        {/* Multi-Attempt History Selector */}
        {executions.length > 1 && (
          <div className="mt-4 pt-3 border-t border-[var(--hackhub-ink)]/10 flex items-center gap-2 overflow-x-auto text-xs">
            <span className="font-bold text-[var(--hackhub-ink)]/70">Previous Attempts:</span>
            {executions.map((ex) => (
              <button
                key={ex.jobId}
                onClick={() => setSelectedExecutionId(ex.jobId)}
                className={`px-2.5 py-1 rounded-md font-mono text-xs font-bold transition-all border ${
                  activeJobId === ex.jobId
                    ? "bg-[var(--hackhub-ink)] text-white border-[var(--hackhub-ink)] shadow-2xs"
                    : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
                }`}
              >
                Attempt #{ex.attemptNumber} ({ex.status})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Progress Stepper (9 Real Lifecycle Stages) ── */}
      <div className="bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] p-5 shadow-[0_4px_0_var(--hackhub-ink)]">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--hackhub-orange)]" />
            Sandbox Execution Lifecycle
          </h3>
          <span className="font-mono text-xs font-bold text-[var(--hackhub-ink)]/70">
            {currentExecution?.progressPercent || 0}% Complete
          </span>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-slate-100 border-2 border-[var(--hackhub-ink)] rounded-full h-3 mb-4 overflow-hidden">
          <div
            className="h-full bg-[var(--hackhub-orange)] transition-all duration-500 ease-out"
            style={{ width: `${currentExecution?.progressPercent || 0}%` }}
          />
        </div>

        {/* Stage Pills */}
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-1.5 text-center">
          {LIFECYCLE_STAGES.map((stage) => {
            const st = getStageStatus(stage.key);
            return (
              <div
                key={stage.key}
                className={`p-2 rounded-lg border-2 text-[11px] font-bold transition-all flex flex-col items-center justify-center gap-1 ${
                  st === "completed"
                    ? "bg-emerald-50 text-emerald-800 border-emerald-500"
                    : st === "running"
                    ? "bg-amber-50 text-amber-800 border-amber-500 animate-pulse"
                    : st === "failed"
                    ? "bg-rose-50 text-rose-800 border-rose-500"
                    : "bg-slate-50 text-slate-400 border-slate-200"
                }`}
              >
                {st === "completed" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                {st === "running" && <Spinner className="h-3.5 w-3.5" />}
                {st === "failed" && <XCircle className="h-3.5 w-3.5 text-rose-600" />}
                {st === "pending" && <Clock className="h-3.5 w-3.5 text-slate-300" />}
                <span className="truncate w-full">{stage.short}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Diagnostic Failure / Unsupported Environment Banner ── */}
      {currentExecution &&
        ["UNSUPPORTED", "FAILED", "TIMED_OUT", "CANCELLED", "PARTIAL_SUCCESS"].includes(currentExecution.status) && (
          <div
            className={`border-3 rounded-[20px] p-4 shadow-[0_3px_0_var(--hackhub-ink)] text-xs space-y-1.5 ${
              currentExecution.status === "PARTIAL_SUCCESS"
                ? "bg-amber-50 border-[var(--hackhub-ink)] text-amber-950"
                : "bg-rose-50 border-[var(--hackhub-ink)] text-rose-950"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  {currentExecution.errorCode === "RESOURCE_LIMIT_EXCEEDED"
                    ? "Resource Limit Exceeded (Workspace / Memory Cap)"
                    : currentExecution.errorCode === "GPU_UNAVAILABLE"
                    ? "GPU Runtime Required / Unavailable"
                    : currentExecution.errorCode === "MISSING_WORKER_CAPABILITY"
                    ? "Missing Required Execution Pool Capability"
                    : currentExecution.errorCode === "UNSUPPORTED_STACK" || currentExecution.errorCode === "UNSUPPORTED_FRAMEWORK"
                    ? "Unsupported Repository Stack"
                    : currentExecution.errorCode === "ENVIRONMENT_UNAVAILABLE" || currentExecution.status === "UNSUPPORTED"
                    ? "Isolated Sandbox Runtime Unavailable / Unsupported Stack"
                    : currentExecution.status === "PARTIAL_SUCCESS"
                    ? "Execution Completed with Partial Warnings"
                    : `Execution ${currentExecution.status.replace(/_/g, " ")}`}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {(currentExecution.retryable || currentExecution.structuredError?.retryable) && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-current/25">
                    RETRYABLE
                  </span>
                )}
                {currentExecution.errorCode && (
                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-current/25">
                    {currentExecution.errorCode}
                  </span>
                )}
              </div>
            </div>
            {currentExecution.failureReason && (
              <p className="leading-relaxed font-medium">{currentExecution.failureReason}</p>
            )}
            {currentExecution.structuredError && (
              <div className="rounded-lg border border-current/20 bg-white/75 p-2.5 space-y-1 text-[11px]">
                {currentExecution.structuredError.likelyCause && (
                  <p>
                    <strong>Likely Cause:</strong> {currentExecution.structuredError.likelyCause}
                  </p>
                )}
                {currentExecution.structuredError.recommendedNextAction && (
                  <p>
                    <strong>Next Action:</strong> {currentExecution.structuredError.recommendedNextAction}
                  </p>
                )}
              </div>
            )}
            {Array.isArray(currentExecution.evidence?.limitations) && currentExecution.evidence.limitations.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] opacity-90 space-y-0.5">
                {currentExecution.evidence.limitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            )}
          </div>
        )}

      {/* ── Verified Execution Evidence Grid ── */}
      {currentExecution && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Runtime Card */}
          <div className="bg-white border-2 border-[var(--hackhub-ink)] rounded-xl p-4 shadow-[0_3px_0_var(--hackhub-ink)]">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Runtime & Ecosystem</span>
            <div className="mt-2 space-y-1">
              <div className="font-bold text-sm text-[var(--hackhub-ink)]">
                {currentExecution.detectedRuntime?.runtimeAdapter ||
                  (isTerminal ? "Runtime not detected" : "Auto-detecting...")}
              </div>
              <div className="text-xs text-[var(--hackhub-ink)]/70">
                {currentExecution.detectedRuntime?.language || (isTerminal ? "—" : "Language")} •{" "}
                {currentExecution.detectedRuntime?.framework || (isTerminal ? "Stopped" : "Framework")}
              </div>
              {(currentExecution.detectedRuntime?.buildSystem || currentExecution.detectedRuntime?.runtimeVersion) && (
                <div className="text-[11px] text-slate-600 truncate">
                  {[
                    currentExecution.detectedRuntime.buildSystem,
                    currentExecution.detectedRuntime.runtimeVersion,
                  ]
                    .filter(Boolean)
                    .join(" • ")}
                </div>
              )}
              {currentExecution.detectedRuntime?.entryPoint && (
                <div className="text-[11px] font-mono text-slate-600 truncate">
                  Entry: {currentExecution.detectedRuntime.entryPoint}
                </div>
              )}
              {(currentExecution.selectedWorkerPool || currentExecution.routingDecision?.selectedPool || currentExecution.projectProfile?.projectType) && (
                <div className="text-[11px] text-slate-700 pt-0.5">
                  Pool: <strong>{currentExecution.selectedWorkerPool || currentExecution.routingDecision?.selectedPool || currentExecution.projectProfile?.recommendedWorkerPool || "standard"}</strong>
                  {currentExecution.projectProfile?.projectType ? ` · ${currentExecution.projectProfile.projectType}` : ""}
                </div>
              )}
              {Array.isArray(currentExecution.projectProfile?.systemLibraries) && currentExecution.projectProfile.systemLibraries.length > 0 && (
                <div className="text-[10px] font-mono text-slate-600 truncate">
                  Libs: {currentExecution.projectProfile.systemLibraries.join(", ")}
                </div>
              )}
              {currentExecution.routingDecision?.reason && (
                <div className="text-[10px] text-slate-500 line-clamp-2">
                  {currentExecution.routingDecision.reason}
                </div>
              )}
            </div>
          </div>

          {/* Build Result Card */}
          <div className="bg-white border-2 border-[var(--hackhub-ink)] rounded-xl p-4 shadow-[0_3px_0_var(--hackhub-ink)]">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Install &amp; Build Outcome</span>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded ${
                  currentExecution.buildResult?.status === "passed"
                    ? "bg-emerald-100 text-emerald-800"
                    : currentExecution.buildResult?.status === "failed" ||
                        currentExecution.buildResult?.status === "skipped_install_failed" ||
                        currentExecution.installResult?.status === "failed"
                    ? "bg-rose-100 text-rose-800"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {currentExecution.installResult?.status === "failed" && currentExecution.buildResult?.status !== "passed"
                  ? "INSTALL_FAILED"
                  : (
                      currentExecution.buildResult?.status ||
                      (isTerminal ? "NOT_RUN" : "PENDING")
                    ).toUpperCase()}
              </span>
              {currentExecution.buildResult?.durationMs ? (
                <span className="text-xs font-mono text-slate-500">
                  {(currentExecution.buildResult.durationMs / 1000).toFixed(1)}s
                </span>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-[var(--hackhub-ink)]/70 line-clamp-2">
              {currentExecution.installResult?.status === "failed"
                ? currentExecution.installResult?.errors?.[0] ||
                  currentExecution.buildResult?.outputSummary ||
                  "Dependency installation failed."
                : currentExecution.buildResult?.outputSummary ||
                  currentExecution.installResult?.environmentLimitation ||
                  (isTerminal ? "Build stage was not executed." : "Build step in progress...")}
            </p>
          </div>

          {/* Test Result Card */}
          <div className="bg-white border-2 border-[var(--hackhub-ink)] rounded-xl p-4 shadow-[0_3px_0_var(--hackhub-ink)]">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Test Suite Results</span>
            <div className="mt-2 flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded ${
                  currentExecution.testResult?.status === "passed"
                    ? "bg-emerald-100 text-emerald-800"
                    : currentExecution.testResult?.status === "failed"
                    ? "bg-rose-100 text-rose-800"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {currentExecution.testResult?.status === "no_tests_found"
                  ? "NO TESTS FOUND"
                  : (currentExecution.testResult?.status || (isTerminal ? "NOT_RUN" : "PENDING")).toUpperCase()}
              </span>
              {currentExecution.testResult?.totalTests ? (
                <span className="text-xs font-mono font-bold text-slate-700">
                  {currentExecution.testResult.passedTests}/{currentExecution.testResult.totalTests} pass
                </span>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-[var(--hackhub-ink)]/70">
              {currentExecution.testResult?.status === "no_tests_found"
                ? "No automated tests declared in project."
                : currentExecution.testResult?.command
                ? `Command: ${currentExecution.testResult.command}`
                : isTerminal
                ? "Automated tests were not reached."
                : "Awaiting test discovery."}
            </p>
          </div>

          {/* Runtime App Card */}
          <div className="bg-white border-2 border-[var(--hackhub-ink)] rounded-xl p-4 shadow-[0_3px_0_var(--hackhub-ink)]">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Application Boot & Reachability</span>
            <div className="mt-2 flex items-center justify-between">
              <span
                className={`inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded ${
                  currentExecution.runtimeResult?.healthCheckStatus === "passed"
                    ? "bg-emerald-100 text-emerald-800"
                    : currentExecution.runtimeResult?.status === "failed"
                    ? "bg-rose-100 text-rose-800"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {(currentExecution.runtimeResult?.status || (isTerminal ? "NOT_STARTED" : "PENDING")).toUpperCase()}
              </span>
              {currentExecution.runtimeResult?.port && (
                <span className="text-xs font-mono font-bold text-slate-600">
                  Port :{currentExecution.runtimeResult.port}
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-[var(--hackhub-ink)]/70">
              {currentExecution.runtimeResult?.healthCheckStatus === "passed"
                ? "Application booted and passed isolated HTTP health checks."
                : currentExecution.runtimeResult?.errors?.[0] ||
                  (isTerminal ? "Application did not reach healthy startup." : "Awaiting application startup.")}
            </p>
          </div>
        </div>
      )}

      {/* ── Secure Live Application Preview (Isolated Container HTTP Proxy) ── */}
      {currentExecution && currentExecution.runtimeResult?.healthCheckStatus === "passed" && (
        <div className="bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] p-5 shadow-[0_4px_0_var(--hackhub-ink)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
                <Globe className="h-4 w-4 text-emerald-600" />
                Isolated Live Application Preview
              </h3>
              <p className="text-xs text-slate-600">
                Proxied securely inside the sandboxed container session with short-lived judge-only access.
                {livePreviewExpiresAt
                  ? ` Active until ${new Date(livePreviewExpiresAt).toLocaleTimeString()}.`
                  : ""}
                {currentExecution.runtimeResult?.previewRouting?.websocketLimitation
                  ? ` (${currentExecution.runtimeResult.previewRouting.websocketLimitation})`
                  : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!livePreviewUrl ? (
                <Button
                  size="sm"
                  onClick={handleLaunchPreview}
                  disabled={startPreviewMut.isPending}
                  className="font-bold bg-emerald-600 hover:bg-emerald-700 text-white border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                >
                  <Globe className="h-3.5 w-3.5 mr-1.5" />
                  {startPreviewMut.isPending ? "Connecting..." : "Launch Live Preview"}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPreviewIframeKey((k) => k + 1)}
                    className="font-bold border-2 border-[var(--hackhub-ink)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 mr-1" />
                    Refresh
                  </Button>
                  <a
                    href={livePreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-bold border-2 border-[var(--hackhub-ink)] bg-slate-50 hover:bg-slate-100 text-[var(--hackhub-ink)]"
                  >
                    Open Tab <ExternalLink className="h-3 w-3" />
                  </a>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleStopPreview}
                    disabled={stopPreviewMut.isPending}
                    className="font-bold border-2 border-[var(--hackhub-ink)]"
                  >
                    <Square className="h-3.5 w-3.5 mr-1 fill-current" />
                    Stop Preview
                  </Button>
                </>
              )}
            </div>
          </div>

          {livePreviewReason && !livePreviewUrl && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
              {livePreviewReason}
            </div>
          )}

          {livePreviewUrl && (
            <div className="rounded-xl border-2 border-[var(--hackhub-ink)] overflow-hidden bg-slate-50">
              <iframe
                key={previewIframeKey}
                title={`Live Sandbox Preview — ${resolvedTitle}`}
                src={livePreviewUrl}
                sandbox="allow-scripts allow-forms allow-modals"
                className="w-full h-[460px] bg-white"
              />
            </div>
          )}
        </div>
      )}

      {/* ── Screenshot Evidence Gallery ── */}
      {currentExecution?.evidence?.screenshots && currentExecution.evidence.screenshots.length > 0 && (
        <div className="bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] p-5 shadow-[0_4px_0_var(--hackhub-ink)]">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2 mb-3">
            <ImageIcon className="h-4 w-4 text-[var(--hackhub-orange)]" />
            Verified Sandbox Screenshots ({currentExecution.evidence.screenshots.length})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {currentExecution.evidence.screenshots.map((snap) => (
              <div
                key={snap.id}
                className="group relative border-2 border-[var(--hackhub-ink)] rounded-xl overflow-hidden shadow-[0_2px_0_var(--hackhub-ink)] bg-slate-50 cursor-pointer"
                onClick={() => setPreviewScreenshotUrl(snap.dataBase64 || snap.url)}
              >
                <img
                  src={snap.dataBase64 || snap.url}
                  alt={snap.name}
                  className="w-full h-44 object-cover object-top transition-transform group-hover:scale-105"
                />
                <div className="p-2.5 bg-white border-t border-[var(--hackhub-ink)]/20 text-xs flex items-center justify-between">
                  <span className="font-bold text-[var(--hackhub-ink)] truncate">{snap.name}</span>
                  <Maximize2 className="h-3.5 w-3.5 text-slate-500 group-hover:text-[var(--hackhub-ink)]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Live Terminal Log Viewer ── */}
      <div className="bg-slate-950 border-3 border-[var(--hackhub-ink)] rounded-[20px] overflow-hidden shadow-[0_4px_0_var(--hackhub-ink)]">
        {/* Terminal Header Bar */}
        <div className="bg-slate-900 border-b border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-300 font-mono font-bold">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <span>Sandbox Console Logs</span>
            {isExecuting && (
              <span className="flex items-center gap-1 text-[11px] text-emerald-400 animate-pulse">
                • Streaming
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Search filter */}
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={logSearchQuery}
                onChange={(e) => setLogSearchQuery(e.target.value)}
                placeholder="Filter logs..."
                className="pl-8 pr-2 py-1 bg-slate-800 text-slate-200 border border-slate-700 rounded text-xs focus:outline-none focus:border-emerald-500 w-36 sm:w-48"
              />
            </div>

            <button
              onClick={() => setAutoScroll(!autoScroll)}
              className={`px-2 py-1 rounded text-[11px] font-mono border transition-all ${
                autoScroll ? "bg-emerald-950 text-emerald-300 border-emerald-600" : "bg-slate-800 text-slate-400 border-slate-700"
              }`}
              title="Toggle automatic scrolling to bottom"
            >
              Auto-scroll
            </button>

            <button
              onClick={handleCopyLogs}
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded border border-slate-700 transition-all"
              title="Copy all logs"
            >
              {copiedLogs ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>

            <button
              onClick={handleDownloadLogs}
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded border border-slate-700 transition-all"
              title="Download logs file (.txt)"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Terminal Body */}
        <div className="p-4 font-mono text-xs text-slate-300 max-h-[380px] overflow-y-auto space-y-1">
          {filteredLogs.length === 0 ? (
            <div className="text-slate-500 py-8 text-center">
              {currentExecution ? "No log output matching filter." : "Click 'Run Project' to initiate execution and view logs."}
            </div>
          ) : (
            filteredLogs.map((log, idx) => (
              <div key={idx} className="flex items-start gap-2 leading-relaxed hover:bg-slate-900/60 px-1 rounded">
                <span className="text-slate-600 shrink-0 select-none">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span className="px-1.5 py-0.2 rounded text-[10px] uppercase font-bold shrink-0 bg-slate-800 text-slate-400">
                  {log.stage}
                </span>
                <span
                  className={`break-all ${
                    log.level === "error"
                      ? "text-rose-400 font-semibold"
                      : log.level === "warn"
                      ? "text-amber-300"
                      : "text-emerald-400"
                  }`}
                >
                  {log.message}
                </span>
              </div>
            ))
          )}
          <div ref={terminalBottomRef} />
        </div>
      </div>

      {/* ── Advisory AI Evaluation Suggestions Card ── */}
      {currentExecution?.aiAnalysis && (
        <div className="bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] p-5 shadow-[0_4px_0_var(--hackhub-ink)] space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-[var(--hackhub-ink)]/10 pb-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-purple-600" />
                <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Advisory AI Evidence Analysis
                </h3>
                <span className="bg-purple-100 text-purple-800 border border-purple-200 text-xs px-2 py-0.5 rounded-full font-bold">
                  Advisory Only
                </span>
              </div>
              <p className="text-xs text-[var(--hackhub-ink)]/70">
                Verified sandbox execution findings interpreted for judging rubrics. The judge makes the final evaluation decision.
              </p>
            </div>

            {onNavigateToRubric && (
              <Button
                variant="outline"
                size="sm"
                className="font-bold border-2 border-[var(--hackhub-ink)] hover:bg-purple-50 shrink-0"
                onClick={onNavigateToRubric}
              >
                Go to Scoring Rubric
                <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            )}
          </div>

          {/* AI Overview & Summary */}
          {currentExecution.aiAnalysis.summary && (
            <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-3 text-xs text-purple-900 leading-relaxed">
              <strong>Summary: </strong> {currentExecution.aiAnalysis.summary}
            </div>
          )}

          {/* Criterion Suggestions Cards */}
          {currentExecution.aiAnalysis.criterionSuggestions && currentExecution.aiAnalysis.criterionSuggestions.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {currentExecution.aiAnalysis.criterionSuggestions.map((crit, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-slate-50 space-y-2 shadow-2xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-[var(--hackhub-ink)]">{crit.criterionName}</span>
                    <span className="font-mono font-bold text-sm text-purple-700 bg-purple-100 px-2 py-0.5 rounded border border-purple-300">
                      {crit.suggestedScore} / {crit.maxScore}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--hackhub-ink)]/80 leading-normal">
                    {crit.reasoning}
                  </p>
                  {crit.evidenceReferences && crit.evidenceReferences.length > 0 && (
                    <div className="flex flex-wrap gap-1 text-[10px] text-slate-500 font-mono">
                      {crit.evidenceReferences.map((ref, rIdx) => (
                        <span key={rIdx} className="bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                          {ref}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Confirmation Modal ── */}
      <Dialog
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="Execute Project in Isolated Sandbox?"
      >
        <div className="space-y-4 text-sm text-[var(--hackhub-ink)]">
          <p>
            You are about to launch an isolated code execution job for <strong>{team?.teamName}</strong> ({resolvedTitle}).
          </p>
          <div className="p-3.5 bg-blue-50 border-2 border-blue-200 rounded-xl space-y-1 text-xs text-blue-900">
            <div className="font-bold flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              Isolated Remote Sandbox Guarantees
            </div>
            <ul className="list-disc pl-4 space-y-1 text-blue-800">
              <li>Untrusted code runs in a disposable container/sandbox environment.</li>
              <li>Network egress controls block access to internal systems and host secrets.</li>
              <li>Actual tests, build steps, and health probes will capture real evidence.</li>
              <li>AI evaluation suggestions remain strictly advisory.</li>
            </ul>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="font-bold bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange-dark)] text-white border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
              onClick={handleStartRun}
            >
              Confirm & Run Project
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ── Screenshot Full-size Preview Modal ── */}
      <Dialog
        open={!!previewScreenshotUrl}
        onClose={() => setPreviewScreenshotUrl(null)}
        title="Sandbox Application Screenshot Preview"
      >
        <div className="space-y-3">
          {previewScreenshotUrl && (
            <img
              src={previewScreenshotUrl}
              alt="Application Full Preview"
              className="w-full max-h-[70vh] object-contain rounded-lg border border-slate-300"
            />
          )}
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setPreviewScreenshotUrl(null)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
