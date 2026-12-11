import { useState, useEffect, useMemo } from "react";
import {
  Trophy,
  Award,
  BarChart3,
  Layers,
  Search,
  Eye,
  Check,
  X,
  ShieldAlert,
  AlertTriangle,
  Sparkles,
  Info,
  ExternalLink,
  Crown,
  Medal,
  History,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import {
  useRoundResultsOverview,
  useSetTeamDecision,
  usePublishRoundResults,
  usePublishResults,
  useLatestResults,
  useResultHistory,
} from "@/hooks/useResults";
import { useLeaderboard } from "@/hooks/useAIReports";
import { QualificationPreviewPanel } from "./QualificationPreviewPanel";
import { formatDate, cn } from "@/lib/utils";
import type { Hackathon, RoundCandidate } from "@/types";

export type ResultsFinalistsSubTab = "results" | "rankings" | "finalists" | "qualification";

const VALID_RESULTS_TABS: ResultsFinalistsSubTab[] = ["results", "rankings", "finalists", "qualification"];

interface ResultsFinalistsSectionProps {
  hackathon: Hackathon;
  initialTab?: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ResultsFinalistsSection({
  hackathon,
  initialTab,
  toast,
}: ResultsFinalistsSectionProps) {
  const [activeTab, setActiveTab] = useState<ResultsFinalistsSubTab>(
    initialTab && VALID_RESULTS_TABS.includes(initialTab as ResultsFinalistsSubTab)
      ? (initialTab as ResultsFinalistsSubTab)
      : "results"
  );

  useEffect(() => {
    if (initialTab && VALID_RESULTS_TABS.includes(initialTab as ResultsFinalistsSubTab)) {
      setActiveTab(initialTab as ResultsFinalistsSubTab);
    }
  }, [initialTab]);

  const { data: roundsData, isLoading: roundsLoading } = useReviewRounds(hackathon._id);
  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[rounds.length - 1];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const { data: overviewData, isLoading: overviewLoading, refetch } = useRoundResultsOverview(
    hackathon._id,
    selectedRoundId || undefined
  );
  const { data: latestResultsData } = useLatestResults(hackathon._id);
  const { data: historyData } = useResultHistory(hackathon._id);
  const { data: leaderboardData } = useLeaderboard(hackathon._id, selectedRoundId ? { roundId: selectedRoundId } : undefined);

  const setDecisionMut = useSetTeamDecision(hackathon._id, selectedRoundId);
  const publishRoundMut = usePublishRoundResults(hackathon._id, selectedRoundId);
  const publishOverallMut = usePublishResults(hackathon._id);

  const selectedRound = rounds.find((r) => r._id === selectedRoundId);
  const candidates = useMemo(() => overviewData?.candidates || [], [overviewData]);
  const statistics = overviewData?.statistics;
  const isPublished = overviewData?.isPublished || false;

  // Results Tab state
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDecision, setFilterDecision] = useState<string>("all");
  const [inspectCandidate, setInspectCandidate] = useState<RoundCandidate | null>(null);
  const [disqualifyCandidate, setDisqualifyCandidate] = useState<RoundCandidate | null>(null);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);

  // Disqualification form state
  const [dqCategory, setDqCategory] = useState("rubric_failure");
  const [dqRule, setDqRule] = useState("");
  const [dqEvidence, setDqEvidence] = useState("");
  const [dqReason, setDqReason] = useState("");
  const [dqError, setDqError] = useState("");
  const [isAiDraft, setIsAiDraft] = useState(false);

  const filteredCandidates = candidates.filter((c) => {
    const matchesSearch =
      c.teamName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      String(c.teamNumber).includes(searchQuery) ||
      (c.submission?.title && c.submission.title.toLowerCase().includes(searchQuery.toLowerCase()));

    if (!matchesSearch) return false;
    if (filterDecision === "all") return true;
    if (filterDecision === "pending") return c.organizerDecision === "pending" || c.organizerDecision === "hold";
    return c.organizerDecision === filterDecision;
  });

  const rankedCandidates = useMemo(() => {
    return [...candidates]
      .filter((c) => c.organizerDecision !== "disqualify")
      .sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0));
  }, [candidates]);

  const finalistCandidates = useMemo(() => {
    const qualified = rankedCandidates.filter((c) => c.organizerDecision === "advance");
    return qualified.length > 0 ? qualified : rankedCandidates.slice(0, selectedRound?.finalistCount || 5);
  }, [rankedCandidates, selectedRound?.finalistCount]);

  const handleQuickDecision = async (
    candidate: RoundCandidate,
    decision: "advance" | "eliminate" | "hold"
  ) => {
    try {
      await setDecisionMut.mutateAsync({
        teamId: candidate.teamId,
        decision,
        reason:
          decision === "advance"
            ? "Approved for advancement by organizer"
            : decision === "eliminate"
            ? "Not qualified based on round evaluation"
            : "Under organizer review",
      });
      toast(
        `Team ${candidate.teamName} marked as ${
          decision === "advance" ? "Qualified" : decision === "eliminate" ? "Eliminated" : "Pending"
        }.`,
        "success"
      );
      refetch();
      if (inspectCandidate?.teamId === candidate.teamId) {
        setInspectCandidate((prev) => (prev ? { ...prev, organizerDecision: decision } : null));
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to record decision", "error");
    }
  };

  const openDisqualifyModal = (candidate: RoundCandidate) => {
    setDisqualifyCandidate(candidate);
    setDqCategory("rubric_failure");
    setDqRule("Rule 3.2: Deliverable Authenticity & Problem Alignment");
    setDqEvidence(
      candidate.submission?.title
        ? `Submission "${candidate.submission.title}" evaluated during Round ${selectedRound?.roundNumber || 1}.`
        : "Evaluation findings during round review."
    );
    setDqReason("");
    setDqError("");
    setIsAiDraft(false);
  };

  const generateAiDraft = () => {
    if (!disqualifyCandidate) return;
    const concerns = disqualifyCandidate.aiReport?.concerns || [];
    const concernsText =
      concerns.length > 0
        ? concerns.join(". ")
        : `Submission deliverables for "${disqualifyCandidate.submission?.title || "Project"}" fail to satisfy mandatory round criteria and authentic technical implementation specifications.`;
    setDqReason(`[AI-assisted draft verified by Organizer]: Based on deliverable review, ${concernsText}`);
    setIsAiDraft(true);
    if (dqError) setDqError("");
  };

  const handleDisqualifySubmit = async () => {
    if (!disqualifyCandidate) return;
    const trimmed = dqReason.trim();
    if (trimmed.length < 15) {
      setDqError("Explanation must be at least 15 characters describing the specific violation and evidence.");
      return;
    }
    const banned = ["bad submission", "low score", "failed", "ai rejected", "not good", "disqualified"];
    if (banned.some((b) => trimmed.toLowerCase() === b)) {
      setDqError("Please provide a specific, evidence-based reason rather than a generic placeholder.");
      return;
    }

    try {
      await setDecisionMut.mutateAsync({
        teamId: disqualifyCandidate.teamId,
        decision: "disqualify",
        reason: trimmed,
        disqualificationDetails: {
          category: dqCategory,
          violatedRule: dqRule,
          evidence: dqEvidence,
        },
      });
      toast(`Team ${disqualifyCandidate.teamName} has been disqualified with recorded explanation.`, "success");
      setDisqualifyCandidate(null);
      refetch();
    } catch (e) {
      setDqError(e instanceof Error ? e.message : "Failed to disqualify team");
    }
  };

  const handlePublishRound = async () => {
    try {
      await publishRoundMut.mutateAsync();
      toast(`Results published for Round ${selectedRound?.roundNumber || ""}! Qualified teams have advanced.`, "success");
      setConfirmPublishOpen(false);
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to publish round results", "error");
    }
  };

  const handlePublishFinalHackathonResults = async () => {
    try {
      await publishOverallMut.mutateAsync();
      toast("Official final hackathon results & leaderboard published!", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to publish final hackathon results", "error");
    }
  };

  const nextVersion = (overviewData?.publishedVersion ?? 0) + 1;

  const tabs: Array<{ id: ResultsFinalistsSubTab; label: string; icon: typeof Trophy }> = [
    { id: "results", label: "A. Results", icon: Trophy },
    { id: "qualification", label: "Qualification Policy & Preview", icon: Eye },
    { id: "rankings", label: "B. Rankings", icon: BarChart3 },
    { id: "finalists", label: "C. Finalists & Winners", icon: Crown },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Subsection Tabs */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
                Results &amp; Finalists
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Manage round-wise results, team rankings &amp; leaderboards, and official finalists &amp; winners.
              </p>
            </div>
          </div>

          {latestResultsData?.result && (
            <Badge tone="success" className="self-start sm:self-auto">
              Latest Published v{latestResultsData.result.version}
            </Badge>
          )}
        </div>

        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all border-2",
                  isActive
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-slate-50 text-[#1F2937]/75 border-slate-200 hover:bg-[#F0F9FF] hover:border-[var(--hackhub-ink)]/40"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {roundsLoading ? (
        <Spinner label="Loading review rounds..." />
      ) : rounds.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-6 w-6" />}
          title="No Review Rounds Configured"
          description="Configure evaluation rounds before managing results and finalists."
        />
      ) : (
        <>
          {/* Shared Round Navigation Selector */}
          <div className="flex flex-wrap items-center gap-2 border-b-2 border-[var(--hackhub-ink)] pb-3">
            {rounds.map((round) => {
              const isSelected = round._id === selectedRoundId;
              return (
                <button
                  key={round._id}
                  type="button"
                  onClick={() => setSelectedRoundId(round._id)}
                  className={cn(
                    "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all border-2",
                    isSelected
                      ? "border-[var(--hackhub-ink)] bg-[var(--hackhub-ink)] text-white shadow-[2px_2px_0_var(--hackhub-ink)]"
                      : "border-slate-300 bg-white text-[var(--hackhub-ink)] hover:border-[var(--hackhub-ink)] hover:bg-slate-50"
                  )}
                >
                  <span>
                    Round {round.roundNumber}: {round.title}
                  </span>
                  {round.isPublished && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                      Published
                    </span>
                  )}
                  {round.status === "active" && !round.isPublished && (
                    <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
                      Active
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {overviewLoading ? (
            <Spinner label="Loading round results overview..." />
          ) : (
            <>
              {/* ============================================= */}
              {/* A. RESULTS SUBSECTION                         */}
              {/* ============================================= */}
              {activeTab === "results" && (
                <div className="space-y-6">
                  {/* Round Status Banner & Publish Header */}
                  <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[4px_4px_0_var(--hackhub-ink)]">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-xl font-bold font-[var(--font-display)] text-[var(--hackhub-ink)]">
                            Round {selectedRound?.roundNumber}: {selectedRound?.title}
                          </h3>
                          {isPublished ? (
                            <Badge tone="success">
                              ✓ Official Results Published (v{overviewData?.publishedVersion || 1})
                            </Badge>
                          ) : (
                            <Badge tone="warning">Deliberation &amp; Review Phase</Badge>
                          )}
                        </div>
                        <p className="text-xs text-[--color-muted] max-w-2xl">
                          {isPublished
                            ? `Results published on ${
                                overviewData?.publishedAt ? formatDate(overviewData.publishedAt) : "recently"
                              }. Participants can view their official qualification standing.`
                            : "The organizer alone decides who advances or is disqualified. Neither AI nor individual judge submissions advance teams automatically."}
                        </p>
                      </div>

                      <Button
                        loading={publishRoundMut.isPending}
                        onClick={() => setConfirmPublishOpen(true)}
                        className="gap-2 shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0"
                      >
                        <Trophy className="h-4 w-4" />
                        {isPublished
                          ? `Republish Round ${selectedRound?.roundNumber}`
                          : `Publish Round ${selectedRound?.roundNumber} Results`}
                      </Button>
                    </div>

                    {statistics && (
                      <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-4 border-t border-slate-200">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-[--color-muted]">Candidates</span>
                          <p className="text-xl font-bold font-mono text-[var(--hackhub-ink)] mt-0.5">{statistics.totalTeams}</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-[--color-muted]">Submitted</span>
                          <p className="text-xl font-bold font-mono text-[var(--hackhub-ink)] mt-0.5">{statistics.submissionsReceived}</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-emerald-700">Judges Done</span>
                          <p className="text-xl font-bold font-mono text-emerald-700 mt-0.5">{statistics.completedJudgeEvaluations}</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-amber-700">Judges Pending</span>
                          <p className="text-xl font-bold font-mono text-amber-700 mt-0.5">{statistics.pendingJudgeEvaluations}</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-indigo-700">AI Reports</span>
                          <p className="text-xl font-bold font-mono text-indigo-700 mt-0.5">{statistics.completedAiEvaluations}</p>
                        </div>
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-emerald-800">Qualified</span>
                          <p className="text-xl font-bold font-mono text-emerald-800 mt-0.5">{statistics.qualifiedCount}</p>
                        </div>
                        <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-rose-800">Eliminated</span>
                          <p className="text-xl font-bold font-mono text-rose-800 mt-0.5">{statistics.eliminatedCount}</p>
                        </div>
                        <div className="rounded-xl border border-red-300 bg-red-100 p-2.5 text-center">
                          <span className="text-[10px] font-bold uppercase text-red-900">Disqualified</span>
                          <p className="text-xl font-bold font-mono text-red-900 mt-0.5">{statistics.disqualifiedCount}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Filter & Search Toolbar */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="relative w-full sm:w-72">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[--color-muted]" />
                      <Input
                        placeholder="Search team or submission..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-9 text-xs"
                      />
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <span className="text-xs font-bold text-[--color-muted] shrink-0">Filter:</span>
                      <Select value={filterDecision} onChange={(e) => setFilterDecision(e.target.value)} className="text-xs">
                        <option value="all">All Decisions ({candidates.length})</option>
                        <option value="advance">Qualified ({candidates.filter((c) => c.organizerDecision === "advance").length})</option>
                        <option value="eliminate">Eliminated ({candidates.filter((c) => c.organizerDecision === "eliminate").length})</option>
                        <option value="disqualify">Disqualified ({candidates.filter((c) => c.organizerDecision === "disqualify").length})</option>
                        <option value="pending">Pending Review ({candidates.filter((c) => c.organizerDecision === "pending" || c.organizerDecision === "hold").length})</option>
                      </Select>
                    </div>
                  </div>

                  {/* Candidates Table */}
                  <Card className="overflow-hidden border-2 border-[var(--hackhub-ink)] rounded-2xl shadow-[3px_3px_0_var(--hackhub-ink)]">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-100 border-b-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] font-bold">
                          <tr>
                            <th className="p-3 w-14 text-center">Rank</th>
                            <th className="p-3">Team &amp; Deliverable</th>
                            <th className="p-3 text-center">Judge Score</th>
                            <th className="p-3 text-center">AI Advisory</th>
                            <th className="p-3 text-center">Final Score</th>
                            <th className="p-3 text-center">Organizer Decision</th>
                            <th className="p-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {filteredCandidates.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-[--color-muted]">
                                No candidates match the current filter.
                              </td>
                            </tr>
                          ) : (
                            filteredCandidates.map((c) => {
                              const isQual = c.organizerDecision === "advance";
                              const isElim = c.organizerDecision === "eliminate";
                              const isDisq = c.organizerDecision === "disqualify";

                              return (
                                <tr key={c.teamId} className={cn("hover:bg-slate-50 transition-colors", isDisq && "bg-rose-50/40")}>
                                  <td className="p-3 text-center font-bold">
                                    {isDisq ? (
                                      <span className="inline-block rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">DQ</span>
                                    ) : c.effectiveDisplayRank === "Pending Review" ? (
                                      <span className="text-slate-400">—</span>
                                    ) : (
                                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-[var(--hackhub-ink)] border border-slate-300">
                                        {c.effectiveDisplayRank || "—"}
                                      </span>
                                    )}
                                  </td>

                                  <td className="p-3">
                                    <div className="font-bold text-sm text-[var(--hackhub-ink)]">
                                      {c.teamName}
                                      <span className="ml-1.5 text-xs font-normal text-[--color-muted]">#{c.teamNumber}</span>
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[--color-muted]">
                                      {c.submission?.title ? (
                                        <span className="font-medium text-slate-700 truncate max-w-xs">{c.submission.title}</span>
                                      ) : (
                                        <span className="italic text-amber-600">No submission recorded</span>
                                      )}
                                    </div>
                                  </td>

                                  <td className="p-3 text-center">
                                    {c.judgeScore !== null ? (
                                      <div>
                                        <span className="font-bold font-mono text-sm text-[var(--hackhub-ink)]">{c.judgeScore}</span>
                                        <span className="text-[10px] text-[--color-muted]">/100</span>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-amber-600 italic">Pending</span>
                                    )}
                                  </td>

                                  <td className="p-3 text-center">
                                    {c.aiScore !== null ? (
                                      <div>
                                        <div className="font-bold font-mono text-xs text-slate-700">{c.aiScore}/100</div>
                                        <span
                                          className={cn(
                                            "mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
                                            c.aiReport?.recommendation === "ADVANCE"
                                              ? "bg-emerald-100 text-emerald-800"
                                              : c.aiReport?.recommendation === "ELIMINATE"
                                              ? "bg-rose-100 text-rose-800"
                                              : "bg-amber-100 text-amber-800"
                                          )}
                                        >
                                          AI: {c.aiReport?.recommendation || "HOLD"}
                                        </span>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">—</span>
                                    )}
                                  </td>

                                  <td className="p-3 text-center">
                                    <span className="font-black font-mono text-base text-[var(--hackhub-ink)]">{c.finalScore}</span>
                                    <span className="text-[10px] text-[--color-muted]">/100</span>
                                  </td>

                                  <td className="p-3 text-center">
                                    {isQual && <Badge tone="success">✓ Qualified</Badge>}
                                    {isElim && <Badge tone="danger">✗ Eliminated</Badge>}
                                    {isDisq && (
                                      <Badge tone="danger" className="gap-1 bg-red-600 text-white">
                                        <ShieldAlert className="h-3 w-3" /> Disqualified
                                      </Badge>
                                    )}
                                    {!isQual && !isElim && !isDisq && <Badge tone="warning">⏳ Pending</Badge>}
                                  </td>

                                  <td className="p-3 text-right">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <Button size="sm" variant="outline" onClick={() => setInspectCandidate(c)} className="h-7 px-2 text-xs">
                                        <Eye className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant={isQual ? "primary" : "outline"}
                                        onClick={() => handleQuickDecision(c, "advance")}
                                        className={cn("h-7 px-2 text-xs", isQual && "bg-emerald-600 text-white border-emerald-600")}
                                      >
                                        <Check className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant={isElim ? "primary" : "outline"}
                                        onClick={() => handleQuickDecision(c, "eliminate")}
                                        className={cn("h-7 px-2 text-xs", isElim && "bg-rose-600 text-white border-rose-600")}
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant={isDisq ? "primary" : "outline"}
                                        onClick={() => openDisqualifyModal(c)}
                                        className={cn("h-7 px-2 text-xs text-red-700", isDisq && "bg-red-700 text-white")}
                                      >
                                        <ShieldAlert className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </Card>

                  {/* Publication History */}
                  {(historyData?.history?.length ?? 0) > 0 && (
                    <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
                      <CardHeader className="pb-3 border-b border-slate-100">
                        <CardTitle className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                          <History className="h-4 w-4 text-[#0284C7]" /> Result Publication History
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="pt-3 divide-y divide-slate-100 text-xs">
                        {(historyData?.history || []).map((ver: any, idx: number) => (
                          <div key={ver._id || idx} className="py-2 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <Badge tone={ver.isLatest ? "success" : "muted"}>v{ver.version}</Badge>
                              <span className="font-semibold text-[#1F2937] capitalize">{ver.status}</span>
                            </div>
                            <span className="font-mono text-slate-500">
                              {ver.publishedAt ? formatDate(ver.publishedAt, true) : "—"}
                            </span>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}

              {/* ============================================= */}
              {/* B. RANKINGS SUBSECTION                        */}
              {/* ============================================= */}
              {activeTab === "rankings" && (
                <div className="space-y-6">
                  <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
                    <CardHeader className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
                          <BarChart3 className="h-4 w-4 text-[#0284C7]" />
                          Round {selectedRound?.roundNumber} Team Leaderboard
                        </CardTitle>
                        <CardDescription className="text-xs text-[#64748B]">
                          Computed rankings combining human judge scores and AI advisory scores ({overviewData?.round?.humanWeightPercent ?? 100}% human / {overviewData?.round?.aiWeightPercent ?? 0}% AI).
                        </CardDescription>
                      </div>
                      {statistics && (
                        <div className="flex items-center gap-2 text-xs">
                          <Badge tone="primary">Avg: {statistics.avgFinalScore}/100</Badge>
                          <Badge tone="success">Highest: {statistics.highestScore}/100</Badge>
                        </div>
                      )}
                    </CardHeader>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b-2 border-[var(--hackhub-ink)] text-[11px] font-bold uppercase text-slate-600">
                          <tr>
                            <th className="py-3 px-4 w-16 text-center">Rank</th>
                            <th className="py-3 px-4">Team</th>
                            <th className="py-3 px-4 text-center">Judge Score</th>
                            <th className="py-3 px-4 text-center">AI Score</th>
                            <th className="py-3 px-4 text-center">Final Score</th>
                            <th className="py-3 px-4 text-center">Standing</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rankedCandidates.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-slate-500">
                                No ranked candidates available yet.
                              </td>
                            </tr>
                          ) : (
                            rankedCandidates.map((c, idx) => (
                              <tr key={c.teamId} className="hover:bg-slate-50/70">
                                <td className="py-3 px-4 text-center font-mono font-bold">
                                  {idx === 0 ? (
                                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 border border-amber-400 text-amber-800">
                                      1
                                    </span>
                                  ) : idx === 1 ? (
                                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 border border-slate-400 text-slate-800">
                                      2
                                    </span>
                                  ) : idx === 2 ? (
                                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-100 border border-orange-300 text-orange-800">
                                      3
                                    </span>
                                  ) : (
                                    `#${idx + 1}`
                                  )}
                                </td>
                                <td className="py-3 px-4">
                                  <p className="font-bold text-[#1F2937]">{c.teamName}</p>
                                  <p className="text-[11px] text-slate-500">{c.submission?.title || `Team #${c.teamNumber}`}</p>
                                </td>
                                <td className="py-3 px-4 text-center font-mono">
                                  {c.judgeScore !== null ? `${c.judgeScore}/100` : "—"}
                                </td>
                                <td className="py-3 px-4 text-center font-mono">
                                  {c.aiScore !== null ? `${c.aiScore}/100` : "—"}
                                </td>
                                <td className="py-3 px-4 text-center font-mono font-black text-sm text-[#1F2937]">
                                  {c.finalScore}/100
                                </td>
                                <td className="py-3 px-4 text-center">
                                  {c.organizerDecision === "advance" ? (
                                    <Badge tone="success">Qualified</Badge>
                                  ) : c.organizerDecision === "eliminate" ? (
                                    <Badge tone="danger">Eliminated</Badge>
                                  ) : (
                                    <Badge tone="warning">Pending</Badge>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </Card>

                  {/* AI Leaderboard Reference */}
                  {(leaderboardData?.rankings?.length ?? 0) > 0 && (
                    <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
                      <CardHeader className="border-b border-slate-100 pb-3">
                        <CardTitle className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-indigo-600" /> AI Advisory Leaderboard
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="pt-3 divide-y divide-slate-100 text-xs">
                        {leaderboardData!.rankings.map((entry) => {
                          const team = typeof entry.team === "string" ? null : entry.team;
                          return (
                            <div key={entry._id} className="py-2.5 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5">
                                <span className="font-mono font-bold text-slate-500">#{entry.rank}</span>
                                <span className="font-bold text-[#1F2937]">{team?.teamName || "Team"}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge tone="primary">{entry.recommendation}</Badge>
                                <span className="font-mono font-bold">{entry.totalScore}/100</span>
                              </div>
                            </div>
                          );
                        })}
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}

              {/* ============================================= */}
              {/* C. FINALISTS & WINNERS SUBSECTION             */}
              {/* ============================================= */}
              {activeTab === "finalists" && (
                <div className="space-y-6">
                  {/* Publication Control Header */}
                  <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl p-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h3 className="text-lg font-bold text-[#1F2937] font-[var(--font-display)] flex items-center gap-2">
                          <Crown className="h-5 w-5 text-amber-500" />
                          Finalists &amp; Winners Management
                        </h3>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          Review top-ranked finalists, manage winner/runner-up selection, and publish official hackathon outcomes.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          loading={publishRoundMut.isPending}
                          onClick={() => setConfirmPublishOpen(true)}
                          className="border-2 border-[var(--hackhub-ink)] font-bold text-xs"
                        >
                          <Award className="h-3.5 w-3.5 mr-1" /> Publish Round {selectedRound?.roundNumber}
                        </Button>
                        <Button
                          size="sm"
                          loading={publishOverallMut.isPending}
                          onClick={handlePublishFinalHackathonResults}
                          className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                        >
                          <Trophy className="h-3.5 w-3.5 mr-1" /> Publish Final Winners
                        </Button>
                      </div>
                    </div>
                  </Card>

                  {/* Top 3 Podium */}
                  {rankedCandidates.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {rankedCandidates.slice(0, 3).map((c, idx) => {
                        const labels = ["1st Place — Winner", "2nd Place — 1st Runner-Up", "3rd Place — 2nd Runner-Up"];
                        const tones = [
                          "border-amber-400 bg-amber-50/60",
                          "border-slate-300 bg-slate-50/70",
                          "border-orange-300 bg-orange-50/50",
                        ];
                        return (
                          <Card key={c.teamId} className={cn("border-2 rounded-2xl p-4 shadow-[3px_3px_0_var(--hackhub-ink)]", tones[idx])}>
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-[#1F2937] flex items-center gap-1.5">
                                <Medal className="h-4 w-4 text-amber-600" />
                                {labels[idx]}
                              </span>
                              <span className="font-mono font-black text-base text-[#1F2937]">{c.finalScore}/100</span>
                            </div>
                            <h4 className="text-base font-bold text-[#1F2937] mt-2">{c.teamName}</h4>
                            <p className="text-xs text-[#64748B] truncate">{c.submission?.title || `Team #${c.teamNumber}`}</p>
                            <div className="mt-3 pt-2 border-t border-black/10 flex items-center justify-between">
                              <Badge tone={c.organizerDecision === "advance" ? "success" : "warning"}>
                                {c.organizerDecision === "advance" ? "Selected Finalist" : "Pending Selection"}
                              </Badge>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setInspectCandidate(c)}
                                className="text-xs font-bold"
                              >
                                Inspect
                              </Button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )}

                  {/* Finalists Selection Table */}
                  <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
                    <CardHeader className="border-b border-slate-100 pb-3">
                      <CardTitle className="text-base font-bold text-[#1F2937]">
                        Selected Finalists ({finalistCandidates.length})
                      </CardTitle>
                      <CardDescription className="text-xs text-[#64748B]">
                        Toggle finalist selection status for Round {selectedRound?.roundNumber} candidates.
                      </CardDescription>
                    </CardHeader>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                          <tr>
                            <th className="py-2.5 px-4">Rank</th>
                            <th className="py-2.5 px-4">Team</th>
                            <th className="py-2.5 px-4 text-center">Final Score</th>
                            <th className="py-2.5 px-4 text-center">Status</th>
                            <th className="py-2.5 px-4 text-right">Selection Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rankedCandidates.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-6 text-center text-slate-500">
                                No evaluated candidates available yet.
                              </td>
                            </tr>
                          ) : (
                            rankedCandidates.map((c, idx) => {
                              const isSelected = c.organizerDecision === "advance";
                              return (
                                <tr key={c.teamId} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-4 font-mono font-bold">#{idx + 1}</td>
                                  <td className="py-2.5 px-4 font-bold text-[#1F2937]">{c.teamName}</td>
                                  <td className="py-2.5 px-4 text-center font-mono font-bold">{c.finalScore}/100</td>
                                  <td className="py-2.5 px-4 text-center">
                                    <Badge tone={isSelected ? "success" : "muted"}>
                                      {isSelected ? "Finalist / Winner Pool" : c.organizerDecision}
                                    </Badge>
                                  </td>
                                  <td className="py-2.5 px-4 text-right">
                                    <Button
                                      size="sm"
                                      variant={isSelected ? "outline" : "primary"}
                                      onClick={() => handleQuickDecision(c, isSelected ? "hold" : "advance")}
                                      className="text-xs font-bold"
                                    >
                                      {isSelected ? "Move to Hold" : "Select as Finalist"}
                                    </Button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </div>
              )}

              {activeTab === "qualification" && selectedRound && (
                <QualificationPreviewPanel
                  hackathonId={hackathon._id}
                  roundId={selectedRound._id}
                  roundNumber={selectedRound.roundNumber}
                  isPublished={Boolean(overviewData?.isPublished || selectedRound.isPublished)}
                  toast={toast}
                />
              )}
            </>
          )}
        </>
      )}

      {/* ============================================= */}
      {/* SHARED MODALS (Publish, Disqualify, Inspect)  */}
      {/* ============================================= */}
      <Dialog
        open={confirmPublishOpen}
        onClose={() => setConfirmPublishOpen(false)}
        title={`Publish Round ${selectedRound?.roundNumber || ""} Results?`}
        description={
          overviewData?.isPublished
            ? `This creates version ${nextVersion} of Round ${selectedRound?.roundNumber} results.`
            : `Publishing Round ${selectedRound?.roundNumber} results will make outcomes visible to participants and promote ${statistics?.qualifiedCount || 0} qualified team(s).`
        }
      >
        <div className="space-y-4 pt-2 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
            <p className="font-bold text-[var(--hackhub-ink)]">Summary of Decisions:</p>
            <p className="text-emerald-700 font-semibold">• {statistics?.qualifiedCount || 0} team(s) qualified</p>
            <p className="text-rose-700 font-semibold">• {statistics?.eliminatedCount || 0} team(s) eliminated</p>
            <p className="text-red-700 font-semibold">• {statistics?.disqualifiedCount || 0} team(s) disqualified</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmPublishOpen(false)}>
              Cancel
            </Button>
            <Button loading={publishRoundMut.isPending} onClick={handlePublishRound}>
              Confirm &amp; Publish
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={!!disqualifyCandidate}
        onClose={() => setDisqualifyCandidate(null)}
        title={`Disqualify Team: ${disqualifyCandidate?.teamName || ""}`}
        description="Every disqualification requires a verified rule reference, evidence description, and detailed rationale."
      >
        <div className="space-y-4 pt-2">
          {dqError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{dqError}</span>
            </div>
          )}
          <div>
            <Label className="text-xs font-bold">Disqualification Category</Label>
            <Select value={dqCategory} onChange={(e) => setDqCategory(e.target.value)} className="mt-1 text-xs">
              <option value="rubric_failure">Rubric &amp; Deliverable Failure</option>
              <option value="plagiarism">Plagiarism &amp; Authenticity Violation</option>
              <option value="rule_violation">Hackathon Rule &amp; Policy Violation</option>
              <option value="eligibility">Eligibility &amp; Code of Conduct</option>
              <option value="unauthorized_ai">Unauthorized Pre-built AI Solution</option>
              <option value="other">Other Validated Reason</option>
            </Select>
          </div>
          <div>
            <Label className="text-xs font-bold">Violated Rule / Rubric Reference</Label>
            <Input value={dqRule} onChange={(e) => setDqRule(e.target.value)} className="mt-1 text-xs" />
          </div>
          <div>
            <Label className="text-xs font-bold">Supporting Evidence Description</Label>
            <Input value={dqEvidence} onChange={(e) => setDqEvidence(e.target.value)} className="mt-1 text-xs" />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold">Detailed Explanation (Min 15 chars)</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={generateAiDraft}
                className="h-6 px-2 text-[10px] gap-1 text-indigo-700 border-indigo-300"
              >
                <Sparkles className="h-3 w-3 text-indigo-600" /> Suggest AI Draft
              </Button>
            </div>
            {isAiDraft && (
              <div className="mt-1 flex items-center gap-1.5 text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5 font-medium">
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>AI-assisted draft: Review and verify before confirming.</span>
              </div>
            )}
            <Textarea
              value={dqReason}
              onChange={(e) => {
                setDqReason(e.target.value);
                if (dqError) setDqError("");
              }}
              rows={3}
              className="mt-1 text-xs"
            />
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-800 flex items-start gap-2">
            <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>AI findings are advisory only. Only authorized organizers confirm disqualifications.</span>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setDisqualifyCandidate(null)}>
              Cancel
            </Button>
            <Button loading={setDecisionMut.isPending} onClick={handleDisqualifySubmit} className="bg-red-700 hover:bg-red-800 text-white">
              Confirm Disqualification
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={!!inspectCandidate}
        onClose={() => setInspectCandidate(null)}
        title={`Evaluation Review: ${inspectCandidate?.teamName || ""}`}
        description={`Round ${selectedRound?.roundNumber || 1} • Final Score: ${inspectCandidate?.finalScore || 0}/100`}
      >
        {inspectCandidate && (
          <div className="space-y-4 pt-1 max-h-[75vh] overflow-y-auto pr-1 text-xs">
            <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50">
              <span className="font-bold text-[--color-muted]">Current Decision:</span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant={inspectCandidate.organizerDecision === "advance" ? "primary" : "outline"}
                  onClick={() => handleQuickDecision(inspectCandidate, "advance")}
                  className="h-7 text-xs"
                >
                  Qualify
                </Button>
                <Button
                  size="sm"
                  variant={inspectCandidate.organizerDecision === "eliminate" ? "primary" : "outline"}
                  onClick={() => handleQuickDecision(inspectCandidate, "eliminate")}
                  className="h-7 text-xs"
                >
                  Eliminate
                </Button>
                <Button
                  size="sm"
                  variant={inspectCandidate.organizerDecision === "disqualify" ? "primary" : "outline"}
                  onClick={() => {
                    const c = inspectCandidate;
                    setInspectCandidate(null);
                    openDisqualifyModal(c);
                  }}
                  className="h-7 text-xs text-red-700"
                >
                  Disqualify
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <h4 className="font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">Project Deliverable</h4>
              {inspectCandidate.submission ? (
                <div className="space-y-1.5">
                  <p className="font-bold text-slate-800">{inspectCandidate.submission.title}</p>
                  {inspectCandidate.submission.description && (
                    <p className="text-slate-600 text-[11px]">{inspectCandidate.submission.description}</p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {inspectCandidate.submission.githubLink && (
                      <a href={inspectCandidate.submission.githubLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold">
                        <ExternalLink className="h-3 w-3" /> GitHub
                      </a>
                    )}
                    {inspectCandidate.submission.demoLink && (
                      <a href={inspectCandidate.submission.demoLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold">
                        <ExternalLink className="h-3 w-3" /> Live Demo
                      </a>
                    )}
                    {inspectCandidate.submission.presentationLink && (
                      <a href={inspectCandidate.submission.presentationLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold">
                        <ExternalLink className="h-3 w-3" /> Slides
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[--color-muted] italic">No submission recorded for this round.</p>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">Human Judge Evaluations</h4>
                <span className="font-mono font-bold text-slate-700">
                  Avg: {inspectCandidate.judgeScore !== null ? `${inspectCandidate.judgeScore}/100` : "None"}
                </span>
              </div>
              {inspectCandidate.judgeEvaluations.length > 0 ? (
                <div className="space-y-2">
                  {inspectCandidate.judgeEvaluations.map((je, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{je.judgeName}</span>
                        <span className="font-mono text-emerald-700">{je.totalScore}/100</span>
                      </div>
                      {je.remarks && <p className="mt-1 text-[11px] text-slate-600 italic">&ldquo;{je.remarks}&rdquo;</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[--color-muted] italic">No human judge evaluations recorded yet.</p>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">AI Advisory Findings</h4>
                {inspectCandidate.aiReport && (
                  <Badge tone={inspectCandidate.aiReport.recommendation === "ADVANCE" ? "success" : "warning"}>
                    {inspectCandidate.aiReport.recommendation}
                  </Badge>
                )}
              </div>
              {inspectCandidate.aiReport ? (
                <p className="font-mono font-bold text-slate-700">AI Score: {inspectCandidate.aiReport.totalScore}/100</p>
              ) : (
                <p className="text-[--color-muted] italic">No AI report generated for this candidate.</p>
              )}
            </div>

            <div className="flex justify-end pt-2">
              <Button variant="outline" onClick={() => setInspectCandidate(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
