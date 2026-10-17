import { useState, useEffect } from "react";
import {
  Rocket,
  Save,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  Globe,
  FileText,
  Video,
  Presentation,
  ShieldCheck,
  Bot,
  HelpCircle,
  Sparkles,
  Send,
  Loader2,
  Lock,
  Layers,
  Circle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  History,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { OriginalityPreCheckModal } from "@/components/student/OriginalityPreCheckModal";
import { StudentRoundTimeline } from "./StudentRoundTimeline";
import { useSaveDraft, useSubmitProject } from "@/hooks/useSubmissions";
import { useStudentPreCheck } from "@/hooks/useOriginality";
import { useAskAssistant, useInvalidateWorkspace } from "@/hooks/useStudentWorkspace";
import { submissionsApi } from "@/api/submissions";
import { useToast } from "@/hooks/useToast";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { PreCheckResult } from "@/api/originality";
import type { SubmissionVersion } from "@/types";

interface HackathonBaseSectionProps {
  data: StudentWorkspaceData;
}

export function HackathonBaseSection({ data }: HackathonBaseSectionProps) {
  const hackathon = data?.hackathon || ({} as any);
  const team = data?.team;
  const submission = data?.submission;
  const originalityPreCheck = data?.originalityPreCheck;
  const originalityReport = data?.originalityReport;
  const aiScreening = data?.aiScreening;
  const readinessChecklist = data?.readinessChecklist || {
    completedCount: 0,
    totalCount: 10,
    isReady: false,
    items: [],
  };
  const { toast } = useToast();
  const invalidateWorkspace = useInvalidateWorkspace();

  const hackathonId = hackathon?._id || "";
  const saveDraftMut = useSaveDraft(hackathonId);
  const submitMut = useSubmitProject(hackathonId);
  const preCheckMut = useStudentPreCheck(hackathonId);
  const askAssistantMut = useAskAssistant(hackathonId);
  const { data: fetchedRoundsData } = useReviewRounds(hackathonId);

  const reviewRounds = (data?.reviewRounds && data.reviewRounds.length > 0)
    ? (data.reviewRounds as any[])
    : ((fetchedRoundsData?.reviewRounds || []) as any[]);
  const [selectedRoundNumber, setSelectedRoundNumber] = useState<number>(() => {
    return submission?.roundNumber || team?.currentQualifiedRound || 1;
  });

  const selectedRound = reviewRounds.find((r) => r.roundNumber === selectedRoundNumber) || reviewRounds[0];
  const currentQualifiedRound = team?.currentQualifiedRound || 1;
  const isTeamEliminated = team?.status === "eliminated";
  const isSelectedRoundLocked = isTeamEliminated || (selectedRound && selectedRound.roundNumber > currentQualifiedRound);
  const isSelectedRoundSubmissionsOpen = selectedRound?.submissionStatus === "open";
  const isSelectedRoundActive = selectedRound?.status === "active";
  const isLocked = isSelectedRoundLocked || !isSelectedRoundSubmissionsOpen || submission?.status === "submitted";

  // Form state for project info
  const [form, setForm] = useState({
    title: "",
    description: "",
    githubLink: "",
    demoLink: "",
    presentationLink: "",
    videoLink: "",
    techStack: "",
  });

  useEffect(() => {
    if (submission) {
      setForm({
        title: submission.projectTitle || "",
        description: submission.description || "",
        githubLink: submission.githubLink || "",
        demoLink: submission.demoLink || "",
        presentationLink: submission.presentationLink || "",
        videoLink: submission.videoLink || "",
        techStack: (submission.techStack || []).join(", "),
      });
    }
  }, [submission]);

  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [preCheckModalOpen, setPreCheckModalOpen] = useState(false);
  const [preCheckResult, setPreCheckResult] = useState<PreCheckResult | null>(null);

  // Version History state
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [submissionHistory, setSubmissionHistory] = useState<SubmissionVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const handleOpenHistory = async () => {
    if (!hackathonId || !team?._id) return;
    setHistoryLoading(true);
    setHistoryModalOpen(true);
    try {
      const res = await submissionsApi.getHistory(hackathonId, team._id);
      if (res.success) {
        setSubmissionHistory(res.history || []);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load submission history", "error");
    } finally {
      setHistoryLoading(false);
    }
  };

  // Ask HackHub AI Chat state
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiChatHistory, setAiChatHistory] = useState<
    Array<{ sender: "user" | "ai"; text: string; confidence?: string; sources?: string[] }>
  >([
    {
      sender: "ai",
      text: `Hello! I am your HackHub AI Assistant for "${hackathon.title}". Ask me about your assigned problem, submission requirements, missing verification steps, evaluation criteria, or screening feedback!`,
    },
  ]);

  const handleSaveDraft = async () => {
    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink,
        videoLink: form.videoLink,
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });

      invalidateWorkspace(hackathon._id);
      toast(`Draft saved successfully for Round ${selectedRoundNumber}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save draft", "error");
    }
  };

  const handleSubmitFinal = async () => {
    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink,
        videoLink: form.videoLink,
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });
      await submitMut.mutateAsync({
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });
      invalidateWorkspace(hackathon._id);
      toast(`Project submitted successfully for Round ${selectedRoundNumber}!`, "success");
      setConfirmSubmitOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Submission failed", "error");
    }
  };

  const handleRunPreCheck = async () => {
    if (!form.githubLink && !form.title) {
      toast("Please provide at least a GitHub link or project title to run pre-check.", "info");
      return;
    }
    setPreCheckModalOpen(true);
    setPreCheckResult(null);
    try {
      const res = await preCheckMut.mutateAsync({
        githubLink: form.githubLink,
        title: form.title,
        description: form.description,
      });
      setPreCheckResult(res.preCheck);
      invalidateWorkspace(hackathon._id);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Pre-check scan failed", "error");
    }
  };

  const handleAskAi = async (customPrompt?: string) => {
    const q = customPrompt || aiQuestion;
    if (!q.trim()) return;

    setAiChatHistory((prev) => [...prev, { sender: "user", text: q }]);
    setAiQuestion("");

    try {
      const res = await askAssistantMut.mutateAsync(q);
      setAiChatHistory((prev) => [
        ...prev,
        {
          sender: "ai",
          text: res.answer,
          confidence: res.confidence,
          sources: res.sourceSections,
        },
      ]);
    } catch (err) {
      setAiChatHistory((prev) => [
        ...prev,
        {
          sender: "ai",
          text: err instanceof Error ? err.message : "Sorry, I could not process your question at this moment.",
        },
      ]);
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. Command Center Header */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="primary">Project Command Center</Badge>
              {submission?.status && (
                <StatusBadge status={submission.status} />
              )}
              {isLocked && (
                <Badge tone="muted" className="gap-1">
                  <Lock className="h-3 w-3" /> Locked for Review
                </Badge>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Hackathon Base
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Manage project deliverables, run originality pre-checks, review AI evaluations, and verify submission readiness.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenHistory}
              className="gap-1.5 text-xs"
            >
              <History className="h-4 w-4 text-[var(--hackhub-orange)]" /> History (v{submission?.version || 1})
            </Button>
            {!isLocked && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSaveDraft}
                  loading={saveDraftMut.isPending}
                  className="gap-1.5"
                >
                  <Save className="h-4 w-4" /> Save Draft
                </Button>
                <Button
                  size="sm"
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="gap-1.5 font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  <Rocket className="h-4 w-4" /> Submit Final Project
                </Button>
              </>
            )}
            {isLocked && (
              <Badge tone="success" className="py-1.5 px-3 font-bold text-xs">
                ✓ Submitted Final
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Actionable Round Failure & Feedback Card */}
      {(submission?.status === "eliminated" || aiScreening?.failedCriterion) && (
        <Card className="border-3 border-red-500 bg-red-50/80 p-5 shadow-[4px_4px_0_#ef4444]">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="bg-red-600 text-white font-bold text-[11px] px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                  {data?.currentRound?.title || "Active Round"} — NOT QUALIFIED
                </span>
                <span className="text-red-700 font-bold text-xs uppercase tracking-wider">
                  STATUS: FAILED
                </span>
              </div>
              <h3 className="text-lg font-bold text-red-950 font-[var(--font-display)]">
                Failed Criterion: {aiScreening?.failedCriterion || "Required Milestone Unmet"}
              </h3>
              <p className="text-xs text-red-900 font-medium">
                <strong>Why:</strong> {aiScreening?.failureReason || submission?.eliminationReason || "Required criteria evidence could not be independently verified."}
              </p>
              {aiScreening?.howToFix && (
                <div className="rounded-xl border border-red-200 bg-white p-3 text-xs text-slate-800 space-y-1">
                  <span className="font-bold text-emerald-800 uppercase tracking-wider text-[10px] block">
                    How to Fix & Re-submit:
                  </span>
                  <p>{aiScreening.howToFix}</p>
                </div>
              )}
            </div>

            <div className="shrink-0 flex flex-col items-end gap-2">
              <span className="text-[11px] text-slate-600 font-medium">
                Version v{submission?.version || 1} evaluated
              </span>
              <Button
                size="sm"
                variant="outline"
                className="bg-white border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold"
                onClick={handleOpenHistory}
              >
                <History className="h-3.5 w-3.5 mr-1" /> View Version Audit
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Dynamic Multi-Round Lifecycle & Progression Timeline */}
      {reviewRounds.length > 0 && (
        <StudentRoundTimeline
          hackathonId={hackathonId}
          rounds={reviewRounds}
          team={team as any}
          submission={submission as any}
          selectedRoundNumber={selectedRoundNumber}
          onSelectRound={(roundNum) => setSelectedRoundNumber(roundNum)}
        />
      )}

      {/* 2. Top Grid: Project Info Form & Readiness Checklist */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Form */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] flex items-center gap-2">
                <Layers className="h-5 w-5 text-[var(--hackhub-orange)]" />
                Project Information
              </h3>
              {submission?.updatedAt && (
                <span className="text-[11px] text-[--color-muted]">
                  Last saved: {new Date(submission.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </span>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <Label htmlFor="title" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Project Title *
                </Label>
                <Input
                  id="title"
                  placeholder="e.g. AI-Powered Autonomous Fleet Coordinator"
                  value={form.title}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="mt-1"
                />
              </div>

              <div>
                <Label htmlFor="description" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Project Description & Architecture *
                </Label>
                <Textarea
                  id="description"
                  rows={4}
                  placeholder="Describe your solution architecture, core innovations, problem addressed, and key features..."
                  value={form.description}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1"
                />
              </div>

              <div>
                <Label htmlFor="techStack" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Tech Stack (comma-separated)
                </Label>
                <Input
                  id="techStack"
                  placeholder="React, TypeScript, Python, FastAPI, MongoDB, PyTorch"
                  value={form.techStack}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, techStack: e.target.value })}
                  className="mt-1"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2 pt-2">
                <div>
                  <Label htmlFor="githubLink" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5" /> GitHub Repository URL
                  </Label>
                  <Input
                    id="githubLink"
                    placeholder="https://github.com/org/repo"
                    value={form.githubLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, githubLink: e.target.value })}
                    className="mt-1"
                  />
                </div>

                <div>
                  <Label htmlFor="demoLink" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5" /> Live Demo URL
                  </Label>
                  <Input
                    id="demoLink"
                    placeholder="https://my-demo-app.vercel.app"
                    value={form.demoLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, demoLink: e.target.value })}
                    className="mt-1"
                  />
                </div>

                <div>
                  <Label htmlFor="presentationLink" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5">
                    <Presentation className="h-3.5 w-3.5" /> Slide Deck / PPT URL
                  </Label>
                  <Input
                    id="presentationLink"
                    placeholder="https://docs.google.com/presentation/d/..."
                    value={form.presentationLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, presentationLink: e.target.value })}
                    className="mt-1"
                  />
                </div>

                <div>
                  <Label htmlFor="videoLink" className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5">
                    <Video className="h-3.5 w-3.5" /> Demo Video URL
                  </Label>
                  <Input
                    id="videoLink"
                    placeholder="https://youtube.com/watch?v=..."
                    value={form.videoLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, videoLink: e.target.value })}
                    className="mt-1"
                  />
                </div>
              </div>

              {!isLocked && (
                <div className="flex justify-end gap-3 pt-3">
                  <Button
                    variant="outline"
                    onClick={handleSaveDraft}
                    loading={saveDraftMut.isPending}
                  >
                    <Save className="h-4 w-4" /> Save Project Draft
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right Col: Submission Readiness Checklist */}
        <div className="space-y-6">
          <Card className="p-6">
            <div className="mb-4">
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Readiness Checklist
              </h3>
              <p className="text-xs text-[--color-muted]">
                {readinessChecklist.completedCount} of {readinessChecklist.totalCount} requirements satisfied
              </p>
            </div>

            {/* Meter */}
            <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden mb-4 border border-slate-200">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  readinessChecklist.isReady ? "bg-emerald-500" : "bg-[var(--hackhub-orange)]"
                }`}
                style={{
                  width: `${Math.round(
                    (readinessChecklist.completedCount / readinessChecklist.totalCount) * 100
                  )}%`,
                }}
              />
            </div>

            <div className="space-y-2">
              {(readinessChecklist?.items || []).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-[--color-border] bg-white p-2.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {item.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : item.required ? (
                      <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-300 shrink-0" />
                    )}
                    <span className={`font-semibold truncate ${item.completed ? "text-slate-800" : "text-slate-500"}`}>
                      {item.label}
                    </span>
                  </div>
                  <span className="text-[10px] text-[--color-muted] shrink-0 ml-1">
                    {item.hint}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 pt-3 border-t border-[--color-border]">
              <Button
                variant="outline"
                size="sm"
                className="w-full text-xs"
                onClick={handleRunPreCheck}
                loading={preCheckMut.isPending}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" /> Run Originality Pre-Check
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* 3. Section C & D: Originality Analysis & AI Technical Screening Cards */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* C. Originality Pre-Check Card */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Originality & Provenance Pre-Check
              </h3>
            </div>
            {originalityReport ? (
              <Badge tone={originalityReport.riskLevel === "low" || originalityReport.riskLevel === "clear" ? "success" : "warning"}>
                Score: {originalityReport.originalityScore}%
              </Badge>
            ) : originalityPreCheck ? (
              <Badge tone={originalityPreCheck.riskLevel === "low" ? "success" : "warning"}>
                Score: {originalityPreCheck.originalityScore}%
              </Badge>
            ) : (
              <Badge tone="muted">Not Run Yet</Badge>
            )}
          </div>

          <p className="text-xs text-[--color-muted] mb-4">
            Advisory scan verifying repository history, commit continuity, provenance, and code similarity before final judging.
          </p>

          {originalityReport ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Risk Assessment:</span>
                  <span className="font-bold capitalize text-slate-800">{originalityReport.riskLevel}</span>
                </div>
                {originalityReport.provenance && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Repo Age:</span>
                      <span className="font-semibold text-slate-800">{originalityReport.provenance.repoAgeDays || 0} days</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Fork Status:</span>
                      <span className="font-semibold text-slate-800">
                        {originalityReport.provenance.isFork ? "Forked upstream" : "Original standalone repo"}
                      </span>
                    </div>
                  </>
                )}
                {originalityReport.summary && (
                  <p className="text-slate-600 italic pt-1 border-t border-slate-200">
                    "{originalityReport.summary}"
                  </p>
                )}
              </div>
            </div>
          ) : originalityPreCheck ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Risk Assessment:</span>
                  <span className="font-bold capitalize text-slate-800">{originalityPreCheck.riskLevel}</span>
                </div>
                {originalityPreCheck.repositorySignals?.map((sig, i) => (
                  <div key={i} className="flex justify-between">
                    <span className="text-slate-500">{sig.name}:</span>
                    <span className="font-semibold text-slate-800">{sig.details}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-4 text-center text-xs text-[--color-muted]">
              No pre-check report generated yet. Run a pre-check anytime to inspect signals.
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-[--color-border] flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={handleRunPreCheck}
              loading={preCheckMut.isPending}
              className="text-xs"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Scan Repository
            </Button>
          </div>
        </Card>

        {/* D. AI Technical Screening Card */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-purple-600" />
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                AI Technical Screening
              </h3>
            </div>
            {aiScreening?.status === "completed" ? (
              <Badge tone="primary">Score: {aiScreening.technicalScore ?? "N/A"}/100</Badge>
            ) : (
              <Badge tone="muted">{aiScreening?.status || "Pending Screening"}</Badge>
            )}
          </div>

          <p className="text-xs text-[--color-muted] mb-4">
            Automated technical evaluation of code structure, architectural feasibility, documentation, and innovation.
          </p>

          {aiScreening && aiScreening.status === "completed" ? (
            <div className="space-y-3">
              {/* Breakdown */}
              {aiScreening.criteriaBreakdown && aiScreening.criteriaBreakdown.length > 0 && (
                <div className="space-y-1.5">
                  {aiScreening.criteriaBreakdown.map((crit, i) => (
                    <div key={i} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-slate-700">{crit.criterion}</span>
                        <span className="font-bold text-slate-900">{crit.score}/{crit.maxScore}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-purple-500 rounded-full"
                          style={{ width: `${Math.round((crit.score / crit.maxScore) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {aiScreening.strengths && aiScreening.strengths.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 text-xs">
                  <span className="font-bold text-emerald-800">Key Strengths: </span>
                  <span className="text-emerald-900">{aiScreening.strengths.slice(0, 2).join("; ")}</span>
                </div>
              )}

              {aiScreening.summary && (
                <p className="text-xs text-slate-600 line-clamp-2 italic">
                  "{aiScreening.summary}"
                </p>
              )}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-[--color-muted]">
              AI screening runs automatically during the evaluation round. Once completed, scores and feedback breakdown will appear here.
            </div>
          )}
        </Card>
      </div>

      {/* 4. Section F: ASK HACKHUB AI (Authorized Context-Aware Student Assistant) */}
      <Card className="p-6 border-3 border-[var(--hackhub-ink)] shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-orange-100 p-2 text-[var(--hackhub-orange)] shadow-[2px_2px_0_var(--hackhub-ink)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Ask HackHub AI
              </h3>
              <p className="text-xs text-[--color-muted]">
                Context-aware assistant scoped strictly to your hackathon, team, and assigned deliverables.
              </p>
            </div>
          </div>
        </div>

        {/* Quick prompt chips */}
        <div className="flex flex-wrap gap-2 mb-4">
          {[
            "What is our assigned problem?",
            "What are the submission requirements?",
            "What is still incomplete?",
            "When is the submission deadline?",
            "Explain our evaluation criteria.",
            "Summarize our latest screening report.",
          ].map((prompt, i) => (
            <button
              key={i}
              onClick={() => handleAskAi(prompt)}
              disabled={askAssistantMut.isPending}
              className="rounded-full border border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] px-3 py-1 text-xs font-semibold text-[var(--hackhub-ink)] hover:bg-white shadow-[1px_1px_0_var(--hackhub-ink)] transition-transform active:scale-95 disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Chat Stream Window */}
        <div className="h-64 overflow-y-auto rounded-xl border-2 border-[var(--hackhub-ink)] bg-slate-50/70 p-4 space-y-3">
          {aiChatHistory.map((msg, i) => (
            <div
              key={i}
              className={`flex flex-col ${msg.sender === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl p-3 text-xs sm:text-sm ${
                  msg.sender === "user"
                    ? "bg-[var(--hackhub-orange)] text-white font-medium shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-white text-[var(--hackhub-ink)] border border-[var(--hackhub-ink)] shadow-[2px_2px_0_rgba(0,0,0,0.06)] leading-relaxed whitespace-pre-line"
                }`}
              >
                {msg.text}
              </div>
              {msg.sources && msg.sources.length > 0 && (
                <div className="mt-1 flex items-center gap-1 text-[10px] text-[--color-muted]">
                  <span>Sources: {msg.sources.join(", ")}</span>
                </div>
              )}
            </div>
          ))}

          {askAssistantMut.isPending && (
            <div className="flex items-center gap-2 rounded-2xl bg-white p-3 text-xs border border-[var(--hackhub-ink)] text-[--color-muted] w-fit">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--hackhub-orange)]" />
              <span>HackHub AI is analyzing your hackathon context...</span>
            </div>
          )}
        </div>

        {/* Chat Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAskAi();
          }}
          className="mt-3 flex gap-2"
        >
          <Input
            placeholder="Ask any question about your project, problem, criteria, or deadlines..."
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            disabled={askAssistantMut.isPending}
            className="flex-1"
          />
          <Button
            type="submit"
            disabled={!aiQuestion.trim() || askAssistantMut.isPending}
            className="gap-1.5 shrink-0"
          >
            <Send className="h-4 w-4" /> Ask
          </Button>
        </form>
      </Card>

      {/* 5. Section G: Evaluation Preview ("How Will My Project Be Evaluated?") */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              How Will My Project Be Evaluated?
            </h3>
            <p className="text-xs text-[--color-muted]">
              Official evaluation rubric configured by {hackathon.title} organizers
            </p>
          </div>
        </div>

        {(hackathon.evaluationCriteria || []).length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {hackathon.evaluationCriteria?.map((crit, i) => (
              <div
                key={i}
                className="rounded-xl border border-[--color-border] bg-white p-4 space-y-2 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm text-[var(--hackhub-ink)]">
                    {crit.name}
                  </h4>
                  <Badge tone="primary">{crit.weight}%</Badge>
                </div>
                {crit.description && (
                  <p className="text-xs text-[--color-muted]">
                    {crit.description}
                  </p>
                )}
                {/* Visual bar */}
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[var(--hackhub-orange)] rounded-full"
                    style={{ width: `${crit.weight}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-[--color-muted]">
            Organizers have not published specific criterion percentages yet. Standard HackHub AI evaluation rubric applies.
          </div>
        )}
      </Card>

      {/* Confirm Final Submission Modal */}
      <Dialog
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title="Confirm Final Project Submission"
        description="Are you sure you want to submit your final project? Once submitted, your submission will be officially locked for judging and AI screening."
      >
        <div className="space-y-4 pt-2">
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Important Submission Checklist
            </p>
            <p>
              Your GitHub repository, title, and demo will be locked. You currently have {readinessChecklist.completedCount} of {readinessChecklist.totalCount} verification items satisfied.
            </p>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setConfirmSubmitOpen(false)}
            >
              Continue Editing
            </Button>
            <Button
              onClick={handleSubmitFinal}
              loading={submitMut.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
            >
              Confirm & Submit
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Originality Modal */}
      <OriginalityPreCheckModal
        open={preCheckModalOpen}
        onClose={() => setPreCheckModalOpen(false)}
        result={preCheckResult}
        loading={preCheckMut.isPending}
      />

      {/* Submission Version History Dialog */}
      <Dialog
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title="Submission Version Audit History"
        description="Historical snapshots for this team. Every version and evaluation is immutably archived."
      >
        <div className="space-y-4 pt-2 max-h-[60vh] overflow-y-auto">
          {historyLoading ? (
            <div className="py-6 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-[var(--hackhub-orange)]" />
            </div>
          ) : submissionHistory.length > 0 ? (
            <div className="space-y-2.5">
              {submissionHistory.map((hist) => (
                <div key={hist._id || hist.version} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800 text-sm">
                      Version v{hist.version}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">
                      {new Date(hist.archivedAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-700">{hist.title}</p>
                  <p className="text-[11px] text-slate-500 font-mono truncate">
                    Repo: {hist.githubLink || "None"}
                  </p>
                  <div className="flex items-center gap-2 pt-1 border-t border-slate-200 text-[10px]">
                    <span className="font-semibold text-slate-600">Status: {hist.status}</span>
                    {hist.screeningResult && (
                      <span className="text-purple-700 font-medium">
                        Score: {hist.screeningResult.overallScore ?? "—"}/100
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-6 text-xs text-slate-400">
              No previous archived versions yet. Current active submission is v{submission?.version || 1}.
            </div>
          )}

          <div className="flex justify-end pt-2 border-t">
            <Button size="sm" variant="outline" onClick={() => setHistoryModalOpen(false)}>
              Close Audit Log
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
