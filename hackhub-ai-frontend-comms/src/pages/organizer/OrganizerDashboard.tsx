import { Link } from "react-router-dom";
import { Plus, Trophy, Users, Clock, ArrowRight } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useHackathons } from "@/hooks/useHackathons";
import { DashboardHero } from "@/components/dashboard/DashboardHero";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";

export function OrganizerDashboard() {
  const { user } = useAuth();
  const { data, isLoading } = useHackathons();

  // Filter hackathons owned by the current organizer
  const myHackathons = data?.hackathons?.filter(
    (h: any) => {
      const orgId = typeof h.organizer === "object" ? h.organizer._id : h.organizer;
      return orgId === user?._id || orgId === user?.id;
    }
  ) || [];

  const activeCount = myHackathons.filter((h: any) =>
    !["completed"].includes(h.lifecycleStage || h.status)
  ).length;

  const totalRegistrations = myHackathons.reduce(
    (sum: number, h: any) => sum + (h.registrationCount || 0), 0
  );

  if (isLoading) return <Spinner label="Loading dashboard..." />;

  return (
    <div className="space-y-8">
      <DashboardHero
        role="organizer"
        userName={user?.name || "Organizer"}
        stats={[
          { label: "Total Hackathons", value: myHackathons.length, icon: <Trophy className="h-4 w-4" /> },
          { label: "Active Now", value: activeCount, icon: <Clock className="h-4 w-4" /> },
          { label: "Total Registrations", value: totalRegistrations, icon: <Users className="h-4 w-4" /> },
        ]}
        cta={{ label: "Create Hackathon", to: "/organizer/hackathons/new" }}
      />

      {/* Recent Hackathons */}
      <div>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Your Hackathons</h2>
          <Link
            to="/organizer/hackathons"
            className="flex items-center gap-1 text-sm font-bold text-[#0284C7] hover:text-[#075985] transition-colors"
          >
            View all <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {myHackathons.length === 0 ? (
          <EmptyState
            icon={<Trophy className="h-6 w-6 text-[#0284C7]" />}
            title="No hackathons yet"
            description="Create your first hackathon to get started."
            action={<Link to="/organizer/hackathons/new" className="text-sm font-bold text-[#0284C7] hover:underline">Create Hackathon</Link>}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
            {myHackathons.slice(0, 6).map((h: any) => (
              <HackathonCard key={h._id} hackathon={h} basePath="/organizer/hackathons" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
