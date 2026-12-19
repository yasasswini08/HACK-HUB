import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  GitBranch,
  Layers,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  Terminal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { evaluationCenterApi, type EvaluationCenterRow } from "@/api/evaluationCenter";
import { mentorshipApi } from "@/api/mentorship";
import { cn } from "@/lib/utils";

type Round2Tab =
  | "summary"
  | "repo"
  | "execution"
  | "security"
  | "agents"
  | "mentor";

interface Round2AIReportModalProps {
  open: boolean;
  onClose: () => void;
  hackathonId: string;
  roundNumber?: number;
  row: EvaluationCenterRow | null;
  onRetryTeam: (teamId: string) => void;
  retrying?: boolean;
}

const SOURCE_LABELS: Record<string, { label: string; className: string }> = {
  verified_execution: {
    label: "Verified Execution",
    className: "bg-emerald-50 text-emerald-800 border-emerald-300",
  },
  static_code_analysis: {
    label: "Static Code",
    className: "bg-sky-50 text-sky-800 border-sky-300",
  },
  ai_agent: {
    label: "AI Agent",
    className: "bg-violet-50 text-violet-800 border-violet-300",
  },
  mentor_observation: {
    label: "Mentor Observation (Non-Scoring)",
    className: "bg-amber-50 text-amber-900 border-amber-300",
  },
  team_submission: {
    label: "Team Submission",
    className: "bg-slate-100 text-slate-700 border-slate-300",
  },
};

function SourceBadge({ source }: { source?: string }) {
  const key = source || "ai_agent";
  const cfg = SOURCE_LABELS[key] || {
    label: key.replace(/_/g, " "),
    className: "bg-slate-100 text-slate-700 border-slate-300",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border",
        cfg.className
      )}
    >
      {cfg.label}
    </span>
  );
}

function statusTone(status?: string | null): "success" | "warning" | "danger" | "muted" {
  const s = String(status || "").toLowerCase();
  if (["completed", "passed", "success", "healthy", "verified", "implemented", "aligned", "advance"].includes(s)) {
    return "success";
  }
  if (["partial", "partial_unverified_execution", "partial_review", "needs_review", "hold", "warning", "stubbed", "partial_success", "not_verified", "running", "queued"].includes(s)) {
    return "warning";
  }
  if (["failed", "error", "critical", "high", "missing", "unhealthy", "reject", "unrelated", "insufficient_evidence"].includes(s)) {
    return "danger";
  }
  return "muted";
}

function FindingsList({
  items,
  emptyLabel,
}: {
  items: any[];
  emptyLabel: string;
}) {
  if (!Array.isArray(items) || items.length === 0) {
    return <p className="text-xs text-slate-500">{emptyLabel}</p>;
  }
  return (
    <ul className="space-y-2">
      {items.map((item, idx) => {
        if (typeof item === "string") {
          return (
            <li
              key={idx}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
            >
              {item}
            </li>
          );
        }
        return (
          <li
            key={idx}
            className="rounded-lg border border-slate-200 bg-white p-3 space-y-1 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#1F2937]">{item.title || item.message || "Finding"}</span>
              <div className="flex items-center gap-1.5">
                {item.severity && item.severity !== "info" && (
                  <Badge tone={statusTone(item.severity)}>{String(item.severity).toUpperCase()}</Badge>
                )}
                <SourceBadge source={item.evidenceSource} />
              </div>
            </div>
            {(item.detail || item.description) && (
              <p className="text-slate-600 leading-relaxed">{item.detail || item.description}</p>
            )}
            {item.fileRef && (
              <p className="font-mono text-[10px] text-[#0284C7]">{item.fileRef}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Round2AIReportModal({
  open,
  onClose,
  hackathonId,
  roundNumber = 2,
  row,
  onRetryTeam,
  retrying,
}: Round2AIReportModalProps) {
  const [activeTab, setActiveTab] = useState<Round2Tab>("summary");
  const [liveLogs, setLiveLogs] = useState<Array<{ timestamp?: string; stage?: string; level?: string; message: string }>>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsLoaded, setLogsLoaded] = useState(false);

  useEffect(() => {
    setActiveTab("summary");
    setLiveLogs([]);
    setLogsLoaded(false);
  }, [row?.teamId, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleLoadFullLogs = async () => {
    if (!row?.teamId) return;
    setLogsLoading(true);
    try {
      const res = await evaluationCenterApi.getTeamExecutionLogs(hackathonId, row.teamId, roundNumber);
      setLiveLogs(res.logs || []);
      setLogsLoaded(true);
    } catch {
      setLiveLogs([]);
      setLogsLoaded(true);
    } finally {
      setLogsLoading(false);
    }
  };

  if (!open || !row) return null;

  const r2 = row.round2Report || {};
  const sec1 = r2["1_executiveSummary"] || {};
  const sec2 = r2["2_repositoryOverview"] || {};
  const sec3 = r2["3_buildEnvironmentReport"] || {};
  const sec4 = r2["4_runtimeHealthReport"] || {};
  const sec5 = r2["5_automatedTestAnalysis"] || {};
  const sec6: any[] = Array.isArray(r2["6_featureVerificationMatrix"])
    ? r2["6_featureVerificationMatrix"]
    : row.claimedVsImplementedMatrix || [];
  const sec7 = r2["7_problemStatementAlignment"] || row.problemAlignment || {};
  const sec8 = r2["8_codeQualityAssessment"] || {};
  const sec9 = r2["9_architectureReview"] || {};
  const sec10 = r2["10_securityFindings"] || {};
  const sec11 = r2["11_executionEvidenceAndScreenshots"] || {};
  const sec12 = r2["12_agentAnalysisBreakdown"] || {};
  const sec13 = r2["13_mentorObservationsAndAttribution"] || row.mentorFeedbackUsed || {};
  const sec14 = r2["14_rubricBreakdownAndRecommendations"] || {};

  const criterionScores: any[] = Array.isArray(sec14.criterionScores)
    ? sec14.criterionScores
    : row.criterionScores || [];
  const teamTests = sec5.teamTests || {};
  const smokeTests = sec5.smokeTests || {};
  const agents: any[] = Array.isArray(sec12.agents) ? sec12.agents : [];
  const disagreements: string[] = Array.isArray(sec12.disagreements) ? sec12.disagreements : [];
  const completeness =
    sec1.evaluationCompleteness || row.evaluationCompleteness || "full";
  const scoredMax = sec14.scoredMax ?? sec1.scoredMax ?? row.scoredMax ?? 100;
  const unverifiedMax = sec14.unverifiedMax ?? row.unverifiedMax ?? 0;
  const coveragePct = sec14.verifiedCoveragePct ?? row.verifiedCoveragePct ?? 100;
  const repoUrl = sec2.githubLink || row.githubLink || "";
  const commitSha = sec2.commitSha || row.commitSha || "";
  const branch = sec2.branch || row.branch || "";
  const attrSummary = sec14.sourceAttributionSummary || row.sourceAttributionSummary || {};
  const displayLogs =
    logsLoaded && liveLogs.length > 0
      ? liveLogs
      : Array.isArray(sec11.logExcerpt)
        ? sec11.logExcerpt
        : [];

  const tabs: Array<{ id: Round2Tab; label: string; icon: typeof Sparkles }> = [
    { id: "summary", label: "Summary & Rubric", icon: Target },
    { id: "repo", label: "Repo & Architecture", icon: GitBranch },
    { id: "execution", label: "Execution & Tests", icon: Terminal },
    { id: "security", label: "Security & Quality", icon: ShieldAlert },
    { id: "agents", label: "8 Agents & Claims", icon: Cpu },
    { id: "mentor", label: "Mentor Observations", icon: MessageSquareText },
  ];

  const modal = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-[2px]">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] shadow-[6px_6px_0_var(--hackhub-ink)]">
        {/* Top Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-[var(--hackhub-ink)] bg-white px-5 py-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#FF6534]" />
              <h2 className="text-base sm:text-lg font-extrabold text-[#1F2937] font-[var(--font-display)] truncate">
                {row.teamName} — {row.projectTitle}
              </h2>
              <Badge tone={statusTone(completeness)}>
                {completeness === "partial_unverified_execution"
                  ? "Partial (Unverified Execution)"
                  : completeness === "insufficient_evidence"
                    ? "Insufficient Evidence"
                    : "Verified Report"}
              </Badge>
              {row.recommendation && (
                <Badge tone={statusTone(row.recommendation)}>
                  {String(row.recommendation).replace(/_/g, " ").toUpperCase()}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
              {repoUrl && (
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#0284C7] hover:underline"
                >
                  <GitBranch className="h-3 w-3" />
                  {repoUrl.replace(/^https?:\/\/github\.com\//, "")}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {branch && (
                <span className="font-mono">
                  Branch: <strong>{branch}</strong>
                </span>
              )}
              {commitSha && (
                <span className="font-mono">
                  Commit: <strong>{commitSha.slice(0, 10)}</strong>
                </span>
              )}
              <span>
                Score:{" "}
                <strong className="text-[#1F2937]">
                  {row.overallScore !== null && row.overallScore !== undefined
                    ? `${row.overallScore}/${scoredMax}`
                    : "—"}
                </strong>
                {unverifiedMax > 0 && (
                  <span className="text-amber-700 font-semibold">
                    {" "}
                    (Partial · {unverifiedMax} pts unverified · {Math.round(coveragePct)}% coverage)
                  </span>
                )}
              </span>
              {row.confidence !== null && row.confidence !== undefined && (
                <span>
                  Confidence: <strong>{Math.round(row.confidence * 100)}%</strong>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={retrying}
              onClick={() => onRetryTeam(row.teamId)}
              className="border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold"
            >
              {retrying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
              )}
              Retry Execution &amp; AI
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-[var(--hackhub-ink)] bg-white hover:bg-slate-100"
            >
              <X className="h-4 w-4 text-[#1F2937]" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b-2 border-[var(--hackhub-ink)]/15 bg-white px-5 py-2.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold border-2 transition-all",
                  active
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#F0F9FF]"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: SUMMARY & RUBRIC (Sections 1, 7, 14) */}
          {activeTab === "summary" && (
            <div className="space-y-4">
              {/* Section 1: Executive Summary */}
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2937]">
                    1. Executive Summary
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(attrSummary).map(([k, v]) =>
                      Number(v) > 0 ? (
                        <span
                          key={k}
                          className="rounded-full bg-slate-100 border border-slate-300 px-2 py-0.5 text-[10px] font-bold text-slate-700"
                        >
                          {k.replace(/_/g, " ")}: {String(v)}
                        </span>
                      ) : null
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {sec1.summary || row.overallFeedback || "No executive summary recorded."}
                </p>
              </div>

              {/* Section 7: Problem Statement Alignment */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                    <Target className="h-4 w-4 text-[#0284C7]" />
                    7. Problem Statement Alignment
                  </h3>
                  <Badge tone={statusTone(sec7.overallRelevance || sec7.verdict)}>
                    {String(sec7.overallRelevance || sec7.verdict || "assessed").replace(/_/g, " ")}
                    {sec7.alignmentScore !== undefined ? ` · ${sec7.alignmentScore}/100` : ""}
                  </Badge>
                </div>
                {row.assignedProblem && (
                  <p className="text-xs text-slate-600">
                    <strong>Assigned Problem:</strong>{" "}
                    {row.assignedProblem.code ? `[${row.assignedProblem.code}] ` : ""}
                    {row.assignedProblem.title}
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                    <p className="font-bold text-emerald-900 mb-1">Addressed Requirements / Aligned Aspects</p>
                    {(sec7.addressedRequirements || sec7.alignedAspects || []).length > 0 ? (
                      <ul className="list-disc pl-4 space-y-0.5 text-emerald-900">
                        {(sec7.addressedRequirements || sec7.alignedAspects || []).map((r: string, i: number) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-500">None explicitly verified.</p>
                    )}
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                    <p className="font-bold text-amber-900 mb-1">Missing / Gap Requirements</p>
                    {(sec7.missingRequirements || sec7.missedRequirements || []).length > 0 ? (
                      <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                        {(sec7.missingRequirements || sec7.missedRequirements || []).map(
                          (r: string, i: number) => (
                            <li key={i}>{r}</li>
                          )
                        )}
                      </ul>
                    ) : (
                      <p className="text-emerald-800">No major gaps detected.</p>
                    )}
                  </div>
                </div>
                {sec7.summary && (
                  <p className="text-xs text-slate-700 leading-relaxed">{sec7.summary}</p>
                )}
                {Array.isArray(sec7.contradictions) && sec7.contradictions.length > 0 && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900">
                    <p className="font-bold mb-1">Alignment Contradictions</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {sec7.contradictions.map((c: string, i: number) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Section 14: Rubric Breakdown */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-[#1F2937]">
                  14. Rubric Breakdown &amp; Recommendations
                </h3>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Criterion</th>
                        <th className="py-2 px-3">Score</th>
                        <th className="py-2 px-3">Weight</th>
                        <th className="py-2 px-3">Verification Basis</th>
                        <th className="py-2 px-3">Evidence / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {criterionScores.map((c, idx) => {
                        const unverified = c.score === null || c.score === undefined || c.verified === false;
                        return (
                          <tr key={`${c.criterionKey || c.key || idx}`}>
                            <td className="py-2 px-3 font-bold text-[#1F2937]">
                              {c.criterionName || c.key || `Criterion ${idx + 1}`}
                            </td>
                            <td className="py-2 px-3 font-extrabold whitespace-nowrap">
                              {unverified ? (
                                <Badge tone="warning">Unverified</Badge>
                              ) : (
                                <span>
                                  {c.score} / {c.maxScore ?? 10}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-600">{c.weight ? `${c.weight}%` : "—"}</td>
                            <td className="py-2 px-3 space-y-1">
                              <SourceBadge source={c.evidenceSource} />
                              {c.evaluationBasis && (
                                <p className="text-[10px] text-slate-500">
                                  {String(c.evaluationBasis).replace(/_/g, " ")}
                                </p>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-600 max-w-sm">
                              <p>{c.feedback || "—"}</p>
                              {Array.isArray(c.limitations) && c.limitations.length > 0 && (
                                <p className="text-[10px] text-amber-700 mt-0.5">
                                  Limitations: {c.limitations.join("; ")}
                                </p>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                    <h4 className="text-xs font-extrabold text-emerald-900 flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Key Strengths
                    </h4>
                    <FindingsList
                      items={sec14.keyStrengths || row.strengths || []}
                      emptyLabel="No verified strengths recorded."
                    />
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-2">
                    <h4 className="text-xs font-extrabold text-rose-900 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" /> Critical Issues
                    </h4>
                    <FindingsList
                      items={sec14.criticalIssues || row.weaknesses || []}
                      emptyLabel="No critical issues flagged."
                    />
                  </div>
                  <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 space-y-2">
                    <h4 className="text-xs font-extrabold text-sky-900 flex items-center gap-1">
                      <Sparkles className="h-3.5 w-3.5" /> Actionable Suggestions
                    </h4>
                    <FindingsList
                      items={sec14.actionableSuggestions || row.improvementSuggestions || []}
                      emptyLabel="No suggestions recorded."
                    />
                  </div>
                </div>
                {Array.isArray(sec14.missingFeatures) && sec14.missingFeatures.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs">
                    <p className="font-extrabold text-amber-900 mb-1">Missing Features</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                      {sec14.missingFeatures.map((mf: string, i: number) => (
                        <li key={i}>{mf}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {Array.isArray(sec14.evidenceReferences) && sec14.evidenceReferences.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p className="font-bold text-slate-700 mb-1">Evidence References</p>
                    <p className="text-slate-600 font-mono text-[11px]">
                      {sec14.evidenceReferences.join(" · ")}
                    </p>
                  </div>
                )}
                {sec14.disclaimer && (
                  <p className="text-[10px] text-slate-500 italic">{sec14.disclaimer}</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: REPO & ARCHITECTURE (Sections 2, 9) */}
          {activeTab === "repo" && (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3 text-xs">
                <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                  <GitBranch className="h-4 w-4 text-[#0284C7]" /> 2. Repository Overview
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <p className="text-[10px] uppercase font-bold text-slate-500">Total Files</p>
                    <p className="text-base font-extrabold text-[#1F2937]">{sec2.totalFiles ?? 0}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <p className="text-[10px] uppercase font-bold text-slate-500">Lines of Code</p>
                    <p className="text-base font-extrabold text-[#1F2937]">{sec2.totalLinesOfCode ?? 0}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <p className="text-[10px] uppercase font-bold text-slate-500">Visibility</p>
                    <p className="text-base font-extrabold text-[#1F2937] capitalize">
                      {sec2.visibility || "public"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <p className="text-[10px] uppercase font-bold text-slate-500">Package Mgrs</p>
                    <p className="text-sm font-bold text-[#1F2937]">
                      {(sec2.packageManagers || []).join(", ") || "—"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className="font-bold text-slate-600 mr-1">Frameworks:</span>
                  {(sec2.frameworks || []).length > 0 ? (
                    (sec2.frameworks || []).map((f: string) => (
                      <Badge key={f} tone="info">
                        {f}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-slate-400">None detected</span>
                  )}
                </div>
                {(sec2.envRequiredKeys || []).length > 0 && (
                  <div className="space-y-1">
                    <p className="font-bold text-slate-600">Required Env Keys (names only):</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(sec2.envRequiredKeys || []).map((k: string) => (
                        <code
                          key={k}
                          className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] text-amber-900"
                        >
                          {k}
                        </code>
                      ))}
                    </div>
                  </div>
                )}
                {(sec2.directoryTreeSample || []).length > 0 && (
                  <div>
                    <p className="font-bold text-slate-600 mb-1">Directory Tree Sample</p>
                    <pre className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-slate-900 p-3 text-[11px] text-emerald-300 font-mono">
                      {(sec2.directoryTreeSample || []).join("\n")}
                    </pre>
                  </div>
                )}
              </div>

              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3 text-xs">
                <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                  <Layers className="h-4 w-4 text-[#0284C7]" /> 9. Technical Architecture Review
                </h3>
                <p className="text-slate-700 leading-relaxed">
                  {sec9.summary || sec9.assessment || `Detected ${sec9.layersDetected ?? 0} architectural layer(s) with ${(sec9.routeFiles || []).length} route file(s) and ${(sec9.modelFiles || []).length} model file(s).`}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {sec9.hasFrontend && <Badge tone="info">Frontend Layer</Badge>}
                  {sec9.hasBackend && <Badge tone="info">Backend Layer</Badge>}
                  {sec9.hasDatabaseLayer && <Badge tone="info">Database Layer</Badge>}
                  {Array.isArray(sec9.components) && sec9.components.map((comp: string, i: number) => (
                    <Badge key={i} tone="muted">{comp}</Badge>
                  ))}
                </div>
                {(Array.isArray(sec9.routeFiles) && sec9.routeFiles.length > 0) && (
                  <p className="text-[11px] font-mono text-slate-600">
                    Routes: {sec9.routeFiles.join(", ")}
                  </p>
                )}
                {(Array.isArray(sec9.modelFiles) && sec9.modelFiles.length > 0) && (
                  <p className="text-[11px] font-mono text-slate-600">
                    Models: {sec9.modelFiles.join(", ")}
                  </p>
                )}
                <FindingsList items={sec9.findings || sec9.recommendations || []} emptyLabel="No architectural notes recorded." />
              </div>
            </div>
          )}

          {/* TAB 3: EXECUTION & TESTS (Sections 3, 4, 5, 11) */}
          {activeTab === "execution" && (
            <div className="space-y-4 text-xs">
              {/* Section 3: Build Environment */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                    <Terminal className="h-4 w-4 text-[#0284C7]" /> 3. Build Environment Report
                  </h3>
                  <Badge tone="info">
                    {typeof sec3.detectedRuntime === "object" && sec3.detectedRuntime
                      ? sec3.detectedRuntime.runtime || sec3.detectedRuntime.name || sec3.detectedRuntime.language || "Runtime detected"
                      : sec3.detectedRuntime || "Runtime unknown"}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="font-bold text-slate-600 mb-1">Dependency Install</p>
                    <Badge tone={statusTone(sec3.installResult?.status)}>
                      {sec3.installResult?.status || "not_run"}
                    </Badge>
                    {(sec3.installResult?.error || (sec3.installResult?.errors || []).length > 0) && (
                      <p className="text-[11px] text-rose-700 mt-1">
                        {sec3.installResult.error || sec3.installResult.errors.join("; ")}
                      </p>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="font-bold text-slate-600 mb-1">Build Step</p>
                    <Badge tone={statusTone(sec3.buildResult?.status)}>
                      {sec3.buildResult?.status || "not_run"}
                    </Badge>
                    {(sec3.buildResult?.error || (sec3.buildResult?.errors || []).length > 0) && (
                      <p className="text-[11px] text-rose-700 mt-1">
                        {sec3.buildResult.error || sec3.buildResult.errors.join("; ")}
                      </p>
                    )}
                  </div>
                </div>
                {Array.isArray(sec3.limitations) && sec3.limitations.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                    <p className="font-bold mb-1">Execution Limitations / Sandbox Notes</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {sec3.limitations.map((l: string, i: number) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Section 4: Runtime Health */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                    <Activity className="h-4 w-4 text-[#0284C7]" /> 4. Runtime Health &amp; API Probes
                  </h3>
                  <Badge tone={statusTone(sec4.healthCheckStatus || sec4.status)}>
                    {String(sec4.healthCheckStatus || sec4.status || "not_run").replace(/_/g, " ")}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-4 text-[11px] text-slate-600">
                  <span>Port: <strong>{sec4.port ?? "—"}</strong></span>
                  <span>Startup: <strong>{sec4.startupDurationMs ? `${sec4.startupDurationMs}ms` : "—"}</strong></span>
                  {sec4.demoLink && (
                    <a
                      href={sec4.demoLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#0284C7] hover:underline font-mono"
                    >
                      Demo: {sec4.demoLink}
                    </a>
                  )}
                </div>
                {Array.isArray(sec4.apiProbes) && sec4.apiProbes.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 uppercase text-[10px] font-bold text-slate-500">
                        <tr>
                          <th className="py-1.5 px-2.5">Endpoint</th>
                          <th className="py-1.5 px-2.5">Status Code</th>
                          <th className="py-1.5 px-2.5">Healthy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sec4.apiProbes.map((p: any, i: number) => (
                          <tr key={i}>
                            <td className="py-1.5 px-2.5 font-mono">{p.path || p.url}</td>
                            <td className="py-1.5 px-2.5 font-mono">{p.statusCode ?? "—"}</td>
                            <td className="py-1.5 px-2.5">
                              <Badge tone={p.ok || p.healthy ? "success" : "warning"}>
                                {p.ok || p.healthy ? "OK" : "Failed"}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Section 5: Automated Test Analysis (explicitly separated) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#1F2937]">5a. Team Test Suite</h3>
                    <Badge tone={statusTone(teamTests.status)}>{teamTests.status || "not_run"}</Badge>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Framework: <strong>{teamTests.framework || "none"}</strong> · Total:{" "}
                    <strong>{teamTests.total ?? 0}</strong> · Passed:{" "}
                    <strong className="text-emerald-700">{teamTests.passed ?? 0}</strong> · Failed:{" "}
                    <strong className="text-rose-700">{teamTests.failed ?? 0}</strong> · Skipped:{" "}
                    <strong>{teamTests.skipped ?? 0}</strong>
                  </p>
                  {teamTests.total === 0 && (
                    <p className="text-[11px] text-amber-700 font-semibold">
                      No team-authored automated test results were executed.
                    </p>
                  )}
                </div>
                <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#1F2937]">
                      5b. HackHub Safe Smoke Probes
                    </h3>
                    <Badge tone="info">hackhub_smoke_probe</Badge>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Independent safe probes — never counted as team-authored tests.
                  </p>
                  <p className="text-[11px] text-slate-700">
                    Status: <strong>{smokeTests.status || "not_run"}</strong>
                    {typeof smokeTests.passed === "number" ? ` · Passed: ${smokeTests.passed}/${smokeTests.total ?? smokeTests.passed}` : ""}
                  </p>
                </div>
              </div>

              {/* Section 11: Logs & Evidence */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2937]">
                    11. Execution Evidence &amp; Sandbox Logs
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={logsLoading}
                    onClick={handleLoadFullLogs}
                  >
                    {logsLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                    ) : (
                      <Terminal className="h-3.5 w-3.5 mr-1" />
                    )}
                    {logsLoaded ? "Reload Full Logs" : "Load Full Execution Logs"}
                  </Button>
                </div>
                {Array.isArray(sec11.screenshots) && sec11.screenshots.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {sec11.screenshots.map((shot: any, idx: number) => {
                      const src = shot.dataBase64 ? `data:image/png;base64,${shot.dataBase64}` : shot.url;
                      if (!src) return null;
                      return (
                        <figure key={idx} className="rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                          <img src={src} alt={shot.caption || shot.name || `Screenshot ${idx + 1}`} className="w-full h-32 object-cover" />
                          {(shot.caption || shot.name) && (
                            <figcaption className="px-2 py-1 text-[10px] text-slate-600 truncate">
                              {shot.caption || shot.name}
                            </figcaption>
                          )}
                        </figure>
                      );
                    })}
                  </div>
                )}
                {Array.isArray(sec11.limitations) && sec11.limitations.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                    <strong>Limitations:</strong> {sec11.limitations.join("; ")}
                  </div>
                )}
                {displayLogs.length > 0 ? (
                  <pre className="max-h-64 overflow-y-auto rounded-lg border border-slate-300 bg-slate-950 p-3 text-[11px] font-mono text-slate-200 whitespace-pre-wrap">
                    {displayLogs
                      .map(
                        (l: any) =>
                          `[${l.stage || "run"}][${l.level || "info"}] ${l.message}`
                      )
                      .join("\n")}
                  </pre>
                ) : (
                  <p className="text-slate-500">No execution logs captured yet.</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SECURITY & QUALITY (Sections 8, 10) */}
          {activeTab === "security" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                    <Code2 className="h-4 w-4 text-[#0284C7]" /> 8. Code Quality Assessment
                  </h3>
                  {sec8.score !== undefined && <Badge tone="info">{sec8.score}/100</Badge>}
                </div>
                <p className="text-slate-700 leading-relaxed">
                  {sec8.summary ||
                    `Inspected ${sec8.inspectedCodeFiles ?? 0} code file(s): ${sec8.modulesWithErrorHandling ?? 0} with error handling, ${sec8.modulesWithValidation ?? 0} with validation, ${sec8.todoAndFixmeCount ?? 0} TODO/FIXME marker(s).`}
                </p>
                {Array.isArray(sec8.stubFiles) && sec8.stubFiles.length > 0 && (
                  <p className="text-[11px] text-amber-800">
                    <strong>Stub/Mock Files:</strong> <span className="font-mono">{sec8.stubFiles.join(", ")}</span>
                  </p>
                )}
                <FindingsList items={sec8.findings || sec8.issues || []} emptyLabel="No code quality issues recorded." />
              </div>

              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-rose-600" /> 10. Security Findings
                  </h3>
                  {sec10.riskLevel && (
                    <Badge tone={statusTone(sec10.riskLevel)}>
                      Risk: {String(sec10.riskLevel).toUpperCase()}
                    </Badge>
                  )}
                </div>
                {Array.isArray(sec10.committedSecretFiles) && sec10.committedSecretFiles.length > 0 && (
                  <div className="rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-rose-900">
                    <strong>Committed Secret Files:</strong>{" "}
                    <span className="font-mono">{sec10.committedSecretFiles.join(", ")}</span>
                  </div>
                )}
                <FindingsList
                  items={sec10.findings || sec10.issues || []}
                  emptyLabel="No security vulnerabilities flagged by static scan."
                />
              </div>
            </div>
          )}

          {/* TAB 5: 8 AGENTS & CLAIMS MATRIX (Sections 6, 12) */}
          {activeTab === "agents" && (
            <div className="space-y-4 text-xs">
              {/* Section 6: Claimed vs Implemented vs Executed vs Tested */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-[#1F2937]">
                  6. Claimed vs Implemented vs Executed vs Tested Matrix
                </h3>
                {sec6.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                        <tr>
                          <th className="py-2 px-3">Feature</th>
                          <th className="py-2 px-3">Claimed</th>
                          <th className="py-2 px-3">Implemented</th>
                          <th className="py-2 px-3">Executed</th>
                          <th className="py-2 px-3">Tested</th>
                          <th className="py-2 px-3">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sec6.map((item: any, idx: number) => (
                          <tr key={idx}>
                            <td className="py-2 px-3 font-bold text-[#1F2937]">{item.feature}</td>
                            <td className="py-2 px-3">
                              <Badge tone={item.claimedInDocs ? "info" : "muted"}>
                                {item.claimedInDocs ? "Yes" : "No"}
                              </Badge>
                            </td>
                            <td className="py-2 px-3">
                              <Badge tone={statusTone(item.implementedInCode)}>
                                {item.implementedInCode}
                              </Badge>
                            </td>
                            <td className="py-2 px-3">
                              <Badge tone={statusTone(item.executedInRuntime)}>
                                {String(item.executedInRuntime || "not_verified").replace(/_/g, " ")}
                              </Badge>
                            </td>
                            <td className="py-2 px-3">
                              <Badge tone={statusTone(item.coveredByTests)}>
                                {item.coveredByTests || "none"}
                              </Badge>
                            </td>
                            <td className="py-2 px-3 text-slate-600">{item.evidence || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-slate-500">No feature matrix items recorded.</p>
                )}
              </div>

              {/* Section 12: 8 Specialized Agents */}
              <div className="rounded-xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                  <Cpu className="h-4 w-4 text-[#0284C7]" /> 12. 8-Agent Evaluation Breakdown
                </h3>
                {disagreements.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                    <p className="font-bold mb-1">Agent Disagreements Flagged</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {disagreements.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {agents.map((ag: any, idx: number) => (
                    <div
                      key={ag.agentName || idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-extrabold text-[#1F2937]">{ag.agentName}</span>
                        <div className="flex items-center gap-1.5">
                          {ag.score !== null && ag.score !== undefined && (
                            <Badge tone="info">{ag.score}/100</Badge>
                          )}
                          <Badge tone={statusTone(ag.status)}>{ag.status}</Badge>
                        </div>
                      </div>
                      <p className="text-[11px] font-semibold text-slate-500">{ag.role}</p>
                      <p className="text-slate-700 leading-relaxed">{ag.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: MENTOR OBSERVATIONS (Section 13) */}
          {activeTab === "mentor" && (
            <div className="rounded-xl border-2 border-amber-300 bg-white p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-[#1F2937] flex items-center gap-1.5">
                  <MessageSquareText className="h-4 w-4 text-amber-600" />
                  13. Mentor Observations &amp; Source Attribution
                </h3>
                <SourceBadge source="mentor_observation" />
              </div>
              <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                {sec13.nonScoringNotice ||
                  "Mentor observations provide non-scoring qualitative context only. Mentors cannot assign scores, rank teams, or modify qualification decisions."}
              </p>
              {Array.isArray(sec13.corroboratedPoints) && sec13.corroboratedPoints.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-1">
                  <p className="font-bold text-emerald-900">Corroborated With Repository / Execution</p>
                  {sec13.corroboratedPoints.map((cp: any, idx: number) => (
                    <p key={idx} className="text-[11px] text-emerald-900">
                      <strong>{cp.mentorName}:</strong> {cp.note}
                    </p>
                  ))}
                </div>
              )}
              {Array.isArray(sec13.observations) && sec13.observations.length > 0 ? (
                <div className="space-y-2.5">
                  {sec13.observations.map((obs: any, i: number) => (
                    <div
                      key={i}
                      className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#1F2937]">
                          {obs.mentorName || "Assigned Mentor"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {typeof obs.corroboratedByRepoOrExecution === "boolean" && (
                            <Badge tone={obs.corroboratedByRepoOrExecution ? "success" : "muted"}>
                              {obs.corroboratedByRepoOrExecution ? "Corroborated" : "Advisory Only"}
                            </Badge>
                          )}
                          <Badge tone="warning">
                            {(obs.category || "observation").replace(/_/g, " ")}
                          </Badge>
                        </div>
                      </div>
                      <p className="text-slate-700">{obs.feedbackText || obs.summary}</p>
                      {obs.concerns && (
                        <p className="text-rose-800">
                          <strong>Concerns:</strong> {obs.concerns}
                        </p>
                      )}
                      {obs.suggestions && (
                        <p className="text-emerald-800">
                          <strong>Suggestions:</strong> {obs.suggestions}
                        </p>
                      )}
                      {Array.isArray(obs.attachments) && obs.attachments.length > 0 && (
                        <div className="pt-1 flex flex-wrap gap-1.5">
                          {obs.attachments.map((att: any, ai: number) => (
                            att.attachmentId && obs.feedbackId ? (
                              <button
                                key={ai}
                                type="button"
                                onClick={async () => {
                                  try {
                                    const blob = await mentorshipApi.downloadMentorAttachmentBlob(
                                      obs.feedbackId,
                                      att.attachmentId
                                    );
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement("a");
                                    a.href = url;
                                    a.download = att.fileName || "mentor-attachment";
                                    document.body.appendChild(a);
                                    a.click();
                                    a.remove();
                                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                                  } catch {
                                    // Keep UI stable if attachment is unavailable
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-300 px-2.5 py-0.5 text-[10px] font-bold text-[#0284C7] hover:bg-sky-50"
                              >
                                {att.fileName || "attachment"}
                              </button>
                            ) : (
                              <Badge key={ai} tone="muted">{att.fileName || "attachment"}</Badge>
                            )
                          ))}
                        </div>
                      )}
                      {obs.corroborationNote && (
                        <p className="text-[11px] text-slate-600 italic">
                          {obs.corroborationNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-500 py-4 text-center">
                  No assigned mentor observations were submitted for this team&apos;s Round{" "}
                  {roundNumber} evaluation.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
