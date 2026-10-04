import { useMemo, useState } from "react";
import { Search, Trophy } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { HackathonCard } from "@/components/hackathon/HackathonCard";
import { useHackathons } from "@/hooks/useHackathons";

export function HackathonListPage() {
  const { data, isLoading, isError, error, refetch } = useHackathons();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const filtered = useMemo(() => {
    let list = data?.hackathons ?? [];
    if (statusFilter !== "all") list = list.filter((h) => h.status === statusFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((h) => h.title.toLowerCase().includes(q) || (h.description || h.problemStatement).toLowerCase().includes(q));
    }
    return list;
  }, [data, search, statusFilter]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[--color-text]">Hackathons</h1>
        <p className="mt-1 text-sm text-[--color-muted]">Browse and register for hackathons across the platform.</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[--color-muted]" />
          <Input
            placeholder="Search hackathons..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select className="sm:w-52" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="upcoming">Upcoming</option>
          <option value="open">Open</option>
          <option value="ongoing">Ongoing</option>
          <option value="reviewing">Reviewing</option>
          <option value="completed">Completed</option>
        </Select>
      </div>

      {isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-52 w-full" />
          ))}
        </div>
      )}

      {isError && <ErrorState message={error instanceof Error ? error.message : "Failed to load hackathons"} onRetry={() => refetch()} />}

      {!isLoading && !isError && filtered.length === 0 && (
        <EmptyState icon={<Trophy className="h-5 w-5" />} title="No hackathons found" description="Try a different search or filter." />
      )}

      {!isLoading && !isError && filtered.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((h) => (
            <HackathonCard key={h._id} hackathon={h} basePath="/student/hackathons" />
          ))}
        </div>
      )}
    </div>
  );
}
