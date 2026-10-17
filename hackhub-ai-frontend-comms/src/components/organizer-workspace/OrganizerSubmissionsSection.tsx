import { useState } from "react";
import { Link } from "react-router-dom";
import {
  FileCode,
  Lock,
  Unlock,
  ShieldAlert,
  Search,
  CheckCircle2,
  Clock,
  Sparkles,
  Play,
  AlertCircle,
  Info,
  Loader2,
  Award,
  Send,
  Cpu,
  Users,
  Layers,
  Check,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Dialog } from "@/components/ui/Dialog";
import {
  useReviewRounds,
  useUpdateRoundSubmissionStatus,
  useActivateReviewRound,
  useQualifyRound,
  usePublishRoundResults,
} from "@/hooks/useReviewRounds";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useToast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { Hackathon, ReviewRound } from "@/types";

interface OrganizerSubmissionsSectionProps {
  hackathon: Hackathon;
  onNavigateToScreening?: (teamId: string) => void;
  onNavigateToAI?: (teamId: string) => void;
}

export function OrganizerSubmissionsSection({
  hackathon,
  onNavigateToScreening,
  onNavigateToAI,
}: OrganizerSubmissionsSectionProps) {
  const { toast } = useToast();
  const { data: roundsData, isLoading: roundsLoading } = useReviewRounds(hackathon._id);
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathon._id);
  const subMut = useUpdateRoundSubmissionStatus(hackathon._id);
  const activateMut = useActivateReviewRound(hackathon._id);
  const qualifyMut = useQualifyRound(hackathon._id);
  const publishRoundMut = usePublishRoundResults(hackathon._id);

  const [searchTerm, setSearchTerm] = useState("");

  // Qualification Modal State
  const [qualifyModalOpen, setQualifyModalOpen] = useState(false);
  const [qualifyTargetRound, setQualifyTargetRound] = useState<ReviewRound | null>(null);
  const [ruleType, setRuleType] = useState<"minimum_score" | "top_n" | "top_percentage" | "manual">("minimum_score");
  const [minimumScore, setMinimumScore] = useState<number>(70);
  const [topN, setTopN] = useState<number>(5);
  const [topPercentage, setTopPercentage] = useState<number>(50);

  const rounds = roundsData?.reviewRounds || [];
  const teams = teamsData?.teams || [];

  // Active round in the hackathon (if any)
  const activeRound = rounds.find((r) => r.status === "active");

  const handleToggle = async (roundId: string, currentStatus: "open" | "closed", title: string) => {
    const newStatus = currentStatus === "open" ? "closed" : "open";
    try {
      await subMut.mutateAsync({ roundId, status: newStatus });
      toast(`Submissions for "${title}" are now ${newStatus}`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update submission status", "error");
    }
  };

  const handleActivate = async (roundId: string, title: string) => {
    try {
      await activateMut.mutateAsync(roundId);
      toast(`Round "${title}" activated successfully. You can now open submissions!`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to activate round", "error");
    }
  };

  const handleOpenQualifyModal = (round: ReviewRound) => {
    setQualifyTargetRound(round);
    setQualifyModalOpen(true);
  };

  const handleFinalizeQualify = async () => {
    if (!qualifyTargetRound) return;
    try {
      const res = await qualifyMut.mutateAsync({
        roundId: qualifyTargetRound._id,
        data: {
          ruleType,
          minimumScore: ruleType === "minimum_score" ? Number(minimumScore) : undefined,
          topN: ruleType === "top_n" ? Number(topN) : undefined,
          topPercentage: ruleType === "top_percentage" ? Number(topPercentage) : undefined,
        },
      });
      toast(
        `Round ${res.roundNumber} qualification finalized! ${res.qualifiedCount} teams qualified, ${res.eliminatedCount} eliminated.`,
        "success"
      );
      setQualifyModalOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize qualification", "error");
    }
  };

  const handlePublishResults = async (roundId: string, title: string) => {
    try {
      await publishRoundMut.mutateAsync(roundId);
      toast(`Results for "${title}" published! Students can now view their evaluation feedback.`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to publish round results", "error");
    }
  };

  const filteredTeams = teams.filter((t) => {
    const matchesSearch =
      t.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(t.teamNumber).includes(searchTerm);
    return matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* 1. Submission Windows & Review Round Controls */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937] font-[var(--font-display)] flex items-center gap-2">
                <FileCode className="h-5 w-5 text-[#0284C7]" />
                Multi-Round Lifecycle & Qualification Engine
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Control submission windows, monitor evaluator pipelines (AI vs Judge), and finalize qualification decisions for next-round releases.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#64748B]">Global Portal:</span>
              <StatusBadge status={hackathon.submissionStatus} />
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {roundsLoading && <Spinner label="Loading rounds..." />}
          {!roundsLoading && rounds.length === 0 && (
            <p className="text-xs text-[#64748B]">
              No review rounds created yet. Configure rounds in the evaluation lifecycle to open team submission portals.
            </p>
          )}

          {rounds.map((round) => {
            const isUpcoming = round.status === "upcoming" || (round.status as string) === "pending";
            const isActive = round.status === "active";
            const isCompleted = round.status === "completed";
            const isSubmissionOpen = round.submissionStatus === "open";
            const isPublished = Boolean(round.isPublished);

            // Lifecycle checks for activation
            const anotherRoundActive = Boolean(activeRound && activeRound._id !== round._id);
            const hackathonCanActivate = ["ongoing", "reviewing"].includes(hackathon.status);
            const canActivate = isUpcoming && !anotherRoundActive && hackathonCanActivate;

            let disabledReason = "";
            if (isUpcoming) {
              if (anotherRoundActive) {
                disabledReason = `Round ${activeRound?.roundNumber} is currently active. Complete and qualify it before activating Round ${round.roundNumber}.`;
              } else if (!hackathonCanActivate) {
                disabledReason = `Hackathon status is "${hackathon.status}". Hackathon must be ongoing to activate review rounds.`;
              }
            } else if (isCompleted) {
              disabledReason = "Round completed. Submissions are permanently locked.";
            }

            // Stats for this round
            const eligibleCount = teams.filter((t) => (t.currentQualifiedRound || 1) >= round.roundNumber).length;
            const qualifiedCount = teams.filter((t) =>
              t.roundStatus?.some((rs) => rs.roundNumber === round.roundNumber && rs.status === "qualified")
            ).length;
            const eliminatedCount = teams.filter((t) =>
              t.roundStatus?.some((rs) => rs.roundNumber === round.roundNumber && rs.status === "not_qualified")
            ).length;

            return (
              <div
                key={round._id}
                className="p-4 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] space-y-3"
              >
                {/* Round Header & Badges */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#1F2937]">
                        Round {round.roundNumber}: {round.title}
                      </span>

                      {/* Evaluator Badge */}
                      {round.evaluatorType === "ai" && (
                        <Badge
                          tone="primary"
                          className="text-[11px] font-bold bg-[#EDE9FE] text-[#6D28D9] border border-[#DDD6FE] flex items-center gap-1"
                        >
                          <Cpu className="h-3 w-3" />
                          AI Evaluated
                        </Badge>
                      )}
                      {round.evaluatorType === "judge" && (
                        <Badge
                          tone="primary"
                          className="text-[11px] font-bold bg-[#E0E7FF] text-[#4338CA] border border-[#C7D2FE] flex items-center gap-1"
                        >
                          <Users className="h-3 w-3" />
                          Judge Evaluated
                        </Badge>
                      )}
                      {round.evaluatorType === "hybrid" && (
                        <Badge
                          tone="info"
                          className="text-[11px] font-bold bg-[#CCFBF1] text-[#0F766E] border border-[#99F6E4] flex items-center gap-1"
                        >
                          <Layers className="h-3 w-3" />
                          Hybrid Evaluation
                        </Badge>
                      )}

                      {/* Lifecycle Status Badge */}
                      {isActive && (
                        <Badge
                          tone="primary"
                          className="text-[11px] font-bold bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30 flex items-center gap-1"
                        >
                          <span className="h-2 w-2 rounded-full bg-[#0284C7] animate-pulse" />
                          Active
                        </Badge>
                      )}
                      {isCompleted && (
                        <Badge
                          tone="success"
                          className="text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Completed
                        </Badge>
                      )}
                      {isUpcoming && (
                        <Badge
                          tone="muted"
                          className="text-[11px] font-semibold bg-slate-200 text-slate-700 border border-slate-300"
                        >
                          Upcoming
                        </Badge>
                      )}

                      {/* Submission Status Badge */}
                      <Badge
                        tone={isSubmissionOpen ? "success" : "muted"}
                        className={`text-[11px] font-bold flex items-center gap-1 ${
                          isSubmissionOpen
                            ? "bg-emerald-500 text-white border border-emerald-600"
                            : "bg-slate-200 text-slate-700 border border-slate-300"
                        }`}
                      >
                        {isSubmissionOpen ? (
                          <>
                            <Unlock className="h-3 w-3" /> Submissions: Open
                          </>
                        ) : (
                          <>
                            <Lock className="h-3 w-3" /> Submissions: Closed
                          </>
                        )}
                      </Badge>

                      {/* Publication Status Badge */}
                      <Badge
                        tone={isPublished ? "success" : "muted"}
                        className={`text-[11px] font-semibold flex items-center gap-1 ${
                          isPublished
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-slate-100 text-slate-500 border border-slate-200"
                        }`}
                      >
                        {isPublished ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" /> Results Published
                          </>
                        ) : (
                          <>Results Unpublished</>
                        )}
                      </Badge>
                    </div>

                    {/* Deadline and Artifact Requirements */}
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#64748B] mt-2">
                      {round.deadline && (
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3 text-[#0284C7]" /> Deadline: {formatDate(round.deadline)}
                        </span>
                      )}
                      <span className="flex items-center gap-1">
                        <FileCode className="h-3 w-3 text-[#64748B]" /> Required Artifact:{" "}
                        <strong className="text-[#1F2937]">
                          {round.submissionType === "presentation" && "Approach Document (PDF/Doc)"}
                          {round.submissionType === "github" && "Source Code (ZIP or GitHub URL)"}
                          {round.submissionType === "demo" && "Video Demonstration & Walkthrough"}
                          {round.submissionType === "video" && "Video Demonstration & Walkthrough"}
                          {round.submissionType === "document" && "Approach Document (PDF/Doc)"}
                          {round.submissionType === "live" && "Live Deployed URL"}
                          {round.submissionType === "zip" && "Project Archive (ZIP)"}
                          {round.submissionType === "text" && "Written Submission"}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Actions Column */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Action 1: Upcoming Round -> Activate Round */}
                    {isUpcoming && (
                      <Button
                        size="sm"
                        disabled={!canActivate || activateMut.isPending}
                        onClick={() => handleActivate(round._id, round.title)}
                        className="gap-1.5 text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                      >
                        {activateMut.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" />
                        )}
                        Activate Round
                      </Button>
                    )}

                    {/* Action 2: Active Round -> Open/Close Submissions */}
                    {isActive && (
                      <Button
                        size="sm"
                        variant={isSubmissionOpen ? "danger" : "primary"}
                        disabled={subMut.isPending}
                        onClick={() => handleToggle(round._id, round.submissionStatus, round.title)}
                        className={
                          isSubmissionOpen
                            ? "gap-1.5 text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] bg-rose-600 hover:bg-rose-700 text-white"
                            : "gap-1.5 text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                        }
                      >
                        {subMut.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isSubmissionOpen ? (
                          <>
                            <Lock className="h-3.5 w-3.5" /> Close Submissions
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3.5 w-3.5" /> Open Submissions
                          </>
                        )}
                      </Button>
                    )}

                    {/* Action 3: Finalize Qualification (Active or Completed) */}
                    {(isActive || isCompleted) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenQualifyModal(round)}
                        className="gap-1.5 text-xs font-bold bg-white text-[#0284C7] hover:bg-[#E0F2FE] border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-all"
                      >
                        <Award className="h-3.5 w-3.5 text-[#0284C7]" />
                        Finalize Qualification
                      </Button>
                    )}

                    {/* Action 4: Publish Results */}
                    {(isActive || isCompleted) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={publishRoundMut.isPending}
                        onClick={() => handlePublishResults(round._id, round.title)}
                        className={`gap-1.5 text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-all ${
                          isPublished
                            ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                            : "bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {publishRoundMut.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        {isPublished ? "Re-publish Results" : "Publish Results"}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Round Metrics Bar */}
                <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-white p-2 rounded-lg border border-[var(--hackhub-ink)]/15">
                    <span className="text-[10px] text-[#64748B] block">Total Registered</span>
                    <span className="text-sm font-bold text-[#1F2937]">{teams.length}</span>
                  </div>
                  <div className="bg-white p-2 rounded-lg border border-[var(--hackhub-ink)]/15">
                    <span className="text-[10px] text-[#64748B] block">Eligible Teams</span>
                    <span className="text-sm font-bold text-[#0284C7]">{eligibleCount}</span>
                  </div>
                  <div className="bg-white p-2 rounded-lg border border-[var(--hackhub-ink)]/15">
                    <span className="text-[10px] text-[#64748B] block">Qualified for Next Round</span>
                    <span className="text-sm font-bold text-emerald-600">{qualifiedCount}</span>
                  </div>
                  <div className="bg-white p-2 rounded-lg border border-[var(--hackhub-ink)]/15">
                    <span className="text-[10px] text-[#64748B] block">Not Qualified</span>
                    <span className="text-sm font-bold text-rose-600">{eliminatedCount}</span>
                  </div>
                </div>

                {/* Explanatory Message / Disabled Reason */}
                {disabledReason && (
                  <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex items-center gap-1.5 text-xs font-medium text-amber-700 bg-amber-50/80 px-2.5 py-1.5 rounded-lg border border-amber-200">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-600 flex-shrink-0" />
                    <span>{disabledReason}</span>
                  </div>
                )}
                {isUpcoming && canActivate && (
                  <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex items-center gap-1.5 text-xs text-[#0284C7] bg-[#E0F2FE]/60 px-2.5 py-1.5 rounded-lg border border-[#0284C7]/20">
                    <Info className="h-3.5 w-3.5 text-[#0284C7] flex-shrink-0" />
                    <span>Round is ready for activation. Once activated, you can open team submission portals.</span>
                  </div>
                )}
                {isActive && !isSubmissionOpen && (
                  <div className="pt-2 border-t border-[var(--hackhub-ink)]/10 flex items-center gap-1.5 text-xs text-[#0284C7] bg-[#E0F2FE]/60 px-2.5 py-1.5 rounded-lg border border-[#0284C7]/20">
                    <Unlock className="h-3.5 w-3.5 text-[#0284C7] flex-shrink-0" />
                    <span>Round is active. Click <strong>Open Submissions</strong> to allow students to submit project drafts.</span>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* 2. Qualification Modal */}
      <Dialog
        open={qualifyModalOpen}
        onClose={() => setQualifyModalOpen(false)}
        title={`Finalize Qualification — Round ${qualifyTargetRound?.roundNumber}: ${qualifyTargetRound?.title}`}
        description="Select the qualification rule to evaluate teams and unlock the next round for eligible participants. Non-qualified teams will remain locked out."
      >
        <div className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-bold text-[#1F2937] mb-1">Qualification Rule</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRuleType("minimum_score")}
                className={`p-3 text-left rounded-xl border-2 transition-all ${
                  ruleType === "minimum_score"
                    ? "border-[#0284C7] bg-[#E0F2FE] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-xs text-[#1F2937]">Minimum Score</div>
                <div className="text-[11px] text-[#64748B]">Teams meeting or exceeding the score advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("top_n")}
                className={`p-3 text-left rounded-xl border-2 transition-all ${
                  ruleType === "top_n"
                    ? "border-[#0284C7] bg-[#E0F2FE] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-xs text-[#1F2937]">Top N Finalists</div>
                <div className="text-[11px] text-[#64748B]">Highest scoring N teams advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("top_percentage")}
                className={`p-3 text-left rounded-xl border-2 transition-all ${
                  ruleType === "top_percentage"
                    ? "border-[#0284C7] bg-[#E0F2FE] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-xs text-[#1F2937]">Top Percentage (%)</div>
                <div className="text-[11px] text-[#64748B]">Top percentile of evaluated teams advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("manual")}
                className={`p-3 text-left rounded-xl border-2 transition-all ${
                  ruleType === "manual"
                    ? "border-[#0284C7] bg-[#E0F2FE] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-xs text-[#1F2937]">Manual Decisions</div>
                <div className="text-[11px] text-[#64748B]">Custom organizer overrides per team</div>
              </button>
            </div>
          </div>

          {ruleType === "minimum_score" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">
                Minimum Score Threshold (0 - 100)
              </label>
              <Input
                type="number"
                min="0"
                max="100"
                value={minimumScore}
                onChange={(e) => setMinimumScore(Number(e.target.value))}
                className="text-xs bg-[#F0F9FF] border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Teams with evaluation score &ge; {minimumScore} will be promoted to the next round.
              </p>
            </div>
          )}

          {ruleType === "top_n" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">Top N Teams Limit</label>
              <Input
                type="number"
                min="1"
                value={topN}
                onChange={(e) => setTopN(Number(e.target.value))}
                className="text-xs bg-[#F0F9FF] border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                The top {topN} ranked teams in this round will qualify for the next round.
              </p>
            </div>
          )}

          {ruleType === "top_percentage" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">Top Percentage (%)</label>
              <Input
                type="number"
                min="1"
                max="100"
                value={topPercentage}
                onChange={(e) => setTopPercentage(Number(e.target.value))}
                className="text-xs bg-[#F0F9FF] border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Top {topPercentage}% of participating teams will qualify.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--hackhub-ink)]/10">
            <Button variant="outline" onClick={() => setQualifyModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold"
              disabled={qualifyMut.isPending}
              onClick={handleFinalizeQualify}
            >
              {qualifyMut.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> Finalizing Decisions...
                </>
              ) : (
                <>
                  <Award className="h-3.5 w-3.5 mr-1" /> Finalize & Release Next Round
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 3. Submitted Projects & Screening Roster */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937] font-[var(--font-display)]">
                Participating Teams & Round Progression Roster
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Track team qualification levels, review submitted artifacts, and trigger evaluation workflows.
              </CardDescription>
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
              <Input
                placeholder="Search team or number..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 text-xs bg-[#F0F9FF] border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7]"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {teamsLoading ? (
            <Spinner label="Loading roster..." />
          ) : filteredTeams.length === 0 ? (
            <EmptyState
              icon={<FileCode className="h-6 w-6 text-[#0284C7]" />}
              title="No teams found"
              description="No registered teams matching your search were found."
            />
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filteredTeams.map((team) => {
                const currentRound = team.currentQualifiedRound || 1;
                return (
                  <div
                    key={team._id}
                    className="py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[#F0F9FF] px-3 rounded-xl transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-[#1F2937]">
                          #{team.teamNumber} {team.teamName}
                        </span>
                        <StatusBadge status={team.status} />
                        <Badge
                          tone="primary"
                          className="text-[11px] font-bold bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30"
                        >
                          Qualified for Round {currentRound}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#64748B]">
                        <span>{team.members?.length || 0} members</span>
                        {team.assignedProblem && (
                          <span>
                            Problem:{" "}
                            <strong className="text-[#1F2937]">
                              {typeof team.assignedProblem === "object"
                                ? (team.assignedProblem as any)?.title || "Assigned"
                                : "Assigned"}
                            </strong>
                          </span>
                        )}
                        {team.roundStatus && team.roundStatus.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            {team.roundStatus.map((rs) => (
                              <span
                                key={rs.roundNumber}
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  rs.status === "qualified"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : rs.status === "not_qualified"
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                R{rs.roundNumber}: {rs.status}
                                {rs.score !== undefined ? ` (${rs.score} pts)` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {onNavigateToAI && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onNavigateToAI(team._id)}
                          className="text-xs font-bold gap-1.5 border-2 border-[var(--hackhub-ink)] text-[#0284C7] hover:bg-[#E0F2FE] bg-white shadow-[2px_2px_0_var(--hackhub-ink)] transition-all"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[#0284C7]" />
                          AI Evaluation
                        </Button>
                      )}
                      <Link to={`/organizer/hackathons/${hackathon._id}/screening/${team._id}`}>
                        <Button
                          size="sm"
                          className="text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white gap-1.5 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-all"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Screen Project
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
