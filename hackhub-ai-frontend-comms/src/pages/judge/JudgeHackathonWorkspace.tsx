import { useState, useEffect } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { ArrowLeft, AlertCircle, ShieldAlert, Gavel } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/hooks/useAuth";
import { useHackathon } from "@/hooks/useHackathons";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useLeaderboard } from "@/hooks/useAIReports";
import { useOpenThread } from "@/hooks/useConversations";
import { useToast } from "@/hooks/useToast";

import { JudgeWorkspaceNavbar } from "@/components/judge-workspace/JudgeWorkspaceNavbar";
import {
  JudgeWorkspaceSidebar,
  type JudgeWorkspaceSection,
} from "@/components/judge-workspace/JudgeWorkspaceSidebar";
import { JudgeOverviewSection } from "@/components/judge-workspace/JudgeOverviewSection";
import { JudgeSubmissionsSection } from "@/components/judge-workspace/JudgeSubmissionsSection";
import { JudgeAIEvaluationSection } from "@/components/judge-workspace/JudgeAIEvaluationSection";
import { JudgeScoringSection } from "@/components/judge-workspace/JudgeScoringSection";
import { JudgeResultsSection } from "@/components/judge-workspace/JudgeResultsSection";
import { JudgeProblemsSection } from "@/components/judge-workspace/JudgeProblemsSection";
import { JudgeRoundsSection } from "@/components/judge-workspace/JudgeRoundsSection";
import { ProjectScreeningCenterModal } from "@/components/judge/ProjectScreeningCenterModal";

export function JudgeHackathonWorkspace() {
  const { id, section } = useParams<{ id: string; section?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const validSections: JudgeWorkspaceSection[] = [
    "overview",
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

  // Sync state if URL section parameter changes
  useEffect(() => {
    if (section && validSections.includes(section as JudgeWorkspaceSection)) {
      setActiveSection(section as JudgeWorkspaceSection);
    }
  }, [section]);

  // Queries
  const { data: hackathonData, isLoading, isError, error, refetch } = useHackathon(id);
  const { data: roundsData } = useReviewRounds(id);
  const { data: teamsData } = useHackathonTeams(id);
  const { data: leaderboardData } = useLeaderboard(id);
  const { organizerJudge: messageOrgMut } = useOpenThread();

  // Find round objects
  const reviewRounds = roundsData?.reviewRounds || [];
  const activeRound =
    reviewRounds.find((r) => r.status === "active") ||
    reviewRounds[0] ||
    null;

  // Sync initial selected round to active round if available
  useEffect(() => {
    if (activeRound?.roundNumber) {
      setSelectedRoundNumber(activeRound.roundNumber);
    }
  }, [activeRound?.roundNumber]);

  const selectedRound =
    reviewRounds.find((r) => r.roundNumber === selectedRoundNumber) || null;

  // Query round-scoped judgments for the currently selected round
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(
    id,
    selectedRound?._id,
    selectedRoundNumber
  );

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

  // Authorization Check: Judge must be in assignedJudges
  const isAssigned = (hackathon.assignedJudges || []).some((j: any) => {
    const jId = typeof j === "string" ? j : j._id;
    return String(jId) === String(user?._id);
  });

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

  // Filter eligible teams for this selected round
  const allAssignedTeams = teamsData?.teams || [];
  const eligibleTeams = allAssignedTeams.filter((t) => {
    if (t.status === "eliminated") return false;
    return (t.currentQualifiedRound || 1) >= selectedRoundNumber;
  });

  const totalAssignedTeams = allAssignedTeams.length;
  const eligibleCount = eligibleTeams.length;
  const finalizedJudgments = (judgmentsData?.judgments || []).filter((j) => j.status === "finalized").length;
  const draftJudgments = (judgmentsData?.judgments || []).filter((j) => j.status === "draft").length;
  const pendingJudgments = Math.max(0, eligibleCount - finalizedJudgments);
  const aiReportsCount = leaderboardData?.rankings?.length ?? 0;

  const counts = {
    assignedTeams: eligibleCount,
    totalTeams: totalAssignedTeams,
    finalizedJudgments,
    draftJudgments,
    pendingJudgments,
    aiReportsCount,
  };

  // Canonical 3 Hackathon Rounds Configuration
  const r1Obj = reviewRounds.find((r) => r.roundNumber === 1);
  const r2Obj = reviewRounds.find((r) => r.roundNumber === 2);
  const r3Obj = reviewRounds.find((r) => r.roundNumber === 3);

  const roundNavigationOptions = [
    {
      roundNumber: 1,
      badgeText: "R1",
      title: "Round 1 — Idea Evaluation",
      shortTitle: "Round 1 — Idea",
      description: r1Obj?.description || "Initial concept, problem statement, solution novelty, and innovation review.",
      status: r1Obj?.status || "active",
      statusLabel: r1Obj?.status === "active" ? "Active" : r1Obj?.status === "completed" ? "Completed" : "Open",
      roundObj: r1Obj,
    },
    {
      roundNumber: 2,
      badgeText: "R2",
      title: "Round 2 — Model Development Evaluation",
      shortTitle: "Round 2 — Model",
      description: r2Obj?.description || "Technical implementation, model/prototype architecture, and code evaluation.",
      status: r2Obj?.status || "locked",
      statusLabel: r2Obj?.status === "active" ? "Active" : r2Obj?.status === "completed" ? "Completed" : "Locked / Upcoming",
      roundObj: r2Obj,
    },
    {
      roundNumber: 3,
      badgeText: "R3",
      title: "Round 3 — Final Integration & Demo Evaluation",
      shortTitle: "Round 3 — Demo",
      description: r3Obj?.description || "Full-stack integration, live deployment, presentation, and final demo evaluation.",
      status: r3Obj?.status || "locked",
      statusLabel: r3Obj?.status === "active" ? "Active" : r3Obj?.status === "completed" ? "Completed" : "Locked / Upcoming",
      roundObj: r3Obj,
    },
  ];

  const currentRoundOption =
    roundNavigationOptions.find((r) => r.roundNumber === selectedRoundNumber) || roundNavigationOptions[0];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--hackhub-cream)]">
      {/* 1. Persistent Top Navbar */}
      <JudgeWorkspaceNavbar
        hackathon={hackathon}
        activeRound={selectedRound || activeRound}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
        onMessageOrganizer={handleMessageOrganizer}
        isMessagingOrganizer={messageOrgMut.isPending}
      />

      {/* 2. Prominent Round Selector Bar */}
      <div className="bg-white border-b-3 border-[var(--hackhub-ink)] px-4 sm:px-8 py-3.5 shadow-sm">
        <div className="mx-auto max-w-6xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-[var(--hackhub-ink)] bg-amber-200 border-2 border-[var(--hackhub-ink)] px-2.5 py-1 rounded-lg shadow-[1px_1px_0_var(--hackhub-ink)]">
                Round-Wise Evaluation
              </span>
            </div>

            {/* 3 Prominent Round Navigation Tabs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 lg:max-w-3xl">
              {roundNavigationOptions.map((round) => {
                const isSelected = selectedRoundNumber === round.roundNumber;
                const isRoundActive = round.status === "active";
                const isRoundCompleted = round.status === "completed";

                return (
                  <button
                    key={round.roundNumber}
                    onClick={() => setSelectedRoundNumber(round.roundNumber)}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border-3 font-bold text-xs sm:text-sm transition-all text-left ${
                      isSelected
                        ? "bg-[var(--hackhub-ink)] text-white border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-orange)] -translate-y-0.5"
                        : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)] hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold border-2 ${
                          isSelected
                            ? "bg-[var(--hackhub-orange)] text-white border-white"
                            : "bg-slate-100 text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/20"
                        }`}
                      >
                        {round.badgeText}
                      </span>
                      <span className="truncate">{round.shortTitle}</span>
                    </div>

                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                        isSelected
                          ? "bg-white/20 text-white border-white/40"
                          : isRoundActive
                          ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                          : isRoundCompleted
                          ? "bg-blue-100 text-blue-800 border-blue-300"
                          : "bg-slate-100 text-slate-600 border-slate-300"
                      }`}
                    >
                      {round.statusLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Current Round Description & Metrics Strip */}
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-[var(--hackhub-cream)]/70 border-2 border-[var(--hackhub-ink)]/15 text-xs">
            <div className="flex items-center gap-2">
              <strong className="text-[var(--hackhub-ink)] font-semibold">
                {currentRoundOption.title}:
              </strong>
              <span className="text-[var(--hackhub-ink)]/75 text-xs hidden md:inline">
                {currentRoundOption.description}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--hackhub-ink)] font-semibold shrink-0">
              <span className="bg-white px-2 py-0.5 rounded border border-[var(--hackhub-ink)]/15">
                Eligible: <strong>{eligibleCount}</strong>
              </span>
              <span className="bg-amber-50 text-amber-800 px-2 py-0.5 rounded border border-amber-300">
                Pending: <strong>{counts.pendingJudgments}</strong>
              </span>
              <span className="bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded border border-emerald-300">
                Evaluated: <strong>{counts.finalizedJudgments}</strong>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Main Workspace Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Persistent Left Sidebar */}
        <JudgeWorkspaceSidebar
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          hackathon={hackathon}
          counts={counts}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-6xl">
            {activeSection === "overview" && (
              <JudgeOverviewSection
                hackathon={hackathon}
                activeRound={selectedRound || activeRound}
                counts={counts}
                onNavigateSection={handleSelectSection}
              />
            )}

            {activeSection === "submissions" && (
              <JudgeSubmissionsSection
                hackathonId={hackathon._id}
                selectedRoundNumber={selectedRoundNumber}
                selectedRound={selectedRound}
                onSelectTeamForScoring={(team) => {
                  setSelectedTeamId(team._id);
                  handleSelectSection("scoring");
                }}
                onSelectTeamForAI={(team) => {
                  setSelectedTeamId(team._id);
                  handleSelectSection("ai-evaluation");
                }}
                onOpenScreeningModal={(team) => setScreeningTeam(team)}
              />
            )}

            {activeSection === "ai-evaluation" && (
              <JudgeAIEvaluationSection
                hackathonId={hackathon._id}
                selectedTeamId={selectedTeamId}
                onSelectTeam={(tId) => setSelectedTeamId(tId)}
                onProceedToScoring={(team) => {
                  setSelectedTeamId(team._id);
                  handleSelectSection("scoring");
                }}
              />
            )}

            {activeSection === "scoring" && (
              <JudgeScoringSection
                hackathonId={hackathon._id}
                selectedRoundNumber={selectedRoundNumber}
                selectedRound={selectedRound}
                selectedTeamId={selectedTeamId}
                onSelectTeam={(tId) => setSelectedTeamId(tId)}
              />
            )}

            {activeSection === "results" && (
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
              />
            )}
          </div>
        </main>
      </div>

      {/* Project Screening Modal */}
      {screeningTeam && (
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
          }}
        />
      )}
    </div>
  );
}
