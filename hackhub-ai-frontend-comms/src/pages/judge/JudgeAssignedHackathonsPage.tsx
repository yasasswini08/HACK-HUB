import { GraduationCap } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { useAssignedHackathons } from "@/hooks/useHackathons";

export function JudgeAssignedHackathonsPage() {
  const { data, isLoading } = useAssignedHackathons();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[--color-text]">Assigned hackathons</h1>
        <p className="mt-1 text-sm text-[--color-muted]">You can only evaluate hackathons an organizer has assigned you to.</p>
      </div>

      {isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-52 w-full" />)}
        </div>
      )}

      {!isLoading && (data?.hackathons.length ?? 0) === 0 && (
        <EmptyState icon={<GraduationCap className="h-5 w-5" />} title="No hackathons assigned" description="Check back once an organizer assigns you." />
      )}

      {!isLoading && (data?.hackathons.length ?? 0) > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data!.hackathons.map((h) => <HackathonCard key={h._id} hackathon={h} basePath="/judge/hackathons" />)}
        </div>
      )}
    </div>
  );
}
