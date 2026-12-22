import { useState, useEffect, useMemo } from "react";
import {
  Gavel,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Sparkles,
  Save,
  Lock,
  FileText,
  Layers,
  Code2,
  Lightbulb,
  Search,
  SlidersHorizontal,
  ChevronUp,
  ChevronDown,
  Paperclip,
  Award,
  RefreshCw,
  MessageSquare,
  History as HistoryIcon,
  BookOpen,
  Check,
  Brain,
  Shield,
  Eye,
  BarChart3,
  Terminal,
  Cpu,
  Play,
  Download,
} from "lucide-react";
import { ExecutionPanel } from "./ExecutionPanel";
import {
  PresentationPreviewModal,
  type PreviewFileTarget,
} from "@/components/student-workspace/PresentationPreviewModal";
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
import { submissionsApi } from "@/api/submissions";
import {
  useJudgmentsForRound,
} from "@/hooks/useJudgments";
import {
  useMyTeamEvaluationScore,
  useMyRoundEvaluationScores,
  useSubmitEvaluationScore,
} from "@/hooks/useEvaluationScores";
import { useTeamAIReport } from "@/hooks/useAIReports";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import { cn, initials } from "@/lib/utils";
import type { JudgmentDecision, JudgmentConfidence, ReviewRound } from "@/types";

interface JudgeScoringSectionProps {
  hackathonId: string;
  selectedRoundNumber?: number;
  onSelectRoundNumber?: (roundNum: number) => void;
  selectedRound?: ReviewRound | null;
  selectedTeamId?: string | null;
  onSelectTeam: (teamId: string) => void;
  initialTab?: WorkspaceTab;
  assignedTeamIds?: string[];
  conflictTeamIds?: string[];
  roundRole?: "mentor" | "judge" | "jury";
  isStrictAssigned?: boolean;
}

type WorkspaceTab = "submission" | "ai" | "rubric" | "feedback" | "history" | "execution";

export function JudgeScoringSection({
  hackathonId,
  selectedRoundNumber = 1,
  onSelectRoundNumber,
  selectedRound = null,
  selectedTeamId,
  onSelectTeam,
  initialTab = "submission",
  assignedTeamIds,
  conflictTeamIds = [],
  roundRole = "judge",
  isStrictAssigned = false,
}: JudgeScoringSectionProps) {
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState("");
  const [filterPendingOnly, setFilterPendingOnly] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);
  const [assignedTeamsCollapsed, setAssignedTeamsCollapsed] = useState(false);

  // Queries
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);
  const { data: roundsData } = useReviewRounds(hackathonId, { enabled: !selectedRound });
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(
    hackathonId,
    selectedRound?._id,
    selectedRoundNumber,
    { enabled: Boolean(hackathonId) && Boolean(selectedRound?._id) }
  );

  const reviewRounds = roundsData?.reviewRounds || [];
  const allTeams = teamsData?.teams || [];

  const currentRoundObj =
    selectedRound ||
    reviewRounds.find((r) => r.roundNumber === selectedRoundNumber) ||
    reviewRounds[0];

  const { data: myRoundScoresData, refetch: refetchMyRoundScores } = useMyRoundEvaluationScores(
    hackathonId,
    currentRoundObj?._id
  );

  // Round qualification gate, COI blocking against Round 1 mentors, and round allocations
  const eligibleTeams = useMemo(() => {
    return allTeams.filter((t) => {
      if (t.status === "eliminated") return false;
      if ((t.currentQualifiedRound || 1) < selectedRoundNumber) return false;
      if (conflictTeamIds.includes(t._id)) return false;
      if (isStrictAssigned || (Array.isArray(assignedTeamIds) && assignedTeamIds.length > 0)) {
        return (assignedTeamIds || []).includes(t._id);
      }
      return true;
    });
  }, [allTeams, selectedRoundNumber, assignedTeamIds, conflictTeamIds, isStrictAssigned]);

  const myScoresMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const ev of myRoundScoresData?.evaluations || []) {
      const tid = typeof ev.team === "string" ? ev.team : ev.team?._id;
      if (tid) m.set(tid, ev);
    }
    return m;
  }, [myRoundScoresData?.evaluations]);

  // Filtered teams list based on search and status
  const filteredTeams = useMemo(() => {
    return eligibleTeams.filter((t) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = t.teamName.toLowerCase().includes(q);
        const matchesProject = (t.description || "").toLowerCase().includes(q);
        if (!matchesName && !matchesProject) return false;
      }
      if (filterPendingOnly) {
        const myScore = myScoresMap.get(t._id);
        if (myScore?.status === "submitted") return false;
        const j = (judgmentsData?.judgments || []).find((item) => {
          const tid = typeof item.team === "string" ? item.team : item.team?._id;
          return tid === t._id;
        });
        if (!myScore && j?.status === "finalized") return false;
      }
      return true;
    });
  }, [eligibleTeams, searchQuery, filterPendingOnly, myScoresMap, judgmentsData?.judgments]);

  const activeTeamId =
    selectedTeamId || (eligibleTeams.length > 0 ? eligibleTeams[0]._id : null);
  const activeTeam = eligibleTeams.find((t) => t._id === activeTeamId);

  // Specific active team queries
  const { data: subData, isLoading: subLoading } = useTeamSubmission(
    hackathonId,
    activeTeamId || undefined
  );
  const {
    data: aiData,
    isLoading: aiLoading,
  } = useTeamAIReport(hackathonId, activeTeamId || undefined, {
    roundId: currentRoundObj?._id,
    roundNumber: selectedRoundNumber,
  });
  const { data: myTeamScoreData, refetch: refetchMyTeamScore } = useMyTeamEvaluationScore(
    hackathonId,
    currentRoundObj?._id,
    activeTeamId || undefined
  );

  // Per-evaluator independent scoring mutation (Round 2 Judges & Final Jury)
  const submitScoreMut = useSubmitEvaluationScore(hackathonId, currentRoundObj?._id || "");
  const isAIEvaluating = false;

  const myTeamScore = myTeamScoreData?.evaluation || null;

  // Fallback legacy judgment summary
  const existingJudgment = useMemo(() => {
    return (judgmentsData?.judgments || []).find((j) => {
      const tid = typeof j.team === "string" ? j.team : j.team?._id;
      return tid === activeTeamId;
    });
  }, [judgmentsData?.judgments, activeTeamId]);

  const isFinalized = myTeamScore
    ? myTeamScore.status === "submitted"
    : existingJudgment?.status === "finalized";

  // Form State
  const [decision, setDecision] = useState<JudgmentDecision>("advance");
  const [notes, setNotes] = useState("");
  const [internalComments, setInternalComments] = useState("");
  const [confidence, setConfidence] = useState<JudgmentConfidence>("high");
  const [overrideReason, setOverrideReason] = useState("");
  const [criterionScores, setCriterionScores] = useState<Record<string, number>>({});
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewFileTarget | null>(null);

  const handleDownloadSubmissionFile = async (fileId: string, originalName: string) => {
    try {
      const blob = await submissionsApi.fetchSubmissionFileBlob(hackathonId, fileId, "download");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = originalName || "presentation";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to download file", "error");
    }
  };

  // Default Round Rubrics
  const defaultRound1Criteria = [
    {
      key: "problem_relevance",
      name: "Problem Understanding & Relevance",
      maxScore: 25,
      description:
        "Clear articulation of the real-world problem and alignment with the target domain.",
    },
    {
      key: "novelty_innovation",
      name: "Novelty & Core Innovation",
      maxScore: 25,
      description:
        "Originality, differentiation, and creativity of the proposed idea.",
    },
    {
      key: "feasibility",
      name: "Technical Feasibility & Viability",
      maxScore: 25,
      description:
        "Plausibility of execution, realistic architecture, and sound implementation approach.",
    },
    {
      key: "impact_clarity",
      name: "Expected Impact & Solution Clarity",
      maxScore: 25,
      description:
        "Scale of potential benefit, practical utility, and clarity of the proposal.",
    },
  ];

  const defaultRound2Criteria = [
    {
      key: "model_architecture",
      name: "Model / Prototype Architecture",
      maxScore: 25,
      description:
        "Technical depth, algorithm/model selection, data flow, and pipeline soundness.",
    },
    {
      key: "technical_implementation",
      name: "Technical Implementation & Code",
      maxScore: 25,
      description:
        "Code modularity, functioning prototype logic, repository quality, and error handling.",
    },
    {
      key: "performance_metrics",
      name: "Performance & Feasibility",
      maxScore: 25,
      description:
        "Empirical evaluation results, metrics, responsiveness, and engineering execution.",
    },
    {
      key: "deliverables_quality",
      name: "Technical Deliverables",
      maxScore: 25,
      description:
        "Completeness of configured artifacts, architecture documents, and setup clarity.",
    },
  ];

  const defaultRound3Criteria = [
    {
      key: "full_stack_integration",
      name: "Full-Stack Integration & Functionality",
      maxScore: 30,
      description:
        "End-to-end integration across frontend, backend, database, and APIs.",
    },
    {
      key: "demo_presentation",
      name: "Live Demonstration Quality",
      maxScore: 25,
      description:
        "Live execution, UX polish, responsiveness, and resilience under inspection.",
    },
    {
      key: "problem_solving",
      name: "Problem-Solving Effectiveness",
      maxScore: 25,
      description: "How thoroughly the deployed software solves the declared problem.",
    },
    {
      key: "production_readiness",
      name: "Code Quality & Engineering",
      maxScore: 20,
      description:
        "Maintainability, deployment stability, test coverage, and documentation.",
    },
  ];

  const activeRubric =
    currentRoundObj?.evaluationCriteria && currentRoundObj.evaluationCriteria.length > 0
      ? currentRoundObj.evaluationCriteria
      : selectedRoundNumber === 1
      ? defaultRound1Criteria
      : selectedRoundNumber === 2
      ? defaultRound2Criteria
      : defaultRound3Criteria;

  // Sync form when active team or this evaluator's independent score changes
  useEffect(() => {
    if (myTeamScore) {
      setNotes(myTeamScore.overallComment || "");
      const scoreMap: Record<string, number> = {};
      for (const cs of myTeamScore.criterionScores || []) {
        const matched = activeRubric.find(
          (c: any) =>
            String(c._id || "") === String(cs.criterionId) ||
            String(c.key || "") === String(cs.criterionId) ||
            c.name === (cs as any).criterionName
        );
        if (matched) {
          scoreMap[matched.key] = cs.score;
        }
      }
      setCriterionScores(scoreMap);
    } else if (selectedRoundNumber === 1 && existingJudgment) {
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
  }, [activeTeamId, myTeamScore?._id, myTeamScore?.updatedAt, selectedRoundNumber]);

  const aiReport = aiData?.report;
  const aiRecommendation = aiReport?.recommendation;
  const isOverridingAI =
    !!aiRecommendation &&
    decision !== "hold" &&
    (((aiRecommendation === "eliminate" || aiRecommendation === "reject") && decision === "advance") ||
      (aiRecommendation === "advance" && decision === "eliminate"));

  // Calculate scores
  const formattedCriterionScores = activeRubric.map((c: any) => ({
    criterionKey: c.key,
    criterionName: c.name,
    score: criterionScores[c.key] ?? 0,
    maxScore: c.maxScore,
  }));
  const totalScore = formattedCriterionScores.reduce(
    (acc: number, curr: any) => acc + curr.score,
    0
  );
  const maxTotalScore = activeRubric.reduce(
    (acc: number, c: any) => acc + (c.maxScore || 25),
    0
  );

  // Evaluator type & configured weights from current review round
  const roundEvaluatorType = currentRoundObj?.evaluatorType || "judge";
  const humanWeight = currentRoundObj?.humanWeightPercent ?? 100;
  const aiWeight = currentRoundObj?.aiWeightPercent ?? 0;

  // Has the human judge submitted/saved or entered any non-zero rubric scores?
  const hasHumanEvaluation =
    isFinalized ||
    myTeamScore?.status === "draft" ||
    Object.values(criterionScores).some((s) => typeof s === "number" && s > 0);

  const humanJudgeScore =
    myTeamScore && Object.keys(criterionScores).length === 0 ? myTeamScore.totalScore : totalScore;
  const hasAIScore = aiReport && typeof aiReport.totalScore === "number";

  let displayedTotalScore: string | number = "—";
  let displayedTotalStatus = "Awaiting your evaluation";

  if (roundEvaluatorType === "ai") {
    if (hasAIScore) {
      displayedTotalScore = aiReport.totalScore;
      displayedTotalStatus = "AI Evaluated";
    } else if (aiLoading) {
      displayedTotalScore = "—";
      displayedTotalStatus = "Loading AI report...";
    } else {
      displayedTotalScore = "—";
      displayedTotalStatus = "Organizer AI Batch Pending";
    }
  } else if (roundEvaluatorType === "hybrid") {
    if (hasHumanEvaluation) {
      if (hasAIScore) {
        const weighted = Math.round(
          ((humanJudgeScore * humanWeight) + (aiReport.totalScore * aiWeight)) / 100
        );
        displayedTotalScore = weighted;
        displayedTotalStatus = isFinalized ? "Submitted (Hybrid)" : "Draft saved (Hybrid)";
      } else {
        displayedTotalScore = humanJudgeScore;
        displayedTotalStatus = isFinalized ? "Submitted (Awaiting AI)" : "Draft saved (Awaiting AI)";
      }
    } else {
      displayedTotalScore = "—";
      displayedTotalStatus = "Awaiting your evaluation";
    }
  } else {
    // Independent Judge / Jury Rubric Score
    if (isFinalized) {
      displayedTotalScore = humanJudgeScore;
      displayedTotalStatus = roundRole === "jury" ? "Jury Submitted (Locked)" : "Submitted (Locked)";
    } else if (myTeamScore?.status === "draft") {
      displayedTotalScore = humanJudgeScore;
      displayedTotalStatus = "Draft saved";
    } else if (Object.values(criterionScores).some((s) => typeof s === "number" && s > 0)) {
      displayedTotalScore = totalScore;
      displayedTotalStatus = "In Progress";
    } else {
      displayedTotalScore = "—";
      displayedTotalStatus = "Awaiting your evaluation";
    }
  }

  // Counts for THIS evaluator's round summary strip (isolated per judge/jury)
  const eligibleCount = eligibleTeams.length;
  const finalizedCount = (myRoundScoresData?.evaluations || []).filter(
    (s) => s.status === "submitted"
  ).length;
  const pendingCount = Math.max(0, eligibleCount - finalizedCount);

  // Dynamic round navigation options from actual configured ReviewRounds (2, 3, or N rounds)
  const maxRoundNum = reviewRounds.reduce((acc, r) => Math.max(acc, Number(r.roundNumber || 1)), 1);
  const roundNavigationOptions =
    reviewRounds.length > 0
      ? reviewRounds.map((r) => {
          const rNum = Number(r.roundNumber || 1);
          const isR1 = rNum === 1 || (r as any).evaluationMethod === "ai_only";
          const isFinal = !isR1 && rNum === maxRoundNum && maxRoundNum >= 2;
          return {
            roundNumber: rNum,
            badgeText: `R${rNum}`,
            title: r.title || `Round ${rNum}`,
            fullTitle: `Round ${rNum} — ${r.title || (isR1 ? "Idea Evaluation" : isFinal ? "Final Jury Evaluation" : "Judge Evaluation")}`,
            description:
              r.description ||
              (isR1
                ? "Evaluated solely by Organizer-started AI. Mentors provide non-scoring guidance."
                : isFinal
                ? "Independent Jury panel scoring for finalized hackathon rankings."
                : "Human judge rubric evaluation for advancing teams."),
            status: r.status || "locked",
            statusBadge: isR1 ? "AI ONLY" : r.status === "active" ? "ACTIVE" : r.status === "completed" ? "DONE" : "LOCKED",
            subLabel: isR1 ? "Mentors Only" : isFinal ? "Independent Jury" : r.status === "active" ? `${pendingCount} pending` : "Upcoming",
            isLocked: r.status !== "active" && r.status !== "completed",
          };
        })
      : [
          {
            roundNumber: 1,
            badgeText: "R1",
            title: "Idea Submission",
            fullTitle: "Round 1 — Idea Evaluation",
            description: "Evaluated solely by Organizer-started AI.",
            status: "active",
            statusBadge: "AI ONLY",
            subLabel: "Mentors Only",
            isLocked: false,
          },
        ];

  const currentRoundOption =
    roundNavigationOptions.find((r) => r.roundNumber === selectedRoundNumber) ||
    roundNavigationOptions[0];

  const buildEvaluationPayload = () =>
    activeRubric.map((c: any) => ({
      criterionId: String(c._id || c.key),
      criterionName: c.name,
      score: Math.min(c.maxScore || 25, Math.max(0, criterionScores[c.key] ?? 0)),
      maxScore: c.maxScore || 25,
      comment: "",
    }));

  const handleSaveDraft = async () => {
    if (!activeTeamId || !currentRoundObj?._id) return;
    try {
      await submitScoreMut.mutateAsync({
        teamId: activeTeamId,
        criterionScores: buildEvaluationPayload(),
        overallComment: notes,
        status: "draft",
      });
      toast(`Round ${selectedRoundNumber} independent draft saved`, "success");
      refetchMyTeamScore();
      refetchMyRoundScores();
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save draft evaluation", "error");
    }
  };

  const handleFinalize = async () => {
    if (!activeTeamId || !currentRoundObj?._id) return;
    try {
      await submitScoreMut.mutateAsync({
        teamId: activeTeamId,
        criterionScores: buildEvaluationPayload(),
        overallComment: notes,
        status: "submitted",
      });
      toast(
        roundRole === "jury"
          ? "Final Jury evaluation submitted and locked cleanly!"
          : `Round ${selectedRoundNumber} evaluation submitted and locked!`,
        "success"
      );
      setConfirmFinalizeOpen(false);
      refetchMyTeamScore();
      refetchMyRoundScores();
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to submit evaluation", "error");
    }
  };

  // Helper to extract clean document name from URL
  const getDocumentName = (url?: string, defaultName = "document.pdf") => {
    if (!url) return defaultName;
    try {
      const parts = url.split("/");
      const last = parts[parts.length - 1];
      if (last && last.length > 3) return decodeURIComponent(last);
    } catch {
      // fallback
    }
    return defaultName;
  };

  // Extract key innovations into clean bullet points
  const parsedInnovations = useMemo(() => {
    const raw = subData?.submission?.coreInnovation;
    if (!raw) return [];
    const lines = raw
      .split(/\r?\n|•|\*/)
      .map((l) => l.trim())
      .filter((l) => l.length > 2);
    return lines.length > 0 ? lines : [raw];
  }, [subData?.submission?.coreInnovation]);

  // Extract tech stack badges
  const techStackList: string[] = useMemo(() => {
    const raw: any = subData?.submission?.techStack;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw as string[];
    if (typeof raw === "string") {
      return (raw as string)
        .split(/[,/]+/)
        .map((s: string) => s.trim())
        .filter(Boolean);
    }
    return [];
  }, [subData?.submission?.techStack]);

  if (teamsLoading) {
    return (
      <div className="py-20 flex justify-center items-center">
        <Spinner label="Loading Judge Workspace..." />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ============================================================ */}
      {/* 1. COMPACT ROUND NAVIGATION BAR                              */}
      {/* ============================================================ */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-2 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {roundNavigationOptions.map((round) => {
            const isSelected = selectedRoundNumber === round.roundNumber;

            return (
              <button
                key={round.roundNumber}
                type="button"
                onClick={() => onSelectRoundNumber?.(round.roundNumber)}
                className={cn(
                  "flex items-center justify-between p-2.5 sm:p-3 rounded-xl transition-all text-left",
                  isSelected
                    ? "border border-orange-200 bg-orange-50/20 shadow-2xs"
                    : "border border-transparent hover:border-slate-200 hover:bg-slate-50/60"
                )}
              >
                {/* Left: Round badge + Name */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-bold text-xs transition-colors shadow-2xs",
                      isSelected
                        ? "bg-orange-500 text-white"
                        : "bg-white border border-slate-300 text-slate-700"
                    )}
                  >
                    {round.badgeText}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                      {round.title}
                    </p>
                  </div>
                </div>

                {/* Right: Round status pill + pending/opens text */}
                <div className="text-right shrink-0 pl-2">
                  <span
                    className={cn(
                      "inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border",
                      isSelected
                        ? "bg-orange-100 text-orange-700 border-orange-200"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    )}
                  >
                    {round.statusBadge}
                  </span>
                  <p className="text-[10px] text-slate-400 font-medium mt-0.5">
                    {round.subLabel}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ============================================================ */}
      {/* 2. ROUND 1 AI-ONLY LOCK OR ROUND SUMMARY + SCORING WORKSPACE */}
      {/* ============================================================ */}
      {selectedRoundNumber === 1 || roundRole === "mentor" ? (
        <div className="rounded-2xl border-2 border-[#0284C7]/40 bg-[#F0F9FF] p-8 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white border-2 border-[#0284C7] text-[#0284C7]">
            <Shield className="h-6 w-6" />
          </div>
          <h3 className="text-lg font-bold text-[#0F172A]">
            Round 1 — AI Sole Evaluator (No Human Scoring)
          </h3>
          <p className="text-xs sm:text-sm text-[#475569] max-w-xl mx-auto">
            In Round 1, routine scoring, ranking, and qualification calculation are executed strictly by the Organizer-controlled AI evaluation pipeline. Mentors provide non-scoring team guidance via the Mentorship navigation items.
          </p>
          {roundNavigationOptions.length > 1 && onSelectRoundNumber && (
            <div className="pt-2">
              <Button
                size="sm"
                onClick={() => onSelectRoundNumber(roundNavigationOptions[1].roundNumber)}
                className="bg-[var(--hackhub-ink)] text-white font-bold"
              >
                Switch to {roundNavigationOptions[1].title}
              </Button>
            </div>
          )}
        </div>
      ) : (
      <>
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 sm:p-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Left: Context Icon + Title + Description */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-50 text-purple-600 border border-purple-100">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
              {currentRoundOption.fullTitle}
            </h2>
            <p className="text-xs text-slate-500 truncate sm:whitespace-normal">
              {currentRoundOption.description}
            </p>
          </div>
        </div>

        {/* Right: 3 Metric Chips */}
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200/90 shadow-2xs">
            <Sparkles className="h-3.5 w-3.5 text-purple-600" />
            <span className="font-bold text-xs text-slate-900">{eligibleCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Eligible</span>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200/90 shadow-2xs">
            <Award className="h-3.5 w-3.5 text-orange-500" />
            <span className="font-bold text-xs text-slate-900">{pendingCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Pending</span>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200/90 shadow-2xs">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            <span className="font-bold text-xs text-slate-900">{finalizedCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Evaluated</span>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* 3. MAIN WORKSPACE: TWO-COLUMN LAYOUT                          */}
      {/* ============================================================ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* ------------------------------------------------------------ */}
        {/* LEFT COLUMN: ASSIGNED TEAMS (approx 27%)                     */}
        {/* ------------------------------------------------------------ */}
        <div className="lg:col-span-4 xl:col-span-3 space-y-3">
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-2xs space-y-3">
            {/* Header with count and collapse toggle */}
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800 tracking-tight uppercase">
                Assigned Teams ({eligibleTeams.length})
              </h3>
              <button
                type="button"
                onClick={() => setAssignedTeamsCollapsed((prev) => !prev)}
                className="text-slate-400 hover:text-slate-600 p-1"
                aria-label="Toggle assigned teams"
              >
                {assignedTeamsCollapsed ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronUp className="h-4 w-4" />
                )}
              </button>
            </div>

            {/* Search input + Filter button */}
            {!assignedTeamsCollapsed && (
              <>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search team or project..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white focus:border-purple-500 focus:outline-none placeholder:text-slate-400"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setFilterPendingOnly((prev) => !prev)}
                    title={filterPendingOnly ? "Show all assigned" : "Filter pending only"}
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-xl border text-xs transition-colors shrink-0",
                      filterPendingOnly
                        ? "bg-purple-100 text-purple-700 border-purple-300"
                        : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
                    )}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Team Rows List */}
                <div className="space-y-2 max-h-[calc(100vh-420px)] overflow-y-auto pr-0.5">
                  {filteredTeams.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-400">
                      No matching assigned teams.
                    </div>
                  ) : (
                    filteredTeams.map((team, idx) => {
                      const isSelected = team._id === activeTeamId;
                      const myScore = myScoresMap.get(team._id);
                      const isDone = myScore?.status === "submitted";
                      const isDraft = myScore?.status === "draft";

                      return (
                        <button
                          key={team._id}
                          type="button"
                          onClick={() => onSelectTeam(team._id)}
                          className={cn(
                            "flex w-full items-center justify-between p-3 rounded-xl border text-left transition-all",
                            isSelected
                              ? "bg-purple-50/50 border-purple-300 shadow-2xs"
                              : "bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/40"
                          )}
                        >
                          {/* Left index + Team info */}
                          <div className="flex items-start gap-2.5 min-w-0 pr-2">
                            <span className="font-mono text-xs font-semibold text-slate-400 pt-0.5 shrink-0">
                              #{team.teamNumber || idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                                {team.teamName}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                {team.description || "Project Submission"}
                              </p>
                              <span className="text-[10px] text-slate-400 mt-1 block">
                                {team.members?.length || 1}{" "}
                                {team.members?.length === 1 ? "member" : "members"}
                              </span>
                            </div>
                          </div>

                          {/* Right Status Badges & Chevron */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="flex flex-col items-end gap-1">
                              {isDone ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border border-emerald-300 bg-emerald-50 text-emerald-700">
                                  Submitted
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border border-amber-300 bg-amber-50 text-amber-700">
                                  <Clock className="h-2.5 w-2.5" /> Pending
                                </span>
                              )}

                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border border-slate-200 bg-white text-slate-600">
                                {isDone && myScore?.totalScore !== undefined
                                  ? `${myScore.totalScore} pts`
                                  : isDraft
                                  ? "Draft"
                                  : "Unscored"}
                              </span>
                            </div>

                            <ChevronRight
                              className={cn(
                                "h-4 w-4 shrink-0 transition-colors",
                                isSelected ? "text-purple-600" : "text-slate-300"
                              )}
                            />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* ------------------------------------------------------------ */}
        {/* RIGHT COLUMN: SELECTED TEAM WORKSPACE (approx 73%)           */}
        {/* ------------------------------------------------------------ */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          {activeTeam ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-2xs space-y-5">
              {/* Top Identity Area */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-800 border border-purple-200">
                      Team #{activeTeam.teamNumber}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200">
                      {isFinalized ? "Submitted (Locked)" : myTeamScore?.status === "draft" ? "Draft saved" : "Unscored"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("execution")}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange-dark)] text-white border border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] transition-all ml-1 cursor-pointer"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Run Project
                    </button>
                  </div>

                  <h3 className="mt-2 text-2xl font-bold text-slate-900 tracking-tight">
                    {activeTeam.teamName}
                  </h3>
                  <p className="text-xs sm:text-sm font-semibold text-slate-700 mt-0.5">
                    {subData?.submission?.title || activeTeam.description || "Untitled Proposal"}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-2xl mt-1">
                    {subData?.submission?.description ||
                      subData?.submission?.proposedSolution ||
                      "No project description entered."}
                  </p>
                </div>

                {/* Team Members List */}
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <span className="text-xs font-medium text-slate-500">
                    Team Members ({activeTeam.members?.length || 0})
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {(activeTeam.members || []).map((m: any, idx: number) => (
                      <div
                        key={m._id || idx}
                        className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/80 rounded-full px-2.5 py-0.5 text-xs text-slate-700 shadow-2xs"
                        title={m.email || m.name}
                      >
                        <div className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white font-bold text-[10px]">
                          {initials(m.name || "P")}
                        </div>
                        <span className="truncate max-w-[100px] text-[11px] font-medium">
                          {m.name || `Person ${idx + 1}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Compact Workspace Tabs */}
              <div className="flex items-center gap-1.5 border-b border-slate-200 pb-2 text-xs font-semibold overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setActiveTab("submission")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "submission"
                      ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Submission</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("execution")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "execution"
                      ? "bg-orange-50 text-orange-800 border border-orange-300 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <Terminal className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                  <span>Run & Execution</span>
                  <span className="px-1.5 py-0.2 rounded-full text-[9px] bg-orange-100 text-orange-800 font-bold">
                    Sandbox
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("ai")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "ai"
                      ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>AI Evaluation</span>
                  {aiReport && (
                    <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-purple-100 text-purple-800">
                      {typeof aiReport.totalScore === "number" ? aiReport.totalScore : "Report"}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("rubric")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "rubric"
                      ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  <span>Scoring Rubric</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("feedback")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "feedback"
                      ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Judge Feedback</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all",
                    activeTab === "history"
                      ? "bg-purple-50 text-purple-700 border border-purple-200 font-bold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <HistoryIcon className="h-3.5 w-3.5" />
                  <span>History</span>
                </button>
              </div>

              {/* -------------------------------------------------------- */}
              {/* TAB 1: SUBMISSION CONTENT (Two Sub-Columns)             */}
              {/* -------------------------------------------------------- */}
              {activeTab === "submission" && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left Sub-Column (~60%): Project Idea */}
                  <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 space-y-4">
                    <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                      <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-purple-100 text-purple-700">
                        <Lightbulb className="h-3.5 w-3.5" />
                      </div>
                      <span>Project Idea</span>
                    </div>

                    {/* Problem Statement */}
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-slate-900">Problem Statement</h4>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                        {subData?.submission?.problemStatementText ||
                          subData?.submission?.description ||
                          "No problem statement specified."}
                      </p>
                    </div>

                    {/* Proposed Solution */}
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-slate-900">Proposed Solution</h4>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                        {subData?.submission?.proposedSolution ||
                          subData?.submission?.description ||
                          "No proposed solution specified."}
                      </p>
                    </div>

                    {/* Key Innovations */}
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-bold text-slate-900">Key Innovations</h4>
                      {parsedInnovations.length > 0 ? (
                        <ul className="space-y-1 text-xs text-slate-600">
                          {parsedInnovations.map((item, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <span className="text-purple-600 font-bold">•</span>
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-400">No innovation points noted.</p>
                      )}
                    </div>

                    {/* Expected Impact */}
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-slate-900">Expected Impact</h4>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {subData?.submission?.expectedImpact ||
                          (subData?.submission?.coreInnovation && parsedInnovations.length === 0
                            ? subData?.submission?.coreInnovation
                            : "No specific expected impact entered.")}
                      </p>
                    </div>
                  </div>

                  {/* Right Sub-Column (~40%): Supporting Docs & Tech Stack */}
                  <div className="lg:col-span-5 space-y-4">
                    {/* Supporting Documents Card */}
                    <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                        <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-purple-100 text-purple-700">
                          <Paperclip className="h-3.5 w-3.5" />
                        </div>
                        <span>Supporting Documents</span>
                      </div>

                      {/* Pitch Deck / Presentation */}
                      <div className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">
                          Pitch Deck / Presentation
                        </span>
                        {subData?.submission?.presentationFile?.fileId ? (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-emerald-300 bg-emerald-50/60 text-xs font-medium text-slate-800">
                              <div className="flex items-center gap-2 min-w-0 pr-1">
                                <FileText className="h-4 w-4 text-emerald-700 shrink-0" />
                                <div className="min-w-0">
                                  <span className="truncate block font-semibold">
                                    {subData.submission.presentationFile.originalName}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-500">
                                    {subData.submission.presentationFile.fileType?.toUpperCase()} · v
                                    {(subData.submission.presentationFile as any).documentVersion ||
                                      (subData.submission as any).version ||
                                      1}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => {
                                    const pf = subData.submission!.presentationFile!;
                                    setPreviewTarget({
                                      fileId: pf.fileId,
                                      name: pf.originalName || "Presentation",
                                      mimeType: pf.mimeType || "",
                                      fileType: pf.fileType,
                                      sizeBytes: pf.sizeBytes,
                                      uploadedAt: pf.uploadedAt,
                                      uploadedByName: (pf as any).uploadedByName,
                                      documentVersion:
                                        (pf as any).documentVersion ||
                                        (subData.submission as any).version ||
                                        1,
                                    });
                                  }}
                                  className="h-7 px-2.5 bg-[#FF6534] hover:bg-[#e85525] text-white text-[11px] font-bold"
                                >
                                  <Eye className="h-3 w-3 mr-1" /> Preview
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    const pf = subData.submission!.presentationFile!;
                                    handleDownloadSubmissionFile(pf.fileId, pf.originalName);
                                  }}
                                  className="h-7 px-2.5 border-emerald-300 bg-white text-[11px] font-bold text-emerald-800"
                                >
                                  <Download className="h-3 w-3 mr-1" /> Download
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : subData?.submission?.pitchDeckUrl ||
                        subData?.submission?.presentationLink ? (
                          <a
                            href={
                              subData?.submission?.pitchDeckUrl ||
                              subData?.submission?.presentationLink
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between p-2 rounded-lg border border-slate-200 bg-slate-50/60 hover:bg-slate-100/70 transition-colors text-xs font-medium text-slate-800"
                          >
                            <div className="flex items-center gap-2 min-w-0 pr-1">
                              <FileText className="h-4 w-4 text-rose-500 shrink-0" />
                              <span className="truncate">
                                {getDocumentName(
                                  subData?.submission?.pitchDeckUrl ||
                                    subData?.submission?.presentationLink,
                                  "para_pitch_deck.pdf"
                                )}
                              </span>
                            </div>
                            <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          </a>
                        ) : (
                          <div className="border border-dashed border-slate-200 rounded-lg p-2 text-center text-xs text-slate-400">
                            Not provided
                          </div>
                        )}
                      </div>

                      {/* Architecture Document */}
                      <div className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">
                          Architecture Document
                        </span>
                        {subData?.submission?.architectureDocumentUrl ? (
                          <a
                            href={subData?.submission?.architectureDocumentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between p-2 rounded-lg border border-slate-200 bg-slate-50/60 hover:bg-slate-100/70 transition-colors text-xs font-medium text-slate-800"
                          >
                            <div className="flex items-center gap-2 min-w-0 pr-1">
                              <FileText className="h-4 w-4 text-rose-500 shrink-0" />
                              <span className="truncate">
                                {getDocumentName(
                                  subData?.submission?.architectureDocumentUrl,
                                  "para_architecture.pdf"
                                )}
                              </span>
                            </div>
                            <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          </a>
                        ) : (
                          <div className="border border-dashed border-slate-200 rounded-lg p-2 text-center text-xs text-slate-400">
                            Not provided
                          </div>
                        )}
                      </div>

                      {/* Additional Document */}
                      <div className="space-y-1">
                        <span className="text-xs font-medium text-slate-600">
                          Additional Document
                        </span>
                        {subData?.submission?.ideaDocumentUrl ? (
                          <a
                            href={subData?.submission?.ideaDocumentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between p-2 rounded-lg border border-slate-200 bg-slate-50/60 hover:bg-slate-100/70 transition-colors text-xs font-medium text-slate-800"
                          >
                            <div className="flex items-center gap-2 min-w-0 pr-1">
                              <FileText className="h-4 w-4 text-rose-500 shrink-0" />
                              <span className="truncate">
                                {getDocumentName(
                                  subData?.submission?.ideaDocumentUrl,
                                  "additional_proposal.pdf"
                                )}
                              </span>
                            </div>
                            <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          </a>
                        ) : (
                          <div className="border border-dashed border-slate-200 rounded-lg p-2 text-center text-xs text-slate-400">
                            Not provided
                          </div>
                        )}
                      </div>

                      {/* If Round 2 or 3: show round-specific repository / demo links */}
                      {selectedRoundNumber > 1 && (() => {
                        const rSub = ((subData?.submission as any)?.roundSubmissions || []).find(
                          (rs: any) => Number(rs.roundNumber) === Number(selectedRoundNumber)
                        );
                        const rGithub = rSub?.githubLink || "";
                        const rDemo = rSub?.demoLink || "";
                        return (
                        <div className="pt-2 border-t border-slate-100 space-y-2">
                          <span className="text-xs font-bold text-slate-800 block">
                            Technical Deliverables (Round {selectedRoundNumber})
                          </span>
                          {rGithub ? (
                            <a
                              href={rGithub}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline"
                            >
                              <GitBranch className="h-3.5 w-3.5" /> Repository Link{" "}
                              {rSub?.branch ? `(${rSub.branch}${rSub?.commitSha ? `@${String(rSub.commitSha).slice(0, 7)}` : ""})` : ""}{" "}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400 block">
                              GitHub: Not provided
                            </span>
                          )}

                          {rDemo ? (
                            <a
                              href={rDemo}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5" /> Live Demo URL
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400 block">
                              Live Demo: Not provided
                            </span>
                          )}
                        </div>
                        );
                      })()}
                    </div>

                    {/* Proposed Tech Stack Card */}
                    <div className="bg-white rounded-xl border border-slate-200/90 p-4 space-y-2.5">
                      <h4 className="text-xs font-bold text-slate-900">
                        Proposed Tech Stack
                      </h4>
                      {techStackList.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {techStackList.map((tech: string, i: number) => (
                            <span
                              key={i}
                              className="bg-blue-50 text-blue-700 border border-blue-200/80 font-medium text-xs px-2.5 py-1 rounded-lg"
                            >
                              {tech}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 italic">
                          No tech stack declared in this submission.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* TAB 2: AI EVALUATION REPORT                              */}
              {/* -------------------------------------------------------- */}
              {activeTab === "ai" && (
                <div className="space-y-4">
                  {aiReport ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-5 w-5 text-purple-600" />
                          <h4 className="font-bold text-sm text-slate-900">
                            Multi-Agent Evaluation Report
                          </h4>
                          <StatusBadge status={aiReport.recommendation} />
                        </div>
                        <div className="flex items-center gap-3 font-mono text-xs">
                          <span className="font-bold text-purple-700 bg-purple-100 px-2.5 py-1 rounded-lg">
                            Score: {typeof aiReport.totalScore === "number" ? aiReport.totalScore : "N/A"} / 100
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Read-Only Advisory
                          </span>
                        </div>
                      </div>

                      {/* Strengths & Weaknesses */}
                      <div className="grid gap-3 sm:grid-cols-2 text-xs">
                        <div className="rounded-xl bg-white border border-emerald-200 p-3 space-y-1.5">
                          <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Strengths
                          </span>
                          <ul className="space-y-1 text-slate-600">
                            {Array.isArray(aiReport.executiveSummary?.verifiedCapabilities) &&
                            aiReport.executiveSummary.verifiedCapabilities.length > 0 ? (
                              aiReport.executiveSummary.verifiedCapabilities.map((s: string, idx: number) => (
                                <li key={idx}>• {s}</li>
                              ))
                            ) : (
                              <li className="italic text-slate-400">No verified strengths reported.</li>
                            )}
                          </ul>
                        </div>

                        <div className="rounded-xl bg-white border border-amber-200 p-3 space-y-1.5">
                          <span className="font-bold text-amber-800 flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Areas for
                            Improvement
                          </span>
                          <ul className="space-y-1 text-slate-600">
                            {Array.isArray(aiReport.executiveSummary?.majorGaps) &&
                            aiReport.executiveSummary.majorGaps.length > 0 ? (
                              aiReport.executiveSummary.majorGaps.map((w: string, idx: number) => (
                                <li key={idx}>• {w}</li>
                              ))
                            ) : (
                              <li className="italic text-slate-400">No gaps reported.</li>
                            )}
                          </ul>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-3">
                      <div className="flex h-12 w-12 mx-auto items-center justify-center rounded-full bg-purple-50 text-purple-600">
                        <Sparkles className="h-6 w-6" />
                      </div>
                      <h4 className="font-bold text-sm text-slate-900">
                        AI Advisory Report Unavailable
                      </h4>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        AI evaluation reports are initiated solely by the Organizer. Enter your independent judge/jury rubric scores in the Scoring Rubric tab.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* TAB 3: SCORING RUBRIC                                    */}
              {/* -------------------------------------------------------- */}
              {activeTab === "rubric" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Round {selectedRoundNumber} Rubric Criteria
                    </span>
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-full">
                      Total: <strong>{totalScore}</strong> / {maxTotalScore} pts
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {activeRubric.map((c: any) => {
                      const currentVal = criterionScores[c.key] ?? 0;
                      return (
                        <div
                          key={c.key}
                          className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex justify-between items-center font-bold text-slate-900">
                            <span>{c.name}</span>
                            <span className="font-mono text-purple-700 bg-purple-100/70 px-2 py-0.5 rounded">
                              {currentVal} / {c.maxScore} pts
                            </span>
                          </div>
                          {c.description && (
                            <p className="text-[11px] text-slate-500 leading-relaxed">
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
                                  const val = Math.max(
                                    0,
                                    Math.min(c.maxScore, Number(e.target.value) || 0)
                                  );
                                  setCriterionScores((prev) => ({ ...prev, [c.key]: val }));
                                }}
                                className="w-16 h-8 text-center font-mono font-bold text-xs"
                              />
                            </div>
                          ) : (
                            <div className="font-mono font-bold text-xs text-purple-800">
                              Score: {currentVal} pts
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* TAB 4: JUDGE FEEDBACK & DECISION                         */}
              {/* -------------------------------------------------------- */}
              {activeTab === "feedback" && (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <Label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Authoritative Decision *
                      </Label>
                      <Select
                        disabled={isFinalized}
                        value={decision}
                        onChange={(e) => setDecision(e.target.value as JudgmentDecision)}
                        className="mt-1 font-semibold text-xs"
                      >
                        <option value="advance">Advance to Next Stage</option>
                        <option value="hold">Hold / Secondary Review</option>
                        <option value="eliminate">Eliminate</option>
                      </Select>
                    </div>

                    <div>
                      <Label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Decision Confidence
                      </Label>
                      <Select
                        disabled={isFinalized}
                        value={confidence}
                        onChange={(e) => setConfidence(e.target.value as JudgmentConfidence)}
                        className="mt-1 font-semibold text-xs"
                      >
                        <option value="high">High Confidence</option>
                        <option value="medium">Medium Confidence</option>
                        <option value="low">Low Confidence (Requires Review)</option>
                      </Select>
                    </div>
                  </div>

                  {isOverridingAI && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                        <span>AI Override Justification Required</span>
                      </div>
                      <p className="text-xs text-amber-800">
                        Your decision ({decision}) differs from the AI recommendation (
                        {aiRecommendation}). Please specify your reasoning.
                      </p>
                      <Textarea
                        disabled={isFinalized}
                        rows={2}
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Why did you choose to override the AI recommendation?"
                        className="border-amber-300 text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Evaluation Feedback & Observations
                    </Label>
                    <Textarea
                      disabled={isFinalized}
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Provide qualitative feedback on implementation, novelty, architecture..."
                      className="mt-1 text-xs"
                    />
                  </div>

                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Confidential Internal Notes (Committee Only)
                    </Label>
                    <Textarea
                      disabled={isFinalized}
                      rows={2}
                      value={internalComments}
                      onChange={(e) => setInternalComments(e.target.value)}
                      placeholder="Notes visible only to judging committee and organizers..."
                      className="mt-1 text-xs"
                    />
                  </div>
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* TAB 5: HISTORY & TIMELINE                                */}
              {/* -------------------------------------------------------- */}
              {activeTab === "history" && (
                <div className="space-y-3 text-xs">
                  <span className="font-bold text-slate-800 block uppercase tracking-wider">
                    Submission & Evaluation Audit History
                  </span>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-medium text-slate-600">Current Round Status</span>
                      <span className="font-bold text-slate-900 capitalize">
                        {subData?.submission?.status || "Submitted"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-medium text-slate-600">Submission Timestamp</span>
                      <span className="font-mono text-slate-700">
                        {subData?.submission?.submittedAt
                          ? new Date(subData.submission.submittedAt).toLocaleString()
                          : "Not submitted"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-600">Your Evaluation Status</span>
                      <span className="font-bold text-slate-900 capitalize">
                        {myTeamScore?.status || "Pending Evaluation"}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* TAB 6: CODE EXECUTION AGENT & SANDBOX EVIDENCE           */}
              {/* -------------------------------------------------------- */}
              {activeTab === "execution" && (
                <ExecutionPanel
                  submission={subData?.submission}
                  team={activeTeam}
                  hackathonId={hackathonId}
                  roundNumber={selectedRoundNumber}
                  onNavigateToRubric={() => setActiveTab("rubric")}
                />
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
              No eligible team selected.
            </div>
          )}

          {/* ============================================================ */}
          {/* 4. BOTTOM EVALUATION STATUS AND ACTION BAR                   */}
          {/* ============================================================ */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3 sm:p-3.5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Item 1: Submission Status */}
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white shadow-2xs shrink-0">
                <Check className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[10px] font-medium text-slate-400">Submission Status</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold border capitalize",
                      subData?.submission?.status === "submitted" || subData?.submission?.status === "evaluated"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-amber-50 text-amber-800 border-amber-200"
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        subData?.submission?.status === "submitted" || subData?.submission?.status === "evaluated"
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      )}
                    />
                    {subData?.submission?.status || "Not Submitted"}
                  </span>
                  <span className="text-xs text-slate-500 font-medium hidden sm:inline">
                    {subData?.submission?.submittedAt
                      ? `· ${new Date(subData.submission.submittedAt).toLocaleString()}`
                      : ""}
                  </span>
                </div>
              </div>
            </div>

            {/* Item 2: AI Evaluation */}
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-full shrink-0",
                  isAIEvaluating || aiLoading
                    ? "bg-purple-100 text-purple-600 animate-pulse"
                    : aiReport
                    ? "bg-purple-100 text-purple-700"
                    : "bg-slate-100 text-slate-500"
                )}
              >
                <Sparkles
                  className={cn(
                    "h-4 w-4",
                    (isAIEvaluating || aiLoading) && "animate-spin"
                  )}
                />
              </div>
              <div>
                <p className="text-[10px] font-medium text-slate-400">AI Evaluation (Advisory)</p>
                <div className="flex items-center gap-2 mt-0.5">
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-xs font-semibold",
                      isAIEvaluating || aiLoading
                        ? "bg-purple-50 text-purple-700 border border-purple-200"
                        : aiReport
                        ? "bg-purple-100 text-purple-800 border border-purple-200"
                        : "bg-slate-100 text-slate-600 border border-slate-200"
                    )}
                  >
                    {isAIEvaluating || aiLoading
                      ? "Evaluating..."
                      : aiReport
                      ? "Completed"
                      : "Not Run"}
                  </span>
                  <span className="text-xs text-slate-500 hidden sm:inline">
                    {isAIEvaluating || aiLoading
                      ? "Running AI multi-agent evaluation..."
                      : hasAIScore
                      ? `AI Score: ${aiReport.totalScore} / 100`
                      : aiReport
                      ? "Evaluation completed"
                      : "Run AI evaluation to get insights"}
                  </span>
                </div>
              </div>
            </div>

            {/* Item 3: Total Score */}
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 shrink-0">
                <BarChart3 className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[10px] font-medium text-slate-400">
                  {roundEvaluatorType === "judge"
                    ? "Your Judge Score"
                    : roundEvaluatorType === "hybrid"
                    ? "Total Score (Hybrid)"
                    : "Total Score (AI)"}
                </p>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-base sm:text-lg font-bold text-slate-900 font-mono">
                    {displayedTotalScore} / {maxTotalScore}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">
                    {displayedTotalStatus}
                  </span>
                </div>
              </div>
            </div>

            {/* Item 4: Primary Action Button */}
            <div className="flex items-center gap-2 shrink-0">
              {!isFinalized && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSaveDraft}
                    loading={submitScoreMut.isPending}
                    className="text-xs font-bold border-slate-200 bg-white hover:bg-slate-50"
                  >
                    <Save className="h-3.5 w-3.5 mr-1" /> Save Draft
                  </Button>
                  <Button
                    size="sm"
                    disabled={isFinalized}
                    onClick={() => setConfirmFinalizeOpen(true)}
                    className="bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-sm"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                    Submit Evaluation
                  </Button>
                </>
              )}
              {isFinalized && (
                <Badge tone="success" className="px-3 py-1">
                  Submitted &amp; Locked
                </Badge>
              )}
            </div>
          </div>
        </div>
      </div>
      </>
      )}

      {/* Confirmation Dialog for Finalizing Evaluation */}
      <Dialog
        open={confirmFinalizeOpen}
        onClose={() => setConfirmFinalizeOpen(false)}
        title="Confirm Submit & Lock Evaluation"
      >
        <div className="space-y-4 p-4 text-sm">
          <p className="text-slate-800">
            Are you sure you want to submit and lock your independent evaluation for{" "}
            <strong>{activeTeam?.teamName}</strong>?
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs">
            <p>
              <strong>Total Score:</strong> {totalScore} / {maxTotalScore} pts
            </p>
            <p>
              <strong>Evaluator Role:</strong>{" "}
              <span className="capitalize">{roundRole === "jury" ? "Independent Jury Member" : "Round Judge"}</span>
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Once submitted, this independent score is locked and consolidated for the Organizer without being visible to peer evaluators.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setConfirmFinalizeOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-purple-600 hover:bg-purple-700 text-white font-bold"
              onClick={handleFinalize}
              loading={submitScoreMut.isPending}
            >
              Confirm & Lock Evaluation
            </Button>
          </div>
        </div>
      </Dialog>

      <PresentationPreviewModal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        hackathonId={hackathonId}
        file={previewTarget}
        onDownloadOriginal={handleDownloadSubmissionFile}
      />
    </div>
  );
}
