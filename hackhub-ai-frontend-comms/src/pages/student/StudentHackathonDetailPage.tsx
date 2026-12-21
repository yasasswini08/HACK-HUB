import { useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  Calendar, Users, Layers, ArrowLeft, UserCheck, LogOut as WithdrawIcon,
  ListChecks, FileText, Trophy, Code2, Video, Presentation, Link as LinkIcon, MessageSquare, Info,
  Sparkles, ShieldCheck, CheckCircle2, AlertTriangle, Rocket, Lock
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { HackathonTimer } from "@/components/hackathon/HackathonTimer";
import { InfoStat } from "@/components/hackathon/InfoStat";
import { useHackathon } from "@/hooks/useHackathons";
import { useMyRegistrations, useWithdrawRegistration } from "@/hooks/useRegistrations";
import { useMyTeam } from "@/hooks/useTeams";
import { useMySubmission, useSaveDraft, useSubmitProject } from "@/hooks/useSubmissions";
import { useOpenThread } from "@/hooks/useConversations";
import { useMyResult } from "@/hooks/useResults";
import { useReviewRounds, useCurrentReviewRound } from "@/hooks/useReviewRounds";
import { useActiveAllocation } from "@/hooks/useProblemsAndAllocation";
import { formatDate, timeRemaining, initials, computeRegistrationStatus, resolveHackathonTimezone } from "@/lib/utils";
import { useToast } from "@/hooks/useToast";
import { StudentProgressJourney } from "@/components/student/StudentProgressJourney";
import { HackathonGuide } from "@/components/student/HackathonGuide";
import { GithubRepoAnalysisCard } from "@/components/hackathon/GithubRepoAnalysisCard";
import { OriginalityPreCheckModal } from "@/components/student/OriginalityPreCheckModal";
import { useStudentPreCheck, useMyTeamOriginalityReport } from "@/hooks/useOriginality";
import { PreCheckResult } from "@/api/originality";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ProfileDropdown } from "@/components/layout/ProfileDropdown";
import { useAuth } from "@/hooks/useAuth";

export function StudentHackathonDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const { data, isLoading, isError, error, refetch } = useHackathon(id);
  const { data: myRegs } = useMyRegistrations();
  const { data: myTeamData } = useMyTeam(id);
  const { data: mySubmissionData } = useMySubmission(id);
  const { data: myOriginalityData } = useMyTeamOriginalityReport(id);
  const { data: myResultData } = useMyResult(id);
  const { data: roundsData } = useReviewRounds(id ?? "");
  const { data: currentRoundData } = useCurrentReviewRound(id ?? "");
  const { data: allocationData } = useActiveAllocation(id ?? "");

  const withdrawMut = useWithdrawRegistration(id ?? "");
  const { myOrganizerTeam: messageOrgMut } = useOpenThread();
  const saveDraftMut = useSaveDraft(id ?? "");
  const submitMut = useSubmitProject(id ?? "");
  const preCheckMut = useStudentPreCheck(id ?? "");

  const [form, setForm] = useState({
    title: "", description: "", githubLink: "", demoLink: "", presentationLink: "", videoLink: "",
  });
  const [formInitialized, setFormInitialized] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [preCheckModalOpen, setPreCheckModalOpen] = useState(false);
  const [preCheckResult, setPreCheckResult] = useState<PreCheckResult | null>(null);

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
    } catch (err) {
      toast(err instanceof Error ? err.message : "Pre-check scan failed", "error");
    }
  };

  const handleOpenExistingReport = () => {
    if (myOriginalityData?.report) {
      const r = myOriginalityData.report;
      setPreCheckResult({
        riskLevel: r.riskLevel === "clear" ? "low" : r.riskLevel === "high" ? "high" : "medium",
        originalityScore: r.originalityScore,
        repositorySignals: [
          {
            name: "Repository Age",
            status: (r.provenance?.repoAgeDays || 0) > 90 ? "warn" : "pass",
            details: `${r.provenance?.repoAgeDays || 0} days old`,
          },
          {
            name: "Fork Status",
            status: r.provenance?.isFork ? "warn" : "pass",
            details: r.provenance?.isFork ? `Fork of ${r.provenance.parentRepo || "upstream"}` : "Clean repository root",
          },
          {
            name: "Pre-Hackathon Commits",
            status: r.provenance?.hasPreHackathonActivity ? "warn" : "pass",
            details: r.provenance?.hasPreHackathonActivity ? `${r.provenance.preHackathonCommits} pre-hackathon commits` : "All commits within event timeline",
          },
        ],
        potentialConcerns: r.signals?.map((s) => ({
          filePath: "Signal",
          signal: s.type,
          source: "Screening Engine",
          reason: s.description,
          confidence: s.severity === "critical" ? "high" : "medium",
        })) || [],
        recommendedAction: r.summary || "Review repository signals and attribution before final evaluation.",
        provenance: r.provenance,
        similarityMatches: r.similarityMatches,
      });
      setPreCheckModalOpen(true);
    }
  };

  if (mySubmissionData?.submission && !formInitialized) {
    const s = mySubmissionData.submission;
    setForm({
      title: s.title || "", description: s.description || "", githubLink: s.githubLink || "",
      demoLink: s.demoLink || "", presentationLink: s.presentationLink || "", videoLink: s.videoLink || "",
    });
    setFormInitialized(true);
  }

  if (isLoading) return <Spinner label="Loading hackathon..." />;
  if (isError || !data?.hackathon)
    return <ErrorState message={error instanceof Error ? error.message : "Hackathon not found"} onRetry={() => refetch()} />;

  const h = data.hackathon;
  const myRegistration = myRegs?.registrations.find((r) => {
    const hid = typeof r.hackathon === "string" ? r.hackathon : r.hackathon._id;
    return hid === h._id && r.status === "registered";
  });
  
  const inProgressRegistration = myRegs?.registrations.find((r) => {
    const hid = typeof r.hackathon === "string" ? r.hackathon : r.hackathon._id;
    return hid === h._id && ["draft", "pending_payment", "payment_review"].includes(r.status);
  });
  
  const team = myTeamData?.team ?? null;
  const submission = mySubmissionData?.submission ?? null;
  const reviewRounds = roundsData?.reviewRounds || [];
  const currentRound = currentRoundData?.reviewRound || null;
  
  const liveRegStatus = computeRegistrationStatus(h);
  const canWithdraw = myRegistration && !h.teamsFormed && Date.now() < new Date(h.registrationDeadline).getTime();
  const canRegister = liveRegStatus === "open" && !myRegistration && !inProgressRegistration;

  const leaderId = team?.leader && typeof team.leader === "object" ? team.leader._id : (typeof team?.leader === "string" ? team.leader : null);
  const isLeader = (myTeamData as any)?.isLeader !== undefined
    ? Boolean((myTeamData as any).isLeader)
    : team?.isLeader !== undefined
    ? Boolean(team.isLeader)
    : Boolean(leaderId && user?._id && leaderId.toString() === user._id.toString());
  const leaderName = (team?.leader && typeof team.leader === "object" && "name" in team.leader ? team.leader.name : "Team Leader");

  const canEditSubmission = isLeader && team && h.submissionStatus === "open" && submission?.status !== "submitted";
  const canSubmitFinal = isLeader && team && submission?.status === "draft" && h.submissionStatus === "open";

  const isBeforeHackathonStart = ["draft", "published", "registration"].includes(h.lifecycleStage);
  const hasStarted = !isBeforeHackathonStart;

  const handleRegister = () => {
    navigate(`/student/hackathons/${id}/register`);
  };

  const handleMessageOrganizer = async () => {
    try {
      const result = await messageOrgMut.mutateAsync(id ?? "");
      navigate("/student/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  const handleWithdraw = async () => {
    try {
      await withdrawMut.mutateAsync();
      toast("Withdrawn from hackathon.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Withdraw failed", "error");
    }
  };

  const handleSaveDraft = async () => {
    if (!isLeader) {
      toast(`Only your Team Leader (${leaderName}) can edit or save draft deliverables.`, "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync(form);
      toast("Draft saved.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save draft", "error");
    }
  };

  const handleSubmitFinal = async () => {
    if (!isLeader) {
      toast(`Only your Team Leader (${leaderName}) can submit project deliverables.`, "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync(form);
      await submitMut.mutateAsync();
      toast("Project submitted! Your submission is now locked.", "success");
      setConfirmSubmitOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Submit failed", "error");
    }
  };

  return (
    <div className="min-h-screen bg-[var(--hackhub-cream)]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] px-4 sm:px-6 shadow-[0_2px_0_var(--hackhub-ink)]">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/student/hackathons"
            className="flex items-center gap-1.5 text-xs font-bold text-[var(--hackhub-ink)]/70 hover:text-[var(--hackhub-orange)] rounded-lg px-2.5 py-1.5 border-2 border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-colors shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">All Hackathons</span>
          </Link>
          <div className="h-5 w-px bg-[var(--hackhub-ink-muted)] opacity-30 hidden sm:block" />
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[var(--hackhub-orange)] text-xl font-bold font-[var(--font-display)] select-none">
              ✦
            </span>
            <span className="font-bold text-sm sm:text-base text-[var(--hackhub-ink)] font-[var(--font-display)] truncate max-w-[200px] sm:max-w-md">
              {h.title}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <NotificationBell />
          <ProfileDropdown variant="avatar" />
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">

      {/* 1. Header Card */}
      <Card className="p-6 border-3 shadow-[0_6px_0_var(--hackhub-ink)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={h.status} />
              {h.registrationStatus && <StatusBadge status={h.registrationStatus} />}
            </div>
            <h1 className="mt-2 text-2xl font-bold font-[var(--font-display)] text-[--color-text]">{h.title}</h1>
            <p className="mt-2 max-w-2xl text-sm text-[--color-muted]">{h.description || h.problemStatement}</p>
            <div className="mt-3">
              <HackathonTimer
                hackathonId={h._id}
                variant={h.registrationStatus === "scheduled" || h.registrationStatus === "open" ? "registration" : "hackathon"}
              />
            </div>
          </div>
          <div className="shrink-0 flex flex-col gap-2">
            {/* Registration CTA - clear separation */}
            <div className="bg-[var(--hackhub-cream)] p-4 rounded-[24px] border-2 border-[var(--hackhub-ink)] flex flex-col items-center gap-3">
              <h3 className="font-bold font-[var(--font-display)]">Registration</h3>
              {canRegister && (
                <Button onClick={handleRegister}>
                  <UserCheck className="h-4 w-4" /> Register now
                </Button>
              )}
              {inProgressRegistration && (
                <Button onClick={handleRegister} variant="outline">
                  <UserCheck className="h-4 w-4" /> Continue registration
                </Button>
              )}
              {myRegistration && (
                <div className="flex flex-col gap-2">
                  <Badge tone="success">You're registered</Badge>
                  <Link to={`/student/hackathons/${h._id}/base`}>
                    <Button className="w-full gap-2 bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white font-bold shadow-[2px_2px_0_var(--hackhub-ink)]">
                      <Rocket className="h-4 w-4" /> Open Workspace
                    </Button>
                  </Link>
                </div>
              )}
              {canWithdraw && (
                <Button variant="outline" onClick={handleWithdraw} loading={withdrawMut.isPending}>
                  <WithdrawIcon className="h-4 w-4" /> Withdraw
                </Button>
              )}
              {!canRegister && !inProgressRegistration && !myRegistration && (
                <span className="text-sm text-gray-500">
                  {h.registrationStatus === "full" ? "Capacity Full" : 
                   h.registrationStatus === "closed" ? "Registration Closed" : 
                   "Not Open Yet"}
                </span>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* 2. Progress Journey */}
      <div className="bg-white rounded-[24px] border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] p-6">
        <h2 className="text-lg font-[var(--font-display)] font-bold mb-4">Your Journey</h2>
        <StudentProgressJourney
          lifecycleStage={h.lifecycleStage}
          hasTeam={!!team}
          hasProblem={!!team?.assignedProblem}
          hasSubmission={!!submission}
          submissionStatus={submission?.status}
          hasResult={!!myResultData?.entry}
          reviewRounds={reviewRounds}
        />
      </div>

      {/* 3. Status Dashboard */}
      {myRegistration && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4 border-2 shadow-[0_4px_0_var(--hackhub-ink)]">
            <h4 className="text-xs font-bold text-gray-500 uppercase">Current Stage</h4>
            <p className="mt-1 font-bold text-lg">{h.lifecycleStage ? h.lifecycleStage.replace(/_/g, ' ') : "Upcoming"}</p>
          </Card>
          <Card className="p-4 border-2 shadow-[0_4px_0_var(--hackhub-ink)]">
            <h4 className="text-xs font-bold text-gray-500 uppercase">Problem</h4>
            <p className="mt-1 font-bold text-lg">{team?.assignedProblem ? "Assigned" : "Not assigned yet"}</p>
          </Card>
          <Card className="p-4 border-2 shadow-[0_4px_0_var(--hackhub-ink)]">
            <h4 className="text-xs font-bold text-gray-500 uppercase">Submission</h4>
            <p className="mt-1 font-bold text-lg">{submission?.status === "submitted" ? "Submitted" : submission?.status === "draft" ? "Draft" : "Not started"}</p>
          </Card>
          <Card className="p-4 border-2 shadow-[0_4px_0_var(--hackhub-ink)]">
            <h4 className="text-xs font-bold text-gray-500 uppercase">Results</h4>
            <p className="mt-1 font-bold text-lg">{myResultData?.entry ? "Published" : "Not published yet"}</p>
          </Card>
        </div>
      )}

      {/* 4. Hackathon Guide */}
      <HackathonGuide hackathon={h} reviewRounds={reviewRounds} />

      {/* 5. Before Hackathon Started state */}
      {!myRegistration && isBeforeHackathonStart && (
        <EmptyStateNotRegistered registrationStatus={h.registrationStatus} />
      )}
      
      {myRegistration && isBeforeHackathonStart && (
        <Card className="p-8 text-center bg-[var(--hackhub-cream)]">
          <Calendar className="h-10 w-10 mx-auto text-[var(--hackhub-orange)] mb-4" />
          <h3 className="text-lg font-bold font-[var(--font-display)]">The hackathon hasn't started yet</h3>
          <p className="mt-2 text-sm text-[--color-muted]">Check back when the organizer starts it.</p>
        </Card>
      )}

      {myRegistration && (
        <>
          {/* Team Section */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2"><Users className="h-4 w-4" /> Your team</CardTitle>
                  <CardDescription>
                    {h.teamsFormed ? "Teams have been formed by AI based on skills and interests." : "Teams are formed automatically once registration closes."}
                  </CardDescription>
                </div>
                {team && (
                  <Button size="sm" variant="outline" onClick={handleMessageOrganizer} loading={messageOrgMut.isPending}>
                    <MessageSquare className="h-3.5 w-3.5" /> Message organizer
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {!team && (
                <p className="text-sm text-[--color-muted]">
                  {h.teamsFormed ? "Fetching your team..." : "No team yet — check back after the organizer forms teams."}
                </p>
              )}
              {team && (
                <div>
                  <div className="mb-3 flex items-center gap-2">
                    <p className="text-sm font-semibold text-[--color-text]">{team.teamName}</p>
                    <StatusBadge status={team.status} />
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {team.members.map((m) => (
                      <div key={m._id} className="flex items-center gap-2 rounded-xl border border-[--color-border] px-3 py-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[--color-secondary] text-[11px] font-semibold text-white">
                          {initials(m.name)}
                        </div>
                        <div>
                          <p className="text-xs font-medium text-[--color-text]">{m.name}</p>
                          <p className="text-[11px] text-[--color-muted]">{m.preferredDomain || "General"}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 6. After Start - Problem Section */}
          {hasStarted && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><ListChecks className="h-4 w-4" /> Problem Statement</CardTitle>
              </CardHeader>
              <CardContent>
                {!team?.assignedProblem ? (
                  <p className="text-sm text-[--color-muted]">
                    Your problem hasn't been assigned yet. The organizer will allocate problems soon.
                  </p>
                ) : (
                  <div className="rounded-xl border-2 border-emerald-300 p-5 bg-emerald-50/40 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-emerald-100 text-emerald-800 font-mono text-xs font-bold px-2 py-0.5 border border-emerald-300">
                          {typeof team.assignedProblem === "object" ? (team.assignedProblem as any).code || "PS" : "PS"}
                        </span>
                        <h4 className="font-bold text-base text-gray-900">
                          {typeof team.assignedProblem === "object" ? (team.assignedProblem as any).title : "Assigned Problem Statement"}
                        </h4>
                      </div>
                      {typeof team.assignedProblem === "object" && (team.assignedProblem as any).domain && (
                        <span className="rounded-full bg-blue-50 text-blue-700 text-xs font-semibold px-2.5 py-0.5 border border-blue-200">
                          {(team.assignedProblem as any).domain}
                        </span>
                      )}
                    </div>
                    {typeof team.assignedProblem === "object" && (team.assignedProblem as any).description && (
                      <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                        {(team.assignedProblem as any).description}
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* 7. Submission Section */}
          {(hasStarted || h.status === "ongoing" || h.status === "reviewing" || h.submissionStatus === "open") && myRegistration && (
            <Card className="border-3 border-[var(--hackhub-ink)]">
              <CardHeader className="bg-[var(--hackhub-cream)]/30 border-b border-[var(--hackhub-ink)]">
                <div className="flex justify-between items-start">
                  <div>
                    <CardTitle className="flex items-center gap-2 font-[var(--font-display)] text-xl"><FileText className="h-5 w-5 text-[var(--hackhub-orange)]" /> Submission</CardTitle>
                    <CardDescription>
                      {currentRound ? `Current Round: ${currentRound.title}` : "Round 1 Idea Submission"}
                    </CardDescription>
                  </div>
                  {h.submissionStatus === "closed" && <Badge tone="danger">Closed</Badge>}
                  {h.submissionStatus === "open" && <Badge tone="success">Open</Badge>}
                </div>
              </CardHeader>
              <CardContent className="space-y-4 pt-6">
                <div className="flex items-center justify-between p-4 bg-orange-50 border-2 border-[var(--hackhub-ink)]/15 rounded-2xl">
                  <div>
                    <h4 className="font-bold text-sm text-[var(--hackhub-ink)]">Ready to submit your idea or project deliverables?</h4>
                    <p className="text-xs text-[var(--hackhub-ink)]/70">Access the full submission workspace and interactive editor.</p>
                  </div>
                  <Link to={`/student/hackathons/${h._id}/base`}>
                    <Button className="gap-2 bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white font-bold">
                      <Rocket className="h-4 w-4" /> Go to Submission Form
                    </Button>
                  </Link>
                </div>
                {h.submissionStatus === "closed" && submission?.status !== "submitted" ? (
                  <p className="text-sm text-[--color-muted]">
                    {currentRound
                      ? `Submissions for "${currentRound.title}" are currently closed. Your organizer will announce when submissions open.`
                      : "Submissions are currently closed. No active evaluation round."}
                  </p>
                ) : (
                  <>
                    {submission && submission.status !== "draft" && (
                      <div className="space-y-3 mb-5">
                        {/* Status Alert Banner */}
                        {submission.status === "eliminated" || team?.status === "eliminated" ? (
                          <div className="rounded-2xl border-3 border-red-500 bg-red-50 p-4 shadow-[3px_3px_0px_#ef4444] text-red-950">
                            <div className="flex items-center gap-2.5 font-bold font-[var(--font-display)] text-lg text-red-700">
                              <AlertTriangle className="h-6 w-6 text-red-600 shrink-0" />
                              Not Advanced to Judging Round
                            </div>
                            <p className="mt-1.5 text-xs text-red-800 leading-relaxed font-medium">
                              Your submission was not advanced to the judging round following the hackathon's originality/provenance screening process.
                            </p>
                            {submission.eliminationReason && (
                              <p className="mt-2 text-xs font-semibold text-red-900 bg-red-100/80 p-2.5 rounded-xl border border-red-200">
                                <strong>Reason:</strong> {submission.eliminationReason}
                              </p>
                            )}
                          </div>
                        ) : submission.status === "advanced_to_judging" || submission.status === "judge_review" || submission.status === "evaluated" ? (
                          <div className="rounded-2xl border-3 border-green-600 bg-green-50 p-4 shadow-[3px_3px_0px_#16a34a] text-green-950">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 font-bold font-[var(--font-display)] text-lg text-green-800">
                                <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0" />
                                Advanced to Judging Round!
                              </div>
                              <Badge tone="success" className="text-xs px-2.5 py-0.5">Advanced</Badge>
                            </div>
                            <p className="mt-1.5 text-xs text-green-800 leading-relaxed font-medium">
                              🎉 Congratulations! Your project passed AI and originality screening and has advanced to the judging round.
                            </p>
                          </div>
                        ) : (
                          <div className="rounded-2xl border-3 border-blue-500 bg-blue-50 p-4 shadow-[3px_3px_0px_#3b82f6] text-blue-950">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 font-bold font-[var(--font-display)] text-lg text-blue-800">
                                <ShieldCheck className="h-6 w-6 text-blue-600 shrink-0" />
                                Project Submitted & Locked
                              </div>
                              <Badge tone="primary" className="text-xs px-2.5 py-0.5 uppercase tracking-wide">
                                {submission.status.replace(/_/g, " ")}
                              </Badge>
                            </div>
                            <p className="mt-1.5 text-xs text-blue-800 leading-relaxed font-medium">
                              Submitted on {formatDate(submission.submittedAt, true, resolveHackathonTimezone((h as any)?.timezone))} · v{submission.version}. Your project is undergoing screening review.
                            </p>
                          </div>
                        )}

                        {/* If Originality Report Available, show student card */}
                        {myOriginalityData?.report && (
                          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white shadow-[2px_2px_0px_var(--hackhub-ink)]">
                            <div className="flex items-center gap-2.5">
                              <ShieldCheck className="h-5 w-5 text-[var(--hackhub-orange)]" />
                              <div>
                                <p className="text-xs font-bold text-[var(--hackhub-ink)]">
                                  Screening Originality Score: {myOriginalityData.report.originalityScore}%
                                </p>
                                <p className="text-[11px] text-[--color-muted]">
                                  Risk Level: <span className="font-semibold uppercase">{myOriginalityData.report.riskLevel}</span>
                                </p>
                              </div>
                            </div>
                            <Button size="sm" variant="outline" onClick={handleOpenExistingReport}>
                              View Screening Report
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {!isLeader && team && (
                      <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 flex items-start gap-2.5 shadow-[2px_2px_0_#FCD34D] mb-4">
                        <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold text-sm">Read-Only View · Team Member</p>
                          <p className="mt-0.5 text-amber-800">
                            Only your Team Leader ({leaderName}) can edit or submit deliverables. You have read-only visibility into live deliverables and review status.
                          </p>
                        </div>
                      </div>
                    )}

                    <div>
                      <Label>Project title</Label>
                      <Input disabled={!canEditSubmission} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="EcoTrack — AI Carbon Monitor" />
                    </div>
                    <div>
                      <Label>Description</Label>
                      <Textarea disabled={!canEditSubmission} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What does your project do, and how does it work?" rows={5} />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <Label className="flex items-center gap-1.5"><Code2 className="h-3.5 w-3.5" /> GitHub link</Label>
                        <Input disabled={!canEditSubmission} value={form.githubLink} onChange={(e) => setForm({ ...form, githubLink: e.target.value })} placeholder="https://github.com/..." />
                        {form.githubLink && <div className="mt-2"><GithubRepoAnalysisCard url={form.githubLink} /></div>}
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5"><LinkIcon className="h-3.5 w-3.5" /> Live demo link</Label>
                        <Input disabled={!canEditSubmission} value={form.demoLink} onChange={(e) => setForm({ ...form, demoLink: e.target.value })} placeholder="https://yourapp.vercel.app" />
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5"><Presentation className="h-3.5 w-3.5" /> Presentation link</Label>
                        <Input disabled={!canEditSubmission} value={form.presentationLink} onChange={(e) => setForm({ ...form, presentationLink: e.target.value })} placeholder="Slides link" />
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5"><Video className="h-3.5 w-3.5" /> Video link</Label>
                        <Input disabled={!canEditSubmission} value={form.videoLink} onChange={(e) => setForm({ ...form, videoLink: e.target.value })} placeholder="Demo video link" />
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
              {canEditSubmission && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hackhub-ink)] bg-gray-50 p-5 rounded-b-[20px]">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleRunPreCheck}
                      loading={preCheckMut.isPending}
                      className="border-2 border-[var(--hackhub-orange)] text-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/10 font-bold"
                    >
                      <Sparkles className="h-4 w-4 mr-1.5 text-[var(--hackhub-orange)]" />
                      Originality Pre-Check
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={handleSaveDraft} loading={saveDraftMut.isPending}>
                      Save draft
                    </Button>
                    {canSubmitFinal && (
                      <Button onClick={() => setConfirmSubmitOpen(true)} loading={submitMut.isPending}>
                        Submit final project
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>
          )}

          <OriginalityPreCheckModal
            open={preCheckModalOpen}
            onClose={() => setPreCheckModalOpen(false)}
            result={preCheckResult}
            loading={preCheckMut.isPending}
          />

          <Dialog
            open={confirmSubmitOpen}
            onClose={() => setConfirmSubmitOpen(false)}
            title="Submit final project?"
            description="This will lock your submission. You won't be able to edit the title, description, or links after this — make sure everything is correct."
          >
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmSubmitOpen(false)}>Cancel</Button>
              <Button onClick={handleSubmitFinal} loading={submitMut.isPending || saveDraftMut.isPending}>
                Yes, submit and lock
              </Button>
            </div>
          </Dialog>

          {/* 8. Results Section */}
          {hasStarted && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Trophy className="h-4 w-4" /> Your Result</CardTitle>
              </CardHeader>
              <CardContent>
                {!myResultData?.entry ? (
                  <p className="text-sm text-[--color-muted]">
                    Results are not published yet. They will appear here after the organizer publishes them.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-4 p-4 bg-[var(--hackhub-cream)] rounded-xl border border-[var(--hackhub-ink)]">
                    <Badge tone={myResultData.entry.decision === "advance" ? "success" : myResultData.entry.decision === "eliminate" ? "danger" : "warning"} className="text-sm">
                      {myResultData.entry.displayRank !== "Pending Review" ? `Rank ${myResultData.entry.displayRank}` : "Pending Review"}
                    </Badge>
                    <StatusBadge status={myResultData.entry.decision} />
                    <span className="text-sm font-bold text-[var(--hackhub-ink)]">Score: {myResultData.entry.totalScore}</span>
                    {myResultData.entry.notes && <p className="w-full text-sm mt-2 p-3 bg-white rounded-lg border border-gray-200">"{myResultData.entry.notes}"</p>}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
      </div>
    </div>
  );
}

function EmptyStateNotRegistered({ registrationStatus }: { registrationStatus: string }) {
  const message =
    registrationStatus === "open"
      ? "You're not registered for this hackathon yet — register above to join a team."
      : registrationStatus === "scheduled"
      ? "Registration hasn't opened yet — check back when it opens, or watch the countdown above."
      : registrationStatus === "full"
      ? "This hackathon has reached its maximum registration capacity."
      : "Registration for this hackathon is closed.";
  return (
    <Card className="p-8 text-center border-2 border-dashed">
      <p className="text-sm text-[--color-muted]">{message}</p>
    </Card>
  );
}
