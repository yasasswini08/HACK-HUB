import { useState, useEffect, useCallback, lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import { useParams, Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useAuth } from "@/hooks/useAuth";
import { useHackathon } from "@/hooks/useHackathons";
import { useHackathonRegistrations } from "@/hooks/useRegistrations";
import { usePendingPayments } from "@/hooks/useRegistrationWizard";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useJudgeAccounts } from "@/hooks/useJudgeAccounts";
import { useOrganizerGithubChangeRequests } from "@/hooks/useGithubChangeRequests";
import { useToast } from "@/hooks/useToast";
import { extractId } from "@/lib/utils";
import { OrganizerWorkspaceNavbar } from "@/components/organizer-workspace/OrganizerWorkspaceNavbar";
import {
  OrganizerWorkspaceSidebar,
  type OrganizerWorkspaceSection,
} from "@/components/organizer-workspace/OrganizerWorkspaceSidebar";
import { OverviewSection } from "@/components/organizer-workspace/OverviewSection";

function lazyOrgSection<T extends Record<K, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  exportName: K
): LazyExoticComponent<T[K]> {
  return lazy(() => loader().then((m) => ({ default: m[exportName] })));
}

const HackathonConfigurationSection = lazyOrgSection(
  () => import("@/components/organizer-workspace/HackathonConfigurationSection"),
  "HackathonConfigurationSection"
);
const ParticipantsTeamsSection = lazyOrgSection(
  () => import("@/components/organizer-workspace/ParticipantsTeamsSection"),
  "ParticipantsTeamsSection"
);
const RoundsSubmissionsSection = lazyOrgSection(
  () => import("@/components/organizer-workspace/RoundsSubmissionsSection"),
  "RoundsSubmissionsSection"
);
const EvaluationSection = lazyOrgSection(
  () => import("@/components/organizer-workspace/EvaluationSection"),
  "EvaluationSection"
);
const ResultsFinalistsSection = lazyOrgSection(
  () => import("@/components/organizer-workspace/ResultsFinalistsSection"),
  "ResultsFinalistsSection"
);

const PRIMARY_SECTIONS: OrganizerWorkspaceSection[] = [
  "overview",
  "configuration",
  "participants-teams",
  "rounds-submissions",
  "evaluation",
  "results-finalists",
];

function resolveLegacyRoute(
  rawSection?: string
): { section: OrganizerWorkspaceSection; defaultTab?: string; isLegacy: boolean } {
  if (!rawSection) return { section: "overview", isLegacy: false };
  if (PRIMARY_SECTIONS.includes(rawSection as OrganizerWorkspaceSection)) {
    return { section: rawSection as OrganizerWorkspaceSection, isLegacy: false };
  }

  switch (rawSection) {
    case "management":
      return { section: "configuration", defaultTab: "schedule", isLegacy: true };
    case "registrations":
      return { section: "participants-teams", defaultTab: "registrations", isLegacy: true };
    case "teams":
      return { section: "participants-teams", defaultTab: "formation", isLegacy: true };
    case "problems":
      return { section: "participants-teams", defaultTab: "problems", isLegacy: true };
    case "github-requests":
      return { section: "participants-teams", defaultTab: "github-requests", isLegacy: true };
    case "submissions":
      return { section: "rounds-submissions", defaultTab: "submissions", isLegacy: true };
    case "judges":
      return { section: "evaluation", defaultTab: "judges", isLegacy: true };
    case "evaluation-config":
      return { section: "evaluation", defaultTab: "rubrics", isLegacy: true };
    case "ai-reports":
      return { section: "evaluation", defaultTab: "ai-evaluation", isLegacy: true };
    case "results":
      return { section: "results-finalists", defaultTab: "results", isLegacy: true };
    default:
      return { section: "overview", isLegacy: true };
  }
}

export function OrganizerHackathonManagePage() {
  const { id, section } = useParams<{ id: string; section?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const resolved = resolveLegacyRoute(section);
  const urlTab = searchParams.get("tab") || resolved.defaultTab;

  const [activeSection, setActiveSection] = useState<OrganizerWorkspaceSection>(resolved.section);
  const [activeSubTab, setActiveSubTab] = useState<string | undefined>(urlTab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Keep state and legacy URLs synchronized with the 6-section IA
  useEffect(() => {
    const next = resolveLegacyRoute(section);
    setActiveSection(next.section);
    const paramTab = searchParams.get("tab");
    if (paramTab) {
      setActiveSubTab(paramTab);
    } else if (next.defaultTab) {
      setActiveSubTab(next.defaultTab);
    }

    if (next.isLegacy && id) {
      const query = next.defaultTab ? `?tab=${next.defaultTab}` : "";
      navigate(`/organizer/hackathons/${id}/${next.section}${query}`, { replace: true });
    }
  }, [section, searchParams, id, navigate]);

  const { data, isLoading, isError, error, refetch } = useHackathon(id);
  const { data: registrationsData } = useHackathonRegistrations(id);
  const { data: pendingPaymentsData } = usePendingPayments(id);
  const { data: teamsData } = useHackathonTeams(id);
  const { data: roundsData } = useReviewRounds(id);
  const { data: judgeAccountsData } = useJudgeAccounts(id);
  const { data: githubRequestsData } = useOrganizerGithubChangeRequests({ status: "pending" });

  const handleNavigate = useCallback(
    (newSection: OrganizerWorkspaceSection, tab?: string) => {
      setActiveSection(newSection);
      setActiveSubTab(tab);
      const query = tab ? `?tab=${tab}` : "";
      navigate(`/organizer/hackathons/${id}/${newSection}${query}`, { replace: true });
    },
    [id, navigate]
  );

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
            <Button
              onClick={() => refetch()}
              className="bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Retry
            </Button>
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

  const isEvalPhase = ["evaluation", "results", "completed"].includes(h.lifecycleStage || "");
  const activeRound =
    (roundsData?.reviewRounds || []).find((r) => r.status === "active") ||
    (h.currentReviewRound
      ? (roundsData?.reviewRounds || []).find((r) => r._id === h.currentReviewRound)
      : null) ||
    (isEvalPhase ? roundsData?.reviewRounds?.[0] || null : null);

  const counts = {
    totalRegistrations: h.registrationCount || registrationsData?.registrations?.length || 0,
    pendingPayments: pendingPaymentsData?.payments?.length || 0,
    pendingGithubRequests: githubRequestsData?.counts?.pending || 0,
    totalTeams: teamsData?.teams?.length || 0,
    totalProblems: 0,
    totalRounds: roundsData?.reviewRounds?.length || h.numberOfRounds || 0,
    assignedJudges: judgeAccountsData?.judges?.length || (h.assignedJudges || []).length || 0,
    aiReportsCount: 0,
  };

  return (
    <div className="organizer-theme min-h-screen flex flex-col bg-[#F0F9FF] text-[#1F2937]">
      {/* 1. Persistent Top Navbar */}
      <OrganizerWorkspaceNavbar
        hackathon={h}
        activeRound={activeRound}
        reviewRounds={roundsData?.reviewRounds}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
      />

      {/* 2. Main Workspace Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Persistent Left Sidebar (Exactly 6 Primary Sections) */}
        <OrganizerWorkspaceSidebar
          activeSection={activeSection}
          onSelectSection={(s) => handleNavigate(s)}
          hackathon={h}
          counts={counts}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#F0F9FF]">
          <div className="mx-auto max-w-6xl xl:max-w-7xl">
            {activeSection === "overview" && (
              <OverviewSection hackathon={h} onNavigate={handleNavigate} />
            )}

            <Suspense fallback={<div className="py-12 flex justify-center"><Spinner label="Loading workspace section..." /></div>}>
              {activeSection === "configuration" && (
                <HackathonConfigurationSection
                  hackathon={h}
                  initialTab={activeSubTab}
                  toast={toast}
                  onNavigate={handleNavigate}
                />
              )}

              {activeSection === "participants-teams" && (
                <ParticipantsTeamsSection
                  hackathon={h}
                  initialTab={activeSubTab}
                  toast={toast}
                />
              )}

              {activeSection === "rounds-submissions" && (
                <RoundsSubmissionsSection
                  hackathon={h}
                  initialTab={activeSubTab}
                  toast={toast}
                  onNavigate={handleNavigate}
                />
              )}

              {activeSection === "evaluation" && (
                <EvaluationSection
                  hackathon={h}
                  initialTab={activeSubTab}
                  toast={toast}
                  onNavigate={handleNavigate}
                />
              )}

              {activeSection === "results-finalists" && (
                <ResultsFinalistsSection
                  hackathon={h}
                  initialTab={activeSubTab}
                  toast={toast}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

export const OrganizerHackathonWorkspace = OrganizerHackathonManagePage;
