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
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useReviewRounds, useUpdateRoundSubmissionStatus } from "@/hooks/useReviewRounds";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useToast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { Hackathon } from "@/types";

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

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<string>("all");

  const rounds = roundsData?.reviewRounds || [];
  const teams = teamsData?.teams || [];

  const handleToggle = async (roundId: string, currentStatus: "open" | "closed", title: string) => {
    const newStatus = currentStatus === "open" ? "closed" : "open";
    try {
      await subMut.mutateAsync({ roundId, status: newStatus });
      toast(`Submissions for "${title}" are now ${newStatus}`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update submission status", "error");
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
                Submission Windows & Portal Status
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Open or close project submission access for each review round independently.
              </CardDescription>
            </div>
            <StatusBadge status={hackathon.submissionStatus} />
          </div>
        </CardHeader>
        <CardContent className="pt-4 space-y-3">
          {roundsLoading && <Spinner label="Loading rounds..." />}
          {!roundsLoading && rounds.length === 0 && (
            <p className="text-xs text-[#64748B]">
              No review rounds created yet. Configure rounds in the evaluation lifecycle to open team submission portals.
            </p>
          )}
          {rounds.map((round) => (
            <div
              key={round._id}
              className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-[#1F2937]">
                    Round {round.roundNumber}: {round.title}
                  </span>
                  <Badge tone="muted" className="text-[10px]">
                    {round.status}
                  </Badge>
                  <Badge
                    tone={round.submissionStatus === "open" ? "success" : "muted"}
                    className="text-[10px]"
                  >
                    Submissions: {round.submissionStatus}
                  </Badge>
                </div>
                {round.deadline && (
                  <p className="text-[11px] text-[#64748B] mt-1 flex items-center gap-1">
                    <Clock className="h-3 w-3 text-[#0284C7]" /> Deadline: {formatDate(round.deadline)}
                  </p>
                )}
              </div>

              <Button
                size="sm"
                variant={round.submissionStatus === "open" ? "danger" : "primary"}
                disabled={round.status !== "active" || subMut.isPending}
                onClick={() => handleToggle(round._id, round.submissionStatus, round.title)}
                className={
                  round.submissionStatus === "open"
                    ? "gap-1.5 text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "gap-1.5 text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                }
              >
                {round.submissionStatus === "open" ? (
                  <>
                    <Lock className="h-3.5 w-3.5" /> Close Submissions
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" /> Open Submissions
                  </>
                )}
              </Button>
            </div>
          ))}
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
