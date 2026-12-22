import { useState, useEffect } from "react";
import {
  LayoutDashboard,
  Users,
  Layers,
  FileCode,
  Gavel,
  Trophy,
  Clock,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  CreditCard,
  Target,
  Sparkles,
  GitBranch,
  MapPin,
  Globe,
  Activity,
  Lock,
  Play,
  Check,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StatusBadge } from "@/components/common/StatusBadge";
import { HackathonTimer } from "@/components/hackathon/HackathonTimer";
import { useHackathonRegistrations } from "@/hooks/useRegistrations";
import { usePendingPayments } from "@/hooks/useRegistrationWizard";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useHackathonSubmissions } from "@/hooks/useSubmissions";
import {
  useReviewRounds,
  useLifecycleTimeline,
  useUnlockNextRound,
  useUpdateRoundSubmissionStatus,
} from "@/hooks/useReviewRounds";
import { useLifecycleHistory } from "@/hooks/useHackathons";
import { useJudgeAccounts } from "@/hooks/useJudgeAccounts";
import { useOrganizerGithubChangeRequests } from "@/hooks/useGithubChangeRequests";
import { useHackathonProblems } from "@/hooks/useProblemsAndAllocation";
import { useToast } from "@/hooks/useToast";
import { formatDate, cn, computeRegistrationStatus, resolveHackathonTimezone } from "@/lib/utils";
import type { Hackathon, LifecycleStage } from "@/types";
import type { OrganizerWorkspaceSection } from "./OrganizerWorkspaceSidebar";

interface OverviewSectionProps {
  hackathon: Hackathon;
  onNavigate: (section: OrganizerWorkspaceSection, tab?: string) => void;
}

const PRE_ROUND_STAGE_LABELS: Record<string, string> = {
  draft: "Hackathon Created",
  registration_open: "Registration Open",
  registration_closed: "Registration Closed",
  team_finalization: "Team Formation & Finalisation",
  hackathon_active: "Hackathon Start",
  problem_allocation: "Problem Allocation",
  completed: "Hackathon Completed",
};

export function OverviewSection({ hackathon: h, onNavigate }: OverviewSectionProps) {
  const { data: registrationsData } = useHackathonRegistrations(h._id);
  const { data: pendingPaymentsData } = usePendingPayments(h._id);
  const { data: teamsData } = useHackathonTeams(h._id);
  const { data: submissionsData } = useHackathonSubmissions(h._id);
  const { data: roundsData } = useReviewRounds(h._id);
  const { data: timelineData } = useLifecycleTimeline(h._id);
  const timeline = timelineData?.timeline;
  const unlockNextMut = useUnlockNextRound(h._id);
  const updateSubStatusMut = useUpdateRoundSubmissionStatus(h._id);
  const { toast } = useToast();
  const { data: historyData } = useLifecycleHistory(h._id);
  const { data: judgeAccountsData } = useJudgeAccounts(h._id);
  const { data: githubReqData } = useOrganizerGithubChangeRequests({ status: "pending" });
  const { data: problemsData } = useHackathonProblems(h._id, true);

  const registrations = registrationsData?.registrations ?? [];
  const pendingPayments = pendingPaymentsData?.payments ?? [];
  const teams = teamsData?.teams ?? [];
  const submissions = submissionsData?.submissions ?? [];
  const rounds = roundsData?.reviewRounds ?? [];
  const historyEvents = historyData?.events ?? [];
  const judges = judgeAccountsData?.judges ?? [];
  const pendingGithubCount = githubReqData?.counts?.pending ?? 0;
  const problems = problemsData?.problems ?? [];

  const registeredRegsCount = registrations.filter((r) => r.status === "registered").length;
  const totalParticipants =
    registeredRegsCount > 0
      ? Math.max(h.registrationCount || 0, registeredRegsCount)
      : h.registrationCount || 0;
  const totalTeams = teams.length;
  const finalizedTeamsCount = teams.filter((t) => t.isFinalized).length;
  const unfinalizedTeamsCount = teams.filter((t) => !t.isFinalized).length;
  const soloRegistrationsCount = registrations.filter((r) => !r.team && r.status === "registered").length;
  const totalSubmissions = submissions.length;
  const assignedJudgesCount = judges.length || h.assignedJudges?.length || 0;
  const activeProblemsCount = problems.filter((p) => p.status === "active").length;

  const [now, setNow] = useState<number>(Date.now());
  useEffect(() => {
    const candidates = [
      h.registrationStartAt,
      h.registrationDeadline,
      h.hackathonStart,
      h.hackathonEnd,
    ]
      .map((d) => (d ? new Date(d).getTime() : NaN))
      .filter((ms) => Number.isFinite(ms) && ms > now);
    if (candidates.length === 0) return;

    const nextBoundary = Math.min(...candidates);
    const delay = Math.max(100, Math.min(nextBoundary - now + 50, 60_000));
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [now, h.registrationStartAt, h.registrationDeadline, h.hackathonStart, h.hackathonEnd]);

  const effectiveTz = resolveHackathonTimezone((h as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(h, now);
  const currentStage: LifecycleStage = h.lifecycleStage || "draft";
  const isEvaluationContext =
    currentStage === "evaluation" ||
    currentStage === "results" ||
    currentStage === "completed";

  const sortedRounds = [...rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const activeRound =
    sortedRounds.find((r) => r.status === "active") ||
    (h.currentReviewRound ? sortedRounds.find((r) => r._id === h.currentReviewRound) : null) ||
    (isEvaluationContext ? sortedRounds.find((r) => r.status !== "completed") || sortedRounds[0] : null) ||
    null;

  const wf = timeline?.workflowSummary;
  const totalWorkflowStages =
    wf?.totalStages ?? timeline?.totalStagesCount ?? 6 + sortedRounds.length * 4 + 1;
  const completedWorkflowStages = wf?.completedStages ?? timeline?.completedStagesCount ?? 0;
  const lifecycleProgressPct =
    typeof timeline?.progressPct === "number"
      ? timeline.progressPct
      : totalWorkflowStages > 0
      ? Math.round((completedWorkflowStages / totalWorkflowStages) * 100)
      : 0;
  const liveRegStageLabel =
    liveRegStatus === "open"
      ? "Registration Open"
      : liveRegStatus === "scheduled"
      ? "Registration Upcoming"
      : liveRegStatus === "full"
      ? "Registration Full"
      : "Registration Closed";
  const isInRegistrationStage =
    !activeRound &&
    (currentStage === "draft" ||
      currentStage === "registration_open" ||
      currentStage === "registration_closed");
  const resolvedCurrentStageLabel = isInRegistrationStage
    ? liveRegStageLabel
    : timeline?.currentStageName ||
      (activeRound ? `Round ${activeRound.roundNumber} — ${activeRound.title}` : PRE_ROUND_STAGE_LABELS[currentStage] || "Hackathon In Progress");

  const organizerObj = typeof h.organizer === "object" && h.organizer ? h.organizer : null;

  // Build real, actionable pending action items
  const pendingActions: Array<{
    id: string;
    title: string;
    description: string;
    tone: "amber" | "sky" | "rose" | "emerald";
    section: OrganizerWorkspaceSection;
    tab?: string;
    ctaLabel: string;
    icon: typeof AlertTriangle;
  }> = [];

  if (pendingPayments.length > 0) {
    pendingActions.push({
      id: "payments",
      title: `${pendingPayments.length} payment${pendingPayments.length > 1 ? "s" : ""} awaiting verification`,
      description: "Verify transaction references so participants can complete registration.",
      tone: "amber",
      section: "participants-teams",
      tab: "payments",
      ctaLabel: "Verify Payments",
      icon: CreditCard,
    });
  }

  if (pendingGithubCount > 0) {
    pendingActions.push({
      id: "github-requests",
      title: `${pendingGithubCount} GitHub account request${pendingGithubCount > 1 ? "s" : ""} pending`,
      description: "Review student GitHub identity replacement requests.",
      tone: "amber",
      section: "participants-teams",
      tab: "github-requests",
      ctaLabel: "Review Requests",
      icon: GitBranch,
    });
  }

  if (soloRegistrationsCount > 0 && !h.teamsFormed) {
    pendingActions.push({
      id: "solo-participants",
      title: `${soloRegistrationsCount} unassigned solo participant${soloRegistrationsCount > 1 ? "s" : ""}`,
      description: "Use AI-powered team matching or manual roster assignment to form teams.",
      tone: "sky",
      section: "participants-teams",
      tab: "formation",
      ctaLabel: "Manage Team Formation",
      icon: Users,
    });
  }

  if (unfinalizedTeamsCount > 0 && currentStage !== "draft" && currentStage !== "registration_open") {
    pendingActions.push({
      id: "team-finalisation",
      title: `${unfinalizedTeamsCount} team${unfinalizedTeamsCount > 1 ? "s" : ""} pending finalisation`,
      description: "Validate team sizes and lock rosters before problem allocation.",
      tone: "amber",
      section: "participants-teams",
      tab: "finalisation",
      ctaLabel: "Finalise Teams",
      icon: Users,
    });
  }

  if (activeProblemsCount === 0) {
    pendingActions.push({
      id: "problems-empty",
      title: "No active problem statements in bank",
      description: "Add or enable problem statements from the preset library or custom creator.",
      tone: "rose",
      section: "participants-teams",
      tab: "problems",
      ctaLabel: "Configure Problem Bank",
      icon: Target,
    });
  } else if (currentStage === "problem_allocation" && h.problemAllocationStatus !== "confirmed") {
    pendingActions.push({
      id: "problem-allocation",
      title: "Problem allocation awaiting confirmation",
      description: "Generate and confirm problem statement assignments for finalized teams.",
      tone: "amber",
      section: "participants-teams",
      tab: "problems",
      ctaLabel: "Allocate Problems",
      icon: Target,
    });
  }

  if (assignedJudgesCount === 0) {
    pendingActions.push({
      id: "judges-missing",
      title: "No judges assigned to this hackathon",
      description: "Invite and assign judges before evaluation begins.",
      tone: "rose",
      section: "evaluation",
      tab: "judges",
      ctaLabel: "Add Judges",
      icon: Gavel,
    });
  }

  const roundPendingResults = timeline?.rounds?.find(
    (r) => r.resultsPublicationStatus === "awaiting_approval" || (r.lifecycleState === "qualification_pending" && !r.isPublished)
  );
  if (roundPendingResults) {
    pendingActions.push({
      id: "round-results",
      title: `Round ${roundPendingResults.roundNumber} (${roundPendingResults.title}) results awaiting publication`,
      description: "Review qualification preview and publish round results to notify teams.",
      tone: "sky",
      section: "results-finalists",
      tab: "qualification",
      ctaLabel: "Review & Publish",
      icon: Trophy,
    });
  } else if (activeRound && activeRound.submissionStatus === "closed" && !activeRound.isPublished) {
    pendingActions.push({
      id: "round-results",
      title: `Round ${activeRound.roundNumber} ready for review & results`,
      description: "Review evaluation reports, finalize qualification, and publish round results.",
      tone: "sky",
      section: "results-finalists",
      tab: "results",
      ctaLabel: "Review Results",
      icon: Trophy,
    });
  }

  // Upcoming deadlines list from real API data
  const deadlines: Array<{ label: string; date: string | null | undefined; status: string }> = [
    {
      label: "Registration Opens",
      date: h.registrationStartAt,
      status: liveRegStatus === "scheduled" ? "Upcoming" : "Passed",
    },
    {
      label: "Registration Deadline",
      date: h.registrationDeadline,
      status:
        liveRegStatus === "open"
          ? "Open"
          : liveRegStatus === "scheduled"
          ? "Scheduled"
          : liveRegStatus === "full"
          ? "Full"
          : "Closed",
    },
    {
      label: "Hackathon Start",
      date: h.hackathonStart,
      status:
        h.hackathonStart && new Date(h.hackathonStart).getTime() > now
          ? "Upcoming"
          : h.hackathonStart
          ? "Started"
          : "Not set",
    },
    {
      label: "Hackathon End",
      date: h.hackathonEnd,
      status:
        h.hackathonEnd && new Date(h.hackathonEnd).getTime() > now
          ? "Upcoming"
          : h.hackathonEnd
          ? "Ended"
          : "Not set",
    },
  ];

  if (activeRound) {
    deadlines.push({
      label: `Round ${activeRound.roundNumber} (${activeRound.title}) Deadline`,
      date: activeRound.endAt || activeRound.deadline,
      status:
        activeRound.status === "completed"
          ? "Completed"
          : activeRound.submissionStatus === "open"
          ? "Submissions Open"
          : "Submissions Closed",
    });
  }

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E0F2FE] border border-[#0284C7]/30 px-3 py-1 text-[11px] font-bold text-[#0284C7]">
                <LayoutDashboard className="h-3.5 w-3.5" />
                Hackathon Overview
              </span>
              <StatusBadge status={h.status} />
              <StatusBadge status={liveRegStatus} />
              <Badge tone="primary">
                Stage: {resolvedCurrentStageLabel}
              </Badge>
            </div>
            <h2 className="text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
              {h.title}
            </h2>
            <p className="text-sm text-[#64748B] leading-relaxed">
              {h.description || "No description configured yet."}
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Globe className="h-3.5 w-3.5 text-[#0284C7]" />
                Mode: <strong className="text-[#1F2937] capitalize">{h.deliveryMode || "online"}</strong>
              </span>
              {h.venue && (
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <MapPin className="h-3.5 w-3.5 text-[#0284C7]" />
                  Venue: <strong className="text-[#1F2937]">{h.venue}</strong>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Users className="h-3.5 w-3.5 text-[#0284C7]" />
                Team Size: <strong className="text-[#1F2937]">{h.minTeamSize}–{h.maxTeamSize}</strong>
              </span>
              {organizerObj && (
                <span className="inline-flex items-center gap-1.5 font-medium">
                  Organizer: <strong className="text-[#1F2937]">{organizerObj.name}</strong>
                </span>
              )}
            </div>
          </div>

          <div className="shrink-0 flex flex-col items-start lg:items-end gap-2">
            <HackathonTimer hackathonId={h._id} variant="hackathon" />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onNavigate("configuration", "basic")}
              className="border-2 border-[var(--hackhub-ink)] text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Open Configuration <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </div>
        </div>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Total Participants</p>
              <p className="text-2xl font-bold font-mono text-[#1F2937] mt-1">{totalParticipants}</p>
              <p className="text-[11px] text-[#64748B] mt-0.5">of {h.maxRegistrations} max capacity</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center text-[#0284C7] shrink-0">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Total Teams</p>
              <p className="text-2xl font-bold font-mono text-[#1F2937] mt-1">{totalTeams}</p>
              <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">{finalizedTeamsCount} finalized</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Total Submissions</p>
              <p className="text-2xl font-bold font-mono text-[#1F2937] mt-1">{totalSubmissions}</p>
              <p className="text-[11px] text-[#64748B] mt-0.5">
                {activeRound ? `Active: Round ${activeRound.roundNumber}` : `${rounds.length} round(s)`}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#FF6534] shrink-0">
              <FileCode className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Lifecycle Stage</p>
              <p className="text-base font-bold text-[#1F2937] mt-1 truncate">
                {resolvedCurrentStageLabel}
              </p>
              <p className="text-[11px] text-[#0284C7] font-semibold mt-0.5">
                {timeline
                  ? `${completedWorkflowStages} of ${totalWorkflowStages} stages (${lifecycleProgressPct}%)`
                  : "Loading lifecycle..."}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center text-[#0284C7] shrink-0">
              <Layers className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Read-only Lifecycle Stage Progress Bar */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#FF6534]" />
              Current Lifecycle Stage
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Dynamic progression across setup milestones, configured rounds, evaluation, qualification, and completion.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onNavigate("configuration", "schedule")}
            className="rounded-full px-4 text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0 bg-white hover:bg-slate-50"
          >
            Manage Lifecycle <ArrowRight className="h-3.5 w-3.5 ml-1" />
          </Button>
        </CardHeader>
        <CardContent className="pt-4 space-y-5">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="text-[#1F2937]">
                Overall Completion ({timeline?.completedRoundsCount ?? 0}/{timeline?.totalRounds ?? sortedRounds.length} Rounds Completed):
                {timeline
                  ? ` ${completedWorkflowStages} of ${totalWorkflowStages} stages completed (${timeline.completedPreStagesCount ?? 0}/${timeline.totalPreStagesCount ?? timeline.preStages.length} Pre-Round · ${wf?.activeStages ?? 0} Active · ${wf?.upcomingStages ?? 0} Upcoming · ${wf?.blockedStages ?? 0} Blocked)`
                  : " Loading lifecycle stages..."}
              </span>
              <span className="font-mono text-[#FF6534] font-extrabold">{lifecycleProgressPct}%</span>
            </div>
            <div className="h-3.5 w-full rounded-full bg-slate-100 border border-[var(--hackhub-ink)]/40 overflow-hidden">
              <div
                className="h-full bg-[#FF6534] rounded-full transition-all duration-500"
                style={{ width: `${lifecycleProgressPct}%` }}
              />
            </div>
            {timeline && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                <span>
                  Current Stage: <strong className="text-[#1F2937]">{timeline.currentStageName}</strong>
                </span>
                <span>•</span>
                <span>
                  Next Upcoming: <strong className="text-[#0284C7]">{timeline.nextStageName}</strong>
                </span>
              </div>
            )}
          </div>

          {timeline ? (
            <div className="space-y-5">
              {/* Top-Level Connected Horizontal Timeline (6 Pre-Round Stages -> Round + Independent Results Publication per Round -> Hackathon Completed) */}
              {(() => {
                const formatShortStamp = (val?: string | null) => {
                  if (!val) return null;
                  const d = new Date(val);
                  if (isNaN(d.getTime())) return null;
                  return new Intl.DateTimeFormat("en-GB", {
                    timeZone: timeline.timezone || "Asia/Kolkata",
                    day: "2-digit",
                    month: "short",
                  }).format(d);
                };

                const topNodes = [
                  ...timeline.preStages.map((st) => ({
                    key: st.key,
                    primary: st.label,
                    secondary: st.stateLabel || formatShortStamp(st.endAt || st.startAt || st.timestamp),
                    status: st.status as "completed" | "active" | "upcoming" | "blocked",
                  })),
                  ...timeline.rounds.flatMap((r) => {
                    const isComp = r.lifecycleState === "completed";
                    const isAct = ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
                      r.lifecycleState
                    );
                    const isBlk = r.lifecycleState === "blocked";
                    const pubStat = r.resultsPublicationStatus || "not_ready";
                    const pubNodeStatus: "completed" | "active" | "upcoming" | "blocked" =
                      pubStat === "completed" || pubStat === "published"
                        ? "completed"
                        : pubStat === "awaiting_approval" || pubStat === "preparing"
                        ? "active"
                        : isBlk
                        ? "blocked"
                        : "upcoming";
                    return [
                      {
                        key: `tl_round_${r._id || r.roundNumber}`,
                        primary: `Round ${r.roundNumber} · ${r.title}`,
                        secondary: r.evaluationMethod || r.lifecycleState.replace(/_/g, " "),
                        status: (isComp ? "completed" : isAct ? "active" : isBlk ? "blocked" : "upcoming") as
                          | "completed"
                          | "active"
                          | "upcoming"
                          | "blocked",
                      },
                      {
                        key: `tl_round_${r._id || r.roundNumber}_results`,
                        primary: r.isFinalRound
                          ? `R${r.roundNumber} Final Results`
                          : `R${r.roundNumber} Results Publication`,
                        secondary: r.resultsPublicationLabel || "Not Ready",
                        status: pubNodeStatus,
                      },
                    ];
                  }),
                  ...timeline.postStages.map((st) => ({
                    key: st.key,
                    primary: st.label,
                    secondary: st.stateLabel || null,
                    status: st.status as "completed" | "active" | "upcoming" | "blocked",
                  })),
                ];

                return (
                  <div className="overflow-x-auto pb-1.5">
                    <div className="flex items-center min-w-max gap-1">
                      {topNodes.map((node, idx) => {
                        const isComp = node.status === "completed";
                        const isAct = node.status === "active";
                        const isBlk = node.status === "blocked";
                        const showConnector = idx < topNodes.length - 1;
                        return (
                          <div key={node.key} className="flex items-center shrink-0">
                            <div
                              className={cn(
                                "rounded-full border px-3 py-1.5 flex items-center justify-center gap-1.5 text-[11px] font-bold transition-colors whitespace-nowrap",
                                isComp
                                  ? "border-emerald-600 bg-emerald-50/70 text-emerald-900"
                                  : isAct
                                  ? "border-[#FF6534] bg-[#FFF5F2] text-[#C2410C]"
                                  : isBlk
                                  ? "border-slate-300 bg-slate-100/80 text-slate-400"
                                  : "border-slate-300 bg-slate-50 text-slate-500"
                              )}
                            >
                              {isComp && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                              {isAct && <span className="h-2 w-2 rounded-full bg-[#FF6534] shrink-0" />}
                              {isBlk && <Lock className="h-3 w-3 text-slate-400 shrink-0" />}
                              <div className="text-center leading-tight">
                                <div>{node.primary}</div>
                                {node.secondary && (
                                  <div className="text-[9px] font-semibold opacity-85 max-w-[140px] truncate">
                                    {node.secondary}
                                  </div>
                                )}
                              </div>
                            </div>
                            {showConnector && (
                              <div
                                className={cn(
                                  "h-[2px] w-3 mx-0.5",
                                  isComp ? "bg-emerald-500" : "bg-slate-300"
                                )}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Individual Dynamic Round Cards (1..N configured rounds, responsive columns) */}
              {timeline.rounds.length > 0 && (
                <div
                  className={cn(
                    "grid grid-cols-1 gap-4",
                    timeline.rounds.length === 1
                      ? "lg:grid-cols-1"
                      : timeline.rounds.length === 2
                      ? "md:grid-cols-2"
                      : "md:grid-cols-2 xl:grid-cols-3"
                  )}
                >
                  {timeline.rounds.map((r) => {
                    const isCompleted = r.lifecycleState === "completed";
                    const isActiveRound = [
                      "open",
                      "closed",
                      "evaluating",
                      "qualification_pending",
                      "results_published",
                    ].includes(r.lifecycleState);
                    const isNextEligible =
                      !isCompleted &&
                      !isActiveRound &&
                      r.lifecycleState !== "blocked" &&
                      timeline.nextEligibleRound?._id === r._id;
                    const isBlocked = r.lifecycleState === "blocked";

                    const stateLabel: Record<string, string> = {
                      draft: "Draft",
                      scheduled: "Upcoming",
                      open: "Submissions Open",
                      closed: "Submissions Closed",
                      evaluating: "Evaluating",
                      qualification_pending: "Qualification Pending",
                      results_published: "Results Published",
                      completed: "Completed",
                      blocked: "Blocked",
                    };

                    const formatScheduleStamp = (val?: string | null) => {
                      if (!val) return null;
                      const d = new Date(val);
                      if (isNaN(d.getTime())) return null;
                      return new Intl.DateTimeFormat("en-GB", {
                        timeZone: r.timezone || timeline.timezone || "Asia/Kolkata",
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: true,
                      }).format(d);
                    };

                    const subStartStr = formatScheduleStamp(r.startAt);
                    const subEndStr = formatScheduleStamp(r.endAt);
                    const evalStartStr = formatScheduleStamp(r.evaluationStartAt);
                    const evalEndStr = formatScheduleStamp(r.evaluationEndAt);
                    const resAnnounceStr = formatScheduleStamp(r.resultsAnnouncementAt || r.resultsPublishedAt);

                    const subMetrics = r.submissionsMetrics;
                    const evalMetrics = r.evaluationMetrics;
                    const qualMetrics = r.qualificationMetrics;
                    const allowed = r.availableActions || [];

                    const nextUnlockLabel: Record<string, string> = {
                      locked: "Locked",
                      eligible_to_unlock: "Eligible to Unlock",
                      unlocked: "Unlocked",
                      active: "Active",
                      final_round: "Final Round",
                      completed: "Concluded",
                    };

                    return (
                      <div
                        key={r._id || r.roundNumber}
                        className={cn(
                          "rounded-2xl border-2 p-4 flex flex-col justify-between space-y-4 transition-colors",
                          isCompleted
                            ? "border-emerald-600 bg-[#F4FBF7]"
                            : isActiveRound || isNextEligible
                            ? "border-[#C2410C] bg-[#FFFAF6]"
                            : "border-slate-300 bg-slate-50/80"
                        )}
                      >
                        <div className="space-y-3.5">
                          {/* Card Header: Round Identity + Method + Status Pill */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={cn(
                                    "text-[10px] font-bold uppercase tracking-wider",
                                    isCompleted ? "text-emerald-700" : isBlocked ? "text-slate-500" : "text-sky-700"
                                  )}
                                >
                                  ROUND {r.roundNumber}
                                </span>
                                {r.evaluationMethod && (
                                  <span className="rounded-full bg-[#E0F2FE] border border-[#0284C7]/30 px-2 py-0.5 text-[10px] font-bold text-[#0284C7]">
                                    {r.evaluationMethod}
                                  </span>
                                )}
                              </div>
                              <h4 className="text-sm font-extrabold text-[#1F2937] leading-snug break-words">
                                {r.title}
                              </h4>
                            </div>

                            <span
                              className={cn(
                                "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0",
                                isCompleted
                                  ? "bg-emerald-600 text-white"
                                  : isBlocked
                                  ? "border border-slate-300 bg-white text-slate-600"
                                  : "border border-[#FF6534] bg-white text-[#C2410C]"
                              )}
                            >
                              {isCompleted ? (
                                <Check className="h-3 w-3 shrink-0" />
                              ) : isBlocked ? (
                                <Lock className="h-3 w-3 shrink-0" />
                              ) : (
                                <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                              )}
                              {stateLabel[r.lifecycleState] || r.lifecycleState}
                            </span>
                          </div>

                          {/* Connected 4-Stage Round Progress Stepper */}
                          <div className="relative pt-1">
                            <div className="grid grid-cols-4 gap-1.5">
                              {r.subStages.map((sub, sIdx) => {
                                const prevDone = sIdx > 0 && r.subStages[sIdx - 1].status === "completed";
                                const isSubDone = sub.status === "completed";
                                const isSubActive = sub.status === "active";
                                return (
                                  <div key={sub.key} className="relative flex flex-col items-center">
                                    {sIdx > 0 && (
                                      <div
                                        className={cn(
                                          "absolute top-[10px] right-1/2 w-full h-[2px]",
                                          prevDone || isSubDone ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                      />
                                    )}
                                    <div
                                      className={cn(
                                        "relative z-10 h-5 w-5 rounded-full flex items-center justify-center border-2",
                                        isSubDone
                                          ? "bg-emerald-600 border-emerald-600 text-white"
                                          : isSubActive
                                          ? "bg-white border-[#FF6534] ring-2 ring-[#FF6534]/20"
                                          : "bg-white border-slate-300 text-slate-400"
                                      )}
                                    >
                                      {isSubDone ? (
                                        <Check className="h-3 w-3 stroke-[3]" />
                                      ) : isSubActive ? (
                                        <span className="h-2 w-2 rounded-full bg-[#FF6534]" />
                                      ) : (
                                        <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                                      )}
                                    </div>
                                    <span
                                      className={cn(
                                        "mt-1.5 text-[9.5px] font-bold text-center leading-tight",
                                        isSubDone || isSubActive ? "text-[#1F2937]" : "text-slate-500"
                                      )}
                                    >
                                      {sub.label}
                                    </span>
                                    {sub.stateLabel && (
                                      <span className="text-[8.5px] font-semibold text-slate-500 text-center leading-tight mt-0.5">
                                        {sub.stateLabel}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Submission, Evaluation, Qualification, Results Publication & Next-Round Telemetry */}
                          {(subMetrics || evalMetrics || qualMetrics) && (
                            <div className="grid grid-cols-2 gap-2 text-[11px] bg-white/80 rounded-xl border border-slate-200/80 p-2.5">
                              <div>
                                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                  Submissions
                                </span>
                                <span className="font-bold text-[#1F2937]">
                                  {subMetrics?.submittedCount ?? 0} / {subMetrics?.totalEligible ?? 0} teams ({subMetrics?.completionPct ?? 0}%)
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                  Evaluation ({evalMetrics?.method || r.evaluationMethod || "Review"})
                                </span>
                                <span className="font-bold text-[#1F2937]">
                                  {evalMetrics?.statusLabel || "Not Started"} ({evalMetrics?.evaluatedCount ?? 0} done
                                  {evalMetrics?.exceptionCount ? ` · ${evalMetrics.exceptionCount} exc` : ""})
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                  {r.isFinalRound ? "Final Results Prep" : "Qualification"}
                                </span>
                                <span className="font-bold text-[#1F2937]">
                                  {qualMetrics?.qualifiedCount !== null && qualMetrics?.qualifiedCount !== undefined
                                    ? `${qualMetrics.qualifiedCount} qualified${qualMetrics.notQualifiedCount !== null ? ` · ${qualMetrics.notQualifiedCount} out` : ""}`
                                    : qualMetrics?.statusLabel || "Pending"}
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                  Results Publication
                                </span>
                                <span
                                  className={cn(
                                    "font-bold",
                                    r.resultsPublicationStatus === "published" || r.resultsPublicationStatus === "completed"
                                      ? "text-emerald-700"
                                      : r.resultsPublicationStatus === "awaiting_approval"
                                      ? "text-[#C2410C]"
                                      : "text-[#1F2937]"
                                  )}
                                >
                                  {r.resultsPublicationLabel || "Not Ready"}
                                </span>
                              </div>
                              <div className="col-span-2 pt-1 border-t border-slate-100 flex items-center justify-between">
                                <span className="text-[10px] font-bold uppercase text-slate-400">
                                  Next Round Status
                                </span>
                                <span className="font-bold text-[#0284C7]">
                                  {nextUnlockLabel[r.nextRoundStatus || "locked"] || "Locked"}
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Configured Round Schedule Rows */}
                          <div className="space-y-1.5 pt-2 border-t border-slate-200/70 text-[11px] text-slate-700">
                            <div className="flex items-start gap-2">
                              <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold text-[#1F2937]">Submissions: </span>
                                {subStartStr || subEndStr ? (
                                  <span className="text-slate-600">
                                    {subStartStr || "Not set"}
                                    {subEndStr ? ` → ${subEndStr}` : ""}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 italic">Not configured</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <Layers className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold text-[#1F2937]">Evaluation: </span>
                                {evalStartStr || evalEndStr ? (
                                  <span className="text-slate-600">
                                    {evalStartStr || "After close"}
                                    {evalEndStr ? ` → ${evalEndStr}` : ""}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 italic">Not configured</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <Trophy className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold text-[#1F2937]">Results: </span>
                                {resAnnounceStr ? (
                                  <span className="text-slate-600">{resAnnounceStr}</span>
                                ) : (
                                  <span className="text-slate-400 italic">Not configured</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          {/* Contextual Round Status Explanation Banner */}
                          <div
                            className={cn(
                              "rounded-xl px-3 py-2 text-[11px] font-semibold flex items-start gap-2",
                              isCompleted
                                ? "bg-emerald-100/80 text-emerald-900"
                                : isBlocked
                                ? "bg-slate-200/70 text-slate-700 border border-slate-300"
                                : "bg-[#FFECD9] text-[#9A3412]"
                            )}
                          >
                            {isCompleted ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                            ) : isBlocked ? (
                              <Lock className="h-3.5 w-3.5 text-slate-600 shrink-0 mt-0.5" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 text-[#C2410C] shrink-0 mt-0.5" />
                            )}
                            <span className="leading-snug">
                              {r.statusExplanation ||
                                r.blockedReason ||
                                `Round ${r.roundNumber} (${r.title}) status: ${stateLabel[r.lifecycleState] || r.lifecycleState}.`}
                            </span>
                          </div>

                          {/* Conditional Round-Specific Organizer Controls */}
                          {allowed.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {allowed.includes("open_submissions") && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  loading={updateSubStatusMut.isPending}
                                  onClick={async () => {
                                    try {
                                      await updateSubStatusMut.mutateAsync({ roundId: r._id, status: "open" });
                                      toast(`Opened submissions for Round ${r.roundNumber}`, "success");
                                    } catch (err) {
                                      toast(err instanceof Error ? err.message : "Failed to open submissions", "error");
                                    }
                                  }}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-white"
                                >
                                  Open Submissions
                                </Button>
                              )}
                              {allowed.includes("close_submissions") && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  loading={updateSubStatusMut.isPending}
                                  onClick={async () => {
                                    try {
                                      await updateSubStatusMut.mutateAsync({ roundId: r._id, status: "closed" });
                                      toast(`Closed submissions for Round ${r.roundNumber}`, "info");
                                    } catch (err) {
                                      toast(err instanceof Error ? err.message : "Failed to close submissions", "error");
                                    }
                                  }}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-white border-amber-300 text-amber-800"
                                >
                                  Close Submissions
                                </Button>
                              )}
                              {allowed.includes("start_ai_evaluation") && (
                                <Button
                                  size="sm"
                                  onClick={() => onNavigate("evaluation", "eval-center")}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-[#FF6534] hover:bg-[#ea5222] text-white"
                                >
                                  Start AI Evaluation
                                </Button>
                              )}
                              {(allowed.includes("monitor_judge_evaluation") ||
                                allowed.includes("monitor_jury_evaluation")) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => onNavigate("results-finalists", "results")}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-white"
                                >
                                  {allowed.includes("monitor_jury_evaluation") ? "Monitor Jury" : "Monitor Judges"}
                                </Button>
                              )}
                              {(allowed.includes("manage_qualification") || allowed.includes("publish_results")) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => onNavigate("results-finalists", r.isFinalRound ? "results" : "qualification")}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-white border-[#0284C7]/40 text-[#0284C7]"
                                >
                                  {allowed.includes("publish_results") ? "Publish Results" : "Manage Qualification"}
                                </Button>
                              )}
                              {allowed.includes("unlock_next_round") && (
                                <Button
                                  size="sm"
                                  loading={unlockNextMut.isPending}
                                  onClick={async () => {
                                    try {
                                      const res = await unlockNextMut.mutateAsync({ roundId: r._id });
                                      toast(res.message || "Next round unlocked!", "success");
                                    } catch (err) {
                                      toast(err instanceof Error ? err.message : "Cannot unlock next round yet", "error");
                                    }
                                  }}
                                  className="h-7 px-2.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                                >
                                  Unlock Next Round
                                </Button>
                              )}
                              {allowed.includes("edit_schedule") && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => onNavigate("configuration", "schedule")}
                                  className="h-7 px-2 text-[11px] font-bold text-slate-600"
                                >
                                  Edit Schedule
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse border border-slate-200" />
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Pending Actions & Upcoming Deadlines */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Actions */}
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardHeader className="pb-3 border-b border-slate-100">
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Pending Actions ({pendingActions.length})
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Actionable items requiring organizer attention. Select any item to open its management section.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-2.5">
            {pendingActions.length === 0 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-3 text-xs text-emerald-900">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <div>
                  <p className="font-bold">All caught up</p>
                  <p className="text-emerald-800 mt-0.5">No urgent pending organizer actions at this stage.</p>
                </div>
              </div>
            ) : (
              pendingActions.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                      item.tone === "amber"
                        ? "border-amber-200 bg-amber-50/60"
                        : item.tone === "rose"
                        ? "border-rose-200 bg-rose-50/60"
                        : "border-[#BAE6FD] bg-[#F0F9FF]"
                    )}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 mt-0.5",
                          item.tone === "amber"
                            ? "text-amber-600"
                            : item.tone === "rose"
                            ? "text-rose-600"
                            : "text-[#0284C7]"
                        )}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1F2937]">{item.title}</p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">{item.description}</p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onNavigate(item.section, item.tab)}
                      className="text-[11px] font-bold border-[var(--hackhub-ink)] bg-white shrink-0"
                    >
                      {item.ctaLabel} <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Upcoming Deadlines */}
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardHeader className="pb-3 border-b border-slate-100">
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#0284C7]" />
              Upcoming Deadlines & Milestones
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Key registration, event, and active round timestamps.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="divide-y divide-slate-100">
              {deadlines.map((d) => (
                <div key={d.label} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-[#1F2937]">{d.label}</p>
                    <p className="text-[11px] font-mono text-[#64748B]">
                      {d.date ? formatDate(d.date, true, effectiveTz) : "Not configured"}
                    </p>
                  </div>
                  <Badge
                    tone={
                      d.status.includes("Open") || d.status.includes("Active")
                        ? "success"
                        : d.status === "Upcoming"
                        ? "primary"
                        : "muted"
                    }
                    className="text-[10px] shrink-0"
                  >
                    {d.status}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Recent Activity (Lifecycle Audit Log) */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#0284C7]" />
              Recent Activity
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Latest recorded lifecycle transitions and schedule updates.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onNavigate("configuration", "schedule")}
            className="text-xs font-bold text-[#0284C7]"
          >
            View Full Audit Trail
          </Button>
        </CardHeader>
        <CardContent className="pt-4">
          {historyEvents.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center">
              No lifecycle transitions or schedule updates recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {historyEvents.slice(0, 6).map((evt) => (
                <div key={evt._id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                  <div>
                    <p className="font-bold text-[#1F2937] capitalize">
                      {evt.previousStage && evt.previousStage !== evt.newStage
                        ? `${evt.previousStage.replace(/_/g, " ")} → ${evt.newStage?.replace(/_/g, " ")}`
                        : evt.eventType === "schedule_updated" || evt.eventType === "deadline_extended"
                        ? `Schedule Updated (${evt.deadlineField || evt.newStage?.replace(/_/g, " ") || "Hackathon"})`
                        : evt.eventType.replace(/_/g, " ")}
                    </p>
                    {evt.reason && <p className="text-[11px] text-[#64748B]">{evt.reason}</p>}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0 flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {formatDate(evt.createdAt, true, effectiveTz)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
