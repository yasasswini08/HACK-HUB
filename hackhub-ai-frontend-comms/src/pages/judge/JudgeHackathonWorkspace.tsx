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
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(id);
  const { data: leaderboardData } = useLeaderboard(id);
  const { organizerJudge: messageOrgMut } = useOpenThread();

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

  const activeRound =
    (roundsData?.reviewRounds || []).find((r) => r.status === "active") ||
    roundsData?.reviewRounds?.[0] ||
    null;

  const totalAssignedTeams = teamsData?.teams?.length ?? 0;
  const finalizedJudgments = (judgmentsData?.judgments || []).filter((j) => j.status === "finalized").length;
  const draftJudgments = (judgmentsData?.judgments || []).filter((j) => j.status === "draft").length;
  const pendingJudgments = Math.max(0, totalAssignedTeams - finalizedJudgments);
  const aiReportsCount = leaderboardData?.rankings?.length ?? 0;

  const counts = {
    assignedTeams: totalAssignedTeams,
    finalizedJudgments,
    draftJudgments,
    pendingJudgments,
    aiReportsCount,
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--hackhub-cream)]">
      {/* 1. Persistent Top Navbar */}
      <JudgeWorkspaceNavbar
        hackathon={hackathon}
        activeRound={activeRound}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
        onMessageOrganizer={handleMessageOrganizer}
        isMessagingOrganizer={messageOrgMut.isPending}
      />

      {/* 2. Main Workspace Layout */}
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
                activeRound={activeRound}
                counts={counts}
                onNavigateSection={handleSelectSection}
              />
            )}

            {activeSection === "submissions" && (
              <JudgeSubmissionsSection
                hackathonId={hackathon._id}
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
