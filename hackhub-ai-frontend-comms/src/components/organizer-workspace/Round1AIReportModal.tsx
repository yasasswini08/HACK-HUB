import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  FileText,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import type { EvaluationCenterRow } from "@/api/evaluationCenter";
import type { PreviewFileTarget } from "@/components/student-workspace/PresentationPreviewModal";
import { resolveRound1ExtractionDisplay } from "./round1ExtractionDisplay";

type ReportTab = "overview" | "requirements" | "feasibility" | "agents" | "feedback";

interface ExtendedProblemUnderstanding {
  problemSummary?: string;
  objectives?: string[];
  expectedSolutionCapabilities?: string[];
  mandatoryRequirements?: string[];
  exclusionsOrLimitations?: string[];
}

interface ExtendedRequirementCoverageRow {
  requirementId: string;
  description: string;
  mandatory?: boolean;
  status: string;
  explanation?: string;
  evidenceSlides?: number[];
  solutionComponent?: string;
  implementationApproach?: string;
  mappingStatus?: string;
  confidence?: number;
}

interface ExtendedCriterionScoreRow {
  key: string;
  criterionName?: string;
  name?: string;
  score: number | null;
  maxScore: number;
  weight?: number;
  confidence?: number | null;
  feedback?: string;
  strengths?: string[];
  concerns?: string[];
  evidence?: Array<{ slideNumber: number; excerpt: string; evidenceCategory?: string; verified?: boolean }>;
  deductionReasons?: string[];
  missingRequirements?: string[];
}

interface ExtendedConflictItem {
  type?: string;
  severity?: string;
  description?: string;
  spreadPoints?: number;
}

interface Round1AIReportModalProps {
  open: boolean;
  onClose: () => void;
  hackathonId: string;
  row: EvaluationCenterRow | null;
  onRetryTeam: (teamId: string) => void;
  retrying?: boolean;
  onPreviewPresentation: (file: PreviewFileTarget) => void;
  onDownloadPresentation: (fileId: string, fileName: string) => void;
}

const ISSUE_FLAG_LABELS: Record<string, string> = {
  content_missing: "Content Missing",
  content_incomplete: "Content Incomplete",
  content_incorrect: "Content Incorrect",
  content_irrelevant: "Content Irrelevant",
  content_technically_infeasible: "Technically Infeasible",
};

function presenceTone(status?: string): "success" | "warning" | "danger" | "muted" {
  if (status === "Found") return "success";
  if (status === "Partially Found") return "warning";
  if (status === "Not Assessed") return "muted";
  return "danger";
}

function relevanceTone(verdict?: string): "success" | "warning" | "danger" | "muted" {
  if (verdict === "aligned" || verdict === "high") return "success";
  if (verdict === "not_assessed") return "muted";
  if (verdict === "partially_relevant" || verdict === "partial" || verdict === "missing_problem_context") {
    return "warning";
  }
  return "danger";
}

function feasibilityTone(verdict?: string): "success" | "warning" | "danger" | "muted" {
  if (verdict === "Feasible") return "success";
  if (verdict === "Not Assessed") return "muted";
  if (verdict === "Feasible with limitations" || verdict === "Partially feasible") return "warning";
  return "danger";
}

export function Round1AIReportModal({
  open,
  onClose,
  row,
  onRetryTeam,
  retrying = false,
  onPreviewPresentation,
  onDownloadPresentation,
}: Round1AIReportModalProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>("overview");

  useEffect(() => {
    if (!open) return;
    setActiveTab("overview");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, row?.teamId, onClose]);

  if (!open || !row) return null;

  const sevenReqs = row.sevenRequirements ? Object.values(row.sevenRequirements) : [];
  const completeness = row.presentationCompleteness;
  const alignment = row.problemAlignment;
  const consistency = row.crossRequirementConsistency;
  const feasibility = row.technicalFeasibility;
  const extDisplay = resolveRound1ExtractionDisplay(row);

  const notAssessedAll = Boolean(
    !extDisplay.isPartialExtraction &&
      (completeness?.notAssessedCount === 7 ||
        (sevenReqs.length > 0 && sevenReqs.every((r) => r.presenceStatus === "Not Assessed")))
  );

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: "overview", label: "Submission & Problem Alignment" },
    {
      id: "requirements",
      label: notAssessedAll
        ? "7 Requirements (Not Assessed)"
        : `7 Requirements (${completeness ? `${completeness.foundCount}/7` : sevenReqs.length})`,
    },
    { id: "feasibility", label: "Consistency & Feasibility" },
    { id: "agents", label: "Multi-Agent & Rubric Scoring" },
    { id: "feedback", label: "Actionable Feedback" },
  ];

  const handleOpenPreview = () => {
    if (!row.fileId) return;
    onPreviewPresentation({
      fileId: row.fileId,
      name: row.presentationFileName || "Presentation",
      mimeType: row.mimeType || "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      fileType: row.presentationFormat || undefined,
      sizeBytes: row.sizeBytes || undefined,
      uploadedAt: row.uploadedAt || null,
      documentVersion: row.documentVersion || 1,
      warnings: row.extractionWarnings || [],
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Round 1 AI Evaluation Report: ${row.teamName}`}
        className="w-full max-w-5xl h-[92vh] sm:h-[88vh] rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white shadow-2xl flex flex-col overflow-hidden text-[#1F2937]"
      >
        {/* Header */}
        <header className="shrink-0 border-b border-slate-200 bg-[#F8FAFC] px-4 sm:px-6 py-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7]">
                  <Sparkles className="h-4 w-4" />
                </span>
                <h2 className="text-base sm:text-lg font-extrabold text-[var(--hackhub-ink)] truncate">
                  {row.teamName} — {row.projectTitle}
                </h2>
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
                {row.recommendation && (
                  <Badge
                    tone={
                      row.recommendation === "advance"
                        ? "success"
                        : row.recommendation === "eliminate"
                          ? "danger"
                          : "warning"
                    }
                  >
                    Rec: {row.recommendation.replace(/_/g, " ")}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-500 font-mono">
                Domain: {row.domain} · Rubric: {row.rubricVersion} · Model: {row.modelVersion || "Round 1 Multi-Agent"}
                {row.generatedAt ? ` · Evaluated ${new Date(row.generatedAt).toLocaleString()}` : ""}
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-right shadow-xs">
                <p className="text-[10px] font-bold uppercase text-slate-500">Rubric Score</p>
                <p className="text-base font-extrabold text-[#1F2937]">
                  {row.overallScore !== null && ["completed", "partial"].includes(row.evaluationStatus)
                    ? extDisplay.isPartialExtraction
                      ? `${row.overallScore}/100 (partial)`
                      : `${row.overallScore}/100`
                    : row.evaluationStatus === "failed"
                    ? "Not Assessed"
                    : "—"}
                  {row.confidence !== null && ["completed", "partial"].includes(row.evaluationStatus) && (
                    <span className="ml-1.5 text-xs font-semibold text-slate-500">
                      ({Math.round(row.confidence * 100)}% conf)
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close report modal"
                className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Sub-navigation Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "rounded-xl px-3 py-1.5 text-xs font-bold border-2 transition-all",
                    active
                      ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#EFF6FF]/40 text-xs">
          {/* Technical / Partial Extraction / Exception Banner */}
          {(extDisplay.isPartialExtraction || row.evaluationStatus === "failed" || row.exceptionFlags.length > 0 || row.failureReason) && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
                <span className="font-extrabold text-amber-950">
                  {row.evaluationStatus === "failed" || extDisplay.isFullFailure
                    ? "Technical Processing Failure — Not Assessed (No Score Issued)"
                    : extDisplay.isPartialExtraction
                    ? `Partial Extraction — Scored on Verified Content Only (${extDisplay.extractedCount}/${extDisplay.totalSlides || extDisplay.extractedCount} slide/pages extracted${extDisplay.failedPages.length > 0 ? `; incomplete OCR on: ${extDisplay.failedPages.join(", ")}` : ""})`
                    : "Evaluation Exceptions Flagged for Organizer Review"}
                </span>
                {row.failureCode && (
                  <Badge tone={extDisplay.isPartialExtraction ? "warning" : "danger"}>
                    {row.failureCode.replace(/_/g, " ")}
                  </Badge>
                )}
                {row.evaluationStatus === "failed" && typeof row.recoverable === "boolean" && (
                  <Badge tone={row.recoverable ? "warning" : "muted"}>
                    {row.recoverable ? "Recoverable on Retry" : "Student Re-upload Required"}
                  </Badge>
                )}
                {row.exceptionFlags.map((flag) => (
                  <Badge
                    key={flag}
                    tone={
                      extDisplay.isPartialExtraction && ["ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed"].includes(flag)
                        ? "warning"
                        : "danger"
                    }
                  >
                    {flag.replace(/_/g, " ")}
                  </Badge>
                ))}
              </div>
              {row.archiveStats && typeof row.archiveStats.entryCount === "number" && (
                <p className="text-[11px] font-mono text-amber-900">
                  Archive stats: {row.archiveStats.entryCount} entries
                  {typeof row.archiveStats.maxEntriesConfigured === "number"
                    ? ` (limit: ${row.archiveStats.maxEntriesConfigured})`
                    : ""}
                  {typeof row.archiveStats.uncompressedBytes === "number" && row.archiveStats.uncompressedBytes > 0
                    ? ` · ${(row.archiveStats.uncompressedBytes / (1024 * 1024)).toFixed(2)} MB decompressed`
                    : ""}
                </p>
              )}
              {row.failureReason && <p className="text-amber-900">{row.failureReason}</p>}
              {row.howToFix && <p className="text-[11px] font-semibold text-amber-800">{row.howToFix}</p>}
            </div>
          )}

          {/* TAB 1: SUBMISSION INFO & ASSIGNED PROBLEM ALIGNMENT (A & D) */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              {/* A. Submission Information */}
              <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)] flex items-center gap-2">
                    <FileText className="h-4 w-4 text-[#0284C7]" />
                    A. Submission &amp; Original Presentation Document
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {row.fileId && (
                      <Button size="sm" variant="outline" onClick={handleOpenPreview}>
                        <Eye className="h-3.5 w-3.5 mr-1" /> Preview Slides Inline
                      </Button>
                    )}
                    {row.fileId && row.presentationFileName && (
                      <Button
                        size="sm"
                        className="bg-[#FF6534] hover:bg-[#ea5222] text-white font-bold"
                        onClick={() => onDownloadPresentation(row.fileId!, row.presentationFileName!)}
                      >
                        <Download className="h-3.5 w-3.5 mr-1" /> Download Original
                      </Button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Team</p>
                    <p className="font-bold text-[#1F2937]">{row.teamName}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Submission ID</p>
                    <p className="font-mono text-[11px] text-slate-700 truncate">{row.submissionId || "—"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Uploaded Presentation</p>
                    <p className="font-semibold text-slate-800 truncate">
                      {row.presentationFileName || "None uploaded"}
                      {row.documentVersion ? ` (v${row.documentVersion})` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Extraction Status</p>
                    <p className="font-bold text-slate-800">
                      {extDisplay.modalStatusText}{" "}
                      ({extDisplay.totalSlides > 0
                        ? `${extDisplay.extractedCount}/${extDisplay.totalSlides} extracted`
                        : `${extDisplay.extractedCount || 0} slide/pages`})
                    </p>
                    {extDisplay.failedPages.length > 0 && (
                      <p className="text-[10px] font-semibold text-amber-800">
                        Failed slide/page(s): {extDisplay.failedPages.join(", ")}
                      </p>
                    )}
                    {(row.extractionAttemptId || (row.extractionDurationMs || 0) > 0) && (
                      <p className="text-[10px] font-mono text-slate-500">
                        {row.extractionAttemptId ? `Attempt ${row.extractionAttemptId}` : ""}
                        {row.extractionAttemptId && (row.extractionDurationMs || 0) > 0 ? " · " : ""}
                        {(row.extractionDurationMs || 0) > 0 ? `${(row.extractionDurationMs! / 1000).toFixed(1)}s` : ""}
                      </p>
                    )}
                  </div>
                </div>

                {/* OCR Fallback & Document Intelligence Telemetry */}
                {(row.ocrActivated ||
                  (row.ocrStatus && row.ocrStatus !== "not_needed") ||
                  (row.extractionWarnings && row.extractionWarnings.length > 0)) && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-800">
                        Document Extraction &amp; Managed OCR Details
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={row.nativeExtractionCompleted ? "success" : "muted"}>
                          {row.nativeExtractionCompleted ? "Native Extraction Completed" : "No Selectable Text"}
                        </Badge>
                        {row.ocrActivated && (
                          <Badge tone={extDisplay.ocrBadgeTone}>
                            {extDisplay.ocrBadgeLabel}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500">Pages/Slides Needing OCR</span>
                        <p className="font-mono font-bold text-slate-800">
                          {row.pagesRequiringOcr && row.pagesRequiringOcr.length > 0
                            ? row.pagesRequiringOcr.join(", ")
                            : "None"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500">Processed via OCR</span>
                        <p className="font-mono font-bold text-slate-800">
                          {row.pagesProcessedWithOcr && row.pagesProcessedWithOcr.length > 0
                            ? row.pagesProcessedWithOcr.join(", ")
                            : "—"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500">Failed OCR Pages</span>
                        <p className="font-mono font-bold text-rose-700">
                          {row.pagesFailedOcr && row.pagesFailedOcr.length > 0
                            ? row.pagesFailedOcr.join(", ")
                            : "None"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500">OCR Engine / Usage</span>
                        <p className="font-mono text-slate-800 truncate">
                          {row.ocrModel || row.ocrProvider || "—"}
                          {row.ocrTokenUsage?.totalTokens
                            ? ` · ${row.ocrTokenUsage.totalTokens} tok`
                            : ""}
                          {typeof row.ocrTokenUsage?.estimatedCostUsd === "number" &&
                          row.ocrTokenUsage.estimatedCostUsd > 0
                            ? ` ($${row.ocrTokenUsage.estimatedCostUsd.toFixed(4)})`
                            : ""}
                        </p>
                      </div>
                    </div>
                    {row.extractionWarnings && row.extractionWarnings.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900">
                        <strong>Extraction Warnings:</strong> {row.extractionWarnings.join(" · ")}
                      </div>
                    )}
                    {row.documentIntelligence?.slides &&
                      row.documentIntelligence.slides.some((s) => s.ocrUsed || (s.diagramDescriptions && s.diagramDescriptions.length > 0)) && (
                        <div className="space-y-1 pt-1 border-t border-slate-200">
                          <p className="text-[10px] font-bold uppercase text-slate-500">Per-Slide OCR Coverage</p>
                          <div className="flex flex-wrap gap-1.5">
                            {row.documentIntelligence.slides
                              .filter((s) => s.ocrUsed || s.ocrRequired)
                              .map((s) => (
                                <Badge
                                  key={s.slideNumber}
                                  tone={s.ocrStatus === "failed" ? "danger" : "info"}
                                >
                                  Slide {s.slideNumber}: {s.extractionMethod || (s.ocrUsed ? "ocr" : "native")}
                                  {typeof s.ocrConfidence === "number"
                                    ? ` (${Math.round(s.ocrConfidence * 100)}%)`
                                    : ""}
                                </Badge>
                              ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {/* Exact Assigned Problem Statement */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-900">
                      Team Assigned Problem Statement
                    </span>
                    {row.assignedProblem?.code && (
                      <Badge tone="info">{row.assignedProblem.code}</Badge>
                    )}
                  </div>
                  {row.assignedProblem ? (
                    <>
                      <p className="text-sm font-extrabold text-[#1F2937]">{row.assignedProblem.title}</p>
                      {row.assignedProblem.description && (
                        <p className="text-slate-700 leading-relaxed">{row.assignedProblem.description}</p>
                      )}
                      {row.assignedProblem.constraints && (
                        <p className="text-[11px] text-amber-900 font-semibold">
                          Constraints: {row.assignedProblem.constraints}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-amber-800 font-semibold">
                      No assigned problem statement record was linked to this team.
                    </p>
                  )}
                </div>

                {(() => {
                  const pu = (row as unknown as { problemUnderstanding?: ExtendedProblemUnderstanding | null })
                    .problemUnderstanding;
                  if (!pu || (!pu.problemSummary && !pu.objectives?.length && !pu.expectedSolutionCapabilities?.length)) {
                    return null;
                  }
                  return (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2 text-xs">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-900 block">
                        Parsed Problem Understanding &amp; Expectations
                      </span>
                      {pu.problemSummary && <p className="text-slate-700 leading-relaxed">{pu.problemSummary}</p>}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {Array.isArray(pu.objectives) && pu.objectives.length > 0 && (
                          <div>
                            <p className="text-[10px] font-bold uppercase text-indigo-900 mb-0.5">Core Objectives</p>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 text-[11px]">
                              {pu.objectives.slice(0, 4).map((obj, idx) => <li key={idx}>{obj}</li>)}
                            </ul>
                          </div>
                        )}
                        {Array.isArray(pu.expectedSolutionCapabilities) && pu.expectedSolutionCapabilities.length > 0 && (
                          <div>
                            <p className="text-[10px] font-bold uppercase text-indigo-900 mb-0.5">Expected Deliverables / Capabilities</p>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 text-[11px]">
                              {pu.expectedSolutionCapabilities.slice(0, 4).map((cap, idx) => <li key={idx}>{cap}</li>)}
                            </ul>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {row.overallFeedback && (
                  <p className="text-xs text-slate-700 bg-slate-50 rounded-xl border border-slate-200 p-3">
                    {row.overallFeedback}
                  </p>
                )}
                {row.recommendationReason && (
                  <p className="text-[11px] font-semibold text-slate-800 bg-slate-100 rounded-xl border border-slate-200 px-3 py-2">
                    <strong>Recommendation Rationale:</strong> {row.recommendationReason}
                  </p>
                )}
              </div>

              {/* D. Problem Alignment Report */}
              <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)] flex items-center gap-2">
                    <Target className="h-4 w-4 text-[#FF6534]" />
                    D. Assigned Problem Statement Alignment Report
                  </h3>
                  {alignment && (
                    <div className="flex flex-wrap items-center gap-2">
                      {alignment.documentGenre && (
                        <Badge tone={alignment.isProposingConcreteSolution === false ? "danger" : "info"}>
                          Genre: {alignment.documentGenre.replace(/_/g, " ")}
                        </Badge>
                      )}
                      <Badge tone={relevanceTone(alignment.overallRelevance)}>
                        {(alignment.relevanceCategory || alignment.overallRelevance).replace(/_/g, " ").toUpperCase()}
                      </Badge>
                      <span className="font-mono font-bold text-slate-700">
                        {Math.round((alignment.solutionRelevance ?? alignment.relevanceScore ?? 0) * 100)}% solution match
                      </span>
                    </div>
                  )}
                </div>

                {alignment ? (
                  <div className="space-y-3">
                    {(typeof alignment.topicSimilarity === "number" ||
                      typeof alignment.solutionRelevance === "number" ||
                      typeof alignment.requirementSatisfaction === "number") && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                          <p className="text-[10px] font-bold uppercase text-slate-500">Topic Similarity</p>
                          <p className="text-sm font-extrabold text-[#1F2937]">
                            {Math.round((alignment.topicSimilarity ?? 0) * 100)}%
                          </p>
                          <p className="text-[10px] text-slate-500">Surface domain vocabulary overlap</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                          <p className="text-[10px] font-bold uppercase text-slate-500">Solution Relevance</p>
                          <p className="text-sm font-extrabold text-[#1F2937]">
                            {Math.round((alignment.solutionRelevance ?? alignment.relevanceScore ?? 0) * 100)}%
                          </p>
                          <p className="text-[10px] text-slate-500">Concrete proposed solution fit</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                          <p className="text-[10px] font-bold uppercase text-slate-500">Requirement Satisfaction</p>
                          <p className="text-sm font-extrabold text-[#1F2937]">
                            {Math.round((alignment.requirementSatisfaction ?? 0) * 100)}%
                          </p>
                          <p className="text-[10px] text-slate-500">Problem objectives &amp; constraints covered</p>
                        </div>
                      </div>
                    )}
                    {alignment.unrelatedProposalDetected && (
                      <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 text-rose-900 font-bold flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>
                          {alignment.isProposingConcreteSolution === false
                            ? `Non-Proposal Content Detected: Presentation (${(alignment.documentGenre || "generic").replace(/_/g, " ")}) does not propose a project solution for "${alignment.assignedProblemTitle}".`
                            : `Critical Misalignment: Proposal appears unrelated to assigned problem "${alignment.assignedProblemTitle}".`}
                        </span>
                      </div>
                    )}
                    {alignment.llmAlignmentNote && (
                      <p className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                        {alignment.llmAlignmentNote}
                      </p>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-1">
                        <p className="font-bold text-emerald-900">Alignment Strengths &amp; Addressed Requirements</p>
                        {[...alignment.alignmentStrengths, ...alignment.addressedRequirements].length > 0 ? (
                          <ul className="list-disc pl-4 space-y-0.5 text-emerald-950">
                            {[...alignment.alignmentStrengths, ...alignment.addressedRequirements].map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-slate-500">No strong problem alignment points evidenced.</p>
                        )}
                      </div>
                      <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-1">
                        <p className="font-bold text-rose-900">Misalignment, Gaps &amp; Unrelated Sections</p>
                        {[...alignment.alignmentGaps, ...alignment.misalignedSections, ...alignment.missedRequirements].length > 0 ? (
                          <ul className="list-disc pl-4 space-y-0.5 text-rose-950">
                            {[...alignment.alignmentGaps, ...alignment.misalignedSections, ...alignment.missedRequirements].map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-slate-500">No significant problem misalignment detected.</p>
                        )}
                      </div>
                    </div>

                    {alignment.requirementCoverage && alignment.requirementCoverage.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-200">
                        <p className="text-xs font-extrabold text-[var(--hackhub-ink)]">
                          Problem Requirement Coverage Matrix
                        </p>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px] border-collapse">
                            <thead>
                              <tr className="border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                                <th className="py-1.5 pr-2">ID</th>
                                <th className="py-1.5 pr-2">Requirement</th>
                                <th className="py-1.5 pr-2">Proposed Component / Approach</th>
                                <th className="py-1.5 pr-2">Priority</th>
                                <th className="py-1.5 pr-2">Status</th>
                                <th className="py-1.5">Evidence &amp; Explanation</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {alignment.requirementCoverage.map((cov) => {
                                const extCov = cov as unknown as ExtendedRequirementCoverageRow;
                                return (
                                <tr key={cov.requirementId} className="align-top">
                                  <td className="py-1.5 pr-2 font-mono font-bold text-slate-600">{cov.requirementId}</td>
                                  <td className="py-1.5 pr-2 font-semibold text-slate-800 max-w-[220px]">{cov.description}</td>
                                  <td className="py-1.5 pr-2 text-slate-700 max-w-[210px]">
                                    {extCov.solutionComponent ? (
                                      <div className="space-y-0.5">
                                        <p className="font-semibold text-slate-800">{extCov.solutionComponent}</p>
                                        {extCov.implementationApproach && (
                                          <p className="text-[10px] text-slate-600 line-clamp-2">{extCov.implementationApproach}</p>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-1.5 pr-2">
                                    <Badge tone={cov.mandatory ? "info" : "muted"}>
                                      {cov.mandatory ? "Mandatory" : "Optional"}
                                    </Badge>
                                  </td>
                                  <td className="py-1.5 pr-2 whitespace-nowrap">
                                    <div className="space-y-0.5">
                                      <Badge
                                        tone={
                                          cov.status === "FULLY_ADDRESSED"
                                            ? "success"
                                            : cov.status === "PARTIALLY_ADDRESSED"
                                            ? "warning"
                                            : cov.status === "UNABLE_TO_VERIFY"
                                            ? "muted"
                                            : "danger"
                                        }
                                      >
                                        {cov.status.replace(/_/g, " ")}
                                      </Badge>
                                      {typeof extCov.confidence === "number" && (
                                        <p className="text-[10px] font-mono text-slate-500">
                                          {Math.round(extCov.confidence * 100)}% conf
                                        </p>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-1.5 text-slate-600">
                                    {cov.explanation}
                                    {cov.evidenceSlides && cov.evidenceSlides.length > 0 && (
                                      <span className="ml-1 font-mono text-[10px] text-blue-700">
                                        [Slides: {cov.evidenceSlides.join(", ")}]
                                      </span>
                                    )}
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-500">Problem alignment analysis unavailable for this report version.</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: 7-REQUIREMENT COMPLETENESS & CONTENT QUALITY (B & C) */}
          {activeTab === "requirements" && (
            <div className="space-y-4">
              {completeness && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Found Complete</p>
                    <p className="text-base font-extrabold text-emerald-700">
                      {notAssessedAll ? "—" : `${completeness.foundCount} / 7`}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Partially Found</p>
                    <p className="text-base font-extrabold text-amber-700">
                      {notAssessedAll ? "—" : `${completeness.partiallyFoundCount} / 7`}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      {notAssessedAll ? "Not Assessed" : "Missing"}
                    </p>
                    <p className={cn("text-base font-extrabold", notAssessedAll ? "text-slate-600" : "text-rose-700")}>
                      {notAssessedAll
                        ? `${completeness.notAssessedCount ?? 7} / 7`
                        : `${completeness.missingCount} / 7`}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Completeness Depth</p>
                    <p className="text-base font-extrabold text-[#1F2937]">
                      {notAssessedAll ? "Not Assessed" : `${completeness.completenessPercentage}%`}
                    </p>
                  </div>
                </div>
              )}

              {sevenReqs.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-500">
                  Run or re-run AI Evaluation to generate semantic 7-requirement analysis for this team.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 overflow-x-auto">
                    <p className="text-xs font-extrabold text-[var(--hackhub-ink)] mb-2">
                      Submission Compliance Summary Matrix
                    </p>
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                          <th className="py-1.5 pr-2">Submission Section</th>
                          <th className="py-1.5 pr-2">Present</th>
                          <th className="py-1.5 pr-2">Relevant</th>
                          <th className="py-1.5 pr-2">Evidence Quality</th>
                          <th className="py-1.5 pr-2">Slides</th>
                          <th className="py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sevenReqs.map((req) => (
                          <tr key={`tbl-${req.key}`}>
                            <td className="py-1.5 pr-2 font-bold text-slate-800">{req.label}</td>
                            <td className="py-1.5 pr-2">{req.presenceStatus === "Found" ? "Yes" : req.presenceStatus === "Partially Found" ? "Partial" : req.presenceStatus === "Not Assessed" ? "N/A" : "No"}</td>
                            <td className="py-1.5 pr-2 capitalize">{req.qualityChecks.relevance.status.replace(/_/g, " ")}</td>
                            <td className="py-1.5 pr-2 capitalize">{req.qualityChecks.evidence.status.replace(/_/g, " ")}</td>
                            <td className="py-1.5 pr-2 font-mono">{req.slideReferences.length ? req.slideReferences.join(", ") : "—"}</td>
                            <td className="py-1.5">
                              <Badge tone={presenceTone(req.presenceStatus)}>{req.presenceStatus} ({req.completeness})</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {sevenReqs.map((req) => (
                    <div key={req.key} className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-[var(--hackhub-ink)]">{req.label}</span>
                          <Badge tone={presenceTone(req.presenceStatus)}>{req.presenceStatus}</Badge>
                          <Badge tone="muted">Completeness: {req.completeness}</Badge>
                          {req.slideReferences.length > 0 && (
                            <span className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-800">
                              Slides: {req.slideReferences.join(", ")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {req.issueFlags.map((flag) => (
                            <Badge key={flag} tone="danger">
                              {ISSUE_FLAG_LABELS[flag] || flag}
                            </Badge>
                          ))}
                        </div>
                      </div>

                      {req.extractedExplanation ? (
                        <p className="text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200 leading-relaxed">
                          <strong className="text-slate-900">Extracted Evidence:</strong> {req.extractedExplanation}
                        </p>
                      ) : req.presenceStatus === "Not Assessed" ? (
                        <p className="text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-200">
                          {req.initialObservations}
                        </p>
                      ) : (
                        <p className="text-rose-700 bg-rose-50/70 p-2 rounded-lg border border-rose-200">
                          {req.initialObservations}
                        </p>
                      )}

                      {/* 6-Dimension Content Quality Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                        {(
                          [
                            ["Existence", req.qualityChecks.existence],
                            ["Completeness", req.qualityChecks.completeness],
                            ["Correctness", req.qualityChecks.correctness],
                            ["Relevance", req.qualityChecks.relevance],
                            ["Consistency", req.qualityChecks.consistency],
                            ["Evidence", req.qualityChecks.evidence],
                          ] as const
                        ).map(([dimLabel, check]) => (
                          <div
                            key={dimLabel}
                            title={check.detail}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-0.5"
                          >
                            <p className="text-[10px] font-bold uppercase text-slate-500">{dimLabel}</p>
                            <p className="font-extrabold text-[#1F2937] capitalize">{check.status.replace(/_/g, " ")}</p>
                            <p className="text-[10px] text-slate-600 line-clamp-2">{check.detail}</p>
                          </div>
                        ))}
                      </div>

                      {req.missingInformation.length > 0 && (
                        <p className="text-[11px] text-amber-800 font-semibold">
                          Missing Info: {req.missingInformation.join(" · ")}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CROSS-REQUIREMENT CONSISTENCY & TECHNICAL FEASIBILITY (E) */}
          {activeTab === "feasibility" && (
            <div className="space-y-4">
              {/* Technical Feasibility */}
              <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)] flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-[#0284C7]" />
                    E1. Technical &amp; Practical Feasibility Assessment
                  </h3>
                  {feasibility && (
                    <Badge tone={feasibilityTone(feasibility.verdict)}>{feasibility.verdict}</Badge>
                  )}
                </div>
                {feasibility ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Architecture Clarity</p>
                        <p className="font-bold capitalize">{feasibility.architectureClarity}</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Stack Compatibility</p>
                        <p className="font-bold capitalize">{feasibility.technologyCompatibility.replace(/_/g, " ")}</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Security/Privacy Noted</p>
                        <p className="font-bold">{feasibility.securityPrivacyConsidered ? "Yes" : "Not explicitly"}</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold uppercase text-slate-500">Scalability Noted</p>
                        <p className="font-bold">{feasibility.scalabilityConsidered ? "Yes" : "Not explicitly"}</p>
                      </div>
                    </div>

                    {feasibility.detectedTechnologies.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-700 mr-1">Detected Tech Stack:</span>
                        {feasibility.detectedTechnologies.map((t) => (
                          <Badge key={t} tone="info">{t}</Badge>
                        ))}
                      </div>
                    )}

                    {feasibility.majorRisks.length > 0 && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-1">
                        <p className="font-bold text-rose-900">Technical Risks &amp; Limitations</p>
                        <ul className="list-disc pl-4 space-y-0.5 text-rose-950">
                          {feasibility.majorRisks.map((risk, idx) => (
                            <li key={idx}>{risk}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-500">Technical feasibility breakdown unavailable.</p>
                )}
              </div>

              {/* Cross-Requirement Consistency */}
              <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)] flex items-center gap-2">
                    <Layers className="h-4 w-4 text-[#FF6534]" />
                    E2. Cross-Requirement Consistency Validation
                  </h3>
                  {consistency && (
                    consistency.overallConsistency === "not_assessed" || row.evaluationStatus === "failed" ? (
                      <Badge tone="muted">Not Assessed</Badge>
                    ) : (
                      <Badge tone={consistency.contradictionCount === 0 ? "success" : "danger"}>
                        {consistency.contradictionCount} Contradiction(s) Found
                      </Badge>
                    )
                  )}
                </div>
                {consistency ? (
                  <div className="space-y-3">
                    {consistency.contradictions.length > 0 && (
                      <div className="space-y-2">
                        {consistency.contradictions.map((c, idx) => (
                          <div key={idx} className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between font-bold text-rose-900">
                              <span>Contradiction: Slide {c.slideA} ↔ Slide {c.slideB}</span>
                              <Badge tone="danger">{c.severity}</Badge>
                            </div>
                            <p className="text-rose-950">{c.explanation}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {consistency.pairChecks.map((pc) => (
                        <div key={pc.pair} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#1F2937]">{pc.label}</span>
                            <Badge
                              tone={
                                pc.status === "consistent"
                                  ? "success"
                                  : pc.status === "incomplete"
                                    ? "warning"
                                    : "danger"
                              }
                            >
                              {pc.status}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-slate-600">{pc.detail}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500">Cross-requirement consistency breakdown unavailable.</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: MULTI-AGENT RESULTS & RUBRIC SCORING (F & G) */}
          {activeTab === "agents" && (
            <div className="space-y-4">
              {row.confidenceBreakdown && (
                <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                      F. Measurable Confidence &amp; Multi-Agent Consensus
                    </h3>
                    <span className="font-mono font-bold text-xs text-slate-600">
                      Inter-Agent Spread: {row.agentDisagreementScore ?? 0} pts
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                      Extraction: <strong>{Math.round((row.confidenceBreakdown.extractionQuality || 0) * 100)}%</strong>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                      Evidence Cov: <strong>{Math.round((row.confidenceBreakdown.evidenceCoverage || 0) * 100)}%</strong>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                      Agent Agmt: <strong>{Math.round((row.confidenceBreakdown.agentAgreement || 0) * 100)}%</strong>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                      Completeness: <strong>{Math.round((row.confidenceBreakdown.informationCompleteness || 0) * 100)}%</strong>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                      Output Valid: <strong>{Math.round((row.confidenceBreakdown.outputValidation || 0) * 100)}%</strong>
                    </div>
                  </div>
                  {row.evidenceValidation && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                      <span className="font-semibold text-slate-700">Agent 7 Evidence Verification</span>
                      <Badge
                        tone={
                          row.evidenceValidation.status === "blocked_by_extraction_failure" ||
                          row.evidenceValidation.status === "flagged_generic_content" ||
                          row.evidenceValidation.antiHallucinationPassed === false
                            ? "danger"
                            : row.evidenceValidation.antiHallucinationPassed === true
                            ? "success"
                            : "muted"
                        }
                      >
                        {row.evidenceValidation.status === "blocked_by_extraction_failure"
                          ? "Blocked — Not Executed"
                          : row.evidenceValidation.status === "flagged_generic_content"
                          ? "Flagged — Generic / Keyword Content Only"
                          : row.evidenceValidation.antiHallucinationPassed === true
                          ? "Verified"
                          : row.evidenceValidation.antiHallucinationPassed === false
                          ? "Verification Failed"
                          : "Not Evaluated"}
                      </Badge>
                    </div>
                  )}
                </div>
              )}

              {/* Specialized Agent Outputs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {row.agentOutputs.map((ag) => (
                  <div key={ag.agentName} className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
                    <div className="flex justify-between items-center gap-2 font-bold text-[#1F2937]">
                      <span>{ag.agentName}</span>
                      {typeof ag.scoreOutOf10 === "number" ? (
                        <span className="text-[#FF6534] font-extrabold">{ag.scoreOutOf10}/10</span>
                      ) : (
                        <Badge tone={ag.status === "failed" || ag.status === "blocked_by_extraction_failure" ? "danger" : "muted"}>
                          {ag.status ? ag.status.replace(/_/g, " ") : "Not Evaluated"}
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-700">{ag.reason}</p>
                    {ag.evidence && ag.evidence.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-slate-100">
                        {ag.evidence.map((ev, i) => {
                          const evCat = (ev as unknown as { evidenceCategory?: string }).evidenceCategory;
                          return (
                            <p key={i} className="text-[10px] font-mono text-blue-900 bg-blue-50 px-2 py-1 rounded">
                              {evCat && (
                                <span className="mr-1.5 font-sans font-bold uppercase text-indigo-800">
                                  [{evCat}]
                                </span>
                              )}
                              Slide {ev.slideNumber}: &ldquo;{ev.excerpt}&rdquo;
                            </p>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Agent Conflicts / Disagreements */}
              {(() => {
                const rawConflicts = (row as unknown as { conflicts?: Array<string | ExtendedConflictItem> }).conflicts;
                if (!Array.isArray(rawConflicts) || rawConflicts.length === 0) return null;
                return (
                  <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-2">
                    <h3 className="text-sm font-extrabold text-amber-900 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4" />
                      Agent Disagreements &amp; Conflicts Detected ({rawConflicts.length})
                    </h3>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-amber-950">
                      {rawConflicts.map((c, idx) => (
                        <li key={idx}>
                          {typeof c === "string"
                            ? c
                            : `${c.severity ? `[${c.severity.toUpperCase()}] ` : ""}${c.description || JSON.stringify(c)}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}

              {/* G. Final Rubric Scoring Table */}
              <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                    G. Rubric Scoring Breakdown (Total:{" "}
                    {row.overallScore !== null && ["completed", "partial"].includes(row.evaluationStatus)
                      ? `${row.overallScore}/100`
                      : "Not Evaluated"}
                    )
                  </h3>
                  {typeof (row as unknown as { scoredMax?: number | null }).scoredMax === "number" &&
                    ((row as unknown as { unverifiedMax?: number }).unverifiedMax ?? 0) > 0 && (
                      <Badge tone="warning">
                        Verified weight: {(row as unknown as { scoredMax: number }).scoredMax}% (
                        {(row as unknown as { unverifiedMax: number }).unverifiedMax}% OCR unverified)
                      </Badge>
                    )}
                </div>
                <div className="space-y-2.5">
                  {row.criterionScores.map((cs) => {
                    const extCs = cs as unknown as ExtendedCriterionScoreRow;
                    const displayName = cs.criterionName || extCs.name || cs.key.replace(/_/g, " ");
                    return (
                    <div key={cs.key} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-extrabold text-[#1F2937] capitalize">
                          {displayName}
                          {typeof extCs.weight === "number" && (
                            <span className="ml-2 text-[10px] font-mono text-slate-500 font-semibold">
                              (Weight: {extCs.weight}%)
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2 font-mono font-bold">
                          <span className={cs.score === null || cs.score === undefined ? "text-slate-500" : "text-[#FF6534]"}>
                            {cs.score === null || cs.score === undefined
                              ? "Not Assessed"
                              : `${cs.score} / ${cs.maxScore}`}
                          </span>
                          {typeof cs.confidence === "number" && (
                            <span className="text-[10px] text-slate-500">({Math.round(cs.confidence * 100)}% conf)</span>
                          )}
                        </div>
                      </div>
                      {cs.feedback && <p className="text-slate-700">{cs.feedback}</p>}
                      {Array.isArray(extCs.strengths) && extCs.strengths.length > 0 && (
                        <p className="text-[11px] text-emerald-800">
                          <strong>Strengths:</strong> {extCs.strengths.join("; ")}
                        </p>
                      )}
                      {Array.isArray(extCs.concerns) && extCs.concerns.length > 0 && (
                        <p className="text-[11px] text-amber-900">
                          <strong>Concerns:</strong> {extCs.concerns.join("; ")}
                        </p>
                      )}
                      {cs.deductionReasons && cs.deductionReasons.length > 0 && (
                        <p className="text-[11px] text-rose-700 font-semibold">
                          Deductions: {cs.deductionReasons.join("; ")}
                        </p>
                      )}
                      {cs.missingRequirements && cs.missingRequirements.length > 0 && (
                        <p className="text-[11px] text-amber-800">
                          Missing evidence: {cs.missingRequirements.join("; ")}
                        </p>
                      )}
                      {Array.isArray(extCs.evidence) && extCs.evidence.length > 0 && (
                        <div className="space-y-1 pt-1 border-t border-slate-200">
                          {extCs.evidence.slice(0, 3).map((ev, eIdx) => (
                            <p key={eIdx} className="text-[10px] font-mono text-blue-900 bg-blue-50 px-2 py-1 rounded">
                              {ev.evidenceCategory && `[${ev.evidenceCategory}] `}
                              Slide {ev.slideNumber}: &ldquo;{ev.excerpt}&rdquo;
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: FEEDBACK (H) */}
          {activeTab === "feedback" && (
            <div className="space-y-4">
              {row.evidenceBreakdown && (
                <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                  <h4 className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                    Evidence &amp; Missing Information Audit
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-[11px]">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
                      <p className="font-bold text-emerald-900 mb-1">Demonstrated</p>
                      {(row.evidenceBreakdown.demonstrated || []).length > 0 ? (
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                          {(row.evidenceBreakdown.demonstrated || []).map((x, i) => <li key={i}>{x}</li>)}
                        </ul>
                      ) : <p className="text-slate-500">None evidenced.</p>}
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
                      <p className="font-bold text-amber-900 mb-1">Mentioned Without Explanation</p>
                      {(row.evidenceBreakdown.mentionedWithoutExplanation || []).length > 0 ? (
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                          {(row.evidenceBreakdown.mentionedWithoutExplanation || []).map((x, i) => <li key={i}>{x}</li>)}
                        </ul>
                      ) : <p className="text-slate-500">None flagged.</p>}
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5">
                      <p className="font-bold text-rose-900 mb-1">Missing / Unrelated / Unverified</p>
                      {[...(row.evidenceBreakdown.missing || []), ...(row.evidenceBreakdown.unrelated || []), ...(row.evidenceBreakdown.unverified || [])].length > 0 ? (
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                          {[...(row.evidenceBreakdown.missing || []), ...(row.evidenceBreakdown.unrelated || []), ...(row.evidenceBreakdown.unverified || [])].map((x, i) => <li key={i}>{x}</li>)}
                        </ul>
                      ) : <p className="text-slate-500">None flagged.</p>}
                    </div>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl border-2 border-emerald-200 bg-white p-4 space-y-2">
                <h4 className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" /> Strengths
                </h4>
                {row.strengths.length > 0 ? (
                  <ul className="list-disc pl-4 space-y-1 text-slate-700">
                    {row.strengths.map((s, idx) => <li key={idx}>{s}</li>)}
                  </ul>
                ) : (
                  <p className="text-slate-500">No strengths recorded.</p>
                )}
              </div>

              <div className="rounded-2xl border-2 border-rose-200 bg-white p-4 space-y-2">
                <h4 className="font-extrabold text-rose-900 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" /> Weaknesses &amp; Technical Concerns
                </h4>
                {[...row.weaknesses, ...(row.technicalConcerns || [])].length > 0 ? (
                  <ul className="list-disc pl-4 space-y-1 text-slate-700">
                    {Array.from(new Set([...row.weaknesses, ...(row.technicalConcerns || [])])).map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-500">No major weaknesses recorded.</p>
                )}
              </div>

              <div className="rounded-2xl border-2 border-amber-200 bg-white p-4 space-y-2">
                <h4 className="font-extrabold text-amber-900">Missing Requirements</h4>
                {row.missingInformation.length > 0 ? (
                  <ul className="list-disc pl-4 space-y-1 text-slate-700">
                    {row.missingInformation.map((m, idx) => <li key={idx}>{m}</li>)}
                  </ul>
                ) : row.evaluationStatus === "failed" || row.evaluationCompleteness === "not_assessed" ? (
                  <p className="text-rose-700">
                    Presentation extraction failed — requirement completeness was not assessed.
                  </p>
                ) : row.evaluationCompleteness === "partial_extraction" || row.evaluationStatus === "partial" ? (
                  <p className="text-amber-800">
                    Extracted sections verified; unread OCR-failed slides were marked Not Assessed without missing-content penalties.
                  </p>
                ) : (
                  <p className="text-slate-500">All 7 presentation requirements provided.</p>
                )}
              </div>

              <div className="rounded-2xl border-2 border-blue-200 bg-white p-4 space-y-2">
                <h4 className="font-extrabold text-blue-900">Improvement Recommendations</h4>
                {row.improvementSuggestions.length > 0 ? (
                  <ul className="list-disc pl-4 space-y-1 text-slate-700">
                    {row.improvementSuggestions.map((sg, idx) => <li key={idx}>{sg}</li>)}
                  </ul>
                ) : (
                  <p className="text-slate-500">No extra recommendations needed.</p>
                )}
              </div>
            </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="shrink-0 border-t border-slate-200 bg-[#F8FAFC] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500">
            Round 1 evaluation is strictly evidence-based AI screening against the assigned problem statement &amp; configured rubric.
          </p>
          <div className="flex items-center gap-2">
            {row.hasSubmitted && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onRetryTeam(row.teamId)}
                disabled={retrying}
              >
                <RefreshCw className={cn("h-3.5 w-3.5 mr-1.5", retrying && "animate-spin")} />
                Retry Extraction + Re-run AI
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
