import { useState, useEffect } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { StatusBadge } from "@/components/common/StatusBadge";
import { GithubRepoAnalysisCard } from "@/components/hackathon/GithubRepoAnalysisCard";
import { useTeamSubmission } from "@/hooks/useSubmissions";
import { useOriginalityReport } from "@/hooks/useOriginality";
import { useTeamAIReport } from "@/hooks/useAIReports";
import { useCreateJudgment, useFinalizeJudgment, useJudgmentsForRound } from "@/hooks/useJudgments";
import { useToast } from "@/hooks/useToast";
import type { JudgmentDecision } from "@/types";
import {
  ExternalLink,
  Code2,
  Video,
  Presentation,
  ShieldCheck,
  Sparkles,
  Gavel,
  CheckCircle2,
  AlertTriangle,
  FileText,
  User,
} from "lucide-react";

interface ProjectScreeningCenterModalProps {
  hackathonId: string;
  teamId: string;
  teamName: string;
  teamNumber: number;
  members?: { _id: string; name: string; email: string; preferredDomain?: string }[];
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function ProjectScreeningCenterModal({
  hackathonId,
  teamId,
  teamName,
  teamNumber,
  members = [],
  open,
  onClose,
  onSuccess,
}: ProjectScreeningCenterModalProps) {
  const { toast } = useToast();
  const { data: submissionData, isLoading: subLoading } = useTeamSubmission(hackathonId, teamId);
  const { data: origData, isLoading: origLoading } = useOriginalityReport(hackathonId, teamId);
  const { data: aiData, isLoading: aiLoading } = useTeamAIReport(hackathonId, teamId);
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(hackathonId);

  const createMut = useCreateJudgment(hackathonId);
  const finalizeMut = useFinalizeJudgment(hackathonId);

  // Active sub-tab in modal: "deliverables" | "ai_screening" | "originality" | "judgment"
  const [activeTab, setActiveTab] = useState<"deliverables" | "ai_screening" | "originality" | "judgment">("deliverables");

  // Judgment form state
  const existingJudgment = (judgmentsData?.judgments ?? []).find((j) => {
    const tId = typeof j.team === "string" ? j.team : j.team?._id;
    return tId === teamId;
  });

  const [decision, setDecision] = useState<JudgmentDecision>("advance");
  const [notes, setNotes] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [initialized, setInitialized] = useState(false);

  // Match AI report for this team
  const aiReport = aiData?.report;

  useEffect(() => {
    if (existingJudgment && !initialized) {
      setDecision(existingJudgment.decision || "advance");
      setNotes(existingJudgment.notes || "");
      setOverrideReason(existingJudgment.overrideReason || "");
      setInitialized(true);
    }
  }, [existingJudgment, initialized]);

  if (!open) return null;

  const submission = submissionData?.submission;
  const originalityReport = origData?.report;
  const isFinalized = existingJudgment?.status === "finalized";
  const aiRecommendation = aiReport?.recommendation;
  const isOverridingAI = aiRecommendation && aiRecommendation !== "needs_manual_review" && decision !== aiRecommendation;

  const handleSaveDraft = async () => {
    try {
      await createMut.mutateAsync({
        teamId,
        decision,
        notes,
      });
      toast("Draft judgment saved", "success");
      refetchJudgments();
      onSuccess?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save draft", "error");
    }
  };

  const handleFinalize = async () => {
    if (isOverridingAI && (!overrideReason || !overrideReason.trim())) {
      toast("An override reason is required because your decision differs from AI recommendation.", "error");
      setActiveTab("judgment");
      return;
    }

    try {
      // If no draft exists yet, create one first
      let jId = existingJudgment?._id;
      if (!jId) {
        const res = await createMut.mutateAsync({
          teamId,
          decision,
          notes,
        });
        jId = res.judgment._id;
      }
      await finalizeMut.mutateAsync(jId);
      toast("Decision finalized and recorded.", "success");
      refetchJudgments();
      onSuccess?.();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to finalize decision", "error");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Project Screening: Team ${teamNumber} — ${teamName}`}
      description="Inspect project deliverables, repository provenance, AI technical analysis, and submit your evaluation."
    >
      <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
        {/* Team Members Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)]/40">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[var(--hackhub-ink)] flex items-center gap-1">
              <User className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" /> Members:
            </span>
            {members.map((m) => (
              <Badge key={m._id} tone="muted" className="text-[11px] bg-white border border-gray-200">
                {m.name} {m.preferredDomain ? `(${m.preferredDomain})` : ""}
              </Badge>
            ))}
          </div>
          {submission?.status && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[--color-muted]">Submission:</span>
              <StatusBadge status={submission.status} />
            </div>
          )}
        </div>

        {/* Tab Selector */}
        <div className="flex gap-1 overflow-x-auto rounded-xl border-2 border-[var(--hackhub-ink)] bg-gray-100 p-1">
          <button
            onClick={() => setActiveTab("deliverables")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "deliverables"
                ? "bg-[var(--hackhub-orange)] text-white shadow-[2px_2px_0px_var(--hackhub-ink)]"
                : "text-[var(--hackhub-ink)] hover:bg-white"
            }`}
          >
            <FileText className="h-3.5 w-3.5" /> Project & Code
          </button>
          <button
            onClick={() => setActiveTab("ai_screening")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "ai_screening"
                ? "bg-[var(--hackhub-orange)] text-white shadow-[2px_2px_0px_var(--hackhub-ink)]"
                : "text-[var(--hackhub-ink)] hover:bg-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" /> AI Technical Screening
          </button>
          <button
            onClick={() => setActiveTab("originality")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "originality"
                ? "bg-[var(--hackhub-orange)] text-white shadow-[2px_2px_0px_var(--hackhub-ink)]"
                : "text-[var(--hackhub-ink)] hover:bg-white"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" /> Originality & Provenance
          </button>
          <button
            onClick={() => setActiveTab("judgment")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === "judgment"
                ? "bg-[var(--hackhub-orange)] text-white shadow-[2px_2px_0px_var(--hackhub-ink)]"
                : "text-[var(--hackhub-ink)] hover:bg-white"
            }`}
          >
            <Gavel className="h-3.5 w-3.5" /> Evaluation Decision
          </button>
        </div>

        {/* TAB 1: DELIVERABLES & CODE */}
        {activeTab === "deliverables" && (
          <div className="space-y-4">
            {subLoading ? (
              <Spinner label="Loading submission deliverables..." />
            ) : !submission ? (
              <div className="p-6 text-center text-sm text-[--color-muted] border border-dashed rounded-xl">
                This team has not created or submitted a project yet.
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0px_var(--hackhub-ink)] space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="font-[var(--font-display)] text-lg font-bold text-[var(--hackhub-ink)]">
                      {submission.title || "Untitled Submission"}
                    </h3>
                    <Badge tone="primary" className="text-xs">
                      v{submission.version}
                    </Badge>
                  </div>
                  <p className="text-xs text-[--color-muted] whitespace-pre-wrap leading-relaxed">
                    {submission.description || "No project description provided."}
                  </p>
                </div>

                {/* Resource Links */}
                <div className="grid gap-2 sm:grid-cols-3">
                  {submission.demoLink ? (
                    <a
                      href={submission.demoLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between p-3 rounded-xl border border-[var(--hackhub-ink)] bg-white hover:bg-gray-50 text-xs font-bold text-[var(--hackhub-ink)] transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <ExternalLink className="h-4 w-4 text-[var(--hackhub-orange)]" /> Live Demo
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 text-gray-400" />
                    </a>
                  ) : (
                    <div className="p-3 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-400 flex items-center gap-1.5">
                      <ExternalLink className="h-4 w-4" /> No demo link
                    </div>
                  )}

                  {submission.presentationLink ? (
                    <a
                      href={submission.presentationLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between p-3 rounded-xl border border-[var(--hackhub-ink)] bg-white hover:bg-gray-50 text-xs font-bold text-[var(--hackhub-ink)] transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <Presentation className="h-4 w-4 text-blue-500" /> Presentation
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 text-gray-400" />
                    </a>
                  ) : (
                    <div className="p-3 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-400 flex items-center gap-1.5">
                      <Presentation className="h-4 w-4" /> No presentation
                    </div>
                  )}

                  {submission.videoLink ? (
                    <a
                      href={submission.videoLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between p-3 rounded-xl border border-[var(--hackhub-ink)] bg-white hover:bg-gray-50 text-xs font-bold text-[var(--hackhub-ink)] transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <Video className="h-4 w-4 text-red-500" /> Demo Video
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 text-gray-400" />
                    </a>
                  ) : (
                    <div className="p-3 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-400 flex items-center gap-1.5">
                      <Video className="h-4 w-4" /> No demo video
                    </div>
                  )}
                </div>

                {/* GitHub Analysis Card */}
                {submission.githubLink ? (
                  <div>
                    <Label className="flex items-center gap-1.5 mb-2 text-xs font-bold text-[var(--hackhub-ink)]">
                      <Code2 className="h-4 w-4 text-[var(--hackhub-orange)]" /> GitHub Repository Live Health & Provenance
                    </Label>
                    <GithubRepoAnalysisCard url={submission.githubLink} />
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border border-dashed text-center text-xs text-[--color-muted]">
                    No GitHub repository link provided for this project.
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 2: AI TECHNICAL SCREENING */}
        {activeTab === "ai_screening" && (
          <div className="space-y-4">
            {aiLoading ? (
              <Spinner label="Loading AI Technical Screening report..." />
            ) : !aiReport ? (
              <div className="p-6 text-center text-sm text-[--color-muted] border border-dashed rounded-xl">
                No AI screening report has been generated for this team yet.
              </div>
            ) : (
              <>
                <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-4 shadow-[3px_3px_0px_var(--hackhub-ink)]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="text-xs uppercase font-bold tracking-wider text-[--color-muted]">
                        AI Advisory Recommendation
                      </span>
                      <h3 className="font-[var(--font-display)] text-xl font-bold text-[var(--hackhub-ink)]">
                        Score: {aiReport.totalScore} Points
                      </h3>
                    </div>
                    <StatusBadge status={aiReport.recommendation} />
                  </div>
                  {aiReport.overallFeedback && (
                    <p className="mt-3 text-xs text-gray-700 bg-[var(--hackhub-cream)]/50 p-3 rounded-xl border border-black/10 leading-relaxed">
                      {aiReport.overallFeedback}
                    </p>
                  )}
                </div>

                {/* Criterion breakdown */}
                {aiReport.criterionScores && aiReport.criterionScores.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
                      Criteria Breakdown ({aiReport.criterionScores.length})
                    </h4>
                    {aiReport.criterionScores.map((c: any, i: number) => (
                      <div key={i} className="rounded-xl border border-[var(--hackhub-ink)] bg-white p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[var(--hackhub-ink)] capitalize">{c.key}</span>
                          <span className="font-bold text-[var(--hackhub-orange)]">
                            {c.score} / {c.maxScore} pts
                          </span>
                        </div>
                        {c.feedback && <p className="text-[--color-muted] text-[11px]">{c.feedback}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 3: ORIGINALITY & PROVENANCE */}
        {activeTab === "originality" && (
          <div className="space-y-4">
            {origLoading ? (
              <Spinner label="Loading Originality & Provenance Report..." />
            ) : !originalityReport ? (
              <div className="p-6 text-center text-sm text-[--color-muted] border border-dashed rounded-xl">
                No originality screening report found. Run screening from the organizer center.
              </div>
            ) : (
              <>
                <div
                  className={`rounded-2xl border-3 border-[var(--hackhub-ink)] p-4 shadow-[3px_3px_0px_var(--hackhub-ink)] ${
                    originalityReport.riskLevel === "clear" || originalityReport.riskLevel === "low"
                      ? "bg-green-50 text-green-950"
                      : originalityReport.riskLevel === "medium"
                      ? "bg-amber-50 text-amber-950"
                      : "bg-red-50 text-red-950"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wide opacity-75">Screening Status</span>
                      <h3 className="font-[var(--font-display)] text-lg font-bold">
                        {originalityReport.riskLevel.toUpperCase()} RISK · {originalityReport.originalityScore}% ORIGINALITY
                      </h3>
                    </div>
                    <Badge
                      tone={
                        originalityReport.riskLevel === "clear" || originalityReport.riskLevel === "low"
                          ? "success"
                          : originalityReport.riskLevel === "medium"
                          ? "warning"
                          : "danger"
                      }
                      className="text-xs uppercase px-2.5 py-1 font-bold"
                    >
                      {originalityReport.riskLevel}
                    </Badge>
                  </div>
                  {originalityReport.summary && (
                    <p className="mt-2 text-xs border-t border-black/10 pt-2">{originalityReport.summary}</p>
                  )}
                </div>

                {/* Provenance Stats */}
                {originalityReport.provenance && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                    <div className="p-2.5 rounded-xl border border-[var(--hackhub-ink)] bg-white">
                      <p className="text-[10px] text-[--color-muted] font-bold uppercase">Repo Age</p>
                      <p className="font-bold text-sm text-[var(--hackhub-ink)]">
                        {originalityReport.provenance.repoAgeDays} days
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl border border-[var(--hackhub-ink)] bg-white">
                      <p className="text-[10px] text-[--color-muted] font-bold uppercase">Total Commits</p>
                      <p className="font-bold text-sm text-[var(--hackhub-ink)]">
                        {originalityReport.provenance.commitCount}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl border border-[var(--hackhub-ink)] bg-white">
                      <p className="text-[10px] text-[--color-muted] font-bold uppercase">Fork Status</p>
                      <p className="font-bold text-sm text-[var(--hackhub-ink)]">
                        {originalityReport.provenance.isFork ? "Forked" : "Original"}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl border border-[var(--hackhub-ink)] bg-white">
                      <p className="text-[10px] text-[--color-muted] font-bold uppercase">Pre-Event Commits</p>
                      <p className="font-bold text-sm text-[var(--hackhub-ink)]">
                        {originalityReport.provenance.preHackathonCommits || 0}
                      </p>
                    </div>
                  </div>
                )}

                {/* Signals */}
                {originalityReport.signals && originalityReport.signals.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
                      Integrity Signals ({originalityReport.signals.length})
                    </h4>
                    {originalityReport.signals.map((s, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 p-2.5 rounded-xl border border-gray-200 bg-white text-xs"
                      >
                        {s.severity === "critical" ? (
                          <AlertTriangle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                        ) : s.severity === "warning" ? (
                          <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        )}
                        <div>
                          <p className="font-bold text-[var(--hackhub-ink)]">{s.type}</p>
                          <p className="text-[--color-muted]">{s.description}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 4: EVALUATION FORM */}
        {activeTab === "judgment" && (
          <div className="space-y-4">
            {isFinalized ? (
              <div className="rounded-2xl border-3 border-green-600 bg-green-50 p-4 text-green-950 shadow-[3px_3px_0px_#16a34a]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold font-[var(--font-display)] text-lg text-green-800">
                    <CheckCircle2 className="h-5 w-5 text-green-600" />
                    Judgment Finalized & Locked
                  </div>
                  <StatusBadge status={existingJudgment.decision} />
                </div>
                <p className="mt-2 text-xs text-green-900 leading-relaxed">
                  <strong>Notes:</strong> {existingJudgment.notes || "No notes provided."}
                </p>
                {existingJudgment.overridden && (
                  <p className="mt-1 text-xs text-amber-900 bg-amber-100/70 p-2 rounded-lg border border-amber-200">
                    <strong>AI Override Justification:</strong> {existingJudgment.overrideReason}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-4 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0px_var(--hackhub-ink)]">
                <div>
                  <Label>Evaluation Decision</Label>
                  <Select
                    value={decision}
                    onChange={(e) => setDecision(e.target.value as JudgmentDecision)}
                  >
                    <option value="advance">Advance to Next Round</option>
                    <option value="hold">Hold / Under Consideration</option>
                    <option value="eliminate">Eliminate</option>
                  </Select>
                </div>

                {isOverridingAI && (
                  <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      Notice: Your decision differs from AI recommendation ({aiRecommendation})
                    </div>
                    <Label className="text-xs">Override Justification (Required for transparency)</Label>
                    <Textarea
                      rows={2}
                      placeholder="Explain why your evaluation differs from the AI recommendation..."
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                    />
                  </div>
                )}

                <div>
                  <Label>Judge Evaluation Notes</Label>
                  <Textarea
                    rows={3}
                    placeholder="Enter written feedback, strengths, and areas of improvement..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleSaveDraft}
                    loading={createMut.isPending}
                  >
                    Save as Draft
                  </Button>
                  <Button
                    type="button"
                    onClick={handleFinalize}
                    loading={finalizeMut.isPending || createMut.isPending}
                  >
                    Finalize Decision
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-3 border-t border-gray-100">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
