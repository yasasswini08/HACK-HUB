import { useState, useEffect } from "react";
import {
  Gavel,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Info,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Sparkles,
  Save,
  Lock,
  FileText,
  Presentation,
  Layers,
  Code,
  Lightbulb,
  BookOpen,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useTeamSubmission } from "@/hooks/useSubmissions";
import { useJudgmentsForRound, useCreateJudgment, useUpdateJudgment, useFinalizeJudgment } from "@/hooks/useJudgments";
import { useTeamAIReport } from "@/hooks/useAIReports";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import type { JudgmentDecision, JudgmentConfidence, ReviewRound, Team } from "@/types";

interface JudgeScoringSectionProps {
  hackathonId: string;
  selectedRoundNumber?: number;
  selectedRound?: any;
  selectedTeamId?: string | null;
  onSelectTeam: (teamId: string) => void;
}

export function JudgeScoringSection({
  hackathonId,
  selectedRoundNumber = 1,
  selectedRound = null,
  selectedTeamId,
  onSelectTeam,
}: JudgeScoringSectionProps) {
  const { toast } = useToast();

  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);
  const { data: roundsData } = useReviewRounds(hackathonId);
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(
    hackathonId,
    selectedRound?._id,
    selectedRoundNumber
  );

  const allTeams = teamsData?.teams || [];
  // Round qualification gate
  const teams = allTeams.filter((t) => {
    if (t.status === "eliminated") return false;
    return (t.currentQualifiedRound || 1) >= selectedRoundNumber;
  });

  const activeTeamId = selectedTeamId || (teams.length > 0 ? teams[0]._id : null);
  const activeTeam = teams.find((t) => t._id === activeTeamId);

  const activeRound = selectedRound ||
    (roundsData?.reviewRounds || []).find((r) => r.roundNumber === selectedRoundNumber) ||
    (roundsData?.reviewRounds || []).find((r) => r.status === "active") ||
    roundsData?.reviewRounds?.[0];

  // Specific team data
  const { data: subData } = useTeamSubmission(hackathonId, activeTeamId || undefined);
  const { data: aiData } = useTeamAIReport(hackathonId, activeTeamId || undefined);

  // Mutations
  const createMut = useCreateJudgment(hackathonId);
  const updateMut = useUpdateJudgment(hackathonId);
  const finalizeMut = useFinalizeJudgment(hackathonId);

  // Current judgment for this team in this round
  const existingJudgment = (judgmentsData?.judgments || []).find((j) => {
    const tid = typeof j.team === "string" ? j.team : j.team?._id;
    return tid === activeTeamId;
  });

  const isFinalized = existingJudgment?.status === "finalized";

  // Form State
  const [decision, setDecision] = useState<JudgmentDecision>("advance");
  const [notes, setNotes] = useState("");
  const [internalComments, setInternalComments] = useState("");
  const [confidence, setConfidence] = useState<JudgmentConfidence>("high");
  const [overrideReason, setOverrideReason] = useState("");
  const [criterionScores, setCriterionScores] = useState<Record<string, number>>({});
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);

  // Default Round Rubrics
  const defaultRound1Criteria = [
    { key: "problem_relevance", name: "Problem Understanding & Relevance", maxScore: 25, description: "Clear articulation of the real-world problem and alignment with target problem statement." },
    { key: "novelty_innovation", name: "Novelty & Core Innovation", maxScore: 25, description: "Originality and distinctiveness of the proposed solution compared to existing market solutions." },
    { key: "feasibility", name: "Technical Feasibility & Viability", maxScore: 25, description: "Plausibility of execution, realistic architecture, and sound implementation approach." },
    { key: "impact_clarity", name: "Expected Impact & Solution Clarity", maxScore: 25, description: "Scale of potential benefit, practical utility, and clarity of the idea submission." },
  ];

  const defaultRound2Criteria = [
    { key: "model_architecture", name: "Model / Prototype Architecture", maxScore: 25, description: "Technical depth, algorithm/model selection, data flow, and pipeline soundness." },
    { key: "technical_implementation", name: "Technical Implementation & Code", maxScore: 25, description: "Code structure, modularity, functioning prototype logic, and error handling." },
    { key: "performance_metrics", name: "Performance & Feasibility", maxScore: 25, description: "Empirical results, evaluation metrics, and system responsiveness." },
    { key: "deliverables_quality", name: "Technical Deliverables", maxScore: 25, description: "Repository quality, technical documentation, and setup clarity." },
  ];

  const defaultRound3Criteria = [
    { key: "full_stack_integration", name: "Full-Stack Integration & Functionality", maxScore: 30, description: "End-to-end integration across frontend, backend, database, and APIs." },
    { key: "demo_presentation", name: "Live Demonstration Quality", maxScore: 25, description: "Live execution, UX polish, responsiveness, and resilience under inspection." },
    { key: "problem_solving", name: "Problem-Solving Effectiveness", maxScore: 25, description: "How thoroughly the deployed software solves the declared problem." },
    { key: "production_readiness", name: "Code Quality & Engineering", maxScore: 20, description: "Maintainability, test coverage, deployment stability, and documentation." },
  ];

  const activeRubric =
    activeRound?.evaluationCriteria && activeRound.evaluationCriteria.length > 0
      ? activeRound.evaluationCriteria
      : selectedRoundNumber === 1
      ? defaultRound1Criteria
      : selectedRoundNumber === 2
      ? defaultRound2Criteria
      : defaultRound3Criteria;

  // Sync form when active team or judgment changes
  useEffect(() => {
    if (existingJudgment) {
      setDecision(existingJudgment.decision || "advance");
      setNotes(existingJudgment.notes || "");
      setInternalComments(existingJudgment.internalComments || "");
      setConfidence(existingJudgment.decisionConfidence || "high");
      setOverrideReason(existingJudgment.overrideReason || "");
      if (existingJudgment.criterionScores && Array.isArray(existingJudgment.criterionScores)) {
        const scoreMap: Record<string, number> = {};
        existingJudgment.criterionScores.forEach((cs) => {
          scoreMap[cs.criterionKey] = cs.score;
        });
        setCriterionScores(scoreMap);
      } else {
        setCriterionScores({});
      }
    } else {
      setDecision("advance");
      setNotes("");
      setInternalComments("");
      setConfidence("high");
      setOverrideReason("");
      setCriterionScores({});
    }
  }, [activeTeamId, existingJudgment?._id]);

  const aiRecommendation = aiData?.report?.recommendation;
  const isOverridingAI =
    !!aiRecommendation &&
    decision !== "hold" &&
    ((aiRecommendation === "eliminate" && decision === "advance") ||
      (aiRecommendation === "advance" && decision === "eliminate"));

  // Build criterion scores payload
  const formattedCriterionScores = activeRubric.map((c: any) => ({
    criterionKey: c.key,
    criterionName: c.name,
    score: criterionScores[c.key] ?? 0,
    maxScore: c.maxScore,
  }));
  const totalScore = formattedCriterionScores.reduce((acc: number, curr: any) => acc + curr.score, 0);

  const handleSaveDraft = async () => {
    if (!activeTeamId) return;
    try {
      if (existingJudgment) {
        await updateMut.mutateAsync({
          judgmentId: existingJudgment._id,
          data: {
            decision,
            notes,
            internalComments,
            decisionConfidence: confidence,
            overrideReason,
            criterionScores: formattedCriterionScores,
            totalScore,
          },
        });
        toast(`Round ${selectedRoundNumber} draft evaluation updated successfully`, "success");
      } else {
        await createMut.mutateAsync({
          teamId: activeTeamId,
          decision,
          notes,
          internalComments,
          decisionConfidence: confidence,
          roundId: activeRound?._id,
          roundNumber: selectedRoundNumber,
          criterionScores: formattedCriterionScores,
          totalScore,
        });
        toast(`Round ${selectedRoundNumber} draft evaluation created successfully`, "success");
      }
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save draft evaluation", "error");
    }
  };

  const handleFinalize = async () => {
    if (!activeTeamId) return;
    try {
      let judgmentId = existingJudgment?._id;
      if (!judgmentId) {
        const created = await createMut.mutateAsync({
          teamId: activeTeamId,
          decision,
          notes,
          internalComments,
          decisionConfidence: confidence,
          roundId: activeRound?._id,
          roundNumber: selectedRoundNumber,
          criterionScores: formattedCriterionScores,
          totalScore,
        });
        judgmentId = created.judgment._id;
      } else {
        await updateMut.mutateAsync({
          judgmentId,
          data: {
            decision,
            notes,
            internalComments,
            decisionConfidence: confidence,
            overrideReason,
            criterionScores: formattedCriterionScores,
            totalScore,
          },
        });
      }

      await finalizeMut.mutateAsync(judgmentId);
      toast(`Round ${selectedRoundNumber} evaluation finalized and locked successfully!`, "success");
      setConfirmFinalizeOpen(false);
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize evaluation", "error");
    }
  };

  if (teamsLoading) return <Spinner label="Loading scoring portal..." />;

  if (teams.length === 0) {
    return (
      <EmptyState
        icon={<Gavel className="h-8 w-8 text-[var(--hackhub-ink)]" />}
        title="No Teams Available for Scoring"
        description="Assigned teams will appear here once teams are verified by the organizer."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Gavel className="h-5 w-5 text-[var(--hackhub-orange)]" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Scoring & Evaluation
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            Submit your authoritative evaluation decisions for assigned teams. Your feedback and scores will be used in qualification advancement.
          </p>
        </div>

        {activeRound && (
          <div className="shrink-0 flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2.5 py-1 rounded-full border border-purple-200">
              Round {activeRound.roundNumber}: {activeRound.title}
            </span>
            <span
              className={cn(
                "text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border",
                (activeRound.roundMode || "online") === "online"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-blue-50 text-blue-700 border-blue-200"
              )}
            >
              {(activeRound.roundMode || "online")}
            </span>
          </div>
        )}
      </div>

      {activeRound?.roundMode === "offline" && (
        <div className="rounded-xl border-2 border-blue-300 bg-blue-50/70 p-4 text-xs font-medium text-blue-900 flex items-start gap-3 shadow-[1px_1px_0_#93C5FD]">
          <Gavel className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Offline Round — In-Person Judging Workflow</p>
            <p className="mt-0.5 text-blue-800">
              This round is conducted on-site. Evaluate the team's project, code, or demonstration in person and record your authoritative scores and advancement decisions directly below.
            </p>
          </div>
        </div>
      )}

      {/* Main Grid: Team Selector (4 cols) + Scoring Card (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Team List */}
        <div className="lg:col-span-4 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60 px-1">
            Assigned Teams ({teams.length})
          </p>
          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {teams.map((t) => {
              const isSelected = t._id === activeTeamId;
              const j = (judgmentsData?.judgments || []).find((item) => {
                const tid = typeof item.team === "string" ? item.team : item.team?._id;
                return tid === t._id;
              });
              const isDone = j?.status === "finalized";
              const isDraft = j?.status === "draft";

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
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-[var(--hackhub-ink)]/60">#{t.teamNumber}</span>
                      <p className="truncate text-sm font-semibold">{t.teamName}</p>
                    </div>
                    <span className="text-[11px] text-[var(--hackhub-ink)]/50">{t.members.length} members</span>
                  </div>
                  <div>
                    {isDone ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-800" title="Finalized">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </span>
                    ) : isDraft ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 text-amber-800" title="Draft saved">
                        <Clock className="h-3.5 w-3.5" />
                      </span>
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[var(--hackhub-ink)]/30" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Scoring Form */}
        <div className="lg:col-span-8 space-y-5">
          {activeTeam && (
            <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] bg-white space-y-6">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b-2 border-[var(--hackhub-ink)]/10">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                      Team #{activeTeam.teamNumber}
                    </span>
                    {isFinalized ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        <Lock className="h-3 w-3" /> Finalized & Locked
                      </span>
                    ) : existingJudgment?.status === "draft" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <Clock className="h-3 w-3" /> Draft In-Progress
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300">
                        Unscored
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {activeTeam.teamName}
                  </h3>
                </div>

                {/* AI Advisory Hint */}
                {aiRecommendation && (
                  <div className="text-right">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50 block">AI Advisory Hint</span>
                    <div className="flex items-center gap-1.5 justify-end mt-0.5">
                      <Sparkles className="h-3.5 w-3.5 text-purple-600" />
                      <StatusBadge status={aiRecommendation} />
                    </div>
                  </div>
                )}
              </div>

              {/* Round-Specific Submission Artifacts Showcase */}
              {subData?.submission ? (
                <div className="space-y-4">
                  {selectedRoundNumber === 1 && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)]/20 bg-slate-50/70 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 border-[var(--hackhub-ink)]/10">
                        <div className="flex items-center gap-1.5 font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                          <Lightbulb className="h-4 w-4 text-purple-600" />
                          <span>Round 1 Idea Submission Evidence</span>
                        </div>
                        <Badge tone="primary" className="text-[11px]">
                          Idea Stage Review
                        </Badge>
                      </div>

                      {/* Project Title & Problem Statement */}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                            Project Title
                          </span>
                          <p className="text-sm font-semibold text-[var(--hackhub-ink)]">
                            {subData.submission.title || "Untitled Project"}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                            Problem Statement / Context
                          </span>
                          <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed whitespace-pre-wrap">
                            {subData.submission.problemStatementText || subData.submission.description || "No specific problem text provided."}
                          </p>
                        </div>
                      </div>

                      {/* Proposed Solution & Core Innovation */}
                      <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-[var(--hackhub-ink)]/10">
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                            Proposed Solution & Concept
                          </span>
                          <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed whitespace-pre-wrap">
                            {subData.submission.proposedSolution || subData.submission.description || "No proposed solution text provided."}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                            Core Innovation & Expected Impact
                          </span>
                          <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed whitespace-pre-wrap">
                            {subData.submission.coreInnovation || "No innovation statement provided."}
                          </p>
                        </div>
                      </div>

                      {/* Supporting Documents (Optional) */}
                      <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 space-y-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60 block">
                          Supporting Materials (Optional)
                        </span>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          {subData.submission.pitchDeckUrl ? (
                            <a
                              href={subData.submission.pitchDeckUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200 hover:bg-purple-100"
                            >
                              <Presentation className="h-3.5 w-3.5" /> Pitch Deck <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400 text-xs">Pitch Deck: Not provided (Optional)</span>
                          )}

                          {subData.submission.ideaDocumentUrl ? (
                            <a
                              href={subData.submission.ideaDocumentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 hover:bg-blue-100"
                            >
                              <FileText className="h-3.5 w-3.5" /> Idea Proposal Doc <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400 text-xs">Proposal Doc: Not provided (Optional)</span>
                          )}

                          {subData.submission.architectureDocumentUrl ? (
                            <a
                              href={subData.submission.architectureDocumentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200 hover:bg-indigo-100"
                            >
                              <Layers className="h-3.5 w-3.5" /> Architecture Doc <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400 text-xs">Architecture Doc: Not provided (Optional)</span>
                          )}
                        </div>
                      </div>

                      {/* Technical Deliverables & Status */}
                      <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex flex-wrap items-center gap-4 text-xs">
                        <span className="font-bold text-[var(--hackhub-ink)]">Technical Artifacts:</span>
                        {subData.submission.githubLink ? (
                          <a
                            href={subData.submission.githubLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                          >
                            <GitBranch className="h-3.5 w-3.5" /> Repository <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            GitHub: Not required for Round 1
                          </span>
                        )}

                        {subData.submission.demoLink ? (
                          <a
                            href={subData.submission.demoLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Live Demo
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            Live Demo: Not required for Round 1
                          </span>
                        )}

                        {subData.submission.techStack && (
                          <span className="text-xs text-[var(--hackhub-ink)]/70">
                            <strong>Proposed Tech:</strong> {subData.submission.techStack}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedRoundNumber === 2 && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)]/20 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 border-[var(--hackhub-ink)]/10">
                        <div className="flex items-center gap-1.5 font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                          <Layers className="h-4 w-4 text-blue-600" />
                          <span>Round 2 Model & Prototype Evidence</span>
                        </div>
                        <Badge tone="muted" className="text-[11px]">
                          Technical Implementation Review
                        </Badge>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 text-xs">
                        <div>
                          <span className="font-bold text-[var(--hackhub-ink)]/60 block">Project / Model Title:</span>
                          <p className="font-semibold text-sm text-[var(--hackhub-ink)] mt-0.5">
                            {subData.submission.title || "Untitled"}
                          </p>
                        </div>
                        <div>
                          <span className="font-bold text-[var(--hackhub-ink)]/60 block">Tech Stack:</span>
                          <p className="text-[var(--hackhub-ink)]/80 mt-0.5">
                            {subData.submission.techStack || "Not specified"}
                          </p>
                        </div>
                      </div>

                      {subData.submission.modelDetails && (
                        <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 text-xs">
                          <span className="font-bold text-[var(--hackhub-ink)]/60 block">Model & Architecture Details:</span>
                          <p className="text-[var(--hackhub-ink)]/80 mt-0.5 leading-relaxed whitespace-pre-wrap">
                            {subData.submission.modelDetails}
                          </p>
                        </div>
                      )}

                      <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex flex-wrap items-center gap-4 text-xs">
                        <span className="font-bold text-[var(--hackhub-ink)]">Deliverable Links:</span>
                        {subData.submission.githubLink ? (
                          <a
                            href={subData.submission.githubLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                          >
                            <GitBranch className="h-3.5 w-3.5" /> Repository <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">Repository: Not provided</span>
                        )}
                        {subData.submission.demoLink ? (
                          <a
                            href={subData.submission.demoLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Demo / Prototype
                          </a>
                        ) : (
                          <span className="text-slate-400">Demo: Not provided</span>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedRoundNumber === 3 && (
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)]/20 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 border-[var(--hackhub-ink)]/10">
                        <div className="flex items-center gap-1.5 font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          <span>Round 3 Final Integration & Demo Deliverables</span>
                        </div>
                        <Badge tone="success" className="text-[11px]">
                          Final Deliverables Review
                        </Badge>
                      </div>

                      <div className="text-xs space-y-1">
                        <span className="font-bold text-[var(--hackhub-ink)]/60 block">Final Project Title:</span>
                        <p className="font-bold text-base text-[var(--hackhub-ink)]">
                          {subData.submission.title || "Untitled Project"}
                        </p>
                        <p className="text-[var(--hackhub-ink)]/80 leading-relaxed mt-1">
                          {subData.submission.description}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex flex-wrap items-center gap-4 text-xs">
                        <span className="font-bold text-[var(--hackhub-ink)]">Final Artifacts:</span>
                        {subData.submission.githubLink ? (
                          <a
                            href={subData.submission.githubLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-bold text-blue-600 hover:underline bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200"
                          >
                            <GitBranch className="h-3.5 w-3.5" /> Final Repository <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-rose-600 font-semibold">Missing GitHub Repository</span>
                        )}

                        {subData.submission.demoLink ? (
                          <a
                            href={subData.submission.demoLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 font-bold text-emerald-700 hover:underline bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Live Deployed Demo <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-rose-600 font-semibold">Missing Live Demo URL</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border-2 border-dashed border-[var(--hackhub-ink)]/20 p-4 text-center text-xs text-[var(--hackhub-ink)]/60">
                  No submission artifact record loaded for this team yet.
                </div>
              )}

              {/* Round Rubric Display & Criterion Scoring */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                    Round {selectedRoundNumber} Scoring Rubric & Evaluation Criteria
                  </p>
                  <span className="font-mono text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-full border border-purple-200">
                    Total Score: <strong>{totalScore}</strong> / {activeRubric.reduce((acc: number, c: any) => acc + (c.maxScore || 25), 0)} pts
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {activeRubric.map((c: any) => {
                    const currentVal = criterionScores[c.key] ?? 0;
                    return (
                      <div
                        key={c.key}
                        className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50/70 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex justify-between items-center font-bold text-[var(--hackhub-ink)]">
                          <span>{c.name}</span>
                          <span className="font-mono text-purple-700 bg-purple-100/70 px-2 py-0.5 rounded">
                            {currentVal} / {c.maxScore} pts
                          </span>
                        </div>
                        {c.description && (
                          <p className="text-[11px] text-[var(--hackhub-ink)]/60 leading-relaxed">
                            {c.description}
                          </p>
                        )}
                        {!isFinalized ? (
                          <div className="flex items-center gap-3 pt-1">
                            <input
                              type="range"
                              min="0"
                              max={c.maxScore}
                              value={currentVal}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setCriterionScores((prev) => ({ ...prev, [c.key]: val }));
                              }}
                              className="flex-1 accent-purple-600"
                            />
                            <Input
                              type="number"
                              min="0"
                              max={c.maxScore}
                              value={currentVal}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(c.maxScore, Number(e.target.value) || 0));
                                setCriterionScores((prev) => ({ ...prev, [c.key]: val }));
                              }}
                              className="w-16 h-8 text-center font-mono font-bold text-xs"
                            />
                          </div>
                        ) : (
                          <div className="font-mono font-bold text-xs text-purple-800">
                            Score Recorded: {currentVal} pts
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Decision & Score Entry Form */}
              <div className="space-y-4 pt-2 border-t-2 border-[var(--hackhub-ink)]/10">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                      Authoritative Decision *
                    </Label>
                    <Select
                      disabled={isFinalized}
                      value={decision}
                      onChange={(e) => setDecision(e.target.value as JudgmentDecision)}
                      className="mt-1 font-semibold border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)]"
                    >
                      <option value="advance">Advance to Next Stage</option>
                      <option value="hold">Hold / Secondary Review</option>
                      <option value="eliminate">Eliminate</option>
                    </Select>
                  </div>

                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                      Decision Confidence
                    </Label>
                    <Select
                      disabled={isFinalized}
                      value={confidence}
                      onChange={(e) => setConfidence(e.target.value as JudgmentConfidence)}
                      className="mt-1 font-semibold border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)]"
                    >
                      <option value="high">High Confidence</option>
                      <option value="medium">Medium Confidence</option>
                      <option value="low">Low Confidence (Requires Review)</option>
                    </Select>
                  </div>
                </div>

                {/* Overriding AI Notice & Mandatory Reason */}
                {isOverridingAI && (
                  <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span>AI Override Justification Required</span>
                    </div>
                    <p className="text-xs text-amber-800">
                      Your decision ({decision}) differs from the AI recommendation ({aiRecommendation}). Please specify your reasoning for transparency and audit compliance.
                    </p>
                    <Textarea
                      disabled={isFinalized}
                      rows={2}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Why did you choose to override the AI recommendation? (e.g., exceptional live presentation, novel architecture not captured by static analysis)"
                      className="border-amber-300 focus:border-amber-600 text-xs"
                    />
                  </div>
                )}

                {/* Qualitative Feedback */}
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                    Evaluation Feedback & Observations
                  </Label>
                  <Textarea
                    disabled={isFinalized}
                    rows={4}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Provide constructive feedback on implementation, architecture, creativity, and execution..."
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)] text-sm"
                  />
                </div>

                {/* Internal Judge Notes */}
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                    Confidential Internal Notes (Judges & Committee Only)
                  </Label>
                  <Textarea
                    disabled={isFinalized}
                    rows={2}
                    value={internalComments}
                    onChange={(e) => setInternalComments(e.target.value)}
                    placeholder="Notes visible only to judging committee and organizers..."
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)] text-xs"
                  />
                </div>

                {/* Actions */}
                {!isFinalized ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t-2 border-[var(--hackhub-ink)]/10">
                    <Button
                      variant="outline"
                      className="font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] hover:bg-slate-50"
                      onClick={handleSaveDraft}
                      loading={createMut.isPending || updateMut.isPending}
                    >
                      <Save className="h-4 w-4 mr-1.5" /> Save as Draft
                    </Button>

                    <Button
                      className="font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                      onClick={() => setConfirmFinalizeOpen(true)}
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5" /> Finalize Evaluation
                    </Button>
                  </div>
                ) : (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center text-xs text-emerald-800 font-semibold">
                    ✓ This evaluation has been finalized and submitted to the hackathon committee.
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Confirmation Dialog for Finalizing */}
      <Dialog
        open={confirmFinalizeOpen}
        onClose={() => setConfirmFinalizeOpen(false)}
        title="Confirm Finalize Evaluation"
      >
        <div className="space-y-4 p-4 text-sm">
          <p className="text-[var(--hackhub-ink)]">
            Are you sure you want to finalize your evaluation for <strong>{activeTeam?.teamName}</strong>?
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs">
            <p><strong>Decision:</strong> <span className="capitalize">{decision}</span></p>
            <p><strong>Confidence:</strong> <span className="capitalize">{confidence}</span></p>
            {isOverridingAI && <p><strong>Override:</strong> Yes</p>}
          </div>
          <p className="text-xs text-[var(--hackhub-ink)]/70">
            Once finalized, this judgment is locked and recorded in the official audit trail.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setConfirmFinalizeOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              onClick={handleFinalize}
              loading={finalizeMut.isPending}
            >
              Confirm & Lock Decision
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
