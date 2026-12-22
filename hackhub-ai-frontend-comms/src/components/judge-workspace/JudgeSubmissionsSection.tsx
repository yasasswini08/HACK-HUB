import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Search,
  Filter,
  Users,
  Sparkles,
  Gavel,
  ExternalLink,
  GitBranch,
  Video,
  Presentation,
  CheckCircle2,
  Clock,
  AlertTriangle,
  MessageSquare,
  FileCode,
  Shield,
  Layers,
  Play,
  Terminal,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useMyRoundEvaluationScores } from "@/hooks/useEvaluationScores";
import { useLeaderboard } from "@/hooks/useAIReports";
import { useOpenThread } from "@/hooks/useConversations";
import { useToast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import type { Hackathon, Team, Judgment, LeaderboardEntry, AIReport } from "@/types";

interface JudgeSubmissionsSectionProps {
  hackathonId: string;
  selectedRoundNumber?: number;
  selectedRound?: any;
  assignedTeamIds?: string[];
  conflictTeamIds?: string[];
  roundRole?: "mentor" | "judge" | "jury";
  isStrictAssigned?: boolean;
  onSelectTeamForScoring: (team: any) => void;
  onSelectTeamForAI: (team: any) => void;
  onOpenScreeningModal: (team: any) => void;
  onSelectTeamForExecution?: (team: any) => void;
}

export function JudgeSubmissionsSection({
  hackathonId,
  selectedRoundNumber = 1,
  selectedRound = null,
  assignedTeamIds,
  conflictTeamIds = [],
  roundRole = "judge",
  isStrictAssigned = false,
  onSelectTeamForScoring,
  onSelectTeamForAI,
  onOpenScreeningModal,
  onSelectTeamForExecution,
}: JudgeSubmissionsSectionProps) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();

  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);
  const { data: judgmentsData, isLoading: judgmentsLoading } = useJudgmentsForRound(
    hackathonId,
    selectedRound?._id,
    selectedRoundNumber,
    { enabled: Boolean(hackathonId) && Boolean(selectedRound?._id) }
  );
  const { data: myScoresData, isLoading: myScoresLoading } = useMyRoundEvaluationScores(
    hackathonId,
    selectedRound?._id
  );
  const { data: leaderboardData, isLoading: leaderboardLoading } = useLeaderboard(hackathonId);
  const { judgeTeam: messageTeamMut } = useOpenThread();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "draft" | "finalized" | "ai_ready">("all");
  const [sortBy, setSortBy] = useState<"teamNumber" | "teamName" | "score">("teamNumber");

  const allTeams = teamsData?.teams || [];
  // Enforce round qualification gate, COI blocking against Round 1 mentors, and round allocations
  const teams = useMemo(() => {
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

  const judgments = judgmentsData?.judgments || [];
  const myScores = myScoresData?.evaluations || [];
  const rankings = leaderboardData?.rankings || [];

  // Map this evaluator's independent rubric scores by team ID
  const myScoresByTeamId = useMemo(() => {
    const map = new Map<string, any>();
    for (const s of myScores) {
      const tid = typeof s.team === "string" ? s.team : s.team?._id;
      if (tid) map.set(tid, s);
    }
    return map;
  }, [myScores]);

  // Map judgments by team ID (fallback)
  const judgmentsByTeamId = useMemo(() => {
    const map = new Map<string, Judgment>();
    for (const j of judgments) {
      const tid = typeof j.team === "string" ? j.team : j.team?._id;
      if (tid) map.set(tid, j);
    }
    return map;
  }, [judgments]);

  // Map AI reports by team ID
  const aiReportsByTeamId = useMemo(() => {
    const map = new Map<string, AIReport & { rank: number }>();
    for (const r of rankings) {
      const tid = typeof r.team === "string" ? r.team : r.team?._id;
      if (tid) map.set(tid, r);
    }
    return map;
  }, [rankings]);

  // Filter & Sort
  const filteredTeams = useMemo(() => {
    return teams
      .filter((t) => {
        // Search query
        const query = searchQuery.toLowerCase().trim();
        const matchesSearch =
          !query ||
          t.teamName.toLowerCase().includes(query) ||
          `team ${t.teamNumber}`.includes(query) ||
          t.members.some((m) => m.name.toLowerCase().includes(query) || m.email.toLowerCase().includes(query));

        if (!matchesSearch) return false;

        // Status filter (prefer this evaluator's independent EvaluationScore when round >= 2)
        const myScore = myScoresByTeamId.get(t._id);
        const judgment = judgmentsByTeamId.get(t._id);
        const aiReport = aiReportsByTeamId.get(t._id);
        const isFinalized = myScore ? myScore.status === "submitted" : judgment?.status === "finalized";
        const isDraft = myScore ? myScore.status === "draft" : judgment?.status === "draft";

        if (statusFilter === "pending") return !isFinalized;
        if (statusFilter === "draft") return isDraft;
        if (statusFilter === "finalized") return isFinalized;
        if (statusFilter === "ai_ready") return !!aiReport;

        return true;
      })
      .sort((a, b) => {
        if (sortBy === "teamName") return a.teamName.localeCompare(b.teamName);
        if (sortBy === "score") {
          const scoreA = aiReportsByTeamId.get(a._id)?.totalScore ?? -1;
          const scoreB = aiReportsByTeamId.get(b._id)?.totalScore ?? -1;
          return scoreB - scoreA;
        }
        return a.teamNumber - b.teamNumber;
      });
  }, [teams, searchQuery, statusFilter, sortBy, myScoresByTeamId, judgmentsByTeamId, aiReportsByTeamId]);

  const handleMessageTeam = async (teamId: string) => {
    try {
      const result = await messageTeamMut.mutateAsync({
        hackathonId,
        judgeId: user?._id ?? "",
        teamId,
      });
      navigate("/judge/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  const isLoading = teamsLoading || judgmentsLoading || myScoresLoading;

  if (isLoading) {
    return <Spinner label={`Loading Round ${selectedRoundNumber} assigned teams & submissions...`} />;
  }

  if (teams.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-8 w-8 text-[var(--hackhub-ink)]" />}
        title={`No eligible Round ${selectedRoundNumber} submissions are available for your assignments yet.`}
        description={
          selectedRoundNumber === 1
            ? "Assigned teams and idea submissions will appear here once registered."
            : `Teams must complete and qualify from Round ${selectedRoundNumber - 1} before advancing to Round ${selectedRoundNumber}.`
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Search and Filters Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-4 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        {/* Search Input */}
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--hackhub-ink)]/40" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search teams by name, number, or member..."
            className="pl-10 h-10 border-2 border-[var(--hackhub-ink)]/20 focus:border-[var(--hackhub-ink)]"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 overflow-x-auto text-xs">
          <button
            onClick={() => setStatusFilter("all")}
            className={`px-3 py-1.5 rounded-lg font-bold border-2 transition-all ${
              statusFilter === "all"
                ? "bg-[var(--hackhub-ink)] text-white border-[var(--hackhub-ink)]"
                : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]"
            }`}
          >
            All ({teams.length})
          </button>
          <button
            onClick={() => setStatusFilter("pending")}
            className={`px-3 py-1.5 rounded-lg font-bold border-2 transition-all ${
              statusFilter === "pending"
                ? "bg-amber-500 text-white border-[var(--hackhub-ink)]"
                : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]"
            }`}
          >
            Pending
          </button>
          <button
            onClick={() => setStatusFilter("finalized")}
            className={`px-3 py-1.5 rounded-lg font-bold border-2 transition-all ${
              statusFilter === "finalized"
                ? "bg-emerald-600 text-white border-[var(--hackhub-ink)]"
                : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]"
            }`}
          >
            Evaluated
          </button>
          <button
            onClick={() => setStatusFilter("ai_ready")}
            className={`px-3 py-1.5 rounded-lg font-bold border-2 transition-all ${
              statusFilter === "ai_ready"
                ? "bg-purple-600 text-white border-[var(--hackhub-ink)]"
                : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]"
            }`}
          >
            Has AI Report
          </button>
        </div>
      </div>

      {/* Submissions List */}
      {filteredTeams.length === 0 ? (
        <EmptyState
          icon={<Filter className="h-6 w-6" />}
          title="No teams matching filter"
          description="Try adjusting your search query or filter selection."
        />
      ) : (
        <div className="grid gap-4">
          {filteredTeams.map((team) => {
            const myScore = myScoresByTeamId.get(team._id);
            const judgment = judgmentsByTeamId.get(team._id);
            const aiReport = aiReportsByTeamId.get(team._id);
            const isEvaluated = myScore ? myScore.status === "submitted" : judgment?.status === "finalized";
            const isDraft = myScore ? myScore.status === "draft" : judgment?.status === "draft";

            return (
              <div
                key={team._id}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)] hover:shadow-[0_6px_0_var(--hackhub-ink)] transition-all"
              >
                {/* Team & Member Details */}
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-6 px-2 items-center justify-center rounded-md bg-[var(--hackhub-ink)] text-white font-mono text-xs font-bold">
                      Team #{team.teamNumber}
                    </span>
                    <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                      {team.teamName}
                    </h3>
                    <StatusBadge status={team.status} />

                    {/* Evaluation status pill */}
                    {roundRole === "mentor" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-sky-100 text-sky-800 border border-sky-300">
                        Mentorship Only (AI Evaluates Round 1)
                      </span>
                    ) : isEvaluated ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {myScore
                          ? `Submitted (${myScore.totalScore} pts)`
                          : `Evaluated (${judgment?.decision?.replace(/_/g, " ")})`}
                      </span>
                    ) : isDraft ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <Clock className="h-3.5 w-3.5" /> Draft Saved
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300">
                        Pending Your Evaluation
                      </span>
                    )}

                    {/* AI Report Score pill */}
                    {aiReport && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-200">
                        <Sparkles className="h-3 w-3 text-purple-600" />
                        AI: {aiReport.totalScore} pts ({aiReport.recommendation?.replace(/_/g, " ") || "ready"})
                      </span>
                    )}
                  </div>

                  {/* Members list */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--hackhub-ink)]/70">
                    <span className="font-semibold text-[var(--hackhub-ink)]">{team.members.length} members:</span>
                    {team.members.map((m) => (
                      <Badge key={m._id} tone="muted" className="text-[11px]">
                        {m.name}
                      </Badge>
                    ))}
                  </div>

                  {/* Round-Specific Deliverables & Artifacts Preview */}
                  {selectedRoundNumber === 1 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                        <Sparkles className="h-3 w-3" /> Round 1 Idea Evaluation
                      </span>
                      <span className="text-[11px] text-[var(--hackhub-ink)]/60 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                        Repo: Not required for Round 1
                      </span>
                      <span className="text-[11px] text-[var(--hackhub-ink)]/60 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                        Demo: Not required for Round 1
                      </span>
                    </div>
                  )}

                  {selectedRoundNumber > 1 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded border ${
                          roundRole === "jury"
                            ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                            : "text-blue-700 bg-blue-50 border-blue-200"
                        }`}
                      >
                        <Layers className="h-3 w-3" />
                        Round {selectedRoundNumber} · {selectedRound?.title || (roundRole === "jury" ? "Final Jury Evaluation" : "Judge Evaluation")}
                      </span>
                    </div>
                  )}
                </div>

                {/* Actions Group */}
                <div className="flex flex-wrap items-center gap-2 shrink-0 border-t-2 lg:border-t-0 border-[var(--hackhub-ink)]/10 pt-3 lg:pt-0">
                  {/* Enter/Edit Score (Blocked on Round 1 AI-Only) */}
                  {roundRole !== "mentor" && selectedRoundNumber > 1 && (
                    <Button
                      size="sm"
                      className="font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_2px_0_var(--hackhub-ink)]"
                      onClick={() => onSelectTeamForScoring(team)}
                    >
                      <Gavel className="h-3.5 w-3.5 mr-1" />
                      {isEvaluated
                        ? "View Submitted Score"
                        : isDraft
                        ? "Resume Draft"
                        : roundRole === "jury"
                        ? "Evaluate Finalist"
                        : `Evaluate ${selectedRound?.title || "Team"}`}
                    </Button>
                  )}

                  {/* Read-Only AI Advisory View (ONLY if organizer already ran AI report; judges never trigger Run AI) */}
                  {aiReport && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="font-bold border-2 border-[var(--hackhub-ink)] hover:bg-purple-50"
                      onClick={() => onSelectTeamForAI(team)}
                    >
                      <Sparkles className="h-3.5 w-3.5 mr-1 text-purple-600" />
                      AI Advisory
                    </Button>
                  )}

                  {/* Run Project in Sandbox */}
                  <Button
                    size="sm"
                    variant="outline"
                    className="font-bold border-2 border-[var(--hackhub-ink)] hover:bg-orange-50 text-[var(--hackhub-ink)]"
                    onClick={() => onSelectTeamForExecution ? onSelectTeamForExecution(team) : onSelectTeamForScoring(team)}
                    title="Run team's submitted code in isolated sandbox"
                  >
                    <Play className="h-3.5 w-3.5 mr-1 text-[var(--hackhub-orange)] fill-current" />
                    Run Project
                  </Button>

                  {/* Project Screening Modal */}
                  <Button
                    size="sm"
                    variant="outline"
                    className="font-bold border-2 border-[var(--hackhub-ink)] hover:bg-amber-50"
                    onClick={() => onOpenScreeningModal(team)}
                    title="Open Detailed Screening Center"
                  >
                    <Shield className="h-3.5 w-3.5 text-amber-600" />
                  </Button>

                  {/* Message Team */}
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-2 border-[var(--hackhub-ink)] hover:bg-slate-50"
                    onClick={() => handleMessageTeam(team._id)}
                    title="Send message to team"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
