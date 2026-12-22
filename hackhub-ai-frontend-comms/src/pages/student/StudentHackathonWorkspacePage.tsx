import { useState, useEffect, lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { ArrowLeft, UserCheck, AlertCircle } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useStudentWorkspace } from "@/hooks/useStudentWorkspace";
import { WorkspaceNavbar } from "@/components/student-workspace/WorkspaceNavbar";
import { WorkspaceSidebar, type WorkspaceSection } from "@/components/student-workspace/WorkspaceSidebar";
import { OverviewSection } from "@/components/student-workspace/OverviewSection";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

function lazySection<T extends Record<K, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  exportName: K
): LazyExoticComponent<T[K]> {
  return lazy(() => loader().then((m) => ({ default: m[exportName] })));
}

const TimelineSection = lazySection(() => import("@/components/student-workspace/TimelineSection"), "TimelineSection");
const TeamSection = lazySection(() => import("@/components/student-workspace/TeamSection"), "TeamSection");
const ProblemSection = lazySection(() => import("@/components/student-workspace/ProblemSection"), "ProblemSection");
const HackathonBaseSection = lazySection(() => import("@/components/student-workspace/HackathonBaseSection"), "HackathonBaseSection");
const ResourcesSection = lazySection(() => import("@/components/student-workspace/ResourcesSection"), "ResourcesSection");
const AnnouncementsSection = lazySection(() => import("@/components/student-workspace/AnnouncementsSection"), "AnnouncementsSection");
const JudgesSection = lazySection(() => import("@/components/student-workspace/JudgesSection"), "JudgesSection");
const ResultsSection = lazySection(() => import("@/components/student-workspace/ResultsSection"), "ResultsSection");

export function StudentHackathonWorkspacePage() {
  const { id, section } = useParams<{ id: string; section?: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  const validSections: WorkspaceSection[] = [
    "overview",
    "timeline",
    "team",
    "problem",
    "base",
    "resources",
    "announcements",
    "judges",
    "results",
  ];

  const normalizeSection = (rawSection?: string): WorkspaceSection => {
    if (!rawSection) return "overview";
    const lower = rawSection.toLowerCase();
    if (["base", "submit", "submission", "round-1", "round1", "idea"].includes(lower)) {
      return "base";
    }
    if (validSections.includes(lower as WorkspaceSection)) {
      return lower as WorkspaceSection;
    }
    return "overview";
  };

  const initialSection: WorkspaceSection = normalizeSection(section);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sync state if section in URL changes
  useEffect(() => {
    if (section) {
      setActiveSection(normalizeSection(section));
    }
  }, [section]);

  const { data, isLoading, isError, error, refetch } = useStudentWorkspace(id);

  const handleSelectSection = (newSection: WorkspaceSection) => {
    setActiveSection(newSection);
    // Keep URL clean: /student/hackathons/:id/:section
    navigate(`/student/hackathons/${id}/${newSection}`, { replace: true });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <Spinner label="Loading Hackathon Workspace..." />
      </div>
    );
  }

  // Handle unauthorized or not registered
  if (isError || !data) {
    const errorMsg = error instanceof Error ? error.message : "Could not load workspace";
    const isUnregistered =
      errorMsg.toLowerCase().includes("register") ||
      errorMsg.toLowerCase().includes("not registered") ||
      errorMsg.toLowerCase().includes("forbidden");

    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[4px_4px_0_var(--hackhub-ink)] space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {isUnregistered ? "Workspace Registration Required" : "Workspace Unavailable"}
          </h2>
          <p className="text-sm text-[--color-muted]">
            {isUnregistered
              ? "You must be registered for this hackathon to access its dedicated workspace."
              : errorMsg}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link to="/student/my-hackathons">
              <Button variant="outline">
                <ArrowLeft className="h-4 w-4" /> My Hackathons
              </Button>
            </Link>
            {isUnregistered && id && (
              <Link to={`/student/hackathons/${id}/register`}>
                <Button className="gap-2">
                  <UserCheck className="h-4 w-4" /> Register Now
                </Button>
              </Link>
            )}
            {!isUnregistered && (
              <Button onClick={() => refetch()}>Retry</Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const workspaceData: StudentWorkspaceData = (data as any)?.workspace || (data as any)?.data || data;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--hackhub-cream)]">
      {/* 1. Persistent Top Navbar */}
      <WorkspaceNavbar
        hackathonId={workspaceData?.hackathon?._id || id || ""}
        hackathonTitle={workspaceData?.hackathon?.title || "Hackathon Workspace"}
        hackathon={workspaceData?.hackathon}
        reviewRounds={workspaceData?.reviewRounds as any}
        deadline={workspaceData?.deadline}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
      />

      {/* 2. Main Body with Fixed/Sticky Sidebar + Scrollable Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Persistent Left Sidebar */}
        <WorkspaceSidebar
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          workspaceData={workspaceData}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-6xl">
            {activeSection === "overview" && (
              <OverviewSection
                data={workspaceData}
                onNavigateSection={handleSelectSection}
              />
            )}
            <Suspense fallback={<div className="py-12 flex justify-center"><Spinner label="Loading workspace section..." /></div>}>
              {activeSection === "timeline" && (
                <TimelineSection
                  data={workspaceData}
                  onNavigateSection={handleSelectSection}
                />
              )}
              {activeSection === "team" && (
                <TeamSection
                  data={workspaceData}
                  onNavigateSection={handleSelectSection}
                />
              )}
              {activeSection === "problem" && (
                <ProblemSection
                  data={workspaceData}
                  onNavigateSection={handleSelectSection}
                />
              )}
              {activeSection === "base" && (
                <HackathonBaseSection data={workspaceData} />
              )}
              {activeSection === "resources" && (
                <ResourcesSection data={workspaceData} />
              )}
              {activeSection === "announcements" && (
                <AnnouncementsSection data={workspaceData} />
              )}
              {activeSection === "judges" && (
                <JudgesSection data={workspaceData} />
              )}
              {activeSection === "results" && (
                <ResultsSection data={workspaceData} />
              )}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
