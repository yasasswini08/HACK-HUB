import { Link } from "react-router-dom";
import { Gavel, Trophy, ArrowRight, ClipboardCheck } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useAssignedHackathons } from "@/hooks/useHackathons";
import { DashboardHero } from "@/components/dashboard/DashboardHero";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";

export function JudgeDashboard() {
  const { user } = useAuth();
  const { data, isLoading } = useAssignedHackathons();

  const hackathons = data?.hackathons || [];
  const activeEvals = hackathons.filter(
    (h: any) => h.lifecycleStage === "evaluation" || h.status === "reviewing"
  );

  if (isLoading) return <Spinner label="Loading dashboard..." />;

  return (
    <div className="space-y-8">
      <DashboardHero
        role="judge"
        userName={user?.name || "Judge"}
        stats={[
          { label: "Assigned Hackathons", value: hackathons.length, icon: <Trophy className="h-4 w-4" /> },
          { label: "Active Evaluations", value: activeEvals.length, icon: <ClipboardCheck className="h-4 w-4" /> },
        ]}
        cta={hackathons.length > 0 ? { label: "View Assignments", to: "/judge/hackathons" } : undefined}
      />

      <div>
        <h2 className="mb-4 text-lg font-semibold text-[var(--color-text)]">Assigned Hackathons</h2>
        {hackathons.length === 0 ? (
          <EmptyState
            icon={<Gavel className="h-6 w-6" />}
            title="No hackathons assigned yet"
            description="Your organizer will assign hackathons to your judge account. Once assigned, they will appear here."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {hackathons.map((h: any) => (
              <HackathonCard key={h._id} hackathon={h} basePath="/judge/hackathons" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
