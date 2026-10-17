import { useState } from "react";
import { Link } from "react-router-dom";
import {
  FileCode,
  Lock,
  Unlock,
  ExternalLink,
  GitBranch,
  ShieldAlert,
  Search,
  CheckCircle2,
  Clock,
  Sparkles,
  Play,
  AlertCircle,
  Info,
  Loader2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import {
  useReviewRounds,
  useUpdateRoundSubmissionStatus,
  useActivateReviewRound,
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

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<string>("all");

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

  const filteredTeams = teams.filter((t) => {
    const matchesSearch =
      t.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(t.teamNumber).includes(searchTerm);
    return matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* 1. Submission Portal Controls (Per Round) */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937] font-[var(--font-display)] flex items-center gap-2">
                <FileCode className="h-5 w-5 text-[#0284C7]" />
                Submission Windows & Review Round Controls
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Activate review rounds and independently control student submission portals for each round.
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

            // Lifecycle checks for activation
            const anotherRoundActive = Boolean(activeRound && activeRound._id !== round._id);
            const hackathonCanActivate = ["ongoing", "reviewing"].includes(hackathon.status);
            const canActivate = isUpcoming && !anotherRoundActive && hackathonCanActivate;

            let disabledReason = "";
            if (isUpcoming) {
              if (anotherRoundActive) {
                disabledReason = `Round ${activeRound?.roundNumber} is currently active. Complete it before activating Round ${round.roundNumber}.`;
              } else if (!hackathonCanActivate) {
                disabledReason = `Hackathon status is "${hackathon.status}". Hackathon must be ongoing to activate review rounds.`;
              }
            } else if (isCompleted) {
              disabledReason = "Round completed. Submissions cannot be reopened.";
            }

            return (
              <div
                key={round._id}
                className="p-4 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#1F2937]">
                        Round {round.roundNumber}: {round.title}
                      </span>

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
                      {!isActive && !isCompleted && !isUpcoming && (
                        <Badge tone="muted" className="text-[11px] font-semibold">
                          {round.status}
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
                    </div>

                    {round.deadline && (
                      <p className="text-[11px] text-[#64748B] mt-1.5 flex items-center gap-1">
                        <Clock className="h-3 w-3 text-[#0284C7]" /> Deadline: {formatDate(round.deadline)}
                      </p>
                    )}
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

                    {/* Action 3: Completed Round -> Submissions Locked */}
                    {isCompleted && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled
                        className="gap-1.5 text-xs font-semibold border-2 border-[var(--hackhub-ink)]/30 text-[#64748B] opacity-75 cursor-not-allowed bg-slate-100"
                      >
                        <Lock className="h-3.5 w-3.5 text-[#64748B]" /> Submissions Locked
                      </Button>
                    )}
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

      {/* 2. Submitted Projects & Screening Roster */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937] font-[var(--font-display)]">
                Submitted Projects Roster
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Inspect team repositories, live demo links, and launch automated verification.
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
            <Spinner label="Loading submissions..." />
          ) : filteredTeams.length === 0 ? (
            <EmptyState
              icon={<FileCode className="h-6 w-6 text-[#0284C7]" />}
              title="No submissions found"
              description="No team submissions matching your filter were found."
            />
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filteredTeams.map((team) => (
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
                      <Button size="sm" className="text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white gap-1.5 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-all">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Screen Project
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
