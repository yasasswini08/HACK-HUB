import { Link } from "react-router-dom";
import { Plus, Trophy } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonVariants } from "@/components/ui/Button";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { useHackathons } from "@/hooks/useHackathons";
import { useAuth } from "@/hooks/useAuth";
import { extractId } from "@/lib/utils";

export function OrganizerHackathonListPage() {
  const { user } = useAuth();
  const { data, isLoading } = useHackathons();
  const myHackathons = data?.hackathons.filter(
    (h) => extractId(h.organizer as never) === user?.id || extractId(h.organizer as never) === user?._id
  ) ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[--color-text]">My hackathons</h1>
          <p className="mt-1 text-sm text-[--color-muted]">Every hackathon you've created and manage.</p>
        </div>
        <Link to="/organizer/hackathons/new" className={buttonVariants({ className: "gap-2 bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] font-bold" })}>
          <Plus className="h-4 w-4" /> Create Hackathon
        </Link>
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-72 w-full rounded-[24px]" />)}
        </div>
      )}

      {!isLoading && myHackathons.length === 0 && (
        <EmptyState
          icon={<Trophy className="h-5 w-5" />}
          title="No hackathons yet"
          description="Create your first hackathon to start accepting registrations."
          action={<Link to="/organizer/hackathons/new" className={buttonVariants({ size: "sm" })}>Create Hackathon</Link>}
        />
      )}

      {!isLoading && myHackathons.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
          {myHackathons.map((h) => <HackathonCard key={h._id} hackathon={h} basePath="/organizer/hackathons" />)}
        </div>
      )}
    </div>
  );
}
