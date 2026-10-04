import { Link } from "react-router-dom";
import { Trophy, ClipboardList, ArrowRight, Sparkles } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useHackathons } from "@/hooks/useHackathons";
import { useMyRegistrations } from "@/hooks/useRegistrations";
import { DashboardHero } from "@/components/dashboard/DashboardHero";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent } from "@/components/ui/Card";

export function StudentDashboard() {
  const { user } = useAuth();
  const { data: hackathonData, isLoading: hackLoading } = useHackathons();
  const { data: regData, isLoading: regLoading } = useMyRegistrations();

  const allHackathons = hackathonData?.hackathons || [];
  const registrations = regData?.registrations || [];
  const activeRegs = registrations.filter((r: any) => r.status === "registered");

  const openHackathons = allHackathons.filter(
    (h: any) => h.registrationStatus === "open"
  );

  if (hackLoading || regLoading) return <Spinner label="Loading dashboard..." />;

  return (
    <div className="space-y-8">
      <DashboardHero
        role="student"
        userName={user?.name || "Student"}
        stats={[
          { label: "Active Registrations", value: activeRegs.length, icon: <ClipboardList className="h-4 w-4" /> },
          { label: "Open Hackathons", value: openHackathons.length, icon: <Trophy className="h-4 w-4" /> },
          { label: "Experience", value: user?.experienceLevel || "beginner", icon: <Sparkles className="h-4 w-4" /> },
        ]}
        cta={{ label: "Explore Hackathons", to: "/student/hackathons" }}
      />

      {/* Active Registrations */}
      {activeRegs.length > 0 && (
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[var(--color-text)]">Your Active Hackathons</h2>
            <Link
              to="/student/my-hackathons"
              className="flex items-center gap-1 text-sm font-medium text-[var(--color-primary)] hover:text-[var(--color-primary-hover)] transition-colors"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeRegs.slice(0, 3).map((reg: any) => {
              const hackathon = allHackathons.find((h: any) => {
                const hid = typeof reg.hackathon === "object" ? reg.hackathon._id : reg.hackathon;
                return h._id === hid;
              });
              if (!hackathon) return null;
              return (
                <HackathonCard key={hackathon._id} hackathon={hackathon} basePath="/student/hackathons" />
              );
            })}
          </div>
        </div>
      )}

      {/* Discover */}
      <div>
        <h2 className="mb-4 text-lg font-semibold text-[var(--color-text)]">Discover Open Hackathons</h2>
        {openHackathons.length === 0 ? (
          <EmptyState
            icon={<Trophy className="h-6 w-6" />}
            title="No open hackathons"
            description="Check back later for new hackathons to join."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {openHackathons.slice(0, 6).map((h: any) => (
              <HackathonCard key={h._id} hackathon={h} basePath="/student/hackathons" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
