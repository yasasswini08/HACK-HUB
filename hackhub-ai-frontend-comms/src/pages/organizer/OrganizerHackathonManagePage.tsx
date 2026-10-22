import { useState, useEffect, Fragment } from "react";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import {
  ArrowLeft, Calendar, Users, Layers, Sparkles, Gavel, Trophy,
  PlayCircle, CheckCircle2, Lock, Unlock, UserPlus2, IndianRupee, Check, X,
  Plus, Target, Wand2, MessageSquare, ChevronDown, ChevronUp, AlertTriangle,
  Send, Trash2, Clock, ArrowRight, ShieldAlert, Sliders, FileCode, BookOpen,
  Search, Filter, ShieldCheck, RefreshCw, Key, Crown, Pencil,
  Eye, FileText, AlertOctagon, Info, ExternalLink, ThumbsUp, ThumbsDown,
} from "lucide-react";
import { ProblemLibraryBrowser } from "@/components/problems/ProblemLibraryBrowser";
import { CreateCustomProblemModal } from "@/components/problems/CreateCustomProblemModal";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { InfoStat } from "@/components/hackathon/InfoStat";
import { HackathonTimer } from "@/components/hackathon/HackathonTimer";
import { LifecycleJourney } from "@/components/lifecycle/LifecycleJourney";
import { LifecycleCommandCenter } from "@/components/lifecycle/LifecycleCommandCenter";
import { useAuth } from "@/hooks/useAuth";
import {
  useHackathon, useUpdateRegistrationStatus,
  useUpdateSubmissionStatus, useAssignJudges, useTransitionLifecycle, useLifecycleHistory,
  useUpdateHackathon,
} from "@/hooks/useHackathons";
import type { Hackathon, LifecycleStage } from "@/types";
import { useHackathonRegistrations } from "@/hooks/useRegistrations";
import { usePendingPayments, useVerifyPayment } from "@/hooks/useRegistrationWizard";
import {
  useHackathonProblems,
  useCreateProblem,
  useUpdateProblem,
  useSetProblemStatus,
  useActiveAllocation,
  useGenerateAllocationPreview,
  useConfirmAllocation,
  useReassignProblemAllocation,
} from "@/hooks/useProblemsAndAllocation";
import { useOpenThread } from "@/hooks/useConversations";
import { conversationsApi } from "@/api/conversations";
import { useReviewRounds, useUpdateRoundSubmissionStatus } from "@/hooks/useReviewRounds";
import type { AllocationStrategy } from "@/types";
import {
  useFormTeams,
  useHackathonTeams,
  useFinalizeTeam,
  useFinalizeTeams,
  useFinalizationStatus,
  useGenerateAiProposals,
  useApplyAiProposals,
  useFinalizeRoster,
  useReplaceTeamMember,
  useReassignMember,
  useDeleteEmptyTeam,
} from "@/hooks/useTeams";
import { teamsApi } from "@/api/teams";
import {
  usePublishResults,
  useLatestResults,
  useRoundResultsOverview,
  useSetTeamDecision,
  usePublishRoundResults,
} from "@/hooks/useResults";
import type { RoundCandidate } from "@/types";
import { useLeaderboard } from "@/hooks/useAIReports";
import { useHackathonSubmissions } from "@/hooks/useSubmissions";
import { formatDate, cn, isValidEmail, normalizeEmail, extractId, toLocalDateTimeInput, fromLocalDateTimeInput } from "@/lib/utils";
import { useToast } from "@/hooks/useToast";
import {
  useJudgeAccounts as useJudgeAccountsHook,
  useCreateJudge as useCreateJudgeMut,
  useResendJudgeActivation as useResendJudgeActivationMut,
} from "@/hooks/useJudgeAccounts";
import { ScreeningCenterTab } from "./ScreeningCenterTab";
import { OrganizerWorkspaceNavbar } from "@/components/organizer-workspace/OrganizerWorkspaceNavbar";
import {
  OrganizerWorkspaceSidebar,
  type OrganizerWorkspaceSection,
} from "@/components/organizer-workspace/OrganizerWorkspaceSidebar";
import { OrganizerJudgesEvaluationSection } from "@/components/organizer-workspace/OrganizerJudgesEvaluationSection";
import { OrganizerEvaluationConfigSection } from "@/components/organizer-workspace/OrganizerEvaluationConfigSection";
import { OrganizerAIReportsSection } from "@/components/organizer-workspace/OrganizerAIReportsSection";
import { OrganizerSubmissionsSection } from "@/components/organizer-workspace/OrganizerSubmissionsSection";
import { OrganizerGithubRequestsSection } from "@/components/organizer-workspace/OrganizerGithubRequestsSection";
import { HackathonScheduleCard } from "@/components/organizer-workspace/HackathonScheduleCard";


// Mirrors backend/HackHub-AI/services/lifecycleService.js
const LIFECYCLE_TRANSITIONS: Record<LifecycleStage, LifecycleStage[]> = {
  draft: ["registration_open"],
  registration_open: ["registration_closed"],
  registration_closed: ["team_finalization"],
  team_finalization: ["hackathon_active", "registration_closed"],
  hackathon_active: ["problem_allocation", "team_finalization"],
  problem_allocation: ["evaluation", "hackathon_active"],
  evaluation: ["results", "problem_allocation"],
  results: ["completed", "evaluation"],
  completed: [],
};

const STAGE_ORDER: LifecycleStage[] = [
  "draft", "registration_open", "registration_closed", "team_finalization",
  "hackathon_active", "problem_allocation", "evaluation", "results", "completed",
];

export function OrganizerHackathonManagePage() {
  const { id, section } = useParams<{ id: string; section?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();

  const validSections: OrganizerWorkspaceSection[] = [
    "overview",
    "management",
    "registrations",
    "teams",
    "problems",
    "submissions",
    "judges",
    "evaluation-config",
    "ai-reports",
    "results",
  ];

  const initialSection: OrganizerWorkspaceSection =
    section === "evaluation-config"
      ? "judges"
      : section && validSections.includes(section as OrganizerWorkspaceSection)
      ? (section as OrganizerWorkspaceSection)
      : "overview";

  const [activeSection, setActiveSection] = useState<OrganizerWorkspaceSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sync state if section in URL changes, with backward compatibility redirect for evaluation-config
  useEffect(() => {
    if (section === "evaluation-config") {
      setActiveSection("judges");
      navigate(`/organizer/hackathons/${id}/judges`, { replace: true });
    } else if (section && validSections.includes(section as OrganizerWorkspaceSection)) {
      setActiveSection(section as OrganizerWorkspaceSection);
    }
  }, [section, id, navigate]);

  const { data, isLoading, isError, error, refetch } = useHackathon(id);
  const { data: registrationsData } = useHackathonRegistrations(id);
  const { data: pendingPaymentsData } = usePendingPayments(id);
  const { data: teamsData } = useHackathonTeams(id);
  const { data: problemsData } = useHackathonProblems(id);
  const { data: roundsData } = useReviewRounds(id);
  const { data: judgeAccountsData } = useJudgeAccountsHook(id);
  const { data: leaderboardData } = useLeaderboard(id);

  const handleSelectSection = (newSection: OrganizerWorkspaceSection) => {
    setActiveSection(newSection);
    navigate(`/organizer/hackathons/${id}/${newSection}`, { replace: true });
  };

  if (isLoading) {
    return (
      <div className="organizer-theme min-h-screen bg-[#F0F9FF] flex items-center justify-center p-6">
        <Spinner label="Loading Organizer Hackathon Workspace..." />
      </div>
    );
  }

  if (isError || !data?.hackathon) {
    return (
      <div className="organizer-theme min-h-screen bg-[#F0F9FF] flex items-center justify-center p-6">
        <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[0_6px_0_var(--hackhub-ink)] space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-rose-300 bg-rose-50 text-rose-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
            Workspace Unavailable
          </h2>
          <p className="text-sm text-[#64748B]">
            {error instanceof Error ? error.message : "Could not find the requested hackathon."}
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link to="/organizer/hackathons">
              <Button variant="outline" className="border-2 border-[var(--hackhub-ink)] text-[#1F2937] hover:bg-[#F0F9FF]">
                <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to My Hackathons
              </Button>
            </Link>
            <Button onClick={() => refetch()} className="bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">Retry</Button>
          </div>
        </div>
      </div>
    );
  }

  const h = data.hackathon;

  // Authorization Check: Organizer must be the owner of the hackathon (or admin)
  const isOwner =
    extractId(h.organizer as never) === user?.id ||
    extractId(h.organizer as never) === user?._id ||
    user?.role === "admin";

  if (!isOwner) {
    return (
      <div className="organizer-theme min-h-screen bg-[#F0F9FF] flex items-center justify-center p-6">
        <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[0_6px_0_var(--hackhub-ink)] space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-amber-300 bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
            Unauthorized Access
          </h2>
          <p className="text-sm text-[#64748B]">
            You are not authorized to manage <strong>{h.title}</strong>. You can only access and manage hackathons created by your organizer account.
          </p>
          <div className="flex justify-center pt-2">
            <Link to="/organizer/hackathons">
              <Button className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
                <ArrowLeft className="h-4 w-4 mr-1.5" /> Return to My Hackathons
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

  const counts = {
    totalRegistrations: h.registrationCount || registrationsData?.registrations?.length || 0,
    pendingPayments: pendingPaymentsData?.payments?.length || 0,
    totalTeams: teamsData?.teams?.length || 0,
    totalProblems: problemsData?.problems?.length || 0,
    assignedJudges: judgeAccountsData?.judges?.length || (h.assignedJudges || []).length || 0,
    aiReportsCount: leaderboardData?.rankings?.length || 0,
  };

  return (
    <div className="organizer-theme min-h-screen flex flex-col bg-[#F0F9FF] text-[#1F2937]">
      {/* 1. Persistent Top Navbar */}
      <OrganizerWorkspaceNavbar
        hackathon={h}
        activeRound={activeRound}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
      />

      {/* 2. Main Workspace Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Persistent Left Sidebar */}
        <OrganizerWorkspaceSidebar
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          hackathon={h}
          counts={counts}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#F0F9FF]">
          <div className="mx-auto max-w-6xl xl:max-w-7xl">
            {activeSection === "overview" && (
              <OverviewTab hackathon={h} toast={toast} onNavigateSection={handleSelectSection} />
            )}

            {activeSection === "management" && (
              <div className="space-y-6">
                <SubmissionPortalCard hackathonId={h._id} toast={toast} />
                <OverviewTab hackathon={h} toast={toast} onNavigateSection={handleSelectSection} />
              </div>
            )}

            {activeSection === "registrations" && (
              <RegistrationsTab hackathonId={h._id} toast={toast} />
            )}

            {activeSection === "teams" && (
              <TeamsTab
                hackathonId={h._id}
                hackathon={h}
                registrationStatus={h.registrationStatus}
                teamsFormed={h.teamsFormed}
                toast={toast}
                onNavigateSection={handleSelectSection}
              />
            )}

            {activeSection === "problems" && (
              <ProblemsTab hackathonId={h._id} hackathon={h} toast={toast} />
            )}

            {activeSection === "submissions" && (
              <OrganizerSubmissionsSection
                hackathon={h}
                onNavigateToAI={(teamId) => handleSelectSection("ai-reports")}
              />
            )}

            {(activeSection === "judges" || activeSection === "evaluation-config") && (
              <OrganizerJudgesEvaluationSection hackathon={h} toast={toast} />
            )}

            {activeSection === "ai-reports" && (
              <OrganizerAIReportsSection
                hackathon={h}
                onNavigateToResults={() => handleSelectSection("results")}
              />
            )}

            {activeSection === "results" && (
              <ResultsTab hackathonId={h._id} toast={toast} />
            )}

            {activeSection === "github-requests" && (
              <OrganizerGithubRequestsSection />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export const OrganizerHackathonWorkspace = OrganizerHackathonManagePage;

// =============================================
// PER-ROUND SUBMISSION PORTAL (REQ 2+7)
// =============================================
function SubmissionPortalCard({
  hackathonId, toast,
}: { hackathonId: string; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  const { data: roundsData, isLoading } = useReviewRounds(hackathonId);
  const subMut = useUpdateRoundSubmissionStatus(hackathonId);
  const rounds = roundsData?.reviewRounds ?? [];

  const handleToggle = async (roundId: string, currentStatus: "open" | "closed", title: string) => {
    const newStatus = currentStatus === "open" ? "closed" : "open";
    try {
      await subMut.mutateAsync({ roundId, status: newStatus });
      toast(`Submissions for "${title}" are now ${newStatus}`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update submission status", "error");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Submission portal (per round)</CardTitle>
        <CardDescription>
          Open or close submissions for each review round independently.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {isLoading && <Spinner label="Loading rounds..." />}
        {!isLoading && rounds.length === 0 && (
          <p className="text-sm text-[--color-muted]">
            No review rounds created yet. Create rounds from the evaluation workflow, then open submissions here.
          </p>
        )}
        {rounds.map((round) => (
          <div key={round._id} className="flex items-center justify-between rounded-lg border border-[--color-border] p-3">
            <div>
              <p className="text-sm font-medium text-[--color-text]">
                Round {round.roundNumber}: {round.title}
              </p>
              <div className="mt-1 flex items-center gap-2">
                <Badge tone={round.status === "active" ? "primary" : round.status === "completed" ? "success" : "muted"}>
                  {round.status}
                </Badge>
                <Badge tone={round.submissionStatus === "open" ? "success" : "muted"}>
                  Submissions: {round.submissionStatus}
                </Badge>
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              loading={subMut.isPending}
              disabled={round.status !== "active"}
              onClick={() => handleToggle(round._id, round.submissionStatus, round.title)}
            >
              {round.submissionStatus === "open" ? (
                <><Lock className="h-3.5 w-3.5" /> Close</>
              ) : (
                <><Unlock className="h-3.5 w-3.5" /> Open</>
              )}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

// =============================================
// OVERVIEW TAB — Lifecycle Command Center (REQ 2+3)
// =============================================
function OverviewTab({
  hackathon: h,
  toast,
  onNavigateSection,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigateSection?: (section: OrganizerWorkspaceSection) => void;
}) {
  const regMut = useUpdateRegistrationStatus(h._id);
  const subMut = useUpdateSubmissionStatus(h._id);
  const transitionMut = useTransitionLifecycle(h._id);
  const updateHackathonMut = useUpdateHackathon(h._id);
  const { data: historyData } = useLifecycleHistory(h._id);
  const { data: roundsData } = useReviewRounds(h._id);
  const { data: teamsData } = useHackathonTeams(h._id);
  const { data: registrationsData } = useHackathonRegistrations(h._id);
  const { data: submissionsData } = useHackathonSubmissions(h._id);

  const [confirmTarget, setConfirmTarget] = useState<LifecycleStage | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [backwardReason, setBackwardReason] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [editDatesOpen, setEditDatesOpen] = useState(false);
  const [regStartInput, setRegStartInput] = useState("");
  const [regEndInput, setRegEndInput] = useState("");
  const [hackStartInput, setHackStartInput] = useState("");
  const [hackEndInput, setHackEndInput] = useState("");

  const allowed = LIFECYCLE_TRANSITIONS[h.lifecycleStage] || [];
  const currentIdx = STAGE_ORDER.indexOf(h.lifecycleStage);
  const forwardTransitions = allowed.filter((s) => STAGE_ORDER.indexOf(s) > currentIdx);
  const backwardTransitions = allowed.filter((s) => STAGE_ORDER.indexOf(s) < currentIdx);

  const handleTransition = async (target: LifecycleStage, reason?: string, allowEarlyStart?: boolean) => {
    try {
      await transitionMut.mutateAsync({
        targetStage: target,
        reason: reason || undefined,
        allowEarlyStart,
      });
      toast(`Lifecycle moved to "${target.replace(/_/g, " ")}"`, "success");
      setConfirmTarget(null);
      setBackwardReason("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Transition failed", "error");
    }
  };

  const openEditDates = () => {
    const tz = (h as any)?.timezone || "UTC";
    setRegStartInput(toLocalDateTimeInput(h.registrationStartAt, tz));
    setRegEndInput(toLocalDateTimeInput(h.registrationDeadline, tz));
    setHackStartInput(toLocalDateTimeInput(h.hackathonStart, tz));
    setHackEndInput(toLocalDateTimeInput(h.hackathonEnd, tz));
    setEditDatesOpen(true);
  };

  const handleSaveDates = async () => {
    if (!regStartInput || !regEndInput || !hackStartInput || !hackEndInput) {
      return toast("All 4 dates are required (Registration Start, Deadline, Hackathon Start, End)", "error");
    }

    const tz = (h as any)?.timezone || "UTC";
    const regStartIso = fromLocalDateTimeInput(regStartInput, tz);
    const regEndIso = fromLocalDateTimeInput(regEndInput, tz);
    const hackStartIso = fromLocalDateTimeInput(hackStartInput, tz);
    const hackEndIso = fromLocalDateTimeInput(hackEndInput, tz);

    if (!regStartIso || !regEndIso || !hackStartIso || !hackEndIso) {
      return toast("Please enter valid dates and times", "error");
    }

    const regStart = new Date(regStartIso);
    const regEnd = new Date(regEndIso);
    const hackStart = new Date(hackStartIso);
    const hackEnd = new Date(hackEndIso);

    if (regStart >= regEnd) {
      return toast("Registration start must precede registration deadline", "error");
    }

    const isRegAlreadyClosed =
      h.registrationStatus === "closed" ||
      h.registrationOverride === "closed_early" ||
      !["draft", "registration_open"].includes(h.lifecycleStage);

    if (!isRegAlreadyClosed && regEnd > hackStart) {
      return toast("Registration deadline cannot exceed hackathon start time", "error");
    }
    if (hackStart >= hackEnd) {
      return toast("Hackathon start must precede hackathon end", "error");
    }

    try {
      const effectiveRegEndIso = isRegAlreadyClosed && regEnd > hackStart ? hackStartIso : regEndIso;
      await updateHackathonMut.mutateAsync({
        registrationStartAt: regStartIso,
        registrationDeadline: effectiveRegEndIso,
        hackathonStart: hackStartIso,
        hackathonEnd: hackEndIso,
        reason: "Registration and hackathon dates updated by organizer",
      });
      toast("Registration and hackathon dates updated successfully", "success");
      setEditDatesOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update dates", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Redesigned Lifecycle Command Center (Approved Reference Design) */}
      <LifecycleCommandCenter
        hackathon={h}
        rounds={roundsData?.reviewRounds || []}
        teams={teamsData?.teams || []}
        registrations={registrationsData?.registrations || []}
        submissions={submissionsData?.submissions || []}
        historyEvents={historyData?.events || []}
        isTransitioning={transitionMut.isPending}
        onTransition={handleTransition}
        onNavigateSection={onNavigateSection}
        onOpenEditDates={openEditDates}
        onUpdateDates={async ({ start, deadline }) => {
          try {
            await updateHackathonMut.mutateAsync({
              registrationStartAt: start,
              registrationDeadline: deadline,
              reason: "Registration dates updated by organizer",
            });
            toast("Registration dates updated", "success");
          } catch (e) {
            toast(e instanceof Error ? e.message : "Failed to update dates", "error");
          }
        }}
        toast={toast}
      />

      {/* 2. Hackathon Schedule & Deadlines (Editable Settings Card) */}
      <HackathonScheduleCard hackathon={h} toast={toast} />

      {/* Quick Action Jump Cards */}
      {onNavigateSection && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onNavigateSection("registrations")}
            className="p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[#F0F9FF] text-left shadow-[2px_2px_0_var(--hackhub-ink)] hover:-translate-y-0.5 transition-all flex items-center justify-between group"
          >
            <div>
              <p className="text-[10px] font-bold text-[#64748B] uppercase font-mono">Participants</p>
              <p className="text-xs font-bold text-[#1F2937] group-hover:text-[#0284C7]">Registrations</p>
            </div>
            <UserPlus2 className="h-5 w-5 text-[#0284C7] group-hover:scale-110 transition-transform" />
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("teams")}
            className="p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[#F0F9FF] text-left shadow-[2px_2px_0_var(--hackhub-ink)] hover:-translate-y-0.5 transition-all flex items-center justify-between group"
          >
            <div>
              <p className="text-[10px] font-bold text-[#64748B] uppercase font-mono">Allocation</p>
              <p className="text-xs font-bold text-[#1F2937] group-hover:text-[#0284C7]">Teams & AI</p>
            </div>
            <Users className="h-5 w-5 text-[#0284C7] group-hover:scale-110 transition-transform" />
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("judges")}
            className="p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[#F0F9FF] text-left shadow-[2px_2px_0_var(--hackhub-ink)] hover:-translate-y-0.5 transition-all flex items-center justify-between group"
          >
            <div>
              <p className="text-[10px] font-bold text-[#64748B] uppercase font-mono">Evaluation</p>
              <p className="text-xs font-bold text-[#1F2937] group-hover:text-[#0284C7]">Judges Roster</p>
            </div>
            <Gavel className="h-5 w-5 text-[#0284C7] group-hover:scale-110 transition-transform" />
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("ai-reports")}
            className="p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[#F0F9FF] text-left shadow-[2px_2px_0_var(--hackhub-ink)] hover:-translate-y-0.5 transition-all flex items-center justify-between group"
          >
            <div>
              <p className="text-[10px] font-bold text-[#64748B] uppercase font-mono">Agentic</p>
              <p className="text-xs font-bold text-[#1F2937] group-hover:text-[#0284C7]">AI Verification</p>
            </div>
            <Sparkles className="h-5 w-5 text-[#0284C7] group-hover:scale-110 transition-transform" />
          </button>
        </div>
      )}

      {/* Registration & Submission portals */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Registration portal</CardTitle>
            <CardDescription>
              {h.registrationStatus === "scheduled"
                ? "Opens automatically at the scheduled time — no action needed."
                : h.registrationStatus === "open"
                ? "Open — closes automatically at the deadline, or close it early below."
                : "Registration window has ended."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <StatusBadge status={h.registrationStatus} />
            <HackathonTimer hackathonId={h._id} variant="registration" />
            <div className="text-xs text-[--color-muted] space-y-1">
              <p>Start: {h.registrationStartAt ? formatDate(h.registrationStartAt, false) : "—"}</p>
              <p>Deadline: {formatDate(h.registrationDeadline, false)}</p>
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                size="sm" variant="outline" className="flex-1"
                loading={regMut.isPending}
                disabled={h.registrationStatus !== "closed" || h.registrationOverride !== "closed_early"}
                onClick={async () => { try { await regMut.mutateAsync("open"); toast("Early-close override cleared", "success"); } catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); } }}
              >
                <Unlock className="h-4 w-4" /> Reopen
              </Button>
              <Button
                size="sm" variant="outline" className="flex-1"
                loading={regMut.isPending}
                disabled={h.registrationStatus !== "open"}
                onClick={async () => { try { await regMut.mutateAsync("closed"); toast("Registration closed early", "success"); } catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); } }}
              >
                <Lock className="h-4 w-4" /> Close early
              </Button>
            </div>
            <Button size="sm" variant="ghost" className="w-full" onClick={openEditDates}>
              <Calendar className="h-3.5 w-3.5" /> Edit dates
            </Button>
          </CardContent>
        </Card>

        <SubmissionPortalCard hackathonId={h._id} toast={toast} />
      </div>

      {/* Confirm forward transition dialog */}
      <Dialog
        open={!!confirmTarget}
        onClose={() => setConfirmTarget(null)}
        title="Confirm lifecycle transition"
        description={`Move from "${h.lifecycleStage.replace(/_/g, " ")}" to "${confirmTarget?.replace(/_/g, " ") ?? ""}"? This will update the hackathon stage for all participants.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmTarget(null)}>Cancel</Button>
          <Button loading={transitionMut.isPending} onClick={() => confirmTarget && handleTransition(confirmTarget)}>
            Confirm transition
          </Button>
        </div>
      </Dialog>

      {/* Edit registration dates dialog */}
      <Dialog
        open={editDatesOpen}
        onClose={() => setEditDatesOpen(false)}
        title="Edit Registration & Hackathon Dates"
        description="Update official registration window and hackathon start/end times. All timestamps persist in local time."
      >
        <div className="space-y-4 text-xs">
          {h.registrationStatus === "open" && (
            <div className="flex items-start gap-2 rounded-lg bg-orange-50 p-3 text-xs text-orange-800 border border-orange-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>Registration is currently active. Adjusting deadlines will immediately affect student registration portal availability.</p>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <Label className="text-[11px] font-bold text-gray-700">Registration Start</Label>
              <Input type="datetime-local" value={regStartInput} onChange={(e) => setRegStartInput(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold text-gray-700">Registration Deadline</Label>
              <Input type="datetime-local" value={regEndInput} onChange={(e) => setRegEndInput(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold text-gray-700">Hackathon Start</Label>
              <Input type="datetime-local" value={hackStartInput} onChange={(e) => setHackStartInput(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold text-gray-700">Hackathon End</Label>
              <Input type="datetime-local" value={hackEndInput} onChange={(e) => setHackEndInput(e.target.value)} />
            </div>
          </div>
          <p className="text-[11px] text-gray-400">
            Enforced order: Registration Start &lt; Registration Deadline &le; Hackathon Start &lt; Hackathon End.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setEditDatesOpen(false)}>Cancel</Button>
            <Button size="sm" loading={updateHackathonMut.isPending} onClick={handleSaveDates}>Save dates</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// JUDGES & EVALUATION TAB (Consolidated Wrapper)
// =============================================
function JudgesTab({
  hackathonId, assignedJudges, toast,
}: { hackathonId: string; assignedJudges: unknown[]; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  return (
    <OrganizerJudgesEvaluationSection
      hackathon={{ _id: hackathonId, assignedJudges } as Hackathon}
      toast={toast}
    />
  );
}

// =============================================
// REGISTRATIONS TAB — unchanged
// =============================================
function RegistrationsTab({
  hackathonId,
  toast,
}: {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data, isLoading } = useHackathonRegistrations(hackathonId);
  if (isLoading) return <Spinner label="Loading registrations..." />;
  const regs = data?.registrations ?? [];

  return (
    <div className="space-y-6">
      <PendingPaymentsPanel hackathonId={hackathonId} toast={toast} />

      {regs.length === 0 ? (
        <EmptyState icon={<Users className="h-5 w-5" />} title="No registrations yet" description="Once students register, they'll show up here." />
      ) : (
        <Card>
          <CardContent className="divide-y divide-[--color-border] p-0">
            {regs.map((r) => {
              const s = typeof r.student === "string" ? null : r.student;
              return (
                <div key={r._id} className="flex items-center justify-between p-4">
                  <div>
                    <p className="text-sm font-medium text-[--color-text]">{s?.name ?? "Student"}</p>
                    <p className="text-xs text-[--color-muted]">{s?.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={r.status} />
                    <span className="text-xs text-[--color-muted]">{formatDate(r.registeredAt, false)}</span>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PendingPaymentsPanel({
  hackathonId,
  toast,
}: {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data, isLoading } = usePendingPayments(hackathonId);
  const verifyMut = useVerifyPayment(hackathonId);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  if (isLoading) return null;
  const payments = data?.payments ?? [];
  if (payments.length === 0) return null;

  const handleApprove = async (paymentId: string) => {
    try {
      await verifyMut.mutateAsync({ paymentId, approve: true });
      toast("Payment verified.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to verify payment", "error");
    }
  };

  const handleReject = async (paymentId: string) => {
    try {
      await verifyMut.mutateAsync({ paymentId, approve: false, rejectionReason: rejectReason });
      toast("Payment rejected. Student will be asked to resubmit.", "info");
      setRejectingId(null);
      setRejectReason("");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to reject payment", "error");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IndianRupee className="h-4 w-4" /> Payments awaiting verification ({payments.length})
        </CardTitle>
        <CardDescription>Confirm each transaction reference against your payment records before approving.</CardDescription>
      </CardHeader>
      <CardContent className="divide-y divide-[--color-border] p-0">
        {payments.map((p) => {
          const student = typeof p.submittedBy === "string" ? null : p.submittedBy;
          return (
            <div key={p._id} className="space-y-2 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-[--color-text]">{student?.name ?? "Student"}</p>
                  <p className="text-xs text-[--color-muted]">{student?.email}</p>
                </div>
                <Badge tone="primary">₹{p.amount}</Badge>
              </div>
              <p className="text-sm text-[--color-text]">
                Reference: <code className="rounded bg-slate-100 px-1.5 py-0.5">{p.transactionReference}</code>
              </p>
              {rejectingId === p._id ? (
                <div className="flex items-center gap-2">
                  <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason for rejection" className="flex-1" />
                  <Button size="sm" variant="danger" onClick={() => handleReject(p._id)} loading={verifyMut.isPending}>Confirm reject</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRejectingId(null)}>Cancel</Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="success" onClick={() => handleApprove(p._id)} loading={verifyMut.isPending}>
                    <Check className="h-3.5 w-3.5" /> Verify
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setRejectingId(p._id)}>
                    <X className="h-3.5 w-3.5" /> Reject
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// =============================================
// TEAMS TAB — Teams & Members Diagnostic & Lifecycle Finalization
// =============================================
function TeamsTab({
  hackathonId,
  hackathon: h,
  registrationStatus,
  teamsFormed,
  toast,
  onNavigateSection,
}: {
  hackathonId: string;
  hackathon: Hackathon;
  registrationStatus: string;
  teamsFormed: boolean;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigateSection?: (section: OrganizerWorkspaceSection) => void;
}) {
  const navigate = useNavigate();

  // Active sub-tab: "roster" (diagnostic & admin) vs "lifecycle" (stage-driven AI matching & finalization)
  const [activeTab, setActiveTab] = useState<"roster" | "lifecycle">("roster");

  // Roster Tab search & filters
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "in_team" | "solo" | "finalized" | "pending">("all");
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);

  // Emergency override state (Requirement 4C)
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overrideTeam, setOverrideTeam] = useState<any | null>(null);
  const [overrideOldMemberId, setOverrideOldMemberId] = useState("");
  const [overrideNewEmail, setOverrideNewEmail] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  // AI proposals state (Requirement 4B)
  const [aiProposals, setAiProposals] = useState<any[]>([]);
  const [acceptedProposalIndices, setAcceptedProposalIndices] = useState<Set<number>>(new Set());

  // Finalize All Teams Dialog & Process State
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [finalizeConfirmOpen, setFinalizeConfirmOpen] = useState(false);
  const [finalizeError, setFinalizeError] = useState<{
    message: string;
    invalidTeams?: Array<{ _id: string; teamName: string; teamNumber?: number; memberCount: number; reason: string }>;
    isNetworkError?: boolean;
  } | null>(null);

  // Participant reassignment state
  const [reassignSourceTeam, setReassignSourceTeam] = useState<any | null>(null);
  const [reassignParticipant, setReassignParticipant] = useState<any | null>(null);
  const [reassignDestTeamId, setReassignDestTeamId] = useState<string>("");
  const [reassignStep, setReassignStep] = useState<"select_destination" | "confirm_move" | null>(null);

  // Expanded teams in preview table
  const [expandedPreviewTeamIds, setExpandedPreviewTeamIds] = useState<Set<string>>(new Set());

  // Data queries
  const { data: teamsData, isLoading: teamsLoading, refetch: refetchTeams } = useHackathonTeams(hackathonId);
  const { data: registrationsData, isLoading: regsLoading } = useHackathonRegistrations(hackathonId);
  const { data: finalizationData, refetch: refetchFinalization } = useFinalizationStatus(hackathonId);

  // Mutations
  const finalizeTeamMut = useFinalizeTeam(hackathonId);
  const finalizeTeamsMut = useFinalizeTeams(hackathonId);
  const generateProposalsMut = useGenerateAiProposals(hackathonId);
  const applyProposalsMut = useApplyAiProposals(hackathonId);
  const finalizeRosterMut = useFinalizeRoster(hackathonId);
  const replaceMemberMut = useReplaceTeamMember(hackathonId);
  const reassignMemberMut = useReassignMember(hackathonId);
  const deleteEmptyTeamMut = useDeleteEmptyTeam(hackathonId);
  const { organizerTeam: messageTeamMut } = useOpenThread();

  const teams = teamsData?.teams ?? [];
  const registrations = registrationsData?.registrations ?? [];
  const soloRegistrations = registrations.filter((r) => !r.team);
  const inTeamRegistrations = registrations.filter((r) => !!r.team);
  const finalizedTeams = teams.filter((t) => t.isFinalized === true);
  const formingTeams = teams.filter((t) => !t.isFinalized);

  const isRosterFinalized = Boolean(
    (teams.length > 0 && finalizedTeams.length === teams.length && (h.teamsFormed || finalizationData?.finalizationState === "finalized")) ||
      h.lifecycleStage === "problem_allocation" ||
      h.lifecycleStage === "hackathon_active" ||
      h.lifecycleStage === "evaluation" ||
      h.lifecycleStage === "results" ||
      h.lifecycleStage === "completed"
  );

  // Filtered teams for diagnostic view
  const filteredTeams = teams.filter((t) => {
    if (filterMode === "finalized" && !t.isFinalized) return false;
    if (filterMode === "pending" && t.isFinalized) return false;
    if (filterMode === "solo") return false;

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const nameMatch = t.teamName.toLowerCase().includes(q);
    const codeMatch = (t.inviteCode || t.joinCode || "").toLowerCase().includes(q);
    const memberMatch = (t.members || []).some(
      (m: any) =>
        (m.name || "").toLowerCase().includes(q) || (m.email || "").toLowerCase().includes(q)
    );
    return nameMatch || codeMatch || memberMatch;
  });

  // Filtered solo participants for diagnostic view
  const filteredSolo = soloRegistrations.filter((r) => {
    if (filterMode === "finalized" || filterMode === "pending" || filterMode === "in_team") return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const student = typeof r.student === "object" ? r.student : null;
    const nameMatch = (student?.name || "").toLowerCase().includes(q);
    const emailMatch = (student?.email || "").toLowerCase().includes(q);
    return nameMatch || emailMatch;
  });

  const toggleSelectTeam = (id: string) => {
    setSelectedTeamIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAll = () => {
    if (selectedTeamIds.length === teams.length) {
      setSelectedTeamIds([]);
    } else {
      setSelectedTeamIds(teams.map((t) => t._id));
    }
  };

  const handleFinalizeTeam = async (teamId: string, teamName: string) => {
    try {
      const res = await finalizeTeamMut.mutateAsync(teamId);
      toast(res.message || `Team "${teamName}" finalized!`, "success");
      setSelectedTeamIds((prev) => prev.filter((id) => id !== teamId));
      refetchTeams();
      refetchFinalization();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize team", "error");
    }
  };

  const handleFinalizeSelected = async () => {
    if (selectedTeamIds.length === 0) return;
    try {
      const res = await finalizeTeamsMut.mutateAsync(selectedTeamIds);
      toast(res.message || `Finalized ${selectedTeamIds.length} team(s)!`, "success");
      setSelectedTeamIds([]);
      refetchTeams();
      refetchFinalization();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize teams", "error");
    }
  };

  const handleOpenEmergencyOverride = (t: any) => {
    setOverrideTeam(t);
    const members = t.members || [];
    setOverrideOldMemberId(members[0]?._id || "");
    setOverrideNewEmail("");
    setOverrideReason("");
    setOverrideModalOpen(true);
  };

  const handleConfirmEmergencyOverride = async () => {
    if (!overrideTeam || !overrideOldMemberId || !overrideNewEmail.trim() || !overrideReason.trim()) {
      return toast("Please select a departing member, enter replacement email, and provide an explicit reason.", "error");
    }
    try {
      const res = await replaceMemberMut.mutateAsync({
        teamId: overrideTeam._id,
        oldMemberId: overrideOldMemberId,
        newMemberEmail: overrideNewEmail.trim(),
        reason: overrideReason.trim(),
      });
      toast(res.message || "Member replaced successfully via emergency override.", "success");
      setOverrideModalOpen(false);
      setOverrideTeam(null);
      setOverrideOldMemberId("");
      setOverrideNewEmail("");
      setOverrideReason("");
      refetchTeams();
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to execute emergency override", "error");
    }
  };

  const handleGenerateAiProposals = async () => {
    try {
      const res = await generateProposalsMut.mutateAsync();
      const proposals = res.proposals || [];
      setAiProposals(proposals);
      setAcceptedProposalIndices(new Set(proposals.map((_, i) => i)));
      toast(`AI generated ${proposals.length} complementary team proposal(s)!`, "success");
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to generate AI proposals", "error");
    }
  };

  const handleToggleAcceptProposal = (index: number) => {
    setAcceptedProposalIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleApplyAiProposals = async () => {
    const accepted = aiProposals.filter((_, i) => acceptedProposalIndices.has(i));
    if (accepted.length === 0) {
      return toast("Please select at least one proposal to apply", "error");
    }
    try {
      const res = await applyProposalsMut.mutateAsync(accepted);
      toast(res.message || `Successfully committed ${res.teams?.length || accepted.length} AI team(s)!`, "success");
      setAiProposals([]);
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to apply AI proposals", "error");
    }
  };

  const minTeamSize = h.minTeamSize || 2;
  const maxTeamSize = h.maxTeamSize || 4;

  const validTeams = teams.filter((t) => {
    const count = (t.members || []).length;
    return count >= minTeamSize && count <= maxTeamSize;
  });

  const invalidTeams = teams.filter((t) => {
    const count = (t.members || []).length;
    return count < minTeamSize || count > maxTeamSize;
  });

  const totalAssignedParticipants = teams.reduce((acc, t) => acc + (t.members || []).length, 0);

  const toggleExpandPreviewTeam = (teamId: string) => {
    setExpandedPreviewTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleOpenFinalizeModal = async () => {
    setFinalizeError(null);
    try {
      await Promise.all([refetchTeams(), refetchFinalization()]);
    } catch {
      // safe fallback
    }
    setExpandedPreviewTeamIds(new Set(teams.map((t) => t._id)));
    setFinalizeModalOpen(true);
  };

  const handleStartReassign = (team: any, participant: any) => {
    setReassignSourceTeam(team);
    setReassignParticipant(participant);
    const firstEligible = teams.find(
      (t) => t._id !== team._id && (t.members || []).length < maxTeamSize
    );
    setReassignDestTeamId(firstEligible ? firstEligible._id : "");
    setReassignStep("select_destination");
  };

  const handleConfirmMoveParticipant = async () => {
    if (!reassignSourceTeam || !reassignParticipant || !reassignDestTeamId) return;
    try {
      const destTeam = teams.find((t) => t._id === reassignDestTeamId);
      const res = await reassignMemberMut.mutateAsync({
        sourceTeamId: reassignSourceTeam._id,
        destinationTeamId: reassignDestTeamId,
        participantId: reassignParticipant._id,
        reason: "Organizer reassignment during pre-finalization review",
      });
      toast(res.message || `Participant moved to ${destTeam?.teamName || "destination team"} successfully!`, "success");
      setReassignStep(null);
      setReassignParticipant(null);
      setReassignSourceTeam(null);
      setReassignDestTeamId("");
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.message || "Failed to reassign participant";
      toast(msg, "error");
    }
  };

  const handleConfirmFinalizeAll = async () => {
    setFinalizeError(null);
    try {
      const res = await finalizeRosterMut.mutateAsync();
      toast(res.message || "All teams finalized and membership locked!", "success");
      setFinalizeConfirmOpen(false);
      setFinalizeModalOpen(false);
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      const respData = e?.response?.data;
      const msg = respData?.message || e?.message || "Failed to finalize roster";
      const invalid = respData?.invalidTeams || [];
      const isNet = !respData && Boolean(e?.request || !navigator.onLine);
      setFinalizeError({
        message: msg,
        invalidTeams: invalid,
        isNetworkError: isNet,
      });
      toast(msg, "error");
      setFinalizeConfirmOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Tab Switcher Header (Requirement 4A: Clarify Workspace Sections) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Users className="h-5 w-5 text-[#0284C7]" />
            Team Management & Roster
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Distinct diagnostic roster administration and stage-driven finalization workflows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-1 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <button
              type="button"
              onClick={() => setActiveTab("roster")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-bold transition-all",
                activeTab === "roster"
                  ? "bg-[var(--hackhub-orange)] text-white shadow-sm"
                  : "text-gray-600 hover:text-gray-900"
              )}
            >
              Teams & Members
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("lifecycle")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-bold transition-all flex items-center gap-1.5",
                activeTab === "lifecycle"
                  ? "bg-[var(--hackhub-ink)] text-white shadow-sm"
                  : "text-gray-600 hover:text-gray-900"
              )}
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Team Finalization & AI
            </button>
          </div>

          {isRosterFinalized ? (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border-2 border-emerald-300 px-3.5 py-1.5 text-xs text-emerald-800 font-bold shadow-sm">
              <Lock className="h-4 w-4 text-emerald-600" />
              <span>All Teams Finalized</span>
              <span className="text-[10px] font-mono bg-emerald-200/80 text-emerald-800 px-1.5 py-0.5 rounded font-bold">LOCKED</span>
            </div>
          ) : (
            <Button
              type="button"
              onClick={handleOpenFinalizeModal}
              disabled={finalizeRosterMut.isPending || teams.length === 0}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] px-4 py-2 transition-all hover:-translate-y-0.5 active:translate-y-0"
            >
              <Lock className="h-4 w-4" /> Finalize All Teams
            </Button>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* SUB-TAB 1: TEAMS & MEMBERS (Administrative & Diagnostic)  */}
      {/* ========================================================= */}
      {activeTab === "roster" && (
        <div className="space-y-5">
          {/* CTA Banner directing to Team Finalization Workflow */}
          <div className="rounded-2xl border-2 border-[#0284C7]/30 bg-gradient-to-r from-[#F0F9FF] to-blue-50/60 p-4.5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Badge tone="primary" className="text-[10px] font-bold">
                  Administrative & Diagnostic View
                </Badge>
                {isRosterFinalized && (
                  <Badge tone="success" className="text-[10px] font-bold flex items-center gap-1">
                    <Lock className="h-2.5 w-2.5" /> Rosters Locked
                  </Badge>
                )}
              </div>
              <p className="text-xs text-gray-700 font-medium">
                Review all registered participants, formed teams, and solo unassigned students. Looking to run AI matching or finalize rosters?
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                onClick={() => setActiveTab("lifecycle")}
                variant="outline"
                className="font-bold text-xs gap-1.5 border-gray-300 hover:bg-white"
              >
                <Sparkles className="h-3.5 w-3.5 text-indigo-600" /> Open AI Matching
              </Button>
              {!isRosterFinalized && (
                <Button
                  size="sm"
                  type="button"
                  onClick={handleOpenFinalizeModal}
                  disabled={finalizeRosterMut.isPending || teams.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)]"
                >
                  <Lock className="h-3.5 w-3.5" /> Finalize All Teams
                </Button>
              )}
            </div>
          </div>

          {/* Diagnostic Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Total Teams</p>
              <p className="text-xl font-bold text-gray-900 mt-1">{teams.length}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">{finalizedTeams.length} finalized</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">In a Team</p>
              <p className="text-xl font-bold text-emerald-600 mt-1">{inTeamRegistrations.length}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Participants</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Solo Unassigned</p>
              <p className="text-xl font-bold text-amber-600 mt-1">{soloRegistrations.length}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Awaiting formation</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Team Size Limit</p>
              <p className="text-xl font-bold text-gray-900 mt-1">{h.minTeamSize || 2} – {h.maxTeamSize || 4}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Min / Max members</p>
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by participant name, email, or team name..."
                className="pl-8 text-xs h-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `All Teams (${teams.length})` },
                  { id: "in_team", label: "In Team" },
                  { id: "solo", label: `Solo Unassigned (${soloRegistrations.length})` },
                  { id: "finalized", label: `Finalized (${finalizedTeams.length})` },
                  { id: "pending", label: `Pending (${formingTeams.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                    filterMode === f.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Loading & Empty States */}
          {teamsLoading && <Spinner label="Loading teams and participants..." />}

          {/* Solo Unassigned Participants Section */}
          {(filterMode === "solo" || filterMode === "all") && filteredSolo.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900 font-mono flex items-center gap-1.5">
                  <UserPlus2 className="h-4 w-4 text-amber-600" />
                  Solo Unassigned Participants ({filteredSolo.length})
                </h3>
                <span className="text-[11px] text-gray-500">
                  Ready for AI-assisted team matching
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredSolo.map((reg) => {
                  const student = typeof reg.student === "object" ? reg.student : null;
                  return (
                    <Card key={reg._id} className="p-3.5 border-amber-200 bg-amber-50/40">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-gray-900">{student?.name || "Participant"}</span>
                        <Badge tone="warning" className="text-[10px]">Solo</Badge>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">{student?.email}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px]">
                        {reg.preferredDomain && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-medium border border-amber-200 text-amber-800">
                            {reg.preferredDomain}
                          </span>
                        )}
                        {reg.experienceLevel && (
                          <span className="rounded bg-white px-1.5 py-0.5 capitalize border border-gray-200 text-gray-600">
                            {reg.experienceLevel}
                          </span>
                        )}
                      </div>
                      {(reg.skills || []).length > 0 && (
                        <div className="mt-2 pt-2 border-t border-amber-200/60 flex flex-wrap gap-1">
                          {reg.skills.slice(0, 4).map((s: string, i: number) => (
                            <span key={i} className="rounded bg-white px-1.5 py-0.5 text-[9px] text-slate-700 border border-slate-200">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {/* Formed Teams Cards */}
          {filterMode !== "solo" && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 font-mono">
                  Configured Teams ({filteredTeams.length})
                </h3>
              </div>

              {filteredTeams.length === 0 ? (
                <EmptyState
                  icon={<Users className="h-5 w-5" />}
                  title="No matching teams found"
                  description="Adjust your search filters or check solo unassigned participants."
                />
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {filteredTeams.map((t) => {
                    const isSelected = selectedTeamIds.includes(t._id);
                    const isFinalized = t.isFinalized || t.status === "active";
                    const inviteCode = t.inviteCode || t.joinCode;

                    return (
                      <Card
                        key={t._id}
                        className={cn(
                          "p-4 transition-all flex flex-col justify-between",
                          isSelected && "ring-2 ring-[--color-primary]"
                        )}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectTeam(t._id)}
                                className="h-4 w-4 rounded border-gray-300 text-[--color-primary] focus:ring-[--color-primary] mt-0.5"
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-gray-900 truncate">{t.teamName}</p>
                                <p className="text-[11px] text-gray-400">Team #{t.teamNumber || "—"}</p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge tone={t.formationMode === "ai" ? "primary" : "muted"} className="capitalize text-[10px]">
                                {t.formationMode === "ai" ? "AI-formed" : "Self-formed"}
                              </Badge>
                              <Badge tone={isFinalized ? "success" : "warning"} className="text-[10px]">
                                {isFinalized ? "Finalized" : "Pending"}
                              </Badge>
                            </div>
                          </div>

                          {/* 6-Digit Invite Code Badge */}
                          {inviteCode && (
                            <div className="mt-2.5 flex items-center gap-2 text-xs">
                              <span className="text-[11px] text-gray-400 font-mono">Invite Code:</span>
                              <code className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-800 text-[11px]">
                                {inviteCode}
                              </code>
                              {t.inviteCodeStatus === "revoked" && (
                                <span className="text-[10px] text-red-600 font-bold">(Revoked)</span>
                              )}
                            </div>
                          )}

                          <div className="mt-3">
                            <p className="text-[11px] font-bold text-gray-600 font-mono uppercase tracking-wider mb-1.5">
                              Roster ({t.members.length} / {h.maxTeamSize || 4} members)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {t.members.map((m: any) => {
                                const leaderId =
                                  typeof t.leader === "object" && t.leader && "_id" in t.leader
                                    ? (t.leader as any)._id
                                    : typeof t.leader === "string"
                                    ? t.leader
                                    : null;
                                const isLeader = leaderId && m._id ? m._id.toString() === leaderId.toString() : false;
                                return (
                                  <span
                                    key={m._id}
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] border",
                                      isLeader
                                        ? "bg-amber-50 border-amber-300 text-amber-900 font-bold"
                                        : "bg-slate-50 border-slate-200 text-slate-700"
                                    )}
                                  >
                                    {isLeader && <Crown className="h-3 w-3 text-amber-600 inline shrink-0" />}
                                    <span>{m.name || m.email}</span>
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="mt-4 pt-3 border-t border-gray-100 flex items-center gap-2">
                          {isFinalized ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleOpenEmergencyOverride(t)}
                                className="flex-1 text-[11px] font-semibold border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-amber-900 gap-1 rounded-lg"
                                title="Emergency override to replace teammate with audit log"
                              >
                                <RefreshCw className="h-3 w-3" /> Emergency Replace
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled
                                className="flex-1 text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-emerald-600" /> Locked
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="sm"
                              variant="success"
                              className="flex-1 text-[11px] font-bold"
                              loading={finalizeTeamMut.isPending}
                              onClick={() => handleFinalizeTeam(t._id, t.teamName)}
                            >
                              <Check className="h-3.5 w-3.5 mr-1" /> Finalize team
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            className="text-[11px]"
                            onClick={async () => {
                              try {
                                const result = await messageTeamMut.mutateAsync({ hackathonId, teamId: t._id });
                                navigate("/organizer/messages", { state: { conversationId: result.conversation._id } });
                              } catch (err) {
                                toast(err instanceof Error ? err.message : "Could not open conversation", "error");
                              }
                            }}
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SUB-TAB 2: LIFECYCLE: TEAM FINALIZATION & AI MATCHING      */}
      {/* ========================================================= */}
      {activeTab === "lifecycle" && (
        <div className="space-y-6">
          {/* 1. Stage-driven Lifecycle Banner & Lock State */}
          <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 shadow-[4px_4px_0_var(--hackhub-ink)] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)]">
                    Hackathon Lifecycle Workflow
                  </span>
                  <Badge tone={isRosterFinalized ? "success" : formingTeams.length > 0 ? "warning" : "muted"}>
                    {isRosterFinalized ? "Finalized & Locked" : formingTeams.length > 0 ? "In Progress" : "Not Started"}
                  </Badge>
                </div>
                <h3 className="text-xl font-bold text-gray-900 mt-1">
                  Team Formation & Finalization Center
                </h3>
              </div>

              {isRosterFinalized ? (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border-2 border-emerald-300 px-3.5 py-1.5 text-xs text-emerald-800 font-bold shadow-sm">
                  <Lock className="h-4 w-4 text-emerald-600" />
                  <span>All Teams Finalized</span>
                  <span className="text-[10px] font-mono bg-emerald-200/80 text-emerald-800 px-1.5 py-0.5 rounded font-bold">LOCKED</span>
                </div>
              ) : (
                <Button
                  type="button"
                  onClick={handleOpenFinalizeModal}
                  disabled={finalizeRosterMut.isPending}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] px-4 py-2 transition-all hover:translate-y-[-1px]"
                >
                  <Lock className="h-4 w-4" /> Finalize All Teams
                </Button>
              )}
            </div>

            {isRosterFinalized ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900">
                <p className="font-bold flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-emerald-700" /> Membership Locked Across All Teams
                </p>
                <p className="text-emerald-800 mt-0.5">
                  Student workspaces are locked in read-only mode. Further changes can only occur through authorized organizer emergency override with permanent audit logging.
                </p>
              </div>
            ) : (
              <p className="text-xs text-gray-600">
                Form balanced teams from solo unassigned participants using real profile skills and interests, review complementary candidate proposals, and lock the final rosters before advancing to problem allocation.
              </p>
            )}
          </div>

          {/* 2. Roster Statistics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Total Registrations</p>
              <p className="text-2xl font-bold text-gray-900 mt-1">{registrations.length}</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Formed Teams</p>
              <p className="text-2xl font-bold text-blue-600 mt-1">{teams.length}</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Solo Unassigned</p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{soloRegistrations.length}</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Finalized Teams</p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">{finalizedTeams.length}</p>
            </div>
          </div>

          {/* 3. AI-Assisted Team Formation for Solo Participants (Requirement 4B) */}
          <Card className="p-5 border-2 border-indigo-200 bg-gradient-to-r from-indigo-50/40 to-purple-50/30">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-indigo-600" />
                  <h4 className="text-base font-bold text-gray-900">
                    AI-Assisted Team Formation for Solo Participants
                  </h4>
                </div>
                <p className="text-xs text-gray-600 max-w-2xl leading-relaxed">
                  Analyzes real participant profile data (skills, experience level, preferred domain, tech stack) to assemble complementary teams. Generates candidate proposals with match rationale for review before saving to the database.
                </p>
              </div>

              <Button
                onClick={handleGenerateAiProposals}
                loading={generateProposalsMut.isPending}
                disabled={isRosterFinalized || soloRegistrations.length < (h.minTeamSize || 2)}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-1.5 shrink-0"
              >
                <Sparkles className="h-4 w-4" /> Generate AI Proposals
              </Button>
            </div>

            {soloRegistrations.length < (h.minTeamSize || 2) && !isRosterFinalized && (
              <p className="text-[11px] text-amber-700 mt-2 font-medium">
                Note: At least {h.minTeamSize || 2} solo unassigned participants are required to form an AI team ({soloRegistrations.length} available).
              </p>
            )}
          </Card>

          {/* 4. Candidate AI Proposals Review UI (Requirement 4B) */}
          {aiProposals.length > 0 && (
            <div className="space-y-4 rounded-2xl border-2 border-indigo-300 bg-white p-5 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
                <div>
                  <h4 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-indigo-600" />
                    Review Proposed AI Teams ({aiProposals.length})
                  </h4>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Review complementary skill mix and match rationale. Accept or adjust before committing to the database.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setAiProposals([])}
                    className="text-xs"
                  >
                    Discard Proposals
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleApplyAiProposals}
                    loading={applyProposalsMut.isPending}
                    disabled={acceptedProposalIndices.size === 0}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                  >
                    <Check className="h-3.5 w-3.5" /> Apply Accepted Teams ({acceptedProposalIndices.size})
                  </Button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {aiProposals.map((proposal, idx) => {
                  const isAccepted = acceptedProposalIndices.has(idx);
                  return (
                    <Card
                      key={proposal.tempId || idx}
                      className={cn(
                        "p-4 border-2 transition-all",
                        isAccepted ? "border-emerald-400 bg-emerald-50/20" : "border-gray-200 opacity-60"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-gray-900">{proposal.proposedTeamName}</p>
                          <div className="mt-1 flex items-center gap-2">
                            <Badge tone="primary" className="text-[10px]">
                              Match Score: {proposal.matchScore || 85}%
                            </Badge>
                            <Badge tone="muted" className="text-[10px]">
                              {proposal.members.length} members
                            </Badge>
                          </div>
                        </div>

                        <Button
                          size="sm"
                          variant={isAccepted ? "success" : "outline"}
                          onClick={() => handleToggleAcceptProposal(idx)}
                          className="text-xs font-bold"
                        >
                          {isAccepted ? <><Check className="h-3 w-3 mr-1" /> Accepted</> : "Accept"}
                        </Button>
                      </div>

                      {/* AI Complementary Rationale */}
                      <div className="mt-3 rounded-lg bg-indigo-50/70 border border-indigo-200 p-2 text-xs text-indigo-900 leading-relaxed">
                        <span className="font-bold">AI Rationale: </span>
                        {proposal.matchRationale || "Balanced across complementary core technologies and domains."}
                      </div>

                      {/* Proposed Members Roster */}
                      <div className="mt-3 space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">
                          Proposed Members:
                        </p>
                        {proposal.members.map((m: any) => (
                          <div
                            key={m.studentId || m._id || m.email}
                            className="flex items-center justify-between text-xs rounded bg-white border border-gray-100 p-2"
                          >
                            <div>
                              <p className="font-bold text-gray-800">{m.name}</p>
                              <p className="text-[11px] text-gray-400">{m.email}</p>
                            </div>
                            <div className="text-right">
                              {m.preferredDomain && (
                                <span className="text-[10px] text-gray-500 font-medium block">
                                  {m.preferredDomain}
                                </span>
                              )}
                              {(m.skills || []).length > 0 && (
                                <span className="text-[10px] text-indigo-600 font-semibold">
                                  {m.skills.slice(0, 2).join(", ")}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {/* 5. Warning if Unassigned Solo Participants Remain Before Finalizing */}
          {soloRegistrations.length > 0 && !isRosterFinalized && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Unassigned Solo Participants Detected</p>
                  <p className="mt-0.5 text-amber-800 leading-relaxed">
                    There are currently <strong>{soloRegistrations.length}</strong> solo participant(s) without a team. You can use AI team formation to group them, or finalize all formed teams now.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                type="button"
                onClick={handleOpenFinalizeModal}
                disabled={finalizeRosterMut.isPending || teams.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shrink-0 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)]"
              >
                <Lock className="h-3.5 w-3.5" /> Finalize All Teams
              </Button>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* EMERGENCY OVERRIDE DIALOG (Requirement 4C)                 */}
      {/* ========================================================= */}
      <Dialog
        open={overrideModalOpen}
        onClose={() => !replaceMemberMut.isPending && setOverrideModalOpen(false)}
        title="Emergency Team Replacement (Organizer Override)"
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-1.5">
            <p className="font-bold text-sm flex items-center gap-1.5 text-amber-900">
              <ShieldAlert className="h-4 w-4 text-amber-600" /> Authorized Organizer Override
            </p>
            <p className="text-amber-800 leading-relaxed">
              This hackathon team is finalized. Post-finalization emergency modifications bypass the lock and record an explicit justification in the official <strong>HackHub AuditLog</strong>.
            </p>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Team: {overrideTeam?.teamName}
            </Label>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Select Departing Member <span className="text-red-500">*</span>
            </Label>
            <select
              value={overrideOldMemberId}
              onChange={(e) => setOverrideOldMemberId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-gray-300 p-2 text-xs bg-white font-medium"
            >
              {(overrideTeam?.members || []).map((m: any) => (
                <option key={m._id} value={m._id}>
                  {m.name} ({m.email})
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Replacement Student Email <span className="text-red-500">*</span>
            </Label>
            <Input
              value={overrideNewEmail}
              onChange={(e) => setOverrideNewEmail(e.target.value)}
              placeholder="e.g. replacement@college.edu"
              className="mt-1 text-xs"
            />
            <p className="text-[10px] text-gray-400 mt-1">
              Must be an existing registered HackHub student not registered on another team.
            </p>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Explicit Justification / Reason <span className="text-red-500">*</span>
            </Label>
            <Textarea
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Student medical withdrawal approved by hackathon organizer; replaced with eligible participant."
              className="mt-1 text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={replaceMemberMut.isPending}
              onClick={() => setOverrideModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              loading={replaceMemberMut.isPending}
              onClick={handleConfirmEmergencyOverride}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              Execute Emergency Override
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ========================================================= */}
      {/* PRE-FINALIZATION PREVIEW MODAL (Requirement: Roster Review) */}
      {/* ========================================================= */}
      <Dialog
        open={finalizeModalOpen}
        onClose={() => !finalizeRosterMut.isPending && setFinalizeModalOpen(false)}
        title="Finalize All Teams"
        description="Review your hackathon roster before locking teams. Ensure all teams meet minimum size requirements."
        className="max-w-4xl"
      >
        <div className="space-y-5 p-1 text-xs">
          {/* 4 Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">
                Total Teams
              </p>
              <p className="text-2xl font-bold text-gray-900 mt-1">{teams.length}</p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 font-mono">
                Valid Teams
              </p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">{validTeams.length}</p>
            </div>

            <div className={cn(
              "rounded-xl border p-3.5 shadow-xs",
              invalidTeams.length > 0
                ? "border-amber-300 bg-amber-50/60"
                : "border-gray-200 bg-white"
            )}>
              <p className={cn(
                "text-[10px] font-bold uppercase tracking-wider font-mono",
                invalidTeams.length > 0 ? "text-amber-800" : "text-gray-400"
              )}>
                Invalid Teams
              </p>
              <p className={cn(
                "text-2xl font-bold mt-1",
                invalidTeams.length > 0 ? "text-amber-700" : "text-gray-900"
              )}>
                {invalidTeams.length}
              </p>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 font-mono">
                Total Participants
              </p>
              <p className="text-2xl font-bold text-blue-800 mt-1">{totalAssignedParticipants}</p>
            </div>
          </div>

          {/* Backend Error Banner if Finalization Failed */}
          {finalizeError && (
            <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3.5 text-red-950 space-y-1">
              <p className="font-bold text-sm flex items-center gap-1.5 text-red-900">
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" /> {finalizeError.message}
              </p>
              {finalizeError.invalidTeams && finalizeError.invalidTeams.length > 0 && (
                <ul className="list-disc list-inside text-red-800 space-y-0.5 text-[11px] pl-1">
                  {finalizeError.invalidTeams.map((it) => (
                    <li key={it._id}>
                      <strong>{it.teamName || `Team #${it.teamNumber}`}</strong>: {it.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Team Preview Table */}
          <div className="border border-gray-200 rounded-2xl overflow-hidden bg-white shadow-xs">
            <div className="overflow-x-auto max-h-[360px]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 font-mono border-b border-gray-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Team</th>
                    <th className="py-2.5 px-3">Leader</th>
                    <th className="py-2.5 px-3">Members</th>
                    <th className="py-2.5 px-3">Validation Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {teams.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-gray-500">
                        No teams formed yet for this hackathon.
                      </td>
                    </tr>
                  ) : (
                    teams.map((t, idx) => {
                      const count = (t.members || []).length;
                      const isUnder = count < minTeamSize;
                      const isOver = count > maxTeamSize;
                      const isValid = !isUnder && !isOver;
                      const isExpanded = expandedPreviewTeamIds.has(t._id);

                      const leaderDoc = typeof t.leader === "object" && t.leader ? t.leader : null;
                      const leaderName =
                        leaderDoc?.name ||
                        (t.members?.[0]?.name ? `${t.members[0].name}` : "—");

                      return (
                        <Fragment key={t._id}>
                          <tr
                            className={cn(
                              "hover:bg-slate-50/80 transition-colors",
                              !isValid && "bg-amber-50/30"
                            )}
                          >
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-gray-900">{t.teamName}</div>
                              <div className="text-[10px] text-gray-400 font-mono">
                                Team #{t.teamNumber || idx + 1}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-gray-700">
                              <div className="flex items-center gap-1">
                                <Crown className="h-3 w-3 text-amber-500 shrink-0" />
                                <span>{leaderName}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-medium text-gray-700">
                              {count} / {maxTeamSize} members
                            </td>
                            <td className="py-2.5 px-3">
                              {isValid ? (
                                <Badge tone="success" className="text-[10px] gap-1">
                                  <Check className="h-3 w-3" /> Valid
                                </Badge>
                              ) : isUnder ? (
                                <div className="space-y-0.5">
                                  <Badge tone="warning" className="text-[10px] font-bold">
                                    Under Minimum ({count}/{minTeamSize})
                                  </Badge>
                                  <p className="text-[10px] text-amber-800">
                                    Minimum size: {minTeamSize} members. Current size: {count}.
                                  </p>
                                </div>
                              ) : (
                                <div className="space-y-0.5">
                                  <Badge tone="danger" className="text-[10px] font-bold">
                                    Exceeds Maximum ({count}/{maxTeamSize})
                                  </Badge>
                                  <p className="text-[10px] text-red-700">
                                    Maximum size: {maxTeamSize} members. Current size: {count}.
                                  </p>
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {count === 0 ? (
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    className="text-[10px] h-7 px-2 font-bold gap-1"
                                    loading={deleteEmptyTeamMut.isPending}
                                    onClick={async () => {
                                      try {
                                        await deleteEmptyTeamMut.mutateAsync(t._id);
                                        toast(`Empty team "${t.teamName}" removed.`, "success");
                                        refetchTeams();
                                        refetchFinalization();
                                      } catch (err: any) {
                                        toast(
                                          err?.response?.data?.message ||
                                            err.message ||
                                            "Failed to remove empty team",
                                          "error"
                                        );
                                      }
                                    }}
                                  >
                                    <Trash2 className="h-3 w-3" /> Remove Empty
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-[10px] h-7 px-2 font-medium"
                                    onClick={() => toggleExpandPreviewTeam(t._id)}
                                  >
                                    {isExpanded ? (
                                      <>
                                        <ChevronUp className="h-3 w-3 mr-1" /> Hide Members ({count})
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown className="h-3 w-3 mr-1" /> View Members ({count})
                                      </>
                                    )}
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Expanded participants row */}
                          {isExpanded && count > 0 && (
                            <tr className="bg-slate-50/70 border-y border-slate-200">
                              <td colSpan={5} className="p-3">
                                <div className="space-y-2">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 font-mono">
                                    Participants in {t.teamName}:
                                  </p>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {(t.members || []).map((m: any) => {
                                      const isLeader =
                                        leaderDoc?._id === m._id || t.leader === m._id;
                                      return (
                                        <div
                                          key={m._id}
                                          className="flex items-center justify-between p-2 rounded-lg bg-white border border-gray-200 shadow-xs"
                                        >
                                          <div className="min-w-0 pr-2">
                                            <div className="flex items-center gap-1.5">
                                              {isLeader && (
                                                <Crown className="h-3 w-3 text-amber-500 shrink-0" />
                                              )}
                                              <span className="font-bold text-gray-900 truncate">
                                                {m.name || "Member"}
                                              </span>
                                            </div>
                                            <span className="text-[10px] text-gray-400 block truncate">
                                              {m.email}
                                            </span>
                                          </div>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="text-[10px] h-6 px-2 text-indigo-700 border-indigo-200 hover:bg-indigo-50 font-bold shrink-0"
                                            onClick={() => handleStartReassign(t, m)}
                                          >
                                            <UserPlus2 className="h-3 w-3 mr-1" /> Assign to Team
                                          </Button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Dynamic Invalid-Team Warning Banner below table */}
          {invalidTeams.length > 0 && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {invalidTeams.length} {invalidTeams.length === 1 ? "team currently does" : "teams currently do"} not meet the minimum size requirement of {minTeamSize} members.
                </p>
                <p className="text-amber-800 mt-0.5">
                  Reassign participants or adjust team members before finalization.
                </p>
              </div>
            </div>
          )}

          {/* Footer Controls */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              disabled={finalizeRosterMut.isPending}
              onClick={() => setFinalizeModalOpen(false)}
            >
              Cancel
            </Button>

            <div className="flex items-center gap-2">
              {invalidTeams.length > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-amber-700 font-medium">
                    Resolve invalid teams to finalize
                  </span>
                  <Button
                    disabled
                    size="sm"
                    className="bg-gray-200 text-gray-400 cursor-not-allowed font-bold text-xs gap-1.5"
                    title="All teams must meet the minimum size requirement before finalization"
                  >
                    <Lock className="h-3.5 w-3.5" /> Finalize All Teams
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setFinalizeConfirmOpen(true)}
                  disabled={teams.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)]"
                >
                  <Lock className="h-3.5 w-3.5" /> Finalize All Teams
                </Button>
              )}
            </div>
          </div>
        </div>
      </Dialog>

      {/* ========================================================= */}
      {/* REASSIGNMENT STEP 1: DESTINATION SELECTION DIALOG         */}
      {/* ========================================================= */}
      <Dialog
        open={reassignStep === "select_destination"}
        onClose={() => setReassignStep(null)}
        title="Assign Participant to Team"
        description="Select an eligible destination team for this participant."
        zIndex={100}
      >
        <div className="space-y-4 p-1 text-xs">
          {/* Selected Participant & Source Team Card */}
          <div className="rounded-xl border border-gray-200 bg-gray-50/80 p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase font-mono text-gray-400">
              Selected Participant
            </span>
            <p className="text-sm font-bold text-gray-900">{reassignParticipant?.name}</p>
            <p className="text-[11px] text-gray-500">{reassignParticipant?.email}</p>
            <div className="pt-1.5 text-[11px] text-gray-600">
              Current Team: <strong className="text-gray-900">{reassignSourceTeam?.teamName}</strong>
            </div>
          </div>

          {/* Destination Dropdown */}
          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Select Destination Team <span className="text-red-500">*</span>
            </Label>
            <select
              value={reassignDestTeamId}
              onChange={(e) => setReassignDestTeamId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-gray-300 p-2.5 text-xs bg-white font-medium"
            >
              <option value="" disabled>-- Select destination team --</option>
              {teams
                .filter((t) => t._id !== reassignSourceTeam?._id)
                .map((dest) => {
                  const mCount = (dest.members || []).length;
                  const isFull = mCount >= maxTeamSize;
                  return (
                    <option key={dest._id} value={dest._id} disabled={isFull}>
                      {dest.teamName} — {mCount} / {maxTeamSize} members{isFull ? " (Full)" : ""}
                    </option>
                  );
                })}
            </select>
          </div>

          {/* Destination Preview */}
          {(() => {
            const dest = teams.find((t) => t._id === reassignDestTeamId);
            if (!dest) return null;
            const newCount = (dest.members || []).length + 1;
            return (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 space-y-1">
                <p className="font-semibold">
                  <strong>{dest.teamName}</strong> will have{" "}
                  <span className="font-bold underline text-blue-800">{newCount}</span>{" "}
                  members after this move.
                </p>
                {newCount >= minTeamSize && (
                  <p className="text-[11px] text-emerald-700 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    Meets minimum team size requirement ({minTeamSize} members).
                  </p>
                )}
              </div>
            );
          })()}

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReassignStep(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!reassignDestTeamId}
              onClick={() => setReassignStep("confirm_move")}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Next: Review Move
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ========================================================= */}
      {/* REASSIGNMENT STEP 2: CONFIRMATION DIALOG                 */}
      {/* ========================================================= */}
      <Dialog
        open={reassignStep === "confirm_move"}
        onClose={() => !reassignMemberMut.isPending && setReassignStep(null)}
        title="Confirm Participant Reassignment"
        description="Review and confirm the member reassignment."
        zIndex={100}
      >
        <div className="space-y-4 p-1 text-xs">
          {/* Visual Move Banner */}
          {(() => {
            const dest = teams.find((t) => t._id === reassignDestTeamId);
            const sourceCount = (reassignSourceTeam?.members || []).length;
            const destCount = (dest?.members || []).length;

            return (
              <div className="flex items-center justify-between p-4 rounded-2xl bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 border-2 border-indigo-200">
                <div className="text-center flex-1 min-w-0">
                  <span className="text-[10px] font-bold uppercase font-mono text-gray-400">
                    Source Team
                  </span>
                  <p className="text-sm font-bold text-gray-900 truncate">{reassignSourceTeam?.teamName}</p>
                  <span className="text-[11px] text-gray-500 font-mono">
                    {sourceCount} → {Math.max(0, sourceCount - 1)} members
                  </span>
                </div>

                <div className="px-3 shrink-0">
                  <ArrowRight className="h-5 w-5 text-indigo-600" />
                </div>

                <div className="text-center flex-1 min-w-0">
                  <span className="text-[10px] font-bold uppercase font-mono text-indigo-600">
                    Destination
                  </span>
                  <p className="text-sm font-bold text-indigo-900 truncate">{dest?.teamName}</p>
                  <span className="text-[11px] text-indigo-700 font-mono font-semibold">
                    {destCount} → {destCount + 1} members
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Participant Details */}
          <div className="rounded-xl border border-gray-200 bg-gray-50/80 p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase font-mono text-gray-400">
              Participant Moving
            </span>
            <p className="text-sm font-bold text-gray-900">{reassignParticipant?.name}</p>
            <p className="text-xs text-gray-500">{reassignParticipant?.email}</p>
          </div>

          {/* Action Impact Breakdown */}
          <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
            <p className="font-bold text-gray-800 text-xs">This action will:</p>
            <ul className="space-y-1.5 text-[11px] text-gray-600">
              <li className="flex items-start gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Move <strong>{reassignParticipant?.name}</strong> from{" "}
                  <strong>{reassignSourceTeam?.teamName}</strong> to{" "}
                  <strong>{teams.find((t) => t._id === reassignDestTeamId)?.teamName}</strong>
                </span>
              </li>
              <li className="flex items-start gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Update hackathon registration records immediately</span>
              </li>
              <li className="flex items-start gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Recalculate roster eligibility live in this preview</span>
              </li>
            </ul>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              disabled={reassignMemberMut.isPending}
              onClick={() => setReassignStep("select_destination")}
            >
              Back
            </Button>
            <Button
              size="sm"
              loading={reassignMemberMut.isPending}
              onClick={handleConfirmMoveParticipant}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Move Participant
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ========================================================= */}
      {/* FINALIZE ALL TEAMS CONFIRMATION DIALOG                     */}
      {/* ========================================================= */}
      <Dialog
        open={finalizeConfirmOpen}
        onClose={() => !finalizeRosterMut.isPending && setFinalizeConfirmOpen(false)}
        title="Confirm Finalization"
        description="Lock team membership across the entire hackathon"
        zIndex={100}
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-1.5">
            <p className="font-bold text-sm flex items-center gap-1.5 text-amber-900">
              <Lock className="h-4 w-4 text-amber-700 shrink-0" /> Permanent Membership Lock
            </p>
            <p className="text-amber-800 leading-relaxed text-xs">
              You are about to finalize all <strong>{teams.length} teams</strong> with{" "}
              <strong>{totalAssignedParticipants} participants</strong>. Once finalized:
            </p>
            <ul className="list-disc list-inside text-amber-800 space-y-1 text-[11px] pl-1">
              <li>Student workspaces will switch to read-only mode immediately.</li>
              <li>Adding, removing, or replacing teammates will be blocked server-side.</li>
              <li>6-digit team invite codes will no longer accept new joins.</li>
              <li>Any further changes will require authorized organizer emergency override with permanent audit logging.</li>
            </ul>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900 text-xs flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              All <strong>{teams.length} team(s)</strong> satisfy size requirements ({minTeamSize} – {maxTeamSize} members) and are eligible to be locked.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              disabled={finalizeRosterMut.isPending}
              onClick={() => setFinalizeConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              loading={finalizeRosterMut.isPending}
              disabled={finalizeRosterMut.isPending || teams.length === 0}
              onClick={handleConfirmFinalizeAll}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)]"
            >
              <Lock className="h-3.5 w-3.5" /> Confirm & Finalize All Teams
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// PROBLEMS TAB — Complete Problem Bank & Allocation Lifecycle
// =============================================
function ProblemsTab({
  hackathonId,
  hackathon,
  toast,
}: {
  hackathonId: string;
  hackathon?: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: hackathonData } = useHackathon(hackathonId);
  const currentHackathon = hackathonData?.hackathon || hackathon;
  const lifecycleStage = currentHackathon?.lifecycleStage || "draft";
  const isProblemAllocationActive = lifecycleStage === "problem_allocation";
  const isProblemAllocationUpcoming = [
    "draft",
    "registration_open",
    "registration_closed",
    "team_finalization",
    "hackathon_active",
  ].includes(lifecycleStage);
  const isProblemAllocationCompleted = ["evaluation", "results", "completed"].includes(lifecycleStage);

  const { data: problemsData, isLoading: problemsLoading, refetch: refetchProblems } = useHackathonProblems(hackathonId, true);
  const createMut = useCreateProblem(hackathonId);
  const updateMut = useUpdateProblem(hackathonId);
  const setStatusMut = useSetProblemStatus(hackathonId);

  const { data: allocationData, isLoading: allocLoading, refetch: refetchAlloc } = useActiveAllocation(hackathonId);
  const previewMut = useGenerateAllocationPreview(hackathonId);
  const confirmMut = useConfirmAllocation(hackathonId);
  const reassignMut = useReassignProblemAllocation(hackathonId);
  const { data: teamsData, refetch: refetchTeams } = useHackathonTeams(hackathonId);

  const [showForm, setShowForm] = useState(false);
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [editingProblem, setEditingProblem] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });

  const [strategy, setStrategy] = useState<AllocationStrategy>("ai_powered");
  const [form, setForm] = useState({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });

  // Explicit temporary preview state (STRICTLY NON-PERSISTING)
  const [previewAllocation, setPreviewAllocation] = useState<any | null>(null);
  const [previewStats, setPreviewStats] = useState<any | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [previewInvalidated, setPreviewInvalidated] = useState(false);

  // Dialog states
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [teamToReassign, setTeamToReassign] = useState<any | null>(null);
  const [reassignProblemId, setReassignProblemId] = useState<string>("");
  const [reassignReason, setReassignReason] = useState<string>("");

  const problems = problemsData?.problems ?? [];
  const confirmedAllocation = allocationData?.allocation ?? null;
  const teams = teamsData?.teams ?? [];
  const participatingTeams = teams.filter((t) => t.status !== "eliminated" && (t.status as string) !== "disqualified");
  const assignedTeamsCount = participatingTeams.filter((t) => !!t.assignedProblem).length;
  const unassignedTeamsCount = participatingTeams.length - assignedTeamsCount;
  const activeProblems = problems.filter((p) => p.status === "active");

  const invalidatePreviewIfActive = () => {
    if (previewAllocation) {
      setPreviewInvalidated(true);
    }
  };

  const handleCreate = async () => {
    if (!form.title.trim() || !form.description.trim()) return toast("Title and description are required", "error");
    try {
      await createMut.mutateAsync({
        title: form.title,
        description: form.description,
        domain: form.domain,
        requiredSkills: form.requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
        capacity: form.capacity ? Number(form.capacity) : null,
        hackathonId,
      });
      setForm({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });
      setShowForm(false);
      invalidatePreviewIfActive();
      toast("Problem added to the bank.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create problem", "error");
    }
  };

  const handleToggleStatus = async (id: string, current: "active" | "disabled") => {
    try {
      await setStatusMut.mutateAsync({ id, status: current === "active" ? "disabled" : "active" });
      invalidatePreviewIfActive();
      toast(`Problem statement ${current === "active" ? "disabled" : "enabled"}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem status", "error");
    }
  };

  const handleOpenEdit = (p: any) => {
    setEditingProblem(p);
    setEditForm({
      title: p.title || "",
      description: p.description || "",
      domain: p.domain || "",
      requiredSkills: Array.isArray(p.requiredSkills) ? p.requiredSkills.join(", ") : "",
      capacity: p.capacity !== null && p.capacity !== undefined ? String(p.capacity) : "",
    });
  };

  const handleSaveEdit = async () => {
    if (!editingProblem) return;
    if (!editForm.title.trim() || !editForm.description.trim()) {
      return toast("Title and description are required", "error");
    }
    try {
      await updateMut.mutateAsync({
        id: editingProblem._id,
        updates: {
          title: editForm.title.trim(),
          description: editForm.description.trim(),
          domain: editForm.domain.trim(),
          requiredSkills: editForm.requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
          capacity: editForm.capacity ? Number(editForm.capacity) : null,
        },
      });
      setEditingProblem(null);
      invalidatePreviewIfActive();
      refetchProblems();
      toast("Problem statement updated successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem statement", "error");
    }
  };

  const handlePreview = async () => {
    if (!isProblemAllocationActive) {
      return toast(
        `Problem allocation can only be performed in the 'problem_allocation' lifecycle stage. Current stage: '${lifecycleStage}'.`,
        "error"
      );
    }
    try {
      const result = await previewMut.mutateAsync(strategy);
      if ((result as any).allAssigned) {
        setPreviewAllocation(null);
        setPreviewStats(null);
        setPreviewToken(null);
        setPreviewInvalidated(false);
        toast((result as any).message || "All eligible teams already have problem statements assigned.", "success");
      } else {
        setPreviewAllocation(result.allocation);
        setPreviewStats((result as any).stats || null);
        setPreviewToken((result as any).previewToken || null);
        setPreviewInvalidated(false);
        if (result.unassignedCount > 0) {
          toast(`${result.unassignedCount} team(s) could not be matched — all problems are at capacity.`, "info");
        } else {
          toast("Allocation preview generated. Review proposal below before confirming.", "success");
        }
      }
      refetchTeams();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to generate allocation preview", "error");
    }
  };

  const handleOpenConfirmDialog = () => {
    if (!isProblemAllocationActive) {
      return toast(
        `Cannot confirm allocation: Problem Allocation is not the active lifecycle stage. Current stage: '${lifecycleStage}'.`,
        "error"
      );
    }
    if (!previewAllocation) {
      return toast("No preview proposal to confirm. Please generate a preview first.", "error");
    }
    if (previewInvalidated) {
      return toast("Preview is outdated. Please regenerate preview before confirming.", "error");
    }
    setConfirmModalOpen(true);
  };

  const handleCommitConfirm = async () => {
    if (!previewAllocation) return;
    try {
      await confirmMut.mutateAsync({
        allocationId: previewAllocation._id,
        previewToken: previewToken || undefined,
      });
      setPreviewAllocation(null);
      setPreviewStats(null);
      setPreviewToken(null);
      setPreviewInvalidated(false);
      setConfirmModalOpen(false);
      await Promise.all([refetchTeams(), refetchAlloc()]);
      toast("Allocation confirmed and persisted. Teams have been notified.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to confirm allocation", "error");
    }
  };

  const handleOpenReassign = (team: any) => {
    setTeamToReassign(team);
    const currentPId = typeof team.assignedProblem === "object" ? team.assignedProblem?._id : team.assignedProblem;
    setReassignProblemId(currentPId || (activeProblems[0]?._id ?? ""));
    setReassignReason("");
    setReassignModalOpen(true);
  };

  const handleSaveReassign = async () => {
    if (!teamToReassign || !reassignProblemId) return;
    try {
      await reassignMut.mutateAsync({
        teamId: teamToReassign._id,
        problemId: reassignProblemId,
        reason: reassignReason.trim(),
      });
      setReassignModalOpen(false);
      setTeamToReassign(null);
      setReassignReason("");
      invalidatePreviewIfActive();
      await Promise.all([refetchTeams(), refetchAlloc()]);
      toast("Problem statement reassigned successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to reassign problem statement", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Problem Statement Bank Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2"><Target className="h-4 w-4" /> Problem statement bank</CardTitle>
              <CardDescription>Problems available for this hackathon's allocation.</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                className="bg-[#FF4D26] hover:bg-[#E03D16] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                onClick={() => setShowLibraryModal(true)}
              >
                <BookOpen className="h-3.5 w-3.5 mr-1.5" /> Browse Library (100 Presets)
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] font-bold"
                onClick={() => setShowCustomModal(true)}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Custom Problem
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowForm((v) => !v)}
              >
                {showForm ? "Cancel Quick Add" : "Quick Add"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showForm && (
            <div className="space-y-3 rounded-xl border border-[--color-border] p-4 bg-gray-50/50">
              <div><Label>Title</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. AI-powered triage assistant" /></div>
              <div><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What should teams build?" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label>Domain</Label><Input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="e.g. Healthcare" /></div>
                <div><Label>Team capacity (optional)</Label><Input type="number" min={1} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder="Unlimited" /></div>
              </div>
              <div><Label>Required skills (comma separated)</Label><Input value={form.requiredSkills} onChange={(e) => setForm({ ...form, requiredSkills: e.target.value })} placeholder="e.g. Python, TensorFlow" /></div>
              <Button size="sm" onClick={handleCreate} loading={createMut.isPending}>Save problem</Button>
            </div>
          )}

          {problemsLoading && <Spinner label="Loading problems..." />}
          {!problemsLoading && problems.length === 0 && (
            <EmptyState icon={<Target className="h-5 w-5" />} title="No problems yet" description="Add problem statements before generating an allocation." />
          )}
          {!problemsLoading && problems.length > 0 && (
            <div className="divide-y divide-[--color-border]">
              {problems.map((p) => (
                <div key={p._id} className="flex items-center justify-between py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-[--color-text]">{p.code} · {p.title}</p>
                      {p.isPreset && (
                        <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-bold text-blue-700">Preset</span>
                      )}
                      {p.snapshot?.isSnapshot && (
                        <span className="rounded-full bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-bold text-purple-700">Library Snapshot</span>
                      )}
                    </div>
                    <p className="text-xs text-[--color-muted]">
                      {p.domain || "No domain"} {p.requiredSkills?.length > 0 && `· ${p.requiredSkills.join(", ")}`}
                      {p.capacity ? ` · capacity ${p.capacity}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={p.status === "active" ? "success" : "muted"}>{p.status}</Badge>
                    <Button size="sm" variant="ghost" onClick={() => handleOpenEdit(p)}>
                      <Pencil className="h-3 w-3 mr-1" /> Edit
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleToggleStatus(p._id, p.status)}>
                      {p.status === "active" ? "Disable" : "Enable"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Library Browser Modal */}
      {showLibraryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="relative w-full max-w-6xl max-h-[92vh] bg-white rounded-3xl overflow-hidden shadow-2xl flex flex-col border-3 border-[var(--hackhub-ink)]">
            <ProblemLibraryBrowser
              hackathonId={hackathonId}
              onClose={() => {
                setShowLibraryModal(false);
                invalidatePreviewIfActive();
                refetchProblems();
              }}
              onOpenCustomCreate={() => {
                setShowLibraryModal(false);
                setShowCustomModal(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Create Custom Problem Modal */}
      <CreateCustomProblemModal
        hackathonId={hackathonId}
        isOpen={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        onCreated={() => {
          setShowCustomModal(false);
          invalidatePreviewIfActive();
          refetchProblems();
          toast("Custom problem added successfully!", "success");
        }}
        toast={toast}
      />

      {/* Edit Problem Dialog */}
      <Dialog
        open={Boolean(editingProblem)}
        onClose={() => setEditingProblem(null)}
        title={`Edit Problem: ${editingProblem?.code || ""}`}
        description="Modify problem statement attributes. Any pending unconfirmed previews will be invalidated."
      >
        <div className="space-y-3.5 py-2">
          <div>
            <Label>Title</Label>
            <Input value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
          </div>
          <div>
            <Label>Description</Label>
            <Textarea rows={3} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Domain</Label>
              <Input value={editForm.domain} onChange={(e) => setEditForm({ ...editForm, domain: e.target.value })} />
            </div>
            <div>
              <Label>Team Capacity (optional)</Label>
              <Input
                type="number"
                min={1}
                value={editForm.capacity}
                onChange={(e) => setEditForm({ ...editForm, capacity: e.target.value })}
                placeholder="Unlimited"
              />
            </div>
          </div>
          <div>
            <Label>Required Skills (comma separated)</Label>
            <Input
              value={editForm.requiredSkills}
              onChange={(e) => setEditForm({ ...editForm, requiredSkills: e.target.value })}
              placeholder="e.g. Python, AI, React"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEditingProblem(null)}>Cancel</Button>
            <Button onClick={handleSaveEdit} loading={updateMut.isPending}>Save Changes</Button>
          </div>
        </div>
      </Dialog>

      {/* 2. Problem Allocation Section Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2"><Wand2 className="h-4 w-4" /> Problem allocation</CardTitle>
              <CardDescription>Match finalized teams to problems. Nothing is applied until you confirm.</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg bg-gray-100 border border-gray-200 px-2.5 py-1 font-medium text-gray-700">
                Teams: <strong className="text-gray-900">{participatingTeams.length}</strong> ({assignedTeamsCount} assigned, {unassignedTeamsCount} unassigned)
              </span>
              <span className="rounded-lg bg-gray-100 border border-gray-200 px-2.5 py-1 font-medium text-gray-700">
                Active Problems: <strong className="text-gray-900">{activeProblems.length}</strong>
              </span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Lifecycle State Banners */}
          {isProblemAllocationUpcoming && (
            <div className="flex items-center gap-2.5 rounded-xl bg-blue-50 border border-blue-200 p-3.5 text-xs sm:text-sm text-blue-900">
              <Clock className="h-4 w-4 text-blue-600 shrink-0" />
              <span>
                <strong>Problem Allocation stage is upcoming.</strong> You can curate problem statements in the bank above now.
                Allocation preview generation and confirmation will become available when advancing to the Problem Allocation stage in the Lifecycle Command Center.
              </span>
            </div>
          )}

          {isProblemAllocationCompleted && (
            <div className="flex items-center gap-2.5 rounded-xl bg-gray-100 border border-gray-200 p-3.5 text-xs sm:text-sm text-gray-800">
              <Lock className="h-4 w-4 text-gray-600 shrink-0" />
              <span>
                <strong>Problem Allocation stage is completed.</strong> Confirmed problem assignments are active and displayed below in read-only mode.
              </span>
            </div>
          )}

          {participatingTeams.length > 0 && unassignedTeamsCount === 0 && !previewAllocation && (
            <div className="flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs sm:text-sm text-emerald-800">
              <Check className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>All {participatingTeams.length} participating team(s) have problem statements assigned. No additional allocations needed.</span>
            </div>
          )}

          {activeProblems.length === 0 && (
            <div className="flex items-center gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs sm:text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>No active problem statements in the bank. Please activate or add problem statements above before allocating.</span>
            </div>
          )}

          {/* Allocation Strategy & Actions */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <Label>Strategy</Label>
              <Select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as AllocationStrategy)}
                disabled={!isProblemAllocationActive || previewMut.isPending}
              >
                <option value="ai_powered">AI-powered (skills + domain)</option>
                <option value="skill_based">Skill-based</option>
                <option value="preference_based">Preference-based (domain)</option>
                <option value="random">Random</option>
              </Select>
            </div>
            <Button
              onClick={handlePreview}
              loading={previewMut.isPending}
              disabled={!isProblemAllocationActive || activeProblems.length === 0 || participatingTeams.length === 0}
            >
              <Sparkles className="h-4 w-4" /> Generate preview
            </Button>
          </div>

          {allocLoading && <Spinner label="Loading allocation data..." />}

          {/* A. Temporary Preview Proposal (Strictly Non-Persisted State) */}
          {previewAllocation && (
            <div className="space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50/30 p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Badge tone="warning">Preview Proposal — Not Yet Applied</Badge>
                  {previewInvalidated && (
                    <Badge tone="danger">Outdated — Data Changed</Badge>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPreviewAllocation(null)}>
                    Discard preview
                  </Button>
                  <Button size="sm" variant="outline" onClick={handlePreview} loading={previewMut.isPending}>
                    <RefreshCw className="h-3 w-3 mr-1" /> Regenerate
                  </Button>
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    onClick={handleOpenConfirmDialog}
                    disabled={previewInvalidated || !isProblemAllocationActive}
                  >
                    <Check className="h-3.5 w-3.5 mr-1" /> Confirm allocation
                  </Button>
                </div>
              </div>

              {previewInvalidated && (
                <div className="flex items-center gap-2 rounded-lg bg-amber-100 border border-amber-300 p-2.5 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>
                    Problem bank items or participating team rosters have changed since this preview was generated.
                    Please click <strong>Regenerate</strong> to update the proposal before confirming.
                  </span>
                </div>
              )}

              {previewStats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Proposed Matches</span>
                    <strong className="text-gray-900 text-sm">{previewStats.proposedAssignmentsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Preserved Matches</span>
                    <strong className="text-gray-900 text-sm">{previewStats.assignedTeamsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Unassigned Teams</span>
                    <strong className="text-gray-900 text-sm">{previewStats.unassignedTeamsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Active Problems</span>
                    <strong className="text-gray-900 text-sm">{previewStats.activeProblemsCount}</strong>
                  </div>
                </div>
              )}

              <div className="divide-y divide-amber-200 rounded-xl border border-amber-200 bg-white">
                {previewAllocation.entries.map((e: any, idx: number) => {
                  const team = typeof e.team === "string" ? null : e.team;
                  const problem = typeof e.problem === "string" ? null : e.problem;
                  return (
                    <div key={e._id || `entry-${idx}`} className="p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-gray-900">{team?.teamName ?? "Team"}</p>
                        <div className="flex items-center gap-1.5">
                          {e.conflict && <Badge tone="warning">Capacity / Match Advisory</Badge>}
                          <Badge tone="primary">{problem?.title ?? "Problem"}</Badge>
                        </div>
                      </div>
                      {e.matchReasons?.length > 0 && (
                        <p className="mt-1 text-xs text-gray-600">{e.matchReasons.join(" · ")}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* B. Confirmed Persisted Allocation Display */}
          {confirmedAllocation && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge tone="success">
                    {isProblemAllocationActive ? "Confirmed Allocation" : "Confirmed (Read-only)"}
                  </Badge>
                  {confirmedAllocation.confirmedAt && (
                    <span className="text-xs text-gray-500">
                      Confirmed on {new Date(confirmedAllocation.confirmedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
              </div>
              <div className="divide-y divide-[--color-border] rounded-xl border border-[--color-border] bg-white">
                {confirmedAllocation.entries.map((e: any) => {
                  const team = typeof e.team === "string" ? null : e.team;
                  const problem = typeof e.problem === "string" ? null : e.problem;
                  return (
                    <div key={e._id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-[--color-text]">{team?.teamName ?? "Team"}</p>
                          {problem?.code && (
                            <span className="font-mono text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                              {problem.code}
                            </span>
                          )}
                        </div>
                        {e.matchReasons?.length > 0 && (
                          <p className="mt-0.5 text-xs text-[--color-muted]">{e.matchReasons.join(" · ")}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 self-start sm:self-auto">
                        <Badge tone="primary">{problem?.title ?? "Problem"}</Badge>
                        {isProblemAllocationActive && team && (
                          <Button size="sm" variant="ghost" onClick={() => handleOpenReassign(team)}>
                            Reassign
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirmation Dialog (Part 7.2) */}
      <Dialog
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="Confirm Problem Statement Allocation?"
        description="Persist proposed problem assignments to all eligible teams. Review the impact summary before confirming."
      >
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center">
              <span className="text-gray-500 block">Proposed Assignments</span>
              <strong className="text-gray-900 text-lg">
                {previewStats?.proposedAssignmentsCount ?? previewAllocation?.entries?.length ?? 0}
              </strong>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center">
              <span className="text-gray-500 block">Preserved Matches</span>
              <strong className="text-gray-900 text-lg">
                {previewStats?.assignedTeamsCount ?? assignedTeamsCount}
              </strong>
            </div>
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
            <AlertTriangle className="h-4 w-4 text-amber-600 inline mr-1.5 mb-0.5" />
            <span>
              Confirmation will write problem statements to team records and send notification messages to all team members.
              This operation cannot be silently undone.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              onClick={handleCommitConfirm}
              loading={confirmMut.isPending}
            >
              Confirm & Save Allocation
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Reassign Problem Dialog (Part 8) */}
      <Dialog
        open={reassignModalOpen}
        onClose={() => setReassignModalOpen(false)}
        title={`Reassign Problem: ${teamToReassign?.teamName || "Team"}`}
        description="Select a replacement problem statement from the active problem bank."
      >
        <div className="space-y-3.5 py-2">
          <div>
            <Label>Team</Label>
            <Input value={teamToReassign?.teamName || ""} disabled />
          </div>
          <div>
            <Label>Replacement Problem Statement</Label>
            <Select
              value={reassignProblemId}
              onChange={(e) => setReassignProblemId(e.target.value)}
            >
              {activeProblems.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.code} · {p.title} {p.capacity ? `(Capacity: ${p.capacity})` : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Reassignment Reason (optional)</Label>
            <Input
              value={reassignReason}
              onChange={(e) => setReassignReason(e.target.value)}
              placeholder="e.g. Skill preference adjustment or organizer review"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setReassignModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#FF4D26] hover:bg-[#E03D16] text-white font-bold"
              onClick={handleSaveReassign}
              loading={reassignMut.isPending}
            >
              Confirm Reassignment
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// RESULTS TAB — Comprehensive Round Progression & Qualification Workspace
// =============================================
function ResultsTab({ hackathonId, toast }: { hackathonId: string; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  const { data: roundsData, isLoading: roundsLoading } = useReviewRounds(hackathonId);
  const rounds = roundsData?.reviewRounds || [];

  const [selectedRoundId, setSelectedRoundId] = useState<string>("");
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

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r: any) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const { data: overviewData, isLoading: overviewLoading, refetch } = useRoundResultsOverview(
    hackathonId,
    selectedRoundId || undefined
  );

  const setDecisionMut = useSetTeamDecision(hackathonId, selectedRoundId);
  const publishRoundMut = usePublishRoundResults(hackathonId, selectedRoundId);

  const selectedRound = rounds.find((r: any) => r._id === selectedRoundId);
  const candidates = overviewData?.candidates || [];
  const statistics = overviewData?.statistics;
  const isPublished = overviewData?.isPublished || false;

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
        `Team ${candidate.teamName} marked as ${decision === "advance" ? "Qualified" : decision === "eliminate" ? "Eliminated" : "Pending"}.`,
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
    const concernsText = concerns.length > 0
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

  if (roundsLoading) return <Spinner label="Loading review rounds..." />;

  if (rounds.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-6 w-6" />}
        title="No Review Rounds Configured"
        description="Configure evaluation rounds for this hackathon before managing results."
      />
    );
  }

  const nextVersion = (overviewData?.publishedVersion ?? 0) + 1;

  return (
    <div className="space-y-6">
      {/* 1. Round Navigation Selector */}
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-[var(--hackhub-ink)] pb-3">
        {rounds.map((round: any) => {
          const isSelected = round._id === selectedRoundId;
          return (
            <button
              key={round._id}
              onClick={() => setSelectedRoundId(round._id)}
              className={cn(
                "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all border-2",
                isSelected
                  ? "border-[var(--hackhub-ink)] bg-[var(--hackhub-ink)] text-white shadow-[2px_2px_0_var(--hackhub-ink)]"
                  : "border-slate-300 bg-white text-[var(--hackhub-ink)] hover:border-[var(--hackhub-ink)] hover:bg-slate-50"
              )}
            >
              <span>Round {round.roundNumber}: {round.title}</span>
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
        <Spinner label="Loading round overview and candidates..." />
      ) : (
        <>
          {/* 2. Round Status Banner & Publish Header */}
          <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[4px_4px_0_var(--hackhub-ink)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-xl font-bold font-[var(--font-display)] text-[var(--hackhub-ink)]">
                    Round {selectedRound?.roundNumber}: {selectedRound?.title}
                  </h3>
                  {isPublished ? (
                    <Badge tone="success">✓ Official Results Published (v{overviewData?.publishedVersion || 1})</Badge>
                  ) : (
                    <Badge tone="warning">Deliberation & Review Phase</Badge>
                  )}
                </div>
                <p className="text-xs text-[--color-muted] max-w-2xl">
                  {isPublished
                    ? `Results published on ${overviewData?.publishedAt ? formatDate(overviewData.publishedAt) : "recently"}. Participants can view their official qualification standing.`
                    : "The organizer alone decides who advances or is disqualified. Neither AI nor individual judge submissions advance teams automatically."}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  loading={publishRoundMut.isPending}
                  onClick={() => setConfirmPublishOpen(true)}
                  className="gap-2 shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  <Trophy className="h-4 w-4" />
                  {isPublished ? `Republish Round ${selectedRound?.roundNumber}` : `Publish Round ${selectedRound?.roundNumber} Results`}
                </Button>
              </div>
            </div>

            {/* Live Progress Metrics */}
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

          {/* 3. Filter & Search Toolbar */}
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
              <Select
                value={filterDecision}
                onChange={(e) => setFilterDecision(e.target.value)}
                className="text-xs"
              >
                <option value="all">All Decisions ({candidates.length})</option>
                <option value="advance">Qualified ({candidates.filter((c) => c.organizerDecision === "advance").length})</option>
                <option value="eliminate">Eliminated ({candidates.filter((c) => c.organizerDecision === "eliminate").length})</option>
                <option value="disqualify">Disqualified ({candidates.filter((c) => c.organizerDecision === "disqualify").length})</option>
                <option value="pending">Pending Review ({candidates.filter((c) => c.organizerDecision === "pending" || c.organizerDecision === "hold").length})</option>
              </Select>
            </div>
          </div>

          {/* 4. Candidates Table */}
          <Card className="overflow-hidden border-2 border-[var(--hackhub-ink)] rounded-2xl shadow-[3px_3px_0_var(--hackhub-ink)]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 border-b-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] font-bold">
                  <tr>
                    <th className="p-3 w-14 text-center">Rank</th>
                    <th className="p-3">Team & Deliverable</th>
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
                        <tr
                          key={c.teamId}
                          className={cn(
                            "hover:bg-slate-50 transition-colors",
                            isDisq && "bg-rose-50/40"
                          )}
                        >
                          {/* Rank */}
                          <td className="p-3 text-center font-bold">
                            {isDisq ? (
                              <span className="inline-block rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                DQ
                              </span>
                            ) : c.effectiveDisplayRank === "Pending Review" ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-[var(--hackhub-ink)] border border-slate-300">
                                {c.effectiveDisplayRank || "—"}
                              </span>
                            )}
                          </td>

                          {/* Team & Submission */}
                          <td className="p-3">
                            <div className="font-bold text-sm text-[var(--hackhub-ink)]">
                              {c.teamName}
                              <span className="ml-1.5 text-xs font-normal text-[--color-muted]">
                                #{c.teamNumber}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-[--color-muted]">
                              {c.submission?.title ? (
                                <span className="font-medium text-slate-700 truncate max-w-xs">
                                  {c.submission.title}
                                </span>
                              ) : (
                                <span className="italic text-amber-600">No submission recorded</span>
                              )}
                              {c.submission?.githubLink && (
                                <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] text-slate-600">
                                  GitHub
                                </span>
                              )}
                              {c.submission?.demoLink && (
                                <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] text-slate-600">
                                  Demo
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Human Judge Score */}
                          <td className="p-3 text-center">
                            {c.judgeScore !== null ? (
                              <div>
                                <span className="font-bold font-mono text-sm text-[var(--hackhub-ink)]">
                                  {c.judgeScore}
                                </span>
                                <span className="text-[10px] text-[--color-muted]">/100</span>
                                <div className="text-[10px] text-slate-500">
                                  {c.judgeEvaluations.length > 0 ? `${c.judgeEvaluations.length} judge(s)` : "Single judge"}
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-amber-600 italic">Pending judge</span>
                            )}
                          </td>

                          {/* AI Advisory Score & Recommendation */}
                          <td className="p-3 text-center">
                            {c.aiScore !== null ? (
                              <div>
                                <div className="font-bold font-mono text-xs text-slate-700">
                                  {c.aiScore}/100
                                </div>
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

                          {/* Final Score */}
                          <td className="p-3 text-center">
                            <span className="font-black font-mono text-base text-[var(--hackhub-ink)]">
                              {c.finalScore}
                            </span>
                            <span className="text-[10px] text-[--color-muted]">/100</span>
                          </td>

                          {/* Organizer Decision Status */}
                          <td className="p-3 text-center">
                            {isQual && <Badge tone="success">✓ Qualified</Badge>}
                            {isElim && <Badge tone="danger">✗ Eliminated</Badge>}
                            {isDisq && (
                              <Badge tone="danger" className="gap-1 bg-red-600 text-white">
                                <ShieldAlert className="h-3 w-3" /> Disqualified
                              </Badge>
                            )}
                            {!isQual && !isElim && !isDisq && (
                              <Badge tone="warning">⏳ Pending Decision</Badge>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="p-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setInspectCandidate(c)}
                                className="h-7 px-2 text-xs"
                                title="Inspect candidate evaluation & deliverables"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                variant={isQual ? "primary" : "outline"}
                                onClick={() => handleQuickDecision(c, "advance")}
                                className={cn(
                                  "h-7 px-2 text-xs",
                                  isQual && "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600"
                                )}
                                title="Approve team for next round"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                variant={isElim ? "primary" : "outline"}
                                onClick={() => handleQuickDecision(c, "eliminate")}
                                className={cn(
                                  "h-7 px-2 text-xs",
                                  isElim && "bg-rose-600 hover:bg-rose-700 text-white border-rose-600"
                                )}
                                title="Mark team as eliminated"
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                variant={isDisq ? "primary" : "outline"}
                                onClick={() => openDisqualifyModal(c)}
                                className={cn(
                                  "h-7 px-2 text-xs text-red-700 hover:bg-red-50",
                                  isDisq && "bg-red-700 text-white hover:bg-red-800"
                                )}
                                title="Disqualify team with mandatory evidence explanation"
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
        </>
      )}

      {/* 5. Publish Results Confirmation Dialog */}
      <Dialog
        open={confirmPublishOpen}
        onClose={() => setConfirmPublishOpen(false)}
        title={`Publish Round ${selectedRound?.roundNumber || ""} Results?`}
        description={
          overviewData?.isPublished
            ? `This creates version ${nextVersion} of Round ${selectedRound?.roundNumber} results and archives version ${overviewData.publishedVersion}. Participants will see the updated standing.`
            : `Publishing Round ${selectedRound?.roundNumber} results will officially make outcomes visible to participants. All ${statistics?.qualifiedCount || 0} qualified teams will be promoted to Round ${(selectedRound?.roundNumber || 1) + 1}.`
        }
      >
        <div className="space-y-4 pt-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <p className="font-bold text-[var(--hackhub-ink)]">Summary of Decisions:</p>
            <p className="text-emerald-700 font-semibold">• {statistics?.qualifiedCount || 0} team(s) will advance to Round {(selectedRound?.roundNumber || 1) + 1}</p>
            <p className="text-rose-700 font-semibold">• {statistics?.eliminatedCount || 0} team(s) marked as eliminated</p>
            <p className="text-red-700 font-semibold">• {statistics?.disqualifiedCount || 0} team(s) confirmed disqualified with recorded reasoning</p>
            {(statistics?.pendingDecisions || 0) > 0 && (
              <p className="text-amber-700 font-bold">• ⚠️ {statistics?.pendingDecisions} team(s) still have pending organizer decisions (will be published as Pending Review)</p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmPublishOpen(false)}>
              Cancel
            </Button>
            <Button loading={publishRoundMut.isPending} onClick={handlePublishRound}>
              Confirm & Publish
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 6. Disqualification Modal (Strict Rule 3 Compliance) */}
      <Dialog
        open={!!disqualifyCandidate}
        onClose={() => setDisqualifyCandidate(null)}
        title={`Disqualify Team: ${disqualifyCandidate?.teamName || ""}`}
        description="Every disqualification requires a verified rule reference, evidence description, and detailed rationale. This will be preserved in the official audit log and visible to the affected team."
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
            <Select
              value={dqCategory}
              onChange={(e) => setDqCategory(e.target.value)}
              className="mt-1 text-xs"
            >
              <option value="rubric_failure">Rubric & Deliverable Failure</option>
              <option value="plagiarism">Plagiarism & Authenticity Violation</option>
              <option value="rule_violation">Hackathon Rule & Policy Violation</option>
              <option value="eligibility">Eligibility & Code of Conduct</option>
              <option value="unauthorized_ai">Unauthorized Pre-built AI Solution</option>
              <option value="other">Other Validated Reason</option>
            </Select>
          </div>

          <div>
            <Label className="text-xs font-bold">Violated Rule / Rubric Reference</Label>
            <Input
              value={dqRule}
              onChange={(e) => setDqRule(e.target.value)}
              placeholder="e.g. Rule 3.2: Deliverable Authenticity & Specification"
              className="mt-1 text-xs"
            />
          </div>

          <div>
            <Label className="text-xs font-bold">Supporting Evidence Description</Label>
            <Input
              value={dqEvidence}
              onChange={(e) => setDqEvidence(e.target.value)}
              placeholder="e.g. Deliverable contained placeholder text with zero architectural substance"
              className="mt-1 text-xs"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold">Detailed Explanation (Min 15 chars)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={generateAiDraft}
                  className="h-6 px-2 text-[10px] gap-1 text-indigo-700 border-indigo-300 hover:bg-indigo-50"
                  title="Generate draft explanation from observed submission and evaluation findings"
                >
                  <Sparkles className="h-3 w-3 text-indigo-600" />
                  Suggest AI Draft from Findings
                </Button>
                <span className={cn("text-[10px]", dqReason.trim().length >= 15 ? "text-emerald-600 font-bold" : "text-amber-600")}>
                  {dqReason.trim().length}/15 min chars
                </span>
              </div>
            </div>
            {isAiDraft && (
              <div className="mt-1 flex items-center gap-1.5 text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5 font-medium">
                <Sparkles className="h-3 w-3 shrink-0 text-indigo-600" />
                <span>AI-assisted draft: Review, edit, and verify all claims before confirming.</span>
              </div>
            )}
            <Textarea
              value={dqReason}
              onChange={(e) => {
                setDqReason(e.target.value);
                if (dqError) setDqError("");
              }}
              rows={3}
              placeholder="Provide an explicit, factual reason for the disqualification. Generic phrases such as 'bad submission' or 'ai rejected' will be rejected."
              className="mt-1 text-xs"
            />
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-800 flex items-start gap-2">
            <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>
              <strong>Rule 2 & 3 Compliance:</strong> AI findings are advisory only. Only authorized organizers can confirm disqualifications based on verifiable evidence.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setDisqualifyCandidate(null)}>
              Cancel
            </Button>
            <Button
              loading={setDecisionMut.isPending}
              onClick={handleDisqualifySubmit}
              className="bg-red-700 hover:bg-red-800 text-white"
            >
              Confirm Disqualification
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 7. Candidate Inspection Modal */}
      <Dialog
        open={!!inspectCandidate}
        onClose={() => setInspectCandidate(null)}
        title={`Evaluation Review: ${inspectCandidate?.teamName || ""}`}
        description={`Round ${selectedRound?.roundNumber || 1} • Final Score: ${inspectCandidate?.finalScore || 0}/100`}
      >
        {inspectCandidate && (
          <div className="space-y-4 pt-1 max-h-[75vh] overflow-y-auto pr-1">
            {/* Decision Status Bar */}
            <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50">
              <span className="text-xs font-bold text-[--color-muted]">Current Status:</span>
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

            {/* Submission Deliverables */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                Project Deliverable
              </h4>
              {inspectCandidate.submission ? (
                <div className="text-xs space-y-1.5">
                  <p className="font-bold text-slate-800">{inspectCandidate.submission.title}</p>
                  {inspectCandidate.submission.description && (
                    <p className="text-slate-600 text-[11px]">{inspectCandidate.submission.description}</p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {inspectCandidate.submission.githubLink && (
                      <a
                        href={inspectCandidate.submission.githubLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                      >
                        <ExternalLink className="h-3 w-3" /> GitHub
                      </a>
                    )}
                    {inspectCandidate.submission.demoLink && (
                      <a
                        href={inspectCandidate.submission.demoLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                      >
                        <ExternalLink className="h-3 w-3" /> Live Demo
                      </a>
                    )}
                    {inspectCandidate.submission.presentationLink && (
                      <a
                        href={inspectCandidate.submission.presentationLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                      >
                        <ExternalLink className="h-3 w-3" /> Slides / Deck
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[--color-muted] italic">No submission deliverables recorded for this round.</p>
              )}
            </div>

            {/* Human Judge Breakdown */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Human Judge Evaluations
                </h4>
                <span className="text-xs font-mono font-bold text-slate-700">
                  Avg: {inspectCandidate.judgeScore !== null ? `${inspectCandidate.judgeScore}/100` : "None"}
                </span>
              </div>
              {inspectCandidate.judgeEvaluations.length > 0 ? (
                <div className="space-y-2">
                  {inspectCandidate.judgeEvaluations.map((je, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-50 p-2.5 text-xs border border-slate-200">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{je.judgeName}</span>
                        <span className="font-mono text-emerald-700">{je.totalScore}/100</span>
                      </div>
                      {je.remarks && <p className="mt-1 text-[11px] text-slate-600 italic">"{je.remarks}"</p>}
                    </div>
                  ))}
                </div>
              ) : inspectCandidate.judgment ? (
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs border border-slate-200">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{inspectCandidate.judgment.judgeName}</span>
                    <span className="font-mono text-emerald-700">{inspectCandidate.judgment.totalScore}/100</span>
                  </div>
                  {inspectCandidate.judgment.notes && (
                    <p className="mt-1 text-[11px] text-slate-600 italic">"{inspectCandidate.judgment.notes}"</p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[--color-muted] italic">No human judge evaluations recorded yet.</p>
              )}
            </div>

            {/* AI Advisory Analysis */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  AI Advisory Findings
                </h4>
                {inspectCandidate.aiReport && (
                  <Badge tone={inspectCandidate.aiReport.recommendation === "ADVANCE" ? "success" : "warning"}>
                    {inspectCandidate.aiReport.recommendation} ({Math.round((inspectCandidate.aiReport.confidence || 0.85) * 100)}% conf)
                  </Badge>
                )}
              </div>
              {inspectCandidate.aiReport ? (
                <div className="text-xs space-y-2">
                  <p className="font-mono font-bold text-slate-700">AI Score: {inspectCandidate.aiReport.totalScore}/100</p>
                  {inspectCandidate.aiReport.strengths && inspectCandidate.aiReport.strengths.length > 0 && (
                    <div>
                      <span className="text-[10px] font-bold uppercase text-emerald-700">Observed Strengths:</span>
                      <ul className="list-disc list-inside text-[11px] text-slate-600">
                        {inspectCandidate.aiReport.strengths.map((s, i) => <li key={i}>{s}</li>)}
                      </ul>
                    </div>
                  )}
                  {inspectCandidate.aiReport.concerns && inspectCandidate.aiReport.concerns.length > 0 && (
                    <div>
                      <span className="text-[10px] font-bold uppercase text-rose-700">Concerns / Deficits:</span>
                      <ul className="list-disc list-inside text-[11px] text-slate-600">
                        {inspectCandidate.aiReport.concerns.map((c, i) => <li key={i}>{c}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[--color-muted] italic">No AI report generated for this candidate.</p>
              )}
            </div>

            {/* Disqualification Record */}
            {inspectCandidate.disqualification && (
              <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-red-900">
                  <ShieldAlert className="h-4 w-4 text-red-700" />
                  <span>Official Disqualification Record</span>
                </div>
                <p className="text-[11px] text-red-800">
                  <strong>Rule:</strong> {inspectCandidate.disqualification.violatedRule}
                </p>
                <p className="text-[11px] text-red-800">
                  <strong>Reason:</strong> {inspectCandidate.disqualification.explanation}
                </p>
                {inspectCandidate.disqualification.evidence && (
                  <p className="text-[11px] text-red-800">
                    <strong>Evidence:</strong> {inspectCandidate.disqualification.evidence}
                  </p>
                )}
                <p className="text-[10px] text-red-600 pt-1">
                  Decided by {inspectCandidate.disqualification.decidedBy} on {formatDate(inspectCandidate.disqualification.decidedAt)}
                </p>
              </div>
            )}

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
