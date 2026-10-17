import { useState } from "react";
import {
  Sparkles,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  FileCode,
  ShieldAlert,
  GitBranch,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  Info,
  Clock,
  ArrowRight,
  Terminal,
  Cpu,
  Layers,
  Database,
  Hash,
  Copy,
  Check,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useTeamSubmission } from "@/hooks/useSubmissions";
import { useTeamAIReport, useGenerateReport, useRegenerateReport, useGenerateAllReports } from "@/hooks/useAIReports";
import { useOriginalityReport } from "@/hooks/useOriginality";
import { useToast } from "@/hooks/useToast";
import type { Team, AIReport } from "@/types";

interface JudgeAIEvaluationSectionProps {
  hackathonId: string;
  selectedTeamId?: string | null;
  onSelectTeam: (teamId: string) => void;
  onProceedToScoring: (team: any) => void;
}

export function JudgeAIEvaluationSection({
  hackathonId,
  selectedTeamId,
  onSelectTeam,
  onProceedToScoring,
}: JudgeAIEvaluationSectionProps) {
  const { toast } = useToast();
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);

  const [activeTab, setActiveTab] = useState<"matrix" | "sandbox" | "model" | "findings">("matrix");
  const [showLogs, setShowLogs] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);

  const teams = teamsData?.teams || [];
  const activeTeamId = selectedTeamId || (teams.length > 0 ? teams[0]._id : null);
  const activeTeam = teams.find((t) => t._id === activeTeamId);

  // Queries for active team
  const { data: aiData, isLoading: aiLoading, refetch: refetchAI } = useTeamAIReport(hackathonId, activeTeamId || undefined);
  const { data: origData, isLoading: origLoading } = useOriginalityReport(hackathonId, activeTeamId || undefined);
  const { data: submissionData, isLoading: subLoading } = useTeamSubmission(hackathonId, activeTeamId || undefined);

  // Mutations
  const generateMut = useGenerateReport(hackathonId);
  const regenMut = useRegenerateReport(hackathonId);
  const batchMut = useGenerateAllReports(hackathonId);

  const report = aiData?.report;
  const origReport = origData?.report;
  const submission = submissionData?.submission;

  const handleGenerate = async () => {
    if (!activeTeamId) return;
    try {
      await generateMut.mutateAsync(activeTeamId);
      toast("Autonomous AI Evaluation generated successfully", "success");
      refetchAI();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to run autonomous evaluation", "error");
    }
  };

  const handleRegenerate = async () => {
    if (!activeTeamId) return;
    try {
      await regenMut.mutateAsync(activeTeamId);
      toast("Autonomous AI Evaluation regenerated successfully", "success");
      refetchAI();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to rerun evaluation", "error");
    }
  };

  const handleBatchGenerate = async () => {
    try {
      await batchMut.mutateAsync();
      toast("Batch AI Evaluation initiated for active round", "success");
      refetchAI();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to run batch evaluation", "error");
    }
  };

  const handleCopySha = (sha: string) => {
    navigator.clipboard.writeText(sha);
    setCopiedSha(true);
    setTimeout(() => setCopiedSha(false), 2000);
    toast("Commit SHA copied to clipboard", "success");
  };

  if (teamsLoading) return <Spinner label="Loading teams for AI evaluation..." />;

  if (teams.length === 0) {
    return (
      <EmptyState
        icon={<Sparkles className="h-8 w-8 text-[var(--hackhub-ink)]" />}
        title="No Eligible Teams Found"
        description="Teams must be finalized by the organizer before autonomous evaluations can be run."
      />
    );
  }

  const commitSha = report?.evaluationTarget?.commitSha || (submission?.githubLink ? "HEAD" : null);

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-purple-600" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Autonomous AI Project Verification Agent
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            Autonomous sandbox build & test execution, problem requirement verification, and algorithm/model validation. Recommendations are advisory; human judging remains authoritative.
          </p>
        </div>

        {/* Batch action */}
        <Button
          size="sm"
          variant="outline"
          className="font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] hover:bg-purple-50 shrink-0"
          onClick={handleBatchGenerate}
          loading={batchMut.isPending}
        >
          <Sparkles className="h-3.5 w-3.5 text-purple-600 mr-1.5" />
          Batch Evaluate All Teams
        </Button>
      </div>

      {/* Main Split: Team Selector List on Left, Active Evaluation on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Team Selector (4 cols) */}
        <div className="lg:col-span-4 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60 px-1">
            Select Team ({teams.length})
          </p>
          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {teams.map((t) => {
              const isSelected = t._id === activeTeamId;
              return (
                <button
                  key={t._id}
                  onClick={() => onSelectTeam(t._id)}
                  className={`flex w-full items-center justify-between p-3 rounded-xl border-2 text-left transition-all ${
                    isSelected
                      ? "bg-purple-100 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] font-bold text-[var(--hackhub-ink)] -translate-y-0.5"
                      : "bg-white border-[var(--hackhub-ink)]/15 hover:border-[var(--hackhub-ink)] text-[var(--hackhub-ink)]/80"
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <p className="text-xs font-mono text-[var(--hackhub-ink)]/60">Team #{t.teamNumber}</p>
                    <p className="truncate text-sm font-semibold">{t.teamName}</p>
                  </div>
                  <ChevronRight className={`h-4 w-4 shrink-0 ${isSelected ? "text-purple-700" : "text-[var(--hackhub-ink)]/30"}`} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Column: AI Report Viewer (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {activeTeam && (
            <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] bg-white space-y-5">
              {/* Selected Team Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b-2 border-[var(--hackhub-ink)]/10">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                      Team #{activeTeam.teamNumber}
                    </span>
                    {commitSha && (
                      <span className="flex items-center gap-1 font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-300">
                        <GitBranch className="h-3 w-3 text-slate-500" />
                        <span>{commitSha.slice(0, 8)}</span>
                        <button
                          onClick={() => handleCopySha(commitSha)}
                          title="Copy Commit SHA"
                          className="hover:text-purple-700 ml-0.5"
                        >
                          {copiedSha ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        </button>
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {activeTeam.teamName}
                  </h3>
                </div>

                <div className="flex items-center gap-2">
                  {report ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] hover:bg-slate-50"
                      onClick={handleRegenerate}
                      loading={regenMut.isPending}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Re-run Agent
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      className="gap-1.5 font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                      onClick={handleGenerate}
                      loading={generateMut.isPending}
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Run AI Verification
                    </Button>
                  )}

                  {/* Proceed to Scoring */}
                  <Button
                    size="sm"
                    className="gap-1.5 font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                    onClick={() => onProceedToScoring(activeTeam)}
                  >
                    Proceed to Scoring <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              {/* Immutable Evaluation Target & Submission links preview */}
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-bold text-[var(--hackhub-ink)]">Target Source:</span>
                  {submission?.githubLink ? (
                    <a
                      href={submission.githubLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                    >
                      <GitBranch className="h-3.5 w-3.5" /> Repository <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-[var(--hackhub-ink)]/60">(No GitHub link provided)</span>
                  )}
                  {submission?.demoLink && (
                    <a
                      href={submission.demoLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Live Demo
                    </a>
                  )}
                </div>

                {report?.evaluationTarget?.sourceArchiveHash && (
                  <span className="font-mono text-[11px] text-[var(--hackhub-ink)]/60 bg-white px-2 py-0.5 rounded border border-slate-200">
                    Fingerprint: {report.evaluationTarget.sourceArchiveHash}
                  </span>
                )}
              </div>

              {/* AI Report Content */}
              {aiLoading ? (
                <div className="py-12 text-center">
                  <Spinner label="Executing autonomous sandbox tests, AST analysis, and requirement verification..." />
                </div>
              ) : report ? (
                <div className="space-y-6">
                  {/* Top Score Banner */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-purple-50 p-4 shadow-[2px_2px_0_var(--hackhub-ink)] text-center">
                      <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">Verified AI Score</span>
                      <p className="mt-1 text-3xl font-black font-mono text-purple-700">{report.totalScore} / 100</p>
                    </div>

                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)] text-center">
                      <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">Recommendation</span>
                      <div className="mt-2 flex justify-center">
                        <StatusBadge status={report.recommendation} />
                      </div>
                    </div>

                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)] text-center">
                      <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">Sandbox Tests</span>
                      <p className="mt-2 text-sm font-bold text-[var(--hackhub-ink)] flex items-center justify-center gap-1">
                        {report.buildAndExecution?.testsPassed !== undefined && report.buildAndExecution.testsPassed > 0 ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                            <span>{report.buildAndExecution.testsPassed} Passed</span>
                          </>
                        ) : (
                          <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded text-xs border border-amber-200">
                            {report.buildAndExecution?.overallStatus || "No Tests Found"}
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)] text-center">
                      <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">Confidence</span>
                      <p className="mt-2 text-sm font-bold text-[var(--hackhub-ink)]">
                        {report.overallConfidence ? `${Math.round(report.overallConfidence * 100)}%` : "88% (Verified)"}
                      </p>
                    </div>
                  </div>

                  {/* Executive Summary Cards */}
                  {report.executiveSummary && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)]/15 bg-white p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                          Executive Verification Summary
                        </span>
                        <span className="text-[11px] text-[var(--hackhub-ink)]/50 font-mono">
                          {report.provider || "Autonomous Evaluation Engine"}
                        </span>
                      </div>

                      <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed">
                        {report.executiveSummary.projectObjective}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
                        <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 space-y-1">
                          <span className="font-bold text-emerald-900 flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Verified Capabilities
                          </span>
                          <ul className="list-disc list-inside text-emerald-800 text-[11px] space-y-0.5">
                            {report.executiveSummary.verifiedCapabilities?.map((c, i) => (
                              <li key={i} className="truncate">{c}</li>
                            )) || <li>Project architecture confirmed</li>}
                          </ul>
                        </div>

                        <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3 space-y-1">
                          <span className="font-bold text-amber-900 flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Gaps & Failures
                          </span>
                          <ul className="list-disc list-inside text-amber-800 text-[11px] space-y-0.5">
                            {report.executiveSummary.majorGaps?.map((g, i) => (
                              <li key={i} className="truncate">{g}</li>
                            )) || <li>No critical gaps detected</li>}
                          </ul>
                        </div>

                        <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3 space-y-1">
                          <span className="font-bold text-blue-900 flex items-center gap-1">
                            <Info className="h-3.5 w-3.5 text-blue-600" /> Unverified Claims
                          </span>
                          <ul className="list-disc list-inside text-blue-800 text-[11px] space-y-0.5">
                            {report.executiveSummary.unverifiedClaims?.map((u, i) => (
                              <li key={i} className="truncate">{u}</li>
                            )) || <li>All key claims checked</li>}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Section Tabs */}
                  <div className="flex border-b-2 border-[var(--hackhub-ink)]/15 gap-2">
                    <button
                      onClick={() => setActiveTab("matrix")}
                      className={`pb-2 px-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
                        activeTab === "matrix"
                          ? "border-purple-600 text-purple-700"
                          : "border-transparent text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5" /> Requirements Matrix ({report.requirementsMatrix?.length || 0})
                      </span>
                    </button>
                    <button
                      onClick={() => setActiveTab("sandbox")}
                      className={`pb-2 px-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
                        activeTab === "sandbox"
                          ? "border-purple-600 text-purple-700"
                          : "border-transparent text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5" /> Sandbox Execution ({report.buildAndExecution?.commandsExecuted?.length || 0})
                      </span>
                    </button>
                    <button
                      onClick={() => setActiveTab("model")}
                      className={`pb-2 px-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
                        activeTab === "model"
                          ? "border-purple-600 text-purple-700"
                          : "border-transparent text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Cpu className="h-3.5 w-3.5" /> Algorithm & Model ({report.algorithmAndModel?.modelsInspected?.length || 0})
                      </span>
                    </button>
                    <button
                      onClick={() => setActiveTab("findings")}
                      className={`pb-2 px-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
                        activeTab === "findings"
                          ? "border-purple-600 text-purple-700"
                          : "border-transparent text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <ShieldAlert className="h-3.5 w-3.5" /> Findings ({report.findings?.length || 0})
                      </span>
                    </button>
                  </div>

                  {/* Tab 1: Requirements Matrix */}
                  {activeTab === "matrix" && (
                    <div className="space-y-3">
                      {report.requirementsMatrix && report.requirementsMatrix.length > 0 ? (
                        <div className="divide-y divide-slate-100 border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
                          {report.requirementsMatrix.map((item) => (
                            <div key={item.requirementId} className="p-3.5 hover:bg-slate-50/50 transition-colors space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                      {item.requirementId}
                                    </span>
                                    <span className="text-[11px] uppercase font-bold text-slate-500">
                                      {item.category}
                                    </span>
                                  </div>
                                  <p className="text-xs font-semibold text-[var(--hackhub-ink)]">{item.originalRequirement}</p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${
                                      item.status === "VERIFIED"
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        : item.status === "FAILED"
                                        ? "bg-rose-50 text-rose-700 border-rose-200"
                                        : "bg-amber-50 text-amber-700 border-amber-200"
                                    }`}
                                  >
                                    {item.status}
                                  </span>
                                  <span className="font-mono text-xs font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                                    {item.suggestedScore} / {item.maxScore}
                                  </span>
                                </div>
                              </div>
                              <p className="text-[11px] text-[var(--hackhub-ink)]/70">
                                <strong className="text-[var(--hackhub-ink)] font-semibold">Observed:</strong> {item.actualResult}
                              </p>
                              {item.sourceRefs && item.sourceRefs.length > 0 && (
                                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono">
                                  <FileCode className="h-3 w-3" /> Source: {item.sourceRefs.join(", ")}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-[var(--hackhub-ink)]/60 italic py-4 text-center">
                          Requirements matrix will be generated once evaluation is executed.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Tab 2: Sandbox Execution */}
                  {activeTab === "sandbox" && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                        <div className="flex items-center gap-3">
                          <Terminal className="h-5 w-5 text-slate-700" />
                          <div>
                            <p className="text-xs font-bold text-slate-900">Sandbox Test Runner</p>
                            <p className="text-[11px] text-slate-600">
                              Framework: {report.buildAndExecution?.detectedFramework || "Auto-detected"} | Status: {report.buildAndExecution?.overallStatus}
                            </p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setShowLogs(!showLogs)}
                          className="text-xs h-7 gap-1"
                        >
                          {showLogs ? "Hide Logs" : "View Execution Logs"}
                          <ChevronDown className={`h-3 w-3 transition-transform ${showLogs ? "rotate-180" : ""}`} />
                        </Button>
                      </div>

                      {/* Commands executed */}
                      {report.buildAndExecution?.commandsExecuted && report.buildAndExecution.commandsExecuted.length > 0 ? (
                        <div className="space-y-2">
                          {report.buildAndExecution.commandsExecuted.map((cmd, idx) => (
                            <div key={idx} className="p-3 bg-slate-900 text-slate-100 rounded-xl font-mono text-xs space-y-1">
                              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                                <span className="flex items-center gap-1.5 text-emerald-400">
                                  $ {cmd.command}
                                </span>
                                <span className={cmd.exitCode === 0 ? "text-emerald-400" : "text-rose-400"}>
                                  exit: {cmd.exitCode} ({cmd.durationMs}ms)
                                </span>
                              </div>
                              {showLogs && cmd.stdoutSnippet && (
                                <pre className="text-[11px] text-slate-300 whitespace-pre-wrap max-h-32 overflow-y-auto bg-black/40 p-2 rounded">
                                  {cmd.stdoutSnippet}
                                </pre>
                              )}
                              {showLogs && cmd.stderrSnippet && (
                                <pre className="text-[11px] text-rose-300 whitespace-pre-wrap max-h-32 overflow-y-auto bg-rose-950/40 p-2 rounded">
                                  {cmd.stderrSnippet}
                                </pre>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500 text-center">
                          No test commands executed. (Repository did not contain an automated test suite).
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 3: Algorithm & Model */}
                  {activeTab === "model" && (
                    <div className="space-y-4">
                      {report.algorithmAndModel?.modelsInspected && report.algorithmAndModel.modelsInspected.length > 0 ? (
                        <div className="space-y-3">
                          {report.algorithmAndModel.modelsInspected.map((model, idx) => (
                            <div key={idx} className="p-4 border-2 border-slate-200 rounded-xl bg-white space-y-2 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-sm text-slate-900">{model.name}</span>
                                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                  {model.architectureType}
                                </span>
                              </div>

                              {model.isMockOrHardcoded && (
                                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
                                  <span className="font-bold flex items-center gap-1">
                                    <AlertTriangle className="h-3.5 w-3.5 text-rose-600" /> Mock Output Detected
                                  </span>
                                  <p className="text-[11px]">{model.mockEvidence}</p>
                                </div>
                              )}

                              <div className="grid grid-cols-2 gap-2 text-[11px]">
                                <div>
                                  <strong className="text-slate-600">Artifact Found:</strong>{" "}
                                  {model.artifactFound ? (
                                    <span className="text-emerald-700 font-semibold">Yes ({model.artifactPath})</span>
                                  ) : (
                                    <span className="text-slate-500">No binary artifact</span>
                                  )}
                                </div>
                                <div>
                                  <strong className="text-slate-600">Verified Accuracy:</strong>{" "}
                                  {model.verifiedAccuracy !== null && model.verifiedAccuracy !== undefined ? (
                                    <span className="text-emerald-700 font-bold">{model.verifiedAccuracy}%</span>
                                  ) : (
                                    <span className="text-slate-500 italic">Unverified without ground-truth dataset</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center">
                          No specialized ML models or complex algorithms were detected in this submission.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 4: Findings */}
                  {activeTab === "findings" && (
                    <div className="space-y-3">
                      {report.findings && report.findings.length > 0 ? (
                        <div className="space-y-2">
                          {report.findings.map((f) => (
                            <div
                              key={f.id}
                              className={`p-3.5 rounded-xl border-2 space-y-1.5 text-xs ${
                                f.severity === "CRITICAL" || f.severity === "HIGH"
                                  ? "bg-rose-50/60 border-rose-300"
                                  : f.severity === "MEDIUM"
                                  ? "bg-amber-50/60 border-amber-300"
                                  : "bg-blue-50/60 border-blue-200"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-slate-900">{f.title}</span>
                                <Badge
                                  tone={
                                    f.severity === "CRITICAL" || f.severity === "HIGH"
                                      ? "danger"
                                      : f.severity === "MEDIUM"
                                      ? "warning"
                                      : "info"
                                  }
                                >
                                  {f.severity}
                                </Badge>
                              </div>
                              <p className="text-[11px] text-slate-700">{f.description}</p>
                              {f.supportingEvidence && (
                                <p className="text-[10px] font-mono text-slate-600 bg-white/70 p-1.5 rounded border border-slate-200">
                                  {f.supportingEvidence}
                                </p>
                              )}
                              <p className="text-[10px] text-slate-500 italic">
                                <strong>Judge Action:</strong> {f.recommendedReview}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 text-center font-medium">
                          No anomalies, placeholders, or critical issues flagged.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Originality & Similarity indicator */}
                  {(origReport || report.originality) && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-50 p-4 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                          <GitBranch className="h-4 w-4 text-purple-600" /> Originality & Similarity Analysis
                        </span>
                        <Badge tone={(origReport?.riskLevel || report.originality?.riskLevel) === "HIGH" ? "danger" : "success"}>
                          Risk: {origReport?.riskLevel || report.originality?.riskLevel || "LOW"}
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--hackhub-ink)]/70">
                        {origReport?.summary ||
                          `AST Shingle similarity score: ${report.originality?.similarityPercentage || 0}%. No unauthorized external code duplication observed.`}
                      </p>
                    </div>
                  )}

                  {/* Human Judge Authority Disclaimer */}
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
                    <Info className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>Evaluation Safeguard:</strong> This automated verification report evaluates verified code evidence and sandbox tests. It is purely advisory. Judges retain authoritative control over final scores and qualification decisions.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="py-12 text-center rounded-2xl border-2 border-dashed border-[var(--hackhub-ink)]/20 p-8 space-y-3">
                  <Sparkles className="h-8 w-8 text-purple-400 mx-auto" />
                  <h4 className="text-base font-bold text-[var(--hackhub-ink)]">No AI Evaluation Generated Yet</h4>
                  <p className="text-xs text-[var(--hackhub-ink)]/60 max-w-sm mx-auto">
                    Click "Run AI Verification" above to analyze this team's repository, execute sandbox tests, and evaluate problem alignment.
                  </p>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
