import { useState, useEffect } from "react";
import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import {
  ArrowLeft, Calendar, Users, Layers, Sparkles, Gavel, Trophy,
  PlayCircle, CheckCircle2, Lock, Unlock, UserPlus2, IndianRupee, Check, X,
  Plus, Target, Wand2, MessageSquare, ChevronDown, ChevronUp, AlertTriangle,
  Send, Trash2, Clock, ArrowRight, ShieldAlert, Sliders, FileCode,
} from "lucide-react";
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
  useSetProblemStatus,
  useActiveAllocation,
  useGenerateAllocationPreview,
  useConfirmAllocation,
} from "@/hooks/useProblemsAndAllocation";
import { useOpenThread } from "@/hooks/useConversations";
import { conversationsApi } from "@/api/conversations";
import { useReviewRounds, useUpdateRoundSubmissionStatus } from "@/hooks/useReviewRounds";
import type { AllocationStrategy } from "@/types";
import { useFormTeams, useHackathonTeams, useFinalizeTeam, useFinalizeTeams } from "@/hooks/useTeams";
import { usePublishResults, useLatestResults } from "@/hooks/useResults";
import { useLeaderboard } from "@/hooks/useAIReports";
import { formatDate, cn, isValidEmail, normalizeEmail, extractId } from "@/lib/utils";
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
import { OrganizerEvaluationConfigSection } from "@/components/organizer-workspace/OrganizerEvaluationConfigSection";
import { OrganizerAIReportsSection } from "@/components/organizer-workspace/OrganizerAIReportsSection";
import { OrganizerSubmissionsSection } from "@/components/organizer-workspace/OrganizerSubmissionsSection";
import { OrganizerGithubRequestsSection } from "@/components/organizer-workspace/OrganizerGithubRequestsSection";


// Mirrors backend/HackHub-AI/services/lifecycleService.js
const LIFECYCLE_TRANSITIONS: Record<LifecycleStage, LifecycleStage[]> = {
  draft: [],
  registration_open: [],
  registration_closed: ["team_finalization"],
  team_finalization: ["problem_allocation", "registration_closed"],
  problem_allocation: ["hackathon_active", "team_finalization"],
  hackathon_active: ["evaluation"],
  evaluation: ["results", "hackathon_active"],
  results: ["completed", "evaluation"],
  completed: [],
};

const STAGE_ORDER: LifecycleStage[] = [
  "draft", "registration_open", "registration_closed", "team_finalization",
  "problem_allocation", "hackathon_active", "evaluation", "results", "completed",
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
    section && validSections.includes(section as OrganizerWorkspaceSection)
      ? (section as OrganizerWorkspaceSection)
      : "overview";

  const [activeSection, setActiveSection] = useState<OrganizerWorkspaceSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sync state if section in URL changes
  useEffect(() => {
    if (section && validSections.includes(section as OrganizerWorkspaceSection)) {
      setActiveSection(section as OrganizerWorkspaceSection);
    }
  }, [section]);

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
          <div className="mx-auto max-w-6xl">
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
                registrationStatus={h.registrationStatus}
                teamsFormed={h.teamsFormed}
                toast={toast}
              />
            )}

            {activeSection === "problems" && (
              <ProblemsTab hackathonId={h._id} toast={toast} />
            )}

            {activeSection === "submissions" && (
              <OrganizerSubmissionsSection
                hackathon={h}
                onNavigateToAI={(teamId) => handleSelectSection("ai-reports")}
              />
            )}

            {activeSection === "judges" && (
              <JudgesTab hackathonId={h._id} assignedJudges={h.assignedJudges} toast={toast} />
            )}

            {activeSection === "evaluation-config" && (
              <OrganizerEvaluationConfigSection hackathon={h} />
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

  const [confirmTarget, setConfirmTarget] = useState<LifecycleStage | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [backwardReason, setBackwardReason] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [editDatesOpen, setEditDatesOpen] = useState(false);
  const [regStartInput, setRegStartInput] = useState("");
  const [regEndInput, setRegEndInput] = useState("");

  const allowed = LIFECYCLE_TRANSITIONS[h.lifecycleStage] || [];
  const currentIdx = STAGE_ORDER.indexOf(h.lifecycleStage);
  const forwardTransitions = allowed.filter((s) => STAGE_ORDER.indexOf(s) > currentIdx);
  const backwardTransitions = allowed.filter((s) => STAGE_ORDER.indexOf(s) < currentIdx);

  const handleTransition = async (target: LifecycleStage, reason?: string) => {
    try {
      await transitionMut.mutateAsync({ targetStage: target, reason: reason || undefined });
      toast(`Lifecycle moved to "${target.replace(/_/g, " ")}"`, "success");
      setConfirmTarget(null);
      setBackwardReason("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Transition failed", "error");
    }
  };

  const openEditDates = () => {
    const toInputFormat = (dateStr: string | null) => {
      if (!dateStr) return "";
      try { return new Date(dateStr).toISOString().slice(0, 16); } catch { return ""; }
    };
    setRegStartInput(toInputFormat(h.registrationStartAt));
    setRegEndInput(toInputFormat(h.registrationDeadline));
    setEditDatesOpen(true);
  };

  const handleSaveDates = async () => {
    if (!regStartInput || !regEndInput) return toast("Both dates are required", "error");
    if (new Date(regStartInput) >= new Date(regEndInput)) return toast("Start date must be before end date", "error");
    try {
      await updateHackathonMut.mutateAsync({
        registrationStartAt: new Date(regStartInput).toISOString(),
        registrationDeadline: new Date(regEndInput).toISOString(),
        reason: "Registration dates updated by organizer",
      });
      toast("Registration dates updated", "success");
      setEditDatesOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update dates", "error");
    }
  };

  return (
    <div className="space-y-6">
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

      {/* Lifecycle Command Center */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-4 w-4" /> Lifecycle Command Center
              </CardTitle>
              <CardDescription>Single source of truth for hackathon stage progression.</CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setShowHistory((v) => !v)}>
              <Clock className="h-3.5 w-3.5" /> {showHistory ? "Hide" : "View"} audit trail
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Current stage */}
          <div className="rounded-xl border-2 border-[--color-primary] bg-[--color-primary-light] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[--color-primary]">Current Stage</p>
            <p className="mt-1 text-xl font-bold text-[--color-text] capitalize">{h.lifecycleStage.replace(/_/g, " ")}</p>
          </div>

          {/* Visual journey — no onTransition = visual-only */}
          <LifecycleJourney currentStage={h.lifecycleStage} />

          {/* Forward transitions */}
          {forwardTransitions.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-[--color-text]">Next step</p>
              <div className="flex flex-wrap gap-2">
                {forwardTransitions.map((stage) => (
                  <Button key={stage} onClick={() => setConfirmTarget(stage)}>
                    <ArrowRight className="h-4 w-4" /> Move to "{stage.replace(/_/g, " ")}"
                  </Button>
                ))}
              </div>
            </div>
          )}

          {allowed.length === 0 && <p className="text-sm text-[--color-muted]">This hackathon has reached its final lifecycle stage.</p>}

          {/* Advanced actions (backward transitions) */}
          {backwardTransitions.length > 0 && (
            <div>
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex items-center gap-1.5 text-sm font-medium text-[--color-muted] hover:text-[--color-text]"
              >
                {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                Advanced actions
              </button>
              {showAdvanced && (
                <div className="mt-3 space-y-3 rounded-xl border border-orange-200 bg-orange-50 p-4">
                  <div className="flex items-start gap-2 text-sm text-orange-800">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <p>Backward transitions are high-risk operations. A reason is required for the audit trail.</p>
                  </div>
                  <Textarea
                    placeholder="Reason for backward transition (required)"
                    value={backwardReason}
                    onChange={(e) => setBackwardReason(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    {backwardTransitions.map((stage) => (
                      <Button
                        key={stage}
                        variant="outline"
                        size="sm"
                        loading={transitionMut.isPending}
                        disabled={!backwardReason.trim()}
                        onClick={() => handleTransition(stage, backwardReason)}
                      >
                        Revert to "{stage.replace(/_/g, " ")}"
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Audit trail */}
          {showHistory && (
            <div className="divide-y divide-[--color-border] rounded-xl border border-[--color-border]">
              {(historyData?.events.length ?? 0) === 0 && <p className="p-3 text-sm text-[--color-muted]">No lifecycle events yet.</p>}
              {historyData?.events.map((e) => (
                <div key={e._id} className="p-3 text-sm">
                  <p className="font-medium text-[--color-text]">
                    {e.previousStage ? `${e.previousStage.replace(/_/g, " ")} → ${e.newStage?.replace(/_/g, " ")}` : e.eventType}
                  </p>
                  {e.reason && <p className="text-xs text-[--color-muted]">Reason: {e.reason}</p>}
                  <p className="text-xs text-[--color-muted]">{new Date(e.createdAt).toLocaleString()}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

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
        title="Edit registration dates"
        description="Update the registration start and deadline. This does NOT trigger lifecycle transitions."
      >
        <div className="space-y-4">
          {h.registrationStatus === "open" && (
            <div className="flex items-start gap-2 rounded-lg bg-orange-50 p-3 text-sm text-orange-800">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <p>Registration is currently open. Changing dates may affect active registrations.</p>
            </div>
          )}
          <div>
            <Label>Registration start</Label>
            <Input type="datetime-local" value={regStartInput} onChange={(e) => setRegStartInput(e.target.value)} />
          </div>
          <div>
            <Label>Registration deadline</Label>
            <Input type="datetime-local" value={regEndInput} onChange={(e) => setRegEndInput(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditDatesOpen(false)}>Cancel</Button>
            <Button loading={updateHackathonMut.isPending} onClick={handleSaveDates}>Save changes</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// JUDGES TAB — Create, List, Resend, Message, Remove
// =============================================
function JudgesTab({
  hackathonId, assignedJudges, toast,
}: { hackathonId: string; assignedJudges: unknown[]; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  const [judgeName, setJudgeName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");
  const assignMut = useAssignJudges(hackathonId);
  const { organizerJudge: messageJudgeMut } = useOpenThread();
  const navigate = useNavigate();
  const [messageAllOpen, setMessageAllOpen] = useState(false);
  const [messageContent, setMessageContent] = useState("");
  const [sendingAll, setSendingAll] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // Use the new judge accounts API
  const { data: judgeData, isLoading: judgesLoading, refetch: refetchJudges } = useJudgeAccountsHook(hackathonId);
  const createJudgeMut = useCreateJudgeMut(hackathonId);
  const resendMut = useResendJudgeActivationMut(hackathonId);

  const judges = judgeData?.judges ?? [];
  const existingIds = (assignedJudges as { _id: string }[]).map((j) => j._id);

  const handleCreateJudge = async () => {
    const name = judgeName.trim();
    const rawEmail = judgeEmail.trim();
    if (!name) return toast("Judge name is required", "error");
    if (!rawEmail) return toast("Judge email is required", "error");
    if (!isValidEmail(rawEmail)) return toast("Invalid email format.", "error");

    const email = normalizeEmail(rawEmail);
    try {
      const result = await createJudgeMut.mutateAsync({ name, email });
      if (result.emailStatus === "failed") {
        toast(result.message, "info");
      } else {
        toast(result.message, "success");
      }
      if (result.activationUrl) {
        toast(`Activation link: ${result.activationUrl}`, "info");
      }
      setJudgeName("");
      setJudgeEmail("");
      refetchJudges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create judge", "error");
    }
  };

  const handleResend = async (judgeId: string) => {
    try {
      const result = await resendMut.mutateAsync(judgeId);
      if (result.emailStatus === "failed") {
        toast(result.message, "info");
      } else {
        toast(result.message, "success");
      }
      if (result.activationUrl) {
        toast(`Activation link: ${result.activationUrl}`, "info");
      }
      refetchJudges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to resend activation", "error");
    }
  };

  const handleRemove = async (judgeId: string) => {
    try {
      const remaining = existingIds.filter((id) => id !== judgeId);
      await assignMut.mutateAsync(remaining);
      toast("Judge removed", "success");
      setConfirmRemove(null);
      refetchJudges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to remove judge", "error");
    }
  };

  const handleMessageJudge = async (judgeId: string) => {
    try {
      const result = await messageJudgeMut.mutateAsync({ hackathonId, judgeId });
      navigate("/organizer/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  const handleMessageAll = async () => {
    if (!messageContent.trim()) return toast("Enter a message", "error");
    setSendingAll(true);
    let sent = 0;
    const activeJudges = judges.filter((j) => j.accountStatus === "active");
    try {
      for (const judge of activeJudges) {
        const result = await messageJudgeMut.mutateAsync({ hackathonId, judgeId: judge.id });
        await conversationsApi.sendMessage(result.conversation._id, messageContent.trim());
        sent++;
      }
      toast(`Message sent to ${sent} judge(s)`, "success");
      setMessageAllOpen(false);
      setMessageContent("");
    } catch (err) {
      toast(`Sent to ${sent}/${activeJudges.length}. Error: ${err instanceof Error ? err.message : "Unknown"}`, "error");
    } finally {
      setSendingAll(false);
    }
  };

  const statusTone = (s: string) => s === "active" ? "success" as const : s === "pending_activation" ? "warning" as const : "danger" as const;
  const statusLabel = (s: string) => s === "active" ? "Active" : s === "pending_activation" ? "Pending Activation" : "Deactivated";

  return (
    <div className="space-y-4">
      {/* Add new judge */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2"><UserPlus2 className="h-4 w-4" /> Add Judge</CardTitle>
          <CardDescription>Create a judge account and assign them to this hackathon. They will receive an activation email.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><Label>Name</Label><Input placeholder="Judge name" value={judgeName} onChange={(e) => setJudgeName(e.target.value)} /></div>
            <div><Label>Email</Label><Input placeholder="judge@email.com" type="email" value={judgeEmail} onChange={(e) => setJudgeEmail(e.target.value)} /></div>
          </div>
          <Button className="mt-3" loading={createJudgeMut.isPending} onClick={handleCreateJudge}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Create Judge
          </Button>
        </CardContent>
      </Card>

      {/* Judge list */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm flex items-center gap-2"><Gavel className="h-4 w-4" /> Assigned Judges ({judges.length})</CardTitle>
            <Button size="sm" variant="outline" disabled={judges.length === 0} onClick={() => setMessageAllOpen(true)}>
              <Send className="h-3.5 w-3.5" /> Message all judges
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {judgesLoading ? (
            <Spinner label="Loading judges..." />
          ) : judges.length === 0 ? (
            <EmptyState icon={<Gavel className="h-5 w-5" />} title="No judges assigned yet" description="Use the form above to create and assign judges." />
          ) : (
            <div className="divide-y divide-[--color-border]">
              {judges.map((judge) => (
                <div key={judge.id} className="flex items-center justify-between py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-[--color-text]">{judge.name}</p>
                      <Badge tone={statusTone(judge.accountStatus)}>{statusLabel(judge.accountStatus)}</Badge>
                      {judge.accountStatus === "pending_activation" && (
                        judge.invitationEmailStatus === "failed" ? (
                          <Badge tone="danger">Email Failed</Badge>
                        ) : judge.invitationEmailStatus === "sent" ? (
                          <Badge tone="primary">Invite Sent</Badge>
                        ) : (
                          <Badge tone="warning">Invite Pending</Badge>
                        )
                      )}
                    </div>
                    <p className="text-xs text-[--color-muted]">{judge.email}</p>
                    {judge.invitationEmailError && (
                      <p className="text-[11px] text-amber-600 mt-0.5">⚠️ {judge.invitationEmailError}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {judge.accountStatus === "pending_activation" && (
                      <Button size="sm" variant="outline" loading={resendMut.isPending} onClick={() => handleResend(judge.id)}>
                        <Send className="h-3.5 w-3.5" /> Resend
                      </Button>
                    )}
                    {judge.accountStatus === "active" && (
                      <Button size="sm" variant="outline" onClick={() => handleMessageJudge(judge.id)}>
                        <MessageSquare className="h-3.5 w-3.5" /> Message
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setConfirmRemove(judge.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirm remove dialog */}
      <Dialog open={!!confirmRemove} onClose={() => setConfirmRemove(null)} title="Remove judge?" description="This judge will no longer have access to evaluate submissions for this hackathon.">
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmRemove(null)}>Cancel</Button>
          <Button variant="danger" loading={assignMut.isPending} onClick={() => confirmRemove && handleRemove(confirmRemove)}>Remove judge</Button>
        </div>
      </Dialog>

      {/* Message all judges dialog */}
      <Dialog open={messageAllOpen} onClose={() => setMessageAllOpen(false)} title="Message assigned judges" description={`Send a message to all ${judges.filter(j => j.accountStatus === "active").length} active judge(s).`}>
        <div className="space-y-4">
          <Badge tone="primary">{judges.filter(j => j.accountStatus === "active").length} active judge(s) will receive this message</Badge>
          <Textarea placeholder="Type your message..." value={messageContent} onChange={(e) => setMessageContent(e.target.value)} rows={4} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setMessageAllOpen(false)}>Cancel</Button>
            <Button loading={sendingAll} disabled={!messageContent.trim()} onClick={handleMessageAll}><Send className="h-3.5 w-3.5" /> Send message</Button>
          </div>
        </div>
      </Dialog>
    </div>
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
// TEAMS TAB — with Full Team Finalization
// =============================================
function TeamsTab({
  hackathonId, registrationStatus, teamsFormed, toast,
}: { hackathonId: string; registrationStatus: string; teamsFormed: boolean; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  const { data, isLoading } = useHackathonTeams(hackathonId);
  const formMut = useFormTeams(hackathonId);
  const finalizeTeamMut = useFinalizeTeam(hackathonId);
  const finalizeTeamsMut = useFinalizeTeams(hackathonId);
  const { organizerTeam: messageTeamMut } = useOpenThread();
  const navigate = useNavigate();
  const [confirmFormOpen, setConfirmFormOpen] = useState(false);
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);

  const teams = data?.teams ?? [];
  const formingTeams = teams.filter((t) => t.status === "forming");
  const finalizedTeams = teams.filter((t) => t.status === "active");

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
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize teams", "error");
    }
  };

  const handleFinalizeAll = async () => {
    try {
      const res = await finalizeTeamsMut.mutateAsync();
      toast(res.message || "All teams finalized!", "success");
      setSelectedTeamIds([]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize all teams", "error");
    }
  };

  const handleForm = async () => {
    try {
      const res = await formMut.mutateAsync();
      toast(res.message || `Formed ${res.totalTeams} team(s) from ${res.totalStudents} students.`, "success");
      setConfirmFormOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to form teams", "error");
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Banner / AI formation card */}
      {!teamsFormed && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[--color-text]">Trigger AI team formation</p>
              <p className="mt-1 text-xs text-[--color-muted]">
                Groups students who registered solo (without a team) into balanced teams by skills, interests and
                experience. Students who already created or joined their own team keep that team untouched.
              </p>
            </div>
            <Button loading={formMut.isPending} disabled={registrationStatus === "open"} onClick={() => setConfirmFormOpen(true)}>
              <Sparkles className="h-4 w-4" /> Form teams with AI
            </Button>
          </div>
          {registrationStatus === "open" && (
            <p className="mt-2 text-xs text-[--color-warning]">Close registration first — teams can't be formed while registration is still open.</p>
          )}
        </Card>
      )}

      {/* Team Finalization Actions Toolbar */}
      {!isLoading && teams.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[--color-border] bg-white p-4">
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              id="select-all-teams"
              checked={teams.length > 0 && selectedTeamIds.length === teams.length}
              onChange={selectAll}
              className="h-4 w-4 rounded border-gray-300 text-[--color-primary] focus:ring-[--color-primary]"
            />
            <label htmlFor="select-all-teams" className="text-sm font-medium text-[--color-text] cursor-pointer">
              Select all ({teams.length} teams)
            </label>
            <div className="flex items-center gap-1.5 ml-2">
              <Badge tone="success">{finalizedTeams.length} Finalized</Badge>
              {formingTeams.length > 0 && (
                <Badge tone="warning">{formingTeams.length} Pending</Badge>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedTeamIds.length > 0 && (
              <Button
                size="sm"
                variant="success"
                loading={finalizeTeamsMut.isPending}
                onClick={handleFinalizeSelected}
              >
                <Check className="h-3.5 w-3.5 mr-1" /> Finalize selected ({selectedTeamIds.length})
              </Button>
            )}
            {formingTeams.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                loading={finalizeTeamsMut.isPending}
                onClick={handleFinalizeAll}
              >
                <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Finalize all pending ({formingTeams.length})
              </Button>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={confirmFormOpen}
        onClose={() => setConfirmFormOpen(false)}
        title="Form teams with AI?"
        description="AI is creating balanced teams from solo-registered students, based on their experience, skills, and interests. Teams students already formed themselves are left untouched. This runs once per hackathon and cannot be undone."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmFormOpen(false)}>Cancel</Button>
          <Button loading={formMut.isPending} onClick={handleForm}>Yes, form teams</Button>
        </div>
      </Dialog>

      {isLoading && <Spinner label="Loading teams..." />}
      {!isLoading && teams.length === 0 && (
        <EmptyState icon={<Users className="h-5 w-5" />} title="No teams yet" description="Teams appear here as students form them, or once AI team formation runs." />
      )}
      {!isLoading && teams.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {teams.map((t) => {
            const isSelected = selectedTeamIds.includes(t._id);
            const isFinalized = t.status === "active";
            return (
              <Card key={t._id} className={cn("p-4 transition-all", isSelected && "ring-2 ring-[--color-primary]")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectTeam(t._id)}
                      className="h-4 w-4 rounded border-gray-300 text-[--color-primary] focus:ring-[--color-primary] mt-0.5"
                    />
                    <div>
                      <p className="text-sm font-semibold text-[--color-text]">{t.teamName}</p>
                      <p className="text-xs text-[--color-muted]">Team #{t.teamNumber}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={t.formationMode === "ai" ? "primary" : "muted"}>
                      {t.formationMode === "ai" ? "AI-formed" : "Self-formed"}
                    </Badge>
                    <Badge tone={isFinalized ? "success" : "warning"}>
                      {isFinalized ? "Finalized" : "Pending"}
                    </Badge>
                  </div>
                </div>

                <p className="mt-2 text-xs text-[--color-muted] font-medium">{t.members.length} members</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {t.members.map((m) => (
                    <Badge key={m._id} tone="muted">{m.name} ({m.email})</Badge>
                  ))}
                </div>

                <div className="mt-4 flex items-center gap-2">
                  {isFinalized ? (
                    <Button size="sm" variant="outline" disabled className="flex-1 bg-emerald-50 text-emerald-700 border-emerald-200 opacity-90 cursor-default">
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-emerald-600" /> Finalized
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="success"
                      className="flex-1"
                      loading={finalizeTeamMut.isPending}
                      onClick={() => handleFinalizeTeam(t._id, t.teamName)}
                    >
                      <Check className="h-3.5 w-3.5 mr-1" /> Finalize team
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    loading={messageTeamMut.isPending}
                    onClick={async () => {
                      try {
                        const result = await messageTeamMut.mutateAsync({ hackathonId, teamId: t._id });
                        navigate("/organizer/messages", { state: { conversationId: result.conversation._id } });
                      } catch (err) {
                        toast(err instanceof Error ? err.message : "Could not open conversation", "error");
                      }
                    }}
                  >
                    <MessageSquare className="h-3.5 w-3.5 mr-1" /> Message
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// =============================================
// PROBLEMS TAB — unchanged
// =============================================
function ProblemsTab({
  hackathonId,
  toast,
}: {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: problemsData, isLoading: problemsLoading } = useHackathonProblems(hackathonId, true);
  const createMut = useCreateProblem(hackathonId);
  const setStatusMut = useSetProblemStatus(hackathonId);

  const { data: allocationData, isLoading: allocLoading } = useActiveAllocation(hackathonId);
  const previewMut = useGenerateAllocationPreview(hackathonId);
  const confirmMut = useConfirmAllocation(hackathonId);

  const [showForm, setShowForm] = useState(false);
  const [strategy, setStrategy] = useState<AllocationStrategy>("ai_powered");
  const [form, setForm] = useState({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });

  const problems = problemsData?.problems ?? [];
  const allocation = allocationData?.allocation ?? null;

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
      toast("Problem added to the bank.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create problem", "error");
    }
  };

  const handleToggleStatus = async (id: string, current: "active" | "disabled") => {
    try {
      await setStatusMut.mutateAsync({ id, status: current === "active" ? "disabled" : "active" });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem status", "error");
    }
  };

  const handlePreview = async () => {
    try {
      const result = await previewMut.mutateAsync(strategy);
      if (result.unassignedCount > 0) {
        toast(`${result.unassignedCount} team(s) could not be matched — all problems are at capacity.`, "info");
      } else {
        toast("Allocation preview generated. Review it below before confirming.", "success");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to generate allocation preview", "error");
    }
  };

  const handleConfirm = async () => {
    if (!allocation) return;
    try {
      await confirmMut.mutateAsync(allocation._id);
      toast("Allocation confirmed. Teams have been notified.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to confirm allocation", "error");
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2"><Target className="h-4 w-4" /> Problem statement bank</CardTitle>
              <CardDescription>Problems available for this hackathon's allocation.</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" /> Add problem
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showForm && (
            <div className="space-y-3 rounded-xl border border-[--color-border] p-4">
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
                    <p className="text-sm font-medium text-[--color-text]">{p.code} · {p.title}</p>
                    <p className="text-xs text-[--color-muted]">
                      {p.domain || "No domain"} {p.requiredSkills.length > 0 && `· ${p.requiredSkills.join(", ")}`}
                      {p.capacity ? ` · capacity ${p.capacity}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={p.status === "active" ? "success" : "muted"}>{p.status}</Badge>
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

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Wand2 className="h-4 w-4" /> Problem allocation</CardTitle>
          <CardDescription>Match finalized teams to problems. Nothing is applied until you confirm.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <Label>Strategy</Label>
              <Select value={strategy} onChange={(e) => setStrategy(e.target.value as AllocationStrategy)}>
                <option value="ai_powered">AI-powered (skills + domain)</option>
                <option value="skill_based">Skill-based</option>
                <option value="preference_based">Preference-based (domain)</option>
                <option value="random">Random</option>
              </Select>
            </div>
            <Button onClick={handlePreview} loading={previewMut.isPending}>
              <Sparkles className="h-4 w-4" /> Generate preview
            </Button>
          </div>

          {allocLoading && <Spinner label="Loading allocation..." />}

          {allocation && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge tone={allocation.status === "confirmed" ? "success" : "warning"}>
                  {allocation.status === "confirmed" ? "Confirmed" : "Preview — not yet applied"}
                </Badge>
                {allocation.status === "preview" && (
                  <Button size="sm" onClick={handleConfirm} loading={confirmMut.isPending}>
                    <Check className="h-3.5 w-3.5" /> Confirm allocation
                  </Button>
                )}
              </div>
              <div className="divide-y divide-[--color-border] rounded-xl border border-[--color-border]">
                {allocation.entries.map((e) => {
                  const team = typeof e.team === "string" ? null : e.team;
                  const problem = typeof e.problem === "string" ? null : e.problem;
                  return (
                    <div key={e._id} className="p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium text-[--color-text]">{team?.teamName ?? "Team"}</p>
                        <div className="flex items-center gap-1.5">
                          {e.conflict && <Badge tone="warning">No strong match</Badge>}
                          <Badge tone="primary">{problem?.title ?? "Problem"}</Badge>
                        </div>
                      </div>
                      {e.matchReasons.length > 0 && (
                        <p className="mt-1 text-xs text-[--color-muted]">{e.matchReasons.join(" · ")}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// =============================================
// RESULTS TAB — enhanced publish confirmation
// =============================================
function ResultsTab({ hackathonId, toast }: { hackathonId: string; toast: (msg: string, tone?: "success" | "error" | "info") => void }) {
  const { data, isLoading, refetch } = useLatestResults(hackathonId);
  const publishMut = usePublishResults(hackathonId);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);

  const handlePublish = async () => {
    try {
      await publishMut.mutateAsync();
      toast("Results published!", "success");
      refetch();
      setConfirmPublishOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to publish — ensure all judgments are finalized", "error");
    }
  };

  if (isLoading) return <Spinner label="Loading results..." />;

  const nextVersion = (data?.result?.version ?? 0) + 1;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <p className="text-sm font-semibold text-[--color-text] flex items-center gap-2"><Trophy className="h-4 w-4" /> Publish results</p>
          <p className="mt-1 text-xs text-[--color-muted]">Requires every team's judgment for the active round to be finalized.</p>
        </div>
        <Button loading={publishMut.isPending} onClick={() => setConfirmPublishOpen(true)}>Publish results</Button>
      </Card>

      <Dialog
        open={confirmPublishOpen}
        onClose={() => setConfirmPublishOpen(false)}
        title="Publish results?"
        description={
          data?.result
            ? `This creates version ${nextVersion} of the leaderboard and archives version ${data.result.version}. Once published, these results will become visible to all participants.`
            : "This publishes the first version of the leaderboard. Once published, participants will immediately see their rank and decision."
        }
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmPublishOpen(false)}>Cancel</Button>
          <Button loading={publishMut.isPending} onClick={handlePublish}>Yes, publish</Button>
        </div>
      </Dialog>

      {!data?.result && <EmptyState icon={<Trophy className="h-5 w-5" />} title="No results published yet" />}

      {data?.result && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Leaderboard — version {data.result.version}</CardTitle>
              <Badge tone="success">✓ Published — participants can view</Badge>
            </div>
            <CardDescription>
              {data.result.statistics.totalTeams} teams · {data.result.statistics.advanced} advanced · {data.result.statistics.eliminated} eliminated · avg score {data.result.statistics.avgScore}
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-[--color-border] p-0">
            {data.result.leaderboard.map((entry) => {
              const team = typeof entry.team === "string" ? null : entry.team;
              return (
                <div key={entry._id} className="flex items-center justify-between p-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-[--color-text]">
                      {entry.displayRank === "Pending Review" ? "—" : entry.displayRank}
                    </span>
                    <p className="text-sm font-medium text-[--color-text]">{team?.teamName ?? "Team"}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[--color-muted]">Score {entry.totalScore}</span>
                    <StatusBadge status={entry.decision} />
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
