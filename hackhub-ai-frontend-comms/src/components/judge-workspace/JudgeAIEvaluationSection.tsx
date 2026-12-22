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
  Brain,
  Code2,
  Monitor,
  Fingerprint,
  Eye,
  ListChecks,
  BarChart3,
  Shield,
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
import { normalizeIdeaEvaluationForProblemTab } from "./round1ProblemTabNormalizer";

interface JudgeAIEvaluationSectionProps {
  hackathonId: string;
  selectedTeamId?: string | null;
  onSelectTeam: (teamId: string) => void;
  onProceedToScoring: (team: any) => void;
  allowTrigger?: boolean;
}

type EvalTab = "overview" | "problem" | "code" | "ui" | "originality" | "sandbox" | "findings";

export function JudgeAIEvaluationSection({
  hackathonId,
  selectedTeamId,
  onSelectTeam,
  onProceedToScoring,
  allowTrigger = false,
}: JudgeAIEvaluationSectionProps) {
  const { toast } = useToast();
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);

  const [activeTab, setActiveTab] = useState<EvalTab>("overview");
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

  // Multi-agent data
  const ma = report?.multiAgentReport;
  const hasMultiAgent = !!ma?.jobId;
  const isRound1IdeaReport = Boolean(
    ma?.ideaEvaluation ||
      ((report as { roundNumber?: number } | undefined)?.roundNumber === 1 &&
        !ma?.modelCode &&
        !ma?.uiPrototype)
  );
  const isUnscoredReport = Boolean(
    report &&
      (report.status === "failed" ||
        report.status === "pending" ||
        report.totalScore === null ||
        report.totalScore === undefined ||
        (report as { evaluationCompleteness?: string }).evaluationCompleteness === "not_assessed")
  );
  const rawOrigRisk = String(
    report?.originality?.riskLevel || origReport?.riskLevel || ma?.sharedOriginality?.risk_level || ""
  ).toUpperCase();
  const resolvedOrigRisk = isUnscoredReport ? "NOT_EVALUATED" : rawOrigRisk || "NOT_EVALUATED";
  const resolvedBuildStatus =
    report?.buildAndExecution?.overallStatus ||
    (submission?.githubLink ? "NOT_RUN" : "NOT_CONFIGURED");

  const handleGenerate = async () => {
    if (!activeTeamId) return;
    try {
      await generateMut.mutateAsync(activeTeamId);
      toast("Multi-Agent AI Evaluation generated successfully", "success");
      refetchAI();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to run evaluation", "error");
    }
  };

  const handleRegenerate = async () => {
    if (!activeTeamId) return;
    try {
      await regenMut.mutateAsync(activeTeamId);
      toast("Multi-Agent AI Evaluation regenerated successfully", "success");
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

  // Tab definitions
  const round1ProblemReqCount =
    ma?.problemUnderstanding?.requirement_checklist?.length ||
    ma?.ideaEvaluation?.requirement_mappings?.length ||
    ma?.ideaEvaluation?.problemAlignment?.requirementCoverage?.length ||
    (report as any)?.problemAlignment?.requirementCoverage?.length ||
    report?.requirementsMatrix?.length;

  const tabs: { key: EvalTab; icon: React.ReactNode; label: string; count?: number }[] = [
    { key: "overview", icon: <BarChart3 className="h-3.5 w-3.5" />, label: "Overview" },
    { key: "problem", icon: <Brain className="h-3.5 w-3.5" />, label: "Problem Understanding", count: round1ProblemReqCount },
    { key: "code", icon: <Code2 className="h-3.5 w-3.5" />, label: "Code & Model", count: ma?.modelCode?.verified_features?.length || report?.requirementsMatrix?.length },
    { key: "ui", icon: <Monitor className="h-3.5 w-3.5" />, label: "UI & Prototype", count: ma?.uiPrototype?.ui_findings?.length },
    { key: "originality", icon: <Fingerprint className="h-3.5 w-3.5" />, label: "Originality" },
    { key: "sandbox", icon: <Terminal className="h-3.5 w-3.5" />, label: "Sandbox", count: report?.buildAndExecution?.commandsExecuted?.length },
    { key: "findings", icon: <ShieldAlert className="h-3.5 w-3.5" />, label: "Findings", count: report?.findings?.length },
  ];

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-purple-600" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Multi-Agent AI Project Verification
            </h2>
            {hasMultiAgent && (
              <span className="text-[10px] font-bold bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full border border-purple-200">
                {isRound1IdeaReport ? "7-AGENT IDEA PIPELINE" : "3-AGENT PIPELINE"}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            {isRound1IdeaReport
              ? "Round 1 automated screening across Document Intelligence, Problem Understanding, Innovation, Technical Feasibility, Solution Quality, Impact, and Evidence Consensus agents."
              : "Three specialized agents — Problem Understanding, Model & Code, UI & Prototype — plus shared originality analysis. All recommendations are advisory; human judging remains authoritative."}
          </p>
        </div>

        {/* Batch action (Organizer only) */}
        {allowTrigger && (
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
        )}
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Team Selector */}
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

        {/* Right: AI Report Viewer */}
        <div className="lg:col-span-8 space-y-5">
          {activeTeam && (
            <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] bg-white space-y-5">
              {/* Team Header */}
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
                        <button onClick={() => handleCopySha(commitSha)} title="Copy Commit SHA" className="hover:text-purple-700 ml-0.5">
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
                  {allowTrigger && (
                    report ? (
                      <Button size="sm" variant="outline" className="gap-1.5 font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] hover:bg-slate-50" onClick={handleRegenerate} loading={regenMut.isPending}>
                        <RefreshCw className="h-3.5 w-3.5" /> Re-run Agents
                      </Button>
                    ) : (
                      <Button size="sm" className="gap-1.5 font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-[0_3px_0_var(--hackhub-ink)]" onClick={handleGenerate} loading={generateMut.isPending}>
                        <Sparkles className="h-3.5 w-3.5" /> Run AI Verification
                      </Button>
                    )
                  )}
                  <Button size="sm" className="gap-1.5 font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_3px_0_var(--hackhub-ink)]" onClick={() => onProceedToScoring(activeTeam)}>
                    Proceed to Scoring <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              {/* Submission target */}
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-bold text-[var(--hackhub-ink)]">Target Source:</span>
                  {submission?.githubLink ? (
                    <a href={submission.githubLink} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold text-blue-600 hover:underline">
                      <GitBranch className="h-3.5 w-3.5" /> Repository <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-[var(--hackhub-ink)]/60">(No GitHub link)</span>
                  )}
                  {submission?.demoLink && (
                    <a href={submission.demoLink} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline">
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
                  <Spinner label="Running multi-agent evaluation: problem analysis, code verification, UI testing, originality checks..." />
                </div>
              ) : report ? (
                <div className="space-y-6">
                  {/* Failure / Unscored Banner */}
                  {isUnscoredReport && (
                    <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs space-y-1">
                      <p className="font-extrabold text-amber-950 flex items-center gap-1.5">
                        <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
                        {report.status === "pending"
                          ? "Evaluation Pending — No Score Issued Yet"
                          : (report as any).failedCriterion === "storage_retrieval"
                          ? "Object Storage Retrieval Failure — Proposal Not Evaluated"
                          : "Extraction / Evaluation Failed — Proposal Not Evaluated (Retry Required)"}
                      </p>
                      {(report as any).failureReason && (
                        <p className="text-amber-900">{(report as any).failureReason}</p>
                      )}
                      {(report as any).howToFix && (
                        <p className="text-[11px] font-semibold text-amber-800">{(report as any).howToFix}</p>
                      )}
                    </div>
                  )}

                  {!isUnscoredReport &&
                    (String(report.status) === "partial" ||
                      (report as { evaluationCompleteness?: string }).evaluationCompleteness === "partial_extraction") && (
                      <div className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900">
                        <p className="font-extrabold flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                          Partial Extraction — Scored on Verified Extracted Slides Only
                        </p>
                        <p className="text-[11px] mt-0.5">
                          One or more slides/pages required OCR or timed out. Downstream agents evaluated only verified extracted content without fabricating missing sections.
                        </p>
                      </div>
                    )}

                  {/* Score Banner */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <ScoreCard
                      label="Verified Score"
                      value={isUnscoredReport ? "Not Evaluated" : `${report.totalScore} / 100`}
                      highlight={!isUnscoredReport}
                    />
                    <ScoreCard label="Recommendation" value={<StatusBadge status={report.recommendation} />} />
                    <ScoreCard label="Build Status" value={resolvedBuildStatus} />
                    <ScoreCard
                      label="Confidence"
                      value={
                        !isUnscoredReport &&
                        report.overallConfidence !== null &&
                        report.overallConfidence !== undefined
                          ? `${Math.round(report.overallConfidence * 100)}%`
                          : "N/A"
                      }
                    />
                    <ScoreCard
                      label="Originality"
                      value={
                        <Badge
                          tone={
                            resolvedOrigRisk === "HIGH"
                              ? "danger"
                              : resolvedOrigRisk === "MEDIUM"
                              ? "warning"
                              : resolvedOrigRisk === "LOW"
                              ? "success"
                              : "muted"
                          }
                        >
                          {resolvedOrigRisk.replace(/_/g, " ")}
                        </Badge>
                      }
                    />
                  </div>

                  {/* Agent Status Badges (when multi-agent is used) */}
                  {hasMultiAgent && (
                    <div className="flex flex-wrap items-center gap-2 p-3 bg-purple-50/60 rounded-xl border border-purple-200">
                      <span className="text-[10px] font-bold uppercase text-purple-700 mr-2">Agents:</span>
                      {(isRound1IdeaReport && Array.isArray((report as any).agentOutputs) && (report as any).agentOutputs.length > 0
                        ? (report as any).agentOutputs.map((ag: any) => ({
                            label: ag.agentName || ag.focusArea || "Agent",
                            status: String(ag.status || (isUnscoredReport ? "skipped" : "completed")).toLowerCase(),
                          }))
                        : (ma.applicableAgents || []).map((agent: string) => ({
                            label: agent.replace(/_/g, " "),
                            status: isUnscoredReport ? "skipped" : "completed",
                          }))
                      ).map((item: { label: string; status: string }) => {
                        const isFailed = item.status === "failed" || item.status === "blocked_by_extraction_failure";
                        const isPartial = item.status === "partial";
                        const isSkipped = item.status.startsWith("skipped") || item.status === "not_executed";
                        return (
                          <span
                            key={item.label}
                            title={`Status: ${item.status.replace(/_/g, " ")}`}
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${
                              isFailed
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : isPartial
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : isSkipped
                                ? "bg-slate-100 text-slate-600 border-slate-300"
                                : "bg-white text-purple-700 border-purple-200"
                            }`}
                          >
                            {item.label}
                            {isFailed ? (
                              <XCircle className="h-3 w-3 text-rose-500" />
                            ) : isPartial ? (
                              <AlertTriangle className="h-3 w-3 text-amber-600" />
                            ) : isSkipped ? (
                              <Clock className="h-3 w-3 text-slate-500" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                            )}
                          </span>
                        );
                      })}
                      {(ma?.requirementCoveragePct ?? 0) > 0 && !isUnscoredReport && (
                        <span className="ml-auto text-[10px] font-bold text-purple-700">
                          Req. Coverage: {ma.requirementCoveragePct}%
                        </span>
                      )}
                    </div>
                  )}

                  {/* Executive Summary */}
                  {report.executiveSummary && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)]/15 bg-white p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                          Executive Verification Summary
                        </span>
                        <span className="text-[11px] text-[var(--hackhub-ink)]/50 font-mono">
                          {isRound1IdeaReport
                            ? "Round 1 Idea Pipeline"
                            : hasMultiAgent
                            ? "Multi-Agent Pipeline v2"
                            : report.provider || "Autonomous Engine"}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed">
                        {report.executiveSummary.projectObjective}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
                        <SummaryCard
                          icon={<CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                          title="Verified Capabilities"
                          items={report.executiveSummary.verifiedCapabilities}
                          color="emerald"
                          fallback={
                            isUnscoredReport
                              ? "Not assessed — extraction or evaluation incomplete"
                              : "No verified capabilities reported"
                          }
                        />
                        <SummaryCard
                          icon={<AlertTriangle className="h-3.5 w-3.5 text-amber-600" />}
                          title="Gaps & Failures"
                          items={report.executiveSummary.majorGaps}
                          color="amber"
                          fallback={isUnscoredReport ? "Evaluation blocked before gap analysis" : "No critical gaps detected"}
                        />
                        <SummaryCard
                          icon={<Info className="h-3.5 w-3.5 text-blue-600" />}
                          title="Unverified Claims"
                          items={report.executiveSummary.unverifiedClaims}
                          color="blue"
                          fallback={isUnscoredReport ? "Not assessed — document unreadable" : "All key claims checked"}
                        />
                      </div>
                    </div>
                  )}

                  {/* Section Tabs */}
                  <div className="flex overflow-x-auto border-b-2 border-[var(--hackhub-ink)]/15 gap-1">
                    {tabs.map((tab) => (
                      <button
                        key={tab.key}
                        onClick={() => setActiveTab(tab.key)}
                        className={`pb-2 px-2.5 text-[11px] font-bold transition-all border-b-2 -mb-[2px] whitespace-nowrap ${
                          activeTab === tab.key
                            ? "border-purple-600 text-purple-700"
                            : "border-transparent text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)]"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          {tab.icon}
                          {tab.label}
                          {tab.count !== undefined && tab.count > 0 && (
                            <span className="text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0 rounded-full">{tab.count}</span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Tab: Overview */}
                  {activeTab === "overview" && (
                    <OverviewTab report={report} ma={ma} />
                  )}

                  {/* Tab: Problem Understanding (Agent A) */}
                  {activeTab === "problem" && (
                    <ProblemTab report={report} ma={ma} />
                  )}

                  {/* Tab: Code & Model (Agent B) */}
                  {activeTab === "code" && (
                    <CodeTab report={report} ma={ma} />
                  )}

                  {/* Tab: UI & Prototype (Agent C) */}
                  {activeTab === "ui" && (
                    <UITab report={report} ma={ma} />
                  )}

                  {/* Tab: Originality */}
                  {activeTab === "originality" && (
                    <OriginalityTab report={report} origReport={origReport} ma={ma} />
                  )}

                  {/* Tab: Sandbox */}
                  {activeTab === "sandbox" && (
                    <SandboxTab report={report} showLogs={showLogs} setShowLogs={setShowLogs} />
                  )}

                  {/* Tab: Findings */}
                  {activeTab === "findings" && (
                    <FindingsTab report={report} />
                  )}

                  {/* Human Judge Authority Disclaimer */}
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
                    <Info className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>Evaluation Safeguard:</strong> This automated verification report evaluates verified code evidence and sandbox tests. It is purely advisory. Judges retain authoritative control over final scores and qualification decisions.
                    </span>
                  </div>

                  {/* Human Review Areas */}
                  {hasMultiAgent && !!ma?.humanReviewAreas && ma.humanReviewAreas.length > 0 && (
                    <div className="rounded-xl border-2 border-amber-200 bg-amber-50/60 p-4 space-y-2">
                      <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                        <Eye className="h-4 w-4 text-amber-700" /> Areas Requiring Human Review
                      </span>
                      <ul className="list-disc list-inside text-[11px] text-amber-800 space-y-0.5">
                        {ma.humanReviewAreas.map((area: string, i: number) => (
                          <li key={i}>{area}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-12 text-center rounded-2xl border-2 border-dashed border-[var(--hackhub-ink)]/20 p-8 space-y-3">
                  <Sparkles className="h-8 w-8 text-purple-400 mx-auto" />
                  <h4 className="text-base font-bold text-[var(--hackhub-ink)]">No AI Evaluation Generated Yet</h4>
                  <p className="text-xs text-[var(--hackhub-ink)]/60 max-w-sm mx-auto">
                    {allowTrigger
                      ? 'Click "Run AI Verification" above to analyze this team\'s repository with three specialized agents.'
                      : "AI verification is initiated exclusively by the Organizer. Once run, results appear here as read-only advisory evidence."}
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


// ── Helper Components ──────────────────────────

function ScoreCard({ label, value, highlight }: { label: string; value: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border-2 border-[var(--hackhub-ink)] p-4 shadow-[2px_2px_0_var(--hackhub-ink)] text-center ${highlight ? "bg-purple-50" : "bg-white"}`}>
      <span className="text-[11px] font-bold uppercase text-[var(--hackhub-ink)]/60">{label}</span>
      <div className="mt-1">
        {typeof value === "string" ? (
          <p className={`text-lg font-black font-mono ${highlight ? "text-purple-700" : "text-[var(--hackhub-ink)]"}`}>{value}</p>
        ) : (
          <div className="flex justify-center mt-1">{value}</div>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ icon, title, items, color, fallback }: { icon: React.ReactNode; title: string; items?: string[]; color: string; fallback: string }) {
  const bgClass = `bg-${color}-50/80`;
  const borderClass = `border-${color}-200`;
  const textClass = `text-${color}-800`;
  const titleClass = `text-${color}-900`;
  return (
    <div className={`${bgClass} border ${borderClass} rounded-xl p-3 space-y-1`}>
      <span className={`font-bold ${titleClass} flex items-center gap-1`}>
        {icon} {title}
      </span>
      <ul className={`list-disc list-inside ${textClass} text-[11px] space-y-0.5`}>
        {items && items.length > 0 ? items.map((c, i) => <li key={i} className="truncate">{c}</li>) : <li>{fallback}</li>}
      </ul>
    </div>
  );
}

function StatusPill({ status, label }: { status: string; label: string }) {
  const colors: Record<string, string> = {
    FULLY_ADDRESSED: "bg-emerald-50 text-emerald-700 border-emerald-200",
    PARTIALLY_ADDRESSED: "bg-amber-50 text-amber-700 border-amber-200",
    GENERIC_THEORY_ONLY: "bg-rose-50 text-rose-700 border-rose-200",
    UNSUPPORTED_CLAIM: "bg-rose-50 text-rose-700 border-rose-200",
    NOT_ADDRESSED: "bg-rose-50 text-rose-700 border-rose-200",
    VERIFIED: "bg-emerald-50 text-emerald-700 border-emerald-200",
    PARTIALLY_VERIFIED: "bg-amber-50 text-amber-700 border-amber-200",
    UNVERIFIED: "bg-slate-50 text-slate-700 border-slate-200",
    FAILED: "bg-rose-50 text-rose-700 border-rose-200",
    NOT_ASSESSED: "bg-slate-50 text-slate-500 border-slate-200",
    strong: "bg-emerald-50 text-emerald-700 border-emerald-200",
    partial: "bg-amber-50 text-amber-700 border-amber-200",
    weak: "bg-rose-50 text-rose-700 border-rose-200",
    missing: "bg-rose-50 text-rose-700 border-rose-200",
  };
  return (
    <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${colors[status] || colors.UNVERIFIED}`}>
      {label || status}
    </span>
  );
}


// ── Overview Tab ───────────────────────────────

function OverviewTab({ report, ma }: { report: any; ma: any }) {
  if (!ma) {
    // Legacy view: show requirements matrix
    return (
      <div className="space-y-3">
        {report.requirementsMatrix && report.requirementsMatrix.length > 0 ? (
          <div className="divide-y divide-slate-100 border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
            {report.requirementsMatrix.map((item: any) => (
              <div key={item.requirementId} className="p-3.5 hover:bg-slate-50/50 transition-colors space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{item.requirementId}</span>
                      <span className="text-[11px] uppercase font-bold text-slate-500">{item.category}</span>
                    </div>
                    <p className="text-xs font-semibold text-[var(--hackhub-ink)]">{item.originalRequirement}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusPill status={item.status} label={item.status} />
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                      {item.suggestedScore} / {item.maxScore}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--hackhub-ink)]/70">
                  <strong className="text-[var(--hackhub-ink)] font-semibold">Observed:</strong> {item.actualResult}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--hackhub-ink)]/60 italic py-4 text-center">
            Requirements matrix will be generated once evaluation is executed.
          </p>
        )}
      </div>
    );
  }

  // Multi-agent overview with agent score breakdown
  return (
    <div className="space-y-4">
      {/* Agent Score Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {Object.entries(ma.agentScores || {}).map(([agent, score]: [string, any]) => (
          <div key={agent} className="rounded-xl border-2 border-slate-200 bg-white p-4 text-center space-y-1">
            <span className="text-[10px] font-bold uppercase text-slate-500">
              {agent === "problem_understanding" && "🧠 Problem"}
              {agent === "model_code" && "⚙️ Code & Model"}
              {agent === "ui_prototype" && "🖥️ UI & Prototype"}
            </span>
            <p className="text-2xl font-black font-mono text-[var(--hackhub-ink)]">{score}</p>
          </div>
        ))}
      </div>

      {/* Rubric Scores Table */}
      {report.criterionScores && report.criterionScores.length > 0 && (
        <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
          <div className="p-3 bg-slate-50 border-b border-slate-200">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]">Rubric Criteria Scores</span>
          </div>
          <div className="divide-y divide-slate-100">
            {report.criterionScores.map((cs: any, i: number) => (
              <div key={i} className="p-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[var(--hackhub-ink)]">{cs.key}</p>
                  <p className="text-[11px] text-slate-500 truncate max-w-xs">{cs.feedback}</p>
                </div>
                <span className="font-mono text-sm font-bold text-purple-700 bg-purple-50 px-3 py-1 rounded-lg border border-purple-200">
                  {cs.score} / {cs.maxScore}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


// ── Problem Understanding Tab (Agent A) ────────

export function ProblemTab({ report, ma }: { report: any; ma: any }) {
  const pu = ma?.problemUnderstanding;
  const ideaView = normalizeIdeaEvaluationForProblemTab(report, ma);

  if (ideaView) {
    return (
      <div className="space-y-4">
        {/* Solution Summary & Recommendation */}
        <div className="p-4 bg-gradient-to-r from-blue-50/80 to-purple-50/80 border border-blue-200 rounded-xl space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-blue-900 text-xs flex items-center gap-1.5">
              <Brain className="h-4 w-4 text-blue-700" /> Idea Submission Evaluation
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {ideaView.isPartialExtraction && (
                <Badge tone="warning">Partial Extraction</Badge>
              )}
              <Badge
                tone={
                  ideaView.recommendation === "advance"
                    ? "success"
                    : ideaView.recommendation === "reject" || ideaView.recommendation === "eliminate"
                    ? "danger"
                    : "warning"
                }
              >
                {ideaView.recommendation.replace(/_/g, " ").toUpperCase()}
              </Badge>
            </div>
          </div>
          {ideaView.solutionSummary && (
            <p className="text-xs text-blue-950 font-medium">{ideaView.solutionSummary}</p>
          )}
          {ideaView.recommendationReason && ideaView.recommendationReason !== ideaView.solutionSummary && (
            <p className="text-[11px] text-slate-700 bg-white/75 px-2.5 py-1.5 rounded-lg border border-blue-100">
              <strong>Rationale:</strong> {ideaView.recommendationReason}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 pt-1">
            <span>
              Score:{" "}
              <strong className="font-mono text-purple-700">
                {ideaView.totalScore !== null
                  ? `${ideaView.totalScore} / ${ideaView.maxScore}${ideaView.isPartialExtraction ? " (partial)" : ""}`
                  : "Not Assessed"}
              </strong>
              {ideaView.percentage !== null ? ` (${ideaView.percentage}%)` : ""}
            </span>
            <span>
              Confidence:{" "}
              <strong className="font-mono">
                {ideaView.confidence !== null ? `${Math.round(ideaView.confidence * 100)}%` : "N/A"}
              </strong>
            </span>
            {ideaView.problemAlignment?.overallRelevance && (
              <span>
                Alignment:{" "}
                <strong className="capitalize">
                  {String(ideaView.problemAlignment.relevanceCategory || ideaView.problemAlignment.overallRelevance).replace(/_/g, " ")}
                </strong>
                {typeof ideaView.problemAlignment.solutionRelevance === "number"
                  ? ` (${Math.round(ideaView.problemAlignment.solutionRelevance * 100)}%)`
                  : ""}
              </span>
            )}
            {ideaView.technicalFeasibility?.verdict && (
              <span>
                Feasibility: <strong>{ideaView.technicalFeasibility.verdict}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Rubric Breakdown */}
        {ideaView.criterionScores.length > 0 && (
          <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
            <div className="p-3 bg-slate-50 border-b border-slate-200">
              <span className="text-xs font-bold text-[var(--hackhub-ink)]">
                Rubric Criteria Breakdown ({ideaView.criterionScores.length})
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {ideaView.criterionScores.map((cs, i) => (
                <div key={`${cs.key}-${i}`} className="p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--hackhub-ink)]">{cs.name}</span>
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                      {cs.score !== null ? `${cs.score} / ${cs.maxScore}` : "Not Assessed"}
                    </span>
                  </div>
                  {cs.explanation && <p className="text-[11px] text-slate-600">{cs.explanation}</p>}
                  {cs.deductionReasons.length > 0 && (
                    <p className="text-[10px] text-rose-700 font-semibold">
                      Deductions: {cs.deductionReasons.join("; ")}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Requirement Coverage Matrix */}
        {ideaView.requirementMappings.length > 0 && (
          <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
              <ListChecks className="h-3.5 w-3.5 text-slate-600" />
              <span className="text-xs font-bold text-[var(--hackhub-ink)]">Requirement Coverage Matrix</span>
            </div>
            <div className="divide-y divide-slate-100">
              {ideaView.requirementMappings.map((rm, i) => (
                <div key={`${rm.requirementId}-${i}`} className="p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                      {rm.requirementId}
                    </span>
                    <StatusPill status={rm.status} label={rm.status.replace(/_/g, " ")} />
                  </div>
                  {rm.description && <p className="text-xs font-semibold text-slate-800">{rm.description}</p>}
                  {rm.explanation && <p className="text-xs text-[var(--hackhub-ink)]">{rm.explanation}</p>}
                  {rm.evidenceSlides.length > 0 && (
                    <p className="text-[10px] font-mono text-blue-700">
                      Slides: {rm.evidenceSlides.join(", ")}
                    </p>
                  )}
                  {rm.evidencePassage && (
                    <p className="text-[10px] text-slate-500 italic bg-slate-50 p-1.5 rounded">
                      Evidence: {rm.evidencePassage}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Strengths & Weaknesses */}
        {(ideaView.strengths.length > 0 || ideaView.weaknesses.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ideaView.strengths.length > 0 && (
              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1">
                <span className="text-xs font-bold text-emerald-900 flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Strengths
                </span>
                <ul className="list-disc list-inside text-emerald-800 text-[11px] space-y-0.5">
                  {ideaView.strengths.map((s, idx) => <li key={idx}>{s}</li>)}
                </ul>
              </div>
            )}
            {ideaView.weaknesses.length > 0 && (
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-1">
                <span className="text-xs font-bold text-amber-900 flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Weaknesses &amp; Gaps
                </span>
                <ul className="list-disc list-inside text-amber-800 text-[11px] space-y-0.5">
                  {ideaView.weaknesses.map((w, idx) => <li key={idx}>{w}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!pu || pu.agent_status === "not_started") {
    return <p className="text-xs text-slate-500 italic text-center py-6">Problem understanding data not available.</p>;
  }

  return (
    <div className="space-y-4">
      {/* Problem Summary */}
      <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-xl text-xs space-y-2">
        <span className="font-bold text-blue-900 flex items-center gap-1"><Brain className="h-3.5 w-3.5" /> Problem Summary</span>
        <p className="text-blue-800">{pu.problem_summary}</p>
        {pu.target_users?.length > 0 && (
          <p className="text-[11px] text-blue-700"><strong>Target users:</strong> {pu.target_users.join(", ")}</p>
        )}
      </div>

      {/* Overall Alignment */}
      <div className="flex items-center gap-3 p-3 rounded-xl border-2 border-slate-200 bg-white">
        <span className="text-xs font-bold text-[var(--hackhub-ink)]">Overall Alignment:</span>
        <StatusPill status={pu.overall_alignment} label={pu.overall_alignment?.toUpperCase()} />
        <span className="text-[11px] text-slate-500 ml-auto">Confidence: {Math.round((pu.confidence || 0) * 100)}%</span>
      </div>

      {/* Requirement Checklist */}
      {pu.requirement_checklist?.length > 0 && (
        <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
            <ListChecks className="h-3.5 w-3.5 text-slate-600" />
            <span className="text-xs font-bold text-[var(--hackhub-ink)]">Requirement Checklist ({pu.requirement_checklist.length})</span>
          </div>
          <div className="divide-y divide-slate-100">
            {pu.requirement_checklist.map((req: any, i: number) => {
              const finding = pu.alignment_findings?.find((f: any) => f.requirement_id === req.id);
              return (
                <div key={i} className="p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{req.id}</span>
                      {req.is_mandatory && <span className="text-[9px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">MANDATORY</span>}
                    </div>
                    <p className="text-xs text-[var(--hackhub-ink)]">{req.description}</p>
                    {finding && <p className="text-[10px] text-slate-500">{finding.evidence}</p>}
                  </div>
                  {finding && <StatusPill status={finding.alignment} label={finding.alignment} />}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Missing Requirements */}
      {pu.missing_requirements?.length > 0 && (
        <div className="p-3 bg-rose-50/60 border border-rose-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-rose-900 flex items-center gap-1"><XCircle className="h-3.5 w-3.5" /> Missing Requirements</span>
          <ul className="list-disc list-inside text-rose-800 text-[11px] space-y-0.5">
            {pu.missing_requirements.map((m: string, i: number) => <li key={i}>{m}</li>)}
          </ul>
        </div>
      )}

      {/* Unsupported Claims */}
      {pu.unsupported_claims?.length > 0 && (
        <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-amber-900 flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> Unsupported Claims</span>
          <ul className="list-disc list-inside text-amber-800 text-[11px] space-y-0.5">
            {pu.unsupported_claims.map((c: string, i: number) => <li key={i}>{c}</li>)}
          </ul>
        </div>
      )}

      {/* Judge Questions */}
      {pu.judge_questions?.length > 0 && (
        <div className="p-3 bg-purple-50/60 border border-purple-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-purple-900 flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> Questions for Judge</span>
          <ul className="list-disc list-inside text-purple-800 text-[11px] space-y-0.5">
            {pu.judge_questions.map((q: string, i: number) => <li key={i}>{q}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}


// ── Code & Model Tab (Agent B) ─────────────────

function CodeTab({ report, ma }: { report: any; ma: any }) {
  const mc = ma?.modelCode;

  return (
    <div className="space-y-4">
      {/* Technical Summary */}
      {mc && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-2">
          <span className="font-bold text-slate-900 flex items-center gap-1"><Code2 className="h-3.5 w-3.5" /> Technical Summary</span>
          <p className="text-slate-700">{mc.technical_summary}</p>
          <div className="flex flex-wrap gap-2">
            {mc.detected_languages?.map((l: string) => (
              <span key={l} className="text-[10px] font-bold bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full border border-blue-200">{l}</span>
            ))}
            {mc.detected_frameworks?.map((f: string) => (
              <span key={f} className="text-[10px] font-bold bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full border border-purple-200">{f}</span>
            ))}
          </div>
        </div>
      )}

      {/* Feature Verification */}
      {mc?.verified_features?.length > 0 && (
        <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]">Feature Verification ({mc.verified_features.length})</span>
          </div>
          <div className="divide-y divide-slate-100">
            {mc.verified_features.map((vf: any, i: number) => (
              <div key={i} className="p-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-[var(--hackhub-ink)] truncate">{vf.feature}</p>
                  <p className="text-[10px] text-slate-500">{vf.evidence}</p>
                </div>
                <StatusPill status={vf.status} label={vf.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Static Analysis Findings */}
      {mc?.static_findings?.length > 0 && (
        <div className="space-y-2">
          <span className="text-xs font-bold text-[var(--hackhub-ink)] flex items-center gap-1">
            <Shield className="h-3.5 w-3.5" /> Static Analysis Findings ({mc.static_findings.length})
          </span>
          {mc.static_findings.map((sf: any, i: number) => (
            <div key={i} className={`p-3 rounded-xl border text-xs space-y-1 ${
              sf.severity === "critical" || sf.severity === "high" ? "bg-rose-50/60 border-rose-200" : "bg-amber-50/60 border-amber-200"
            }`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{sf.description}</span>
                <Badge tone={sf.severity === "critical" || sf.severity === "high" ? "danger" : "warning"}>{sf.severity}</Badge>
              </div>
              {sf.file_path && <p className="text-[10px] font-mono text-slate-500">{sf.file_path}</p>}
            </div>
          ))}
        </div>
      )}

      {/* ML Models */}
      {(report.algorithmAndModel?.modelsInspected?.length > 0 || mc?.ml_metrics?.length > 0) && (
        <div className="space-y-2">
          <span className="text-xs font-bold text-[var(--hackhub-ink)] flex items-center gap-1">
            <Cpu className="h-3.5 w-3.5" /> Algorithm & Model
          </span>
          {(report.algorithmAndModel?.modelsInspected || mc?.ml_metrics || []).map((model: any, idx: number) => (
            <div key={idx} className="p-4 border-2 border-slate-200 rounded-xl bg-white space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-slate-900">{model.name || model.model_name}</span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                  {model.architectureType || model.architecture_type}
                </span>
              </div>
              {(model.isMockOrHardcoded || model.is_mock) && (
                <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
                  <span className="font-bold flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5 text-rose-600" /> Mock Output Detected</span>
                  <p className="text-[11px]">{model.mockEvidence || model.mock_evidence}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Security Issues */}
      {mc?.security_issues?.length > 0 && (
        <div className="p-3 bg-rose-50/60 border border-rose-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-rose-900 flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5" /> Security Issues</span>
          <ul className="list-disc list-inside text-rose-800 text-[11px] space-y-0.5">
            {mc.security_issues.map((s: string, i: number) => <li key={i}>{s}</li>)}
          </ul>
        </div>
      )}

      {/* Fallback: Legacy Requirements Matrix */}
      {!mc && report.requirementsMatrix?.length > 0 && (
        <div className="divide-y divide-slate-100 border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden bg-white">
          {report.requirementsMatrix.map((item: any) => (
            <div key={item.requirementId} className="p-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{item.requirementId}</span>
                  <p className="text-xs font-semibold text-[var(--hackhub-ink)] mt-0.5">{item.originalRequirement}</p>
                </div>
                <StatusPill status={item.status} label={item.status} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


// ── UI & Prototype Tab (Agent C) ───────────────

function UITab({ report, ma }: { report: any; ma: any }) {
  const ui = ma?.uiPrototype;

  if (!ui || ui.agent_status === "not_applicable") {
    return (
      <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center">
        <Monitor className="h-6 w-6 text-slate-400 mx-auto mb-2" />
        No frontend code or demo URL detected. UI & Prototype evaluation not applicable.
      </div>
    );
  }

  if (ui.agent_status === "not_started") {
    return <p className="text-xs text-slate-500 italic text-center py-6">UI evaluation data not available.</p>;
  }

  return (
    <div className="space-y-4">
      {/* UI Summary */}
      <div className="p-4 bg-indigo-50/60 border border-indigo-200 rounded-xl text-xs space-y-2">
        <span className="font-bold text-indigo-900 flex items-center gap-1"><Monitor className="h-3.5 w-3.5" /> UI Summary</span>
        <p className="text-indigo-800">{ui.ui_summary}</p>
        <div className="flex gap-3 text-[10px]">
          <span className="font-semibold">Framework: <span className="font-mono text-indigo-600">{ui.frontend_framework || "unknown"}</span></span>
          {ui.demo_url && (
            <a href={ui.demo_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline flex items-center gap-1">
              <ExternalLink className="h-3 w-3" /> Demo
            </a>
          )}
        </div>
      </div>

      {/* UI Findings */}
      {ui.ui_findings?.length > 0 && (
        <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]">UI Criteria ({ui.ui_findings.length})</span>
          </div>
          <div className="divide-y divide-slate-100">
            {ui.ui_findings.map((uf: any, i: number) => (
              <div key={i} className="p-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[var(--hackhub-ink)]">{uf.criterion}</p>
                  <p className="text-[10px] text-slate-500">{uf.description}</p>
                </div>
                <StatusPill status={uf.status} label={uf.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Missing User Flows */}
      {ui.missing_user_flows?.length > 0 && (
        <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-amber-900">Missing User Flows</span>
          <ul className="list-disc list-inside text-amber-800 text-[11px] space-y-0.5">
            {ui.missing_user_flows.map((f: string, i: number) => <li key={i}>{f}</li>)}
          </ul>
        </div>
      )}

      {/* Accessibility */}
      {ui.accessibility_findings?.length > 0 && (
        <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-blue-900">Accessibility Findings</span>
          <ul className="list-disc list-inside text-blue-800 text-[11px] space-y-0.5">
            {ui.accessibility_findings.map((f: string, i: number) => <li key={i}>{f}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}


// ── Originality Tab ────────────────────────────

function OriginalityTab({ report, origReport, ma }: { report: any; origReport: any; ma: any }) {
  const orig = ma?.sharedOriginality || origReport;
  const isUnscored =
    report?.status === "failed" ||
    report?.status === "pending" ||
    report?.totalScore === null ||
    report?.totalScore === undefined ||
    report?.evaluationCompleteness === "not_assessed";
  const riskLevel = isUnscored
    ? "NOT_EVALUATED"
    : String(report.originality?.riskLevel || orig?.risk_level || orig?.riskLevel || "NOT_EVALUATED").toUpperCase();

  return (
    <div className="space-y-4">
      {/* Risk Level Banner */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-50 p-4 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
            <Fingerprint className="h-4 w-4 text-purple-600" /> Originality & Provenance Analysis
          </span>
          <Badge
            tone={
              riskLevel === "HIGH"
                ? "danger"
                : riskLevel === "MEDIUM"
                ? "warning"
                : riskLevel === "LOW"
                ? "success"
                : "muted"
            }
          >
            {riskLevel === "NOT_EVALUATED" ? "Not Evaluated" : `Risk: ${riskLevel}`}
          </Badge>
        </div>
        <p className="text-xs text-[var(--hackhub-ink)]/70">
          {riskLevel === "NOT_EVALUATED"
            ? "Originality analysis was not executed for this evaluation stage or failed document extraction."
            : orig?.risk_explanation ||
              origReport?.summary ||
              (typeof report.originality?.similarityPercentage === "number"
                ? `AST Shingle similarity score: ${report.originality.similarityPercentage}%.`
                : "No similarity metrics reported.")}
        </p>
      </div>

      {/* Methods Used */}
      {orig?.methods_used?.length > 0 && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
          <span className="font-bold text-slate-700">Methods Used:</span>
          <div className="flex flex-wrap gap-1.5 mt-1">
            {orig.methods_used.map((m: string, i: number) => (
              <span key={i} className="text-[10px] bg-white text-slate-600 px-2 py-0.5 rounded-full border border-slate-200">{m}</span>
            ))}
          </div>
        </div>
      )}

      {/* Sources Checked */}
      {orig?.sources_checked?.length > 0 && (
        <div className="border border-[var(--hackhub-ink)]/15 rounded-xl overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]">Sources Checked</span>
          </div>
          <div className="divide-y divide-slate-100">
            {orig.sources_checked.map((src: any, i: number) => (
              <div key={i} className="p-3 flex items-center justify-between text-xs">
                <span className="text-slate-700">{src.name || src.type}</span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  src.status === "completed" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-500 border-slate-200"
                }`}>{src.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Similarity Matches */}
      {orig?.matches?.length > 0 && (
        <div className="space-y-2">
          <span className="text-xs font-bold text-[var(--hackhub-ink)]">Similarity Matches ({orig.matches.length})</span>
          {orig.matches.map((match: any, i: number) => (
            <div key={i} className={`p-3 rounded-xl border text-xs space-y-1 ${
              match.similarity_score >= 70 ? "bg-rose-50/60 border-rose-200" : "bg-amber-50/60 border-amber-200"
            }`}>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px]">{match.source_file}</span>
                <span className="font-bold text-sm">{match.similarity_score}%</span>
              </div>
              <p className="text-[10px] text-slate-600">Matched: {match.matched_source} — {match.matched_file}</p>
              {match.is_boilerplate && <span className="text-[9px] text-slate-400">(boilerplate — likely framework scaffolding)</span>}
            </div>
          ))}
        </div>
      )}

      {/* Judge Questions */}
      {orig?.judge_questions?.length > 0 && (
        <div className="p-3 bg-purple-50/60 border border-purple-200 rounded-xl text-xs space-y-1">
          <span className="font-bold text-purple-900 flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> Follow-up Questions</span>
          <ul className="list-disc list-inside text-purple-800 text-[11px] space-y-0.5">
            {orig.judge_questions.map((q: string, i: number) => <li key={i}>{q}</li>)}
          </ul>
        </div>
      )}

      {/* Limitations */}
      {orig?.limitations?.length > 0 && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[10px] text-slate-500 space-y-0.5">
          <span className="font-semibold text-slate-600">Limitations:</span>
          {orig.limitations.map((l: string, i: number) => <p key={i}>• {l}</p>)}
        </div>
      )}
    </div>
  );
}


// ── Sandbox Tab ────────────────────────────────

function SandboxTab({ report, showLogs, setShowLogs }: { report: any; showLogs: boolean; setShowLogs: (v: boolean) => void }) {
  return (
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
        <Button size="sm" variant="outline" onClick={() => setShowLogs(!showLogs)} className="text-xs h-7 gap-1">
          {showLogs ? "Hide Logs" : "View Execution Logs"}
          <ChevronDown className={`h-3 w-3 transition-transform ${showLogs ? "rotate-180" : ""}`} />
        </Button>
      </div>

      {report.buildAndExecution?.commandsExecuted?.length > 0 ? (
        <div className="space-y-2">
          {report.buildAndExecution.commandsExecuted.map((cmd: any, idx: number) => (
            <div key={idx} className="p-3 bg-slate-900 text-slate-100 rounded-xl font-mono text-xs space-y-1">
              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                <span className="flex items-center gap-1.5 text-emerald-400">$ {cmd.command}</span>
                <span className={cmd.exitCode === 0 ? "text-emerald-400" : "text-rose-400"}>
                  exit: {cmd.exitCode} ({cmd.durationMs}ms)
                </span>
              </div>
              {showLogs && cmd.stdoutSnippet && (
                <pre className="text-[11px] text-slate-300 whitespace-pre-wrap max-h-32 overflow-y-auto bg-black/40 p-2 rounded">{cmd.stdoutSnippet}</pre>
              )}
              {showLogs && cmd.stderrSnippet && (
                <pre className="text-[11px] text-rose-300 whitespace-pre-wrap max-h-32 overflow-y-auto bg-rose-950/40 p-2 rounded">{cmd.stderrSnippet}</pre>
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
  );
}


// ── Findings Tab ───────────────────────────────

function FindingsTab({ report }: { report: any }) {
  return (
    <div className="space-y-3">
      {report.findings?.length > 0 ? (
        <div className="space-y-2">
          {report.findings.map((f: any) => (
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
                <Badge tone={f.severity === "CRITICAL" || f.severity === "HIGH" ? "danger" : f.severity === "MEDIUM" ? "warning" : "info"}>
                  {f.severity}
                </Badge>
              </div>
              <p className="text-[11px] text-slate-700">{f.description}</p>
              {f.supportingEvidence && (
                <p className="text-[10px] font-mono text-slate-600 bg-white/70 p-1.5 rounded border border-slate-200">{f.supportingEvidence}</p>
              )}
              <p className="text-[10px] text-slate-500 italic"><strong>Judge Action:</strong> {f.recommendedReview}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 text-center font-medium">
          No anomalies, placeholders, or critical issues flagged.
        </div>
      )}
    </div>
  );
}
