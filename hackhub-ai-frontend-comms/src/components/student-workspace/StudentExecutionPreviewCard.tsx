import { useEffect, useRef, useState } from "react";
import {
  Play,
  RotateCcw,
  Square,
  Globe,
  RefreshCw,
  ExternalLink,
  Terminal,
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/hooks/useToast";
import { resolveFullPreviewUrl } from "@/api/executions";
import {
  useStudentSubmissionExecutions,
  useStudentExecutionStatus,
  useStudentExecutionLogs,
  useStartStudentExecution,
  useCancelStudentExecution,
  useRetryStudentExecution,
  useStartStudentPreviewSession,
  useStopStudentPreviewSession,
} from "@/hooks/useExecutions";
import type { ExecutionJob, ExecutionStatus } from "@/types";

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

interface StudentExecutionPreviewCardProps {
  submissionId?: string;
  roundNumber: number;
  hasSavedRepo: boolean;
  repoUrl?: string;
}

export function StudentExecutionPreviewCard({
  submissionId,
  roundNumber,
  hasSavedRepo,
  repoUrl,
}: StudentExecutionPreviewCardProps) {
  const { toast } = useToast();
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string>("");
  const [previewExpiresAt, setPreviewExpiresAt] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<
    "idle" | "starting" | "ready" | "failed" | "stopped"
  >("idle");
  const [previewMessage, setPreviewMessage] = useState<string>("");
  const [iframeLoading, setIframeLoading] = useState<boolean>(false);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [showLogs, setShowLogs] = useState<boolean>(false);
  const autoLaunchedJobRef = useRef<string | null>(null);

  const { data: historyData, refetch: refetchHistory } =
    useStudentSubmissionExecutions(submissionId);
  const executions = historyData?.executions || [];
  const latestJob = executions[0] || null;
  const activeJobId = selectedJobId || latestJob?.jobId || null;

  const { data: statusData } = useStudentExecutionStatus(activeJobId);
  const currentJob: ExecutionJob | null = statusData?.execution || latestJob;
  const isExecuting = Boolean(
    currentJob?.status && ACTIVE_STATUSES.includes(currentJob.status)
  );
  const { data: logsData } = useStudentExecutionLogs(
    activeJobId,
    0,
    isExecuting || showLogs
  );

  const startMut = useStartStudentExecution();
  const cancelMut = useCancelStudentExecution();
  const retryMut = useRetryStudentExecution();
  const startPreviewMut = useStartStudentPreviewSession();
  const stopPreviewMut = useStopStudentPreviewSession();

  useEffect(() => {
    if (!selectedJobId && latestJob?.jobId) {
      setSelectedJobId(latestJob.jobId);
    }
  }, [latestJob?.jobId, selectedJobId]);

  useEffect(() => {
    setLivePreviewUrl("");
    setPreviewExpiresAt(null);
    setPreviewState("idle");
    setPreviewMessage("");
  }, [activeJobId]);

  const handleLaunchPreview = async (jobIdToLaunch?: string) => {
    const targetId = jobIdToLaunch || activeJobId;
    if (!targetId) return;
    setPreviewState("starting");
    setPreviewMessage("");
    try {
      const res = await startPreviewMut.mutateAsync(targetId);
      if (res.active && (res.apiPreviewUrl || res.previewUrl)) {
        const fullUrl = resolveFullPreviewUrl(res.apiPreviewUrl || res.previewUrl);
        setLivePreviewUrl(fullUrl);
        setPreviewExpiresAt(res.expiresAt || null);
        setPreviewState("ready");
        setIframeLoading(true);
        setIframeKey((k) => k + 1);
      } else {
        setLivePreviewUrl("");
        setPreviewExpiresAt(null);
        setPreviewState("stopped");
        setPreviewMessage(
          res.reason ||
            "Live preview container expired or is no longer running. Click Run & Preview Project to start a fresh sandbox."
        );
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Failed to open isolated live preview.";
      setPreviewState("failed");
      setPreviewMessage(msg);
    }
  };

  // Automatically open isolated live preview once sandbox reaches healthy runtime
  useEffect(() => {
    if (
      currentJob?.jobId &&
      currentJob.runtimeResult?.healthCheckStatus === "passed" &&
      currentJob.runtimeResult?.previewAvailable &&
      previewState === "idle" &&
      autoLaunchedJobRef.current !== currentJob.jobId
    ) {
      autoLaunchedJobRef.current = currentJob.jobId;
      void handleLaunchPreview(currentJob.jobId);
    }
  }, [
    currentJob?.jobId,
    currentJob?.runtimeResult?.healthCheckStatus,
    currentJob?.runtimeResult?.previewAvailable,
    previewState,
  ]);

  const handleRunSandbox = async () => {
    if (!submissionId || !hasSavedRepo) {
      toast(
        "Save your Round 2 draft with a GitHub repository URL before running sandbox preview.",
        "info"
      );
      return;
    }
    autoLaunchedJobRef.current = null;
    try {
      const res = await startMut.mutateAsync({
        submissionId,
        payload: { roundNumber },
      });
      setSelectedJobId(res.jobId);
      setPreviewState("starting");
      setPreviewMessage("");
      toast("Started isolated Docker sandbox build & live preview run.", "success");
      refetchHistory();
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Could not start sandbox execution.";
      setPreviewState("failed");
      setPreviewMessage(msg);
      toast(msg, "error");
    }
  };

  const handleRetrySandbox = async () => {
    if (!activeJobId) return;
    autoLaunchedJobRef.current = null;
    try {
      const res = await retryMut.mutateAsync(activeJobId);
      setSelectedJobId(res.jobId);
      setPreviewState("starting");
      setPreviewMessage("");
      toast("Queued fresh Docker sandbox run.", "success");
      refetchHistory();
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Could not retry sandbox execution.";
      toast(msg, "error");
    }
  };

  const handleStopRunOrPreview = async () => {
    if (!activeJobId) return;
    try {
      if (isExecuting) {
        await cancelMut.mutateAsync(activeJobId);
        toast("Sandbox execution cancelled.", "info");
      } else {
        await stopPreviewMut.mutateAsync(activeJobId);
        setLivePreviewUrl("");
        setPreviewExpiresAt(null);
        setPreviewState("stopped");
        setPreviewMessage("Live preview container stopped and cleaned up.");
        toast("Live preview container stopped.", "info");
      }
      refetchHistory();
    } catch (err: any) {
      toast(
        err?.response?.data?.message || err?.message || "Failed to stop preview.",
        "error"
      );
    }
  };

  const logs = currentJob?.logs || logsData?.logs || [];

  return (
    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 space-y-3 shadow-[2px_2px_0_var(--hackhub-ink)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-bold text-[var(--hackhub-ink)] flex items-center gap-1.5">
            <Globe className="h-4 w-4 text-[var(--hackhub-orange)]" />
            Live Docker Sandbox &amp; Application Preview
          </h4>
          <p className="text-[11px] text-slate-600">
            Build, boot, and interact with your Round {roundNumber} application directly inside an isolated container.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isExecuting ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={handleStopRunOrPreview}
              disabled={cancelMut.isPending}
              className="rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)]"
            >
              <Square className="h-3 w-3 mr-1 fill-current" />
              Cancel
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                onClick={currentJob ? handleRetrySandbox : handleRunSandbox}
                disabled={
                  !submissionId ||
                  !hasSavedRepo ||
                  startMut.isPending ||
                  retryMut.isPending
                }
                className="bg-[var(--hackhub-ink)] hover:bg-slate-800 text-white rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] flex items-center gap-1.5"
              >
                {startMut.isPending || retryMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : currentJob ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                {currentJob ? "Rebuild & Preview" : "Run & Preview Project"}
              </Button>
            </>
          )}
        </div>
      </div>

      {!submissionId || !hasSavedRepo ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          {repoUrl
            ? "Save Draft to persist your repository details before running a live sandbox preview."
            : "Enter a GitHub repository URL and Save Draft to launch a live Docker preview."}
        </div>
      ) : null}

      {currentJob && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-800">
              <span>{currentJob.detectedRuntime?.framework || currentJob.detectedRuntime?.language || "Isolated Sandbox"}</span>
              <span className="text-[11px] font-mono text-slate-500">
                ({currentJob.progressPercent || 0}%)
              </span>
            </div>
            <Badge
              tone={
                currentJob.status === "COMPLETED"
                  ? "success"
                  : isExecuting || currentJob.status === "PARTIAL_SUCCESS"
                    ? "warning"
                    : "danger"
              }
              className="text-[10px] uppercase"
            >
              {currentJob.status}
              {currentJob.errorCode ? ` · ${currentJob.errorCode}` : ""}
            </Badge>
          </div>

          {isExecuting && (
            <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
              <div
                className="h-full bg-[var(--hackhub-orange)] transition-all duration-300"
                style={{ width: `${currentJob.progressPercent || 0}%` }}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
            {(currentJob.selectedWorkerPool || currentJob.routingDecision?.selectedPool || currentJob.projectProfile?.recommendedWorkerPool) && (
              <span>
                Environment:{" "}
                <strong>
                  {(currentJob.selectedWorkerPool || currentJob.routingDecision?.selectedPool || currentJob.projectProfile?.recommendedWorkerPool) === "gpu"
                    ? "GPU Runtime"
                    : (currentJob.selectedWorkerPool || currentJob.routingDecision?.selectedPool || currentJob.projectProfile?.recommendedWorkerPool) === "scientific"
                    ? "Scientific / Geospatial Python"
                    : "Standard Sandbox"}
                </strong>
              </span>
            )}
            {Array.isArray(currentJob.projectProfile?.systemLibraries) && currentJob.projectProfile.systemLibraries.length > 0 && (
              <span>
                Native Libs: <strong>{currentJob.projectProfile.systemLibraries.join(", ")}</strong>
              </span>
            )}
            {currentJob.installResult?.status && (
              <span>
                Install: <strong>{currentJob.installResult.status}</strong>
              </span>
            )}
            {currentJob.buildResult?.status && (
              <span>
                Build: <strong>{currentJob.buildResult.status}</strong>
              </span>
            )}
            {currentJob.runtimeResult?.status && (
              <span>
                Runtime: <strong>{currentJob.runtimeResult.status}</strong>
              </span>
            )}
            {currentJob.runtimeResult?.port && (
              <span>
                Frontend Port: <strong>:{currentJob.runtimeResult.port}</strong>
              </span>
            )}
            {currentJob.runtimeResult?.backendPort && (
              <span>
                Backend Port: <strong>:{currentJob.runtimeResult.backendPort}</strong>
              </span>
            )}
          </div>

          {currentJob.routingDecision?.reason && (
            <div className="text-[11px] text-slate-600">
              <span>{currentJob.routingDecision.reason}</span>
            </div>
          )}

          {currentJob.failureReason && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-900 space-y-1">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600" />
                  <span>{currentJob.failureReason}</span>
                </div>
                {(currentJob.retryable || currentJob.structuredError?.retryable) && (
                  <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white border border-rose-200 text-rose-800">
                    Retryable
                  </span>
                )}
              </div>
              {currentJob.structuredError?.likelyCause && (
                <p className="pl-5 text-[10px] text-rose-800">
                  <strong>Cause:</strong> {currentJob.structuredError.likelyCause}
                </p>
              )}
              {currentJob.structuredError?.recommendedNextAction && (
                <p className="pl-5 text-[10px] text-rose-800">
                  <strong>Next step:</strong> {currentJob.structuredError.recommendedNextAction}
                </p>
              )}
            </div>
          )}

          {/* Live Preview Controls & Iframe */}
          {currentJob.runtimeResult?.healthCheckStatus === "passed" && (
            <div className="pt-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    Application running cleanly
                    {previewExpiresAt
                      ? ` · preview active until ${new Date(previewExpiresAt).toLocaleTimeString()}`
                      : ""}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!livePreviewUrl ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleLaunchPreview()}
                      disabled={startPreviewMut.isPending}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white border border-[var(--hackhub-ink)] rounded-full text-xs font-bold"
                    >
                      <Globe className="h-3 w-3 mr-1" />
                      {startPreviewMut.isPending ? "Connecting..." : "Open Live Preview"}
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setIframeLoading(true);
                          setIframeKey((k) => k + 1);
                        }}
                        className="rounded-full text-xs font-bold border border-slate-300"
                      >
                        <RefreshCw className="h-3 w-3 mr-1" />
                        Refresh
                      </Button>
                      <a
                        href={livePreviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
                      >
                        Open Tab <ExternalLink className="h-3 w-3" />
                      </a>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={handleStopRunOrPreview}
                        disabled={stopPreviewMut.isPending}
                        className="rounded-full text-xs font-bold"
                      >
                        <Square className="h-3 w-3 mr-1 fill-current" />
                        Stop Preview
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {previewMessage && !livePreviewUrl && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    previewState === "failed"
                      ? "border-rose-200 bg-rose-50 text-rose-900"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  {previewMessage}
                </div>
              )}

              {livePreviewUrl && (
                <div className="relative rounded-xl border-2 border-[var(--hackhub-ink)] overflow-hidden bg-white">
                  {iframeLoading && (
                    <div className="absolute inset-0 bg-white/80 flex items-center justify-center gap-2 text-xs font-bold text-slate-700 z-10 pointer-events-none">
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--hackhub-orange)]" />
                      Rendering live sandbox application...
                    </div>
                  )}
                  <iframe
                    key={iframeKey}
                    title={`Round ${roundNumber} Live Preview`}
                    src={livePreviewUrl}
                    sandbox="allow-scripts allow-forms allow-modals"
                    onLoad={() => setIframeLoading(false)}
                    onError={() => {
                      setIframeLoading(false);
                      setPreviewState("failed");
                      setPreviewMessage("Preview iframe failed to load application response.");
                    }}
                    className="w-full h-[460px] bg-white"
                  />
                </div>
              )}
            </div>
          )}

          {/* Sanitized Console Logs Drawer */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 hover:text-[var(--hackhub-ink)]"
            >
              <Terminal className="h-3.5 w-3.5" />
              {showLogs ? "Hide Console Logs" : `View Console Logs (${logs.length})`}
            </button>
            {showLogs && (
              <div className="mt-2 rounded-xl bg-slate-950 text-slate-100 p-3 font-mono text-[11px] max-h-56 overflow-y-auto space-y-1">
                {logs.length === 0 ? (
                  <p className="text-slate-400">Waiting for sandbox execution logs...</p>
                ) : (
                  logs.slice(-120).map((entry, idx) => (
                    <div
                      key={idx}
                      className={
                        entry.level === "error"
                          ? "text-rose-300"
                          : entry.level === "warn"
                            ? "text-amber-300"
                            : "text-slate-200"
                      }
                    >
                      <span className="text-slate-500">[{entry.stage}] </span>
                      <span>{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
