import { useState, useEffect, lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { ArrowLeft, AlertCircle, ShieldAlert, Gavel } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/hooks/useAuth";
import { useHackathon } from "@/hooks/useHackathons";
import { useReviewRounds, useMyRoleContext } from "@/hooks/useReviewRounds";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useMyRoundEvaluationScores } from "@/hooks/useEvaluationScores";
import { useMentorWorkspace } from "@/hooks/useMentorship";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useOpenThread } from "@/hooks/useConversations";
import { useToast } from "@/hooks/useToast";
import { normalizeRoundTitleForDisplay } from "@/lib/utils";

import { JudgeWorkspaceNavbar } from "@/components/judge-workspace/JudgeWorkspaceNavbar";
import {
  JudgeWorkspaceSidebar,
  type JudgeWorkspaceSection,
} from "@/components/judge-workspace/JudgeWorkspaceSidebar";
import { JudgeOverviewSection } from "@/components/judge-workspace/JudgeOverviewSection";

function lazyJudgeSection<T extends Record<K, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  exportName: K
): LazyExoticComponent<T[K]> {
  return lazy(() => loader().then((m) => ({ default: m[exportName] })));
}

const JudgeMentorshipSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeMentorshipSection"), "JudgeMentorshipSection");
const JudgeSubmissionsSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeSubmissionsSection"), "JudgeSubmissionsSection");
const JudgeScoringSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeScoringSection"), "JudgeScoringSection");
const JudgeResultsSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeResultsSection"), "JudgeResultsSection");
const JudgeProblemsSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeProblemsSection"), "JudgeProblemsSection");
const JudgeRoundsSection = lazyJudgeSection(() => import("@/components/judge-workspace/JudgeRoundsSection"), "JudgeRoundsSection");
const ProjectScreeningCenterModal = lazyJudgeSection(() => import("@/components/judge/ProjectScreeningCenterModal"), "ProjectScreeningCenterModal");

export function JudgeHackathonWorkspace() {
  const { id, section } = useParams<{ id: string; section?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const validSections: JudgeWorkspaceSection[] = [
    "overview",
    "mentorship",
    "mentor-teams",
    "mentor-queries",
    "mentor-sessions",
    "mentor-feedback",
    "mentor-history",
    "submissions",
    "ai-evaluation",
    "scoring",
    "results",
    "problems",
    "rounds",
  ];

  const initialSection: JudgeWorkspaceSection =
    section && validSections.includes(section as JudgeWorkspaceSection)
      ? (section as JudgeWorkspaceSection)
      : "overview";

  const [activeSection, setActiveSection] = useState<JudgeWorkspaceSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [screeningTeam, setScreeningTeam] = useState<{
    _id: string;
    teamName: string;
    teamNumber: number;
    members?: { _id: string; name: string; email: string; preferredDomain?: string }[];
  } | null>(null);

  const [selectedRoundNumber, setSelectedRoundNumber] = useState<number>(1);
  const [hasSyncedActiveRound, setHasSyncedActiveRound] = useState<boolean>(false);
  const [scoringInitialTab, setScoringInitialTab] = useState<
    "submission" | "ai" | "rubric" | "feedback" | "history" | "execution"
  >("submission");

  // Sync state if URL section parameter changes
  useEffect(() => {
    if (section && validSections.includes(section as JudgeWorkspaceSection)) {
      setActiveSection(section as JudgeWorkspaceSection);
    }
  }, [section]);

  // Queries
  const { data: hackathonData, isLoading, isError, error, refetch } = useHackathon(id);
  const { data: roundsData } = useReviewRounds(id);
  const { data: roleContextData } = useMyRoleContext(id);
  const { data: teamsData } = useHackathonTeams(id);
  const { organizerJudge: messageOrgMut } = useOpenThread();

  // Find round objects — never pass Round 1 to navbar before evaluation stage begins
  const isEvalPhase = ["evaluation", "results", "completed"].includes(
    hackathonData?.hackathon?.lifecycleStage || ""
  );
  const reviewRounds = roundsData?.reviewRounds || [];
  const roleContext = roleContextData?.roleContext;
  const activeRound =
    reviewRounds.find((r) => r.status === "active") ||
    (hackathonData?.hackathon?.currentReviewRound
      ? reviewRounds.find((r) => r._id === hackathonData.hackathon.currentReviewRound)
      : null) ||
    (isEvalPhase ? reviewRounds[0] || null : null);

  const isInitialRoundResolved = Boolean(roundsData) && (!activeRound || hasSyncedActiveRound);

  const selectedRound =
    reviewRounds.find((r) => r.roundNumber === selectedRoundNumber) || null;

  const roundRoleEntry =
    roleContext?.rounds?.find((rc) => rc.roundNumber === selectedRoundNumber) || null;

  const roundRole: "mentor" | "judge" | "jury" =
    roundRoleEntry?.effectiveRole === "mentor" ||
    roundRoleEntry?.roundPolicy?.isRound1MentorOnly ||
    selectedRoundNumber === 1
      ? "mentor"
      : roundRoleEntry?.effectiveRole === "jury" || roundRoleEntry?.roundPolicy?.isFinalJury
      ? "jury"
      : "judge";

  const assignedTeamIds = roundRoleEntry?.assignedTeamIds;
  const conflictTeamIds = roundRoleEntry?.conflictTeamIds || roleContext?.mentorTeamIds || [];
  const isStrictAssigned =
    roundRole === "mentor" ||
    (Array.isArray(assignedTeamIds) && assignedTeamIds.length > 0);

  const { data: mentorWorkspaceData } = useMentorWorkspace(id, undefined, undefined, {
    enabled: Boolean(id) && isInitialRoundResolved && roundRole === "mentor",
  });
  // Query round-scoped independent scores + fallback judgments for currently selected round
  const { data: myRoundScoresData, refetch: refetchMyRoundScores } = useMyRoundEvaluationScores(
    id,
    isInitialRoundResolved ? selectedRound?._id : undefined
  );
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(
    id,
    selectedRound?._id,
    selectedRoundNumber,
    { enabled: Boolean(id) && isInitialRoundResolved && Boolean(selectedRound?._id) }
  );

  // Sync initial selected round to active round if available
  useEffect(() => {
    if (activeRound?.roundNumber) {
      setSelectedRoundNumber(activeRound.roundNumber);
      setHasSyncedActiveRound(true);
    }
  }, [activeRound?.roundNumber]);

  // Guard mentors away from scoring/ai-evaluation/results into mentorship; non-mentors away from mentorship
  useEffect(() => {
    if (
      roundRole === "mentor" &&
      (activeSection === "scoring" ||
        activeSection === "ai-evaluation" ||
        activeSection === "results" ||
        activeSection === "submissions")
    ) {
      setActiveSection("mentor-teams");
    } else if (roundRole !== "mentor" && activeSection.startsWith("mentor")) {
      setActiveSection("overview");
    } else if (activeSection === "ai-evaluation") {
      setActiveSection("overview");
    }
  }, [roundRole, activeSection]);

  const handleSelectSection = (newSection: JudgeWorkspaceSection) => {
    setActiveSection(newSection);
    navigate(`/judge/hackathons/${id}/${newSection}`, { replace: true });
  };

  const handleMessageOrganizer = async () => {
    if (!hackathonData?.hackathon) return;
    try {
      const result = await messageOrgMut.mutateAsync({
        hackathonId: hackathonData.hackathon._id,
        judgeId: user?._id ?? "",
      });
      navigate("/judge/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <Spinner label="Loading Judge Hackathon Workspace..." />
      </div>
    );
  }

  if (isError || !hackathonData?.hackathon) {
    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[4px_4px_0_var(--hackhub-ink)] space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-rose-50 text-rose-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Workspace Unavailable
          </h2>
          <p className="text-sm text-[--color-muted]">
            {error instanceof Error ? error.message : "Could not find the requested hackathon."}
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link to="/judge/hackathons">
              <Button variant="outline">
                <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to Assigned Hackathons
              </Button>
            </Link>
            <Button onClick={() => refetch()}>Retry</Button>
          </div>
        </div>
      </div>
    );
  }

  const hackathon = hackathonData.hackathon;

  // Authorization Check: Judge/Mentor must be in assignedJudges OR hold an active round role
  const isAssigned =
    (hackathon.assignedJudges || []).some((j: any) => {
      const jId = typeof j === "string" ? j : j._id;
      return String(jId) === String(user?._id);
    }) || (roleContext?.rounds || []).some((r) => r.effectiveRole !== "none");

  if (!isAssigned) {
    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[4px_4px_0_var(--hackhub-ink)] space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Unauthorized Access
          </h2>
          <p className="text-sm text-[--color-muted]">
            You have not been assigned as an authorized judge for <strong>{hackathon.title}</strong>. You can only evaluate hackathons assigned by the organizer.
          </p>
          <div className="flex justify-center pt-2">
            <Link to="/judge/hackathons">
              <Button className="bg-[var(--hackhub-ink)] text-white font-bold">
                <ArrowLeft className="h-4 w-4 mr-1.5" /> Return to My Assigned Hackathons
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Filter eligible teams for this selected round respecting assignments & COI
  const allAssignedTeams = teamsData?.teams || [];
  const eligibleTeams = allAssignedTeams.filter((t) => {
    if (t.status === "eliminated") return false;
    if ((t.currentQualifiedRound || 1) < selectedRoundNumber) return false;
    if (conflictTeamIds.includes(t._id)) return false;
    if (isStrictAssigned && Array.isArray(assignedTeamIds)) {
      return assignedTeamIds.includes(t._id);
    }
    return true;
  });

  const mentorTeamsCount = mentorWorkspaceData?.assignedTeams?.length ?? eligibleTeams.length;
  const openQueriesCount =
    (mentorWorkspaceData?.queries || []).filter((q) => q.status === "open").length || 0;

  const totalAssignedTeams = allAssignedTeams.length;
  const eligibleCount = roundRole === "mentor" ? mentorTeamsCount : eligibleTeams.length;
  const myRoundScores = myRoundScoresData?.evaluations || [];
  const finalizedJudgments =
    selectedRoundNumber > 1
      ? myRoundScores.filter((s) => s.status === "submitted").length
      : (judgmentsData?.judgments || []).filter((j) => j.status === "finalized").length;
  const draftJudgments =
    selectedRoundNumber > 1
      ? myRoundScores.filter((s) => s.status === "draft").length
      : (judgmentsData?.judgments || []).filter((j) => j.status === "draft").length;
  const pendingJudgments = Math.max(0, eligibleCount - finalizedJudgments);
  const aiReportsCount = 0;

  const counts = {
    assignedTeams: eligibleCount,
    totalTeams: totalAssignedTeams,
    finalizedJudgments,
    draftJudgments,
    pendingJudgments,
    aiReportsCount,
  };

  // Dynamic Rounds Configuration from Database (2, 3, or N rounds)
  const r1Obj = reviewRounds.find((r) => r.roundNumber === 1);
  const roundNavigationOptions = reviewRounds.map((r) => {
    const displayTitle = normalizeRoundTitleForDisplay(r.title, r.roundNumber, hackathon?.hackathonType) || r.title;
    return {
      roundNumber: r.roundNumber,
      badgeText: `R${r.roundNumber}`,
      title: `Round ${r.roundNumber} — ${displayTitle}`,
      shortTitle: `R${r.roundNumber} — ${displayTitle}`,
      status: r.status,
      roundObj: { ...r, title: displayTitle },
    };
  });

  return (
    <div className="min-h-screen flex flex-col bg-[#fbf9f5]">
      {/* 1. Persistent Top Navbar */}
      <JudgeWorkspaceNavbar
        hackathon={hackathon}
        activeRound={isEvalPhase ? selectedRound || activeRound : activeRound}
        reviewRounds={reviewRounds}
        roundRole={roundRole}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
        onMessageOrganizer={handleMessageOrganizer}
        isMessagingOrganizer={messageOrgMut.isPending}
      />

      {/* 2. Main Workspace Layout with Left Sidebar and Right Content */}
      <div className="flex flex-1 overflow-hidden bg-[#fbf9f5]">
        {/* Persistent Left Sidebar */}
        <JudgeWorkspaceSidebar
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          hackathon={hackathon}
          roundRole={roundRole}
          openQueriesCount={openQueriesCount}
          counts={counts}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 overflow-y-auto p-3.5 sm:p-5 lg:p-6 bg-[#fbf9f5]">
          <div className="mx-auto max-w-7xl space-y-4">
            {/* Dynamic Round Role Switcher */}
            {roundNavigationOptions.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--hackhub-ink)]/15 bg-white px-4 py-2.5 shadow-2xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                    Active Round Context:
                  </span>
                  {roundNavigationOptions.map((opt) => {
                    const active = opt.roundNumber === selectedRoundNumber;
                    return (
                      <button
                        key={opt.roundNumber}
                        type="button"
                        onClick={() => setSelectedRoundNumber(opt.roundNumber)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold border transition-all ${
                          active
                            ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-2xs"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {opt.title}
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] font-bold text-[#0284C7]">
                  {roundRole === "mentor"
                    ? "Mode: Round 1 Mentor (Non-Scoring)"
                    : roundRole === "jury"
                    ? "Mode: Independent Final Jury"
                    : "Mode: Round Evaluator (Judge)"}
                </span>
              </div>
            )}

            {activeSection === "overview" && (
              <JudgeOverviewSection
                hackathon={hackathon}
                activeRound={selectedRound || activeRound}
                roundRole={roundRole}
                counts={counts}
                onNavigateSection={handleSelectSection}
              />
            )}

            <Suspense fallback={<div className="py-12 flex justify-center"><Spinner label="Loading workspace section..." /></div>}>
              {(activeSection === "mentorship" ||
                activeSection === "mentor-teams" ||
                activeSection === "mentor-queries" ||
                activeSection === "mentor-sessions" ||
                activeSection === "mentor-feedback" ||
                activeSection === "mentor-history") && (
                <JudgeMentorshipSection
                  hackathonId={hackathon._id}
                  roundId={selectedRound?._id || r1Obj?._id}
                  roundNumber={selectedRoundNumber}
                  externalTab={
                    activeSection === "mentor-queries"
                      ? "queries"
                      : activeSection === "mentor-sessions"
                      ? "sessions"
                      : activeSection === "mentor-feedback"
                      ? "feedback"
                      : activeSection === "mentor-history"
                      ? "history"
                      : "teams"
                  }
                />
              )}

              {activeSection === "submissions" && (
                <JudgeSubmissionsSection
                  hackathonId={hackathon._id}
                  selectedRoundNumber={selectedRoundNumber}
                  selectedRound={selectedRound}
                  assignedTeamIds={assignedTeamIds}
                  conflictTeamIds={conflictTeamIds}
                  roundRole={roundRole}
                  isStrictAssigned={isStrictAssigned}
                  onSelectTeamForScoring={(team) => {
                    setSelectedTeamId(team._id);
                    setScoringInitialTab("submission");
                    handleSelectSection("scoring");
                  }}
                  onSelectTeamForExecution={(team) => {
                    setSelectedTeamId(team._id);
                    setScoringInitialTab("execution");
                    handleSelectSection("scoring");
                  }}
                  onSelectTeamForAI={(team) => {
                    setSelectedTeamId(team._id);
                    setScoringInitialTab("ai");
                    handleSelectSection("scoring");
                  }}
                  onOpenScreeningModal={(team) => setScreeningTeam(team)}
                />
              )}

              {activeSection === "scoring" && (
                <JudgeScoringSection
                  hackathonId={hackathon._id}
                  selectedRoundNumber={selectedRoundNumber}
                  onSelectRoundNumber={(rNum) => setSelectedRoundNumber(rNum)}
                  selectedRound={selectedRound}
                  selectedTeamId={selectedTeamId}
                  onSelectTeam={(tId) => setSelectedTeamId(tId)}
                  initialTab={scoringInitialTab}
                  assignedTeamIds={assignedTeamIds}
                  conflictTeamIds={conflictTeamIds}
                  roundRole={roundRole}
                  isStrictAssigned={isStrictAssigned}
                />
              )}

              {activeSection === "results" && roundRole !== "jury" && (
                <JudgeResultsSection
                  hackathonId={hackathon._id}
                  onNavigateToScoring={(team) => {
                    if (team?._id) setSelectedTeamId(team._id);
                    handleSelectSection("scoring");
                  }}
                />
              )}

              {activeSection === "problems" && (
                <JudgeProblemsSection hackathonId={hackathon._id} />
              )}

              {activeSection === "rounds" && (
                <JudgeRoundsSection
                  hackathonId={hackathon._id}
                  maxRounds={hackathon.numberOfRounds}
                  createdRounds={hackathon.reviewRoundsCreated}
                  timezone={(hackathon as any)?.timezone}
                  readOnly={true}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Project Screening Modal */}
      {screeningTeam && (
        <Suspense fallback={null}>
          <ProjectScreeningCenterModal
            hackathonId={hackathon._id}
            teamId={screeningTeam._id}
            teamName={screeningTeam.teamName}
            teamNumber={screeningTeam.teamNumber}
            members={screeningTeam.members}
            open={!!screeningTeam}
            onClose={() => setScreeningTeam(null)}
            onSuccess={() => {
              refetchJudgments();
              if (selectedRound?._id) {
                refetchMyRoundScores();
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
