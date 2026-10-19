
import { Link } from "react-router-dom";
import { ClipboardList, ArrowRight, CalendarDays } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { buttonVariants } from "@/components/ui/Button";
import { useMyRegistrations } from "@/hooks/useRegistrations";
import { formatDate, extractId } from "@/lib/utils";

export function MyRegistrationsPage() {
  const { data, isLoading } = useMyRegistrations();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-[--color-text]">
          My registrations
        </h1>
        <p className="mt-1 text-sm text-[--color-muted]">
          Every hackathon you've registered for, active or withdrawn.
        </p>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="mt-3 h-4 w-1/2" />
              <Skeleton className="mt-6 h-9 w-full" />
            </Card>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && (data?.registrations.length ?? 0) === 0 && (
        <EmptyState
          icon={<ClipboardList className="h-5 w-5" />}
          title="No registrations yet"
          description="Browse open hackathons and register for one to get started."
          action={
            <Link
              to="/student/hackathons"
              className={buttonVariants({ size: "sm" })}
            >
              Browse hackathons
            </Link>
          }
        />
      )}

      {/* Registration Cards */}
      {!isLoading && (data?.registrations.length ?? 0) > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {data?.registrations.map((reg) => {
            const h =
              typeof reg.hackathon === "string" ? null : reg.hackathon;

            const hackathonId = extractId(reg.hackathon) || extractId((reg as any).hackathonId);
            const teamName = (reg as any).team?.teamName || "";

            return (
              <Card
                key={reg._id}
                className="group flex h-full flex-col justify-between p-5 transition-all duration-200 hover:-translate-y-1 hover:shadow-lg"
              >
                <div>
                  {/* Top section */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-[--color-text]">
                        {h?.title ?? "Hackathon"}
                      </h2>

                      {teamName && (
                        <p className="mt-1 text-xs font-bold text-[var(--hackhub-orange)] truncate">
                          Team {teamName}
                        </p>
                      )}

                      <div className="mt-2 flex items-center gap-2 text-xs text-[--color-muted]">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Registered{" "}
                          {formatDate(reg.registeredAt, false)}
                        </span>
                      </div>
                    </div>

                    {/* Registration status */}
                    <StatusBadge status={reg.status} />
                  </div>

                  {/* Withdrawn info */}
                  {reg.withdrawnAt && (
                    <p className="mt-3 text-xs text-[--color-muted]">
                      Withdrawn{" "}
                      {formatDate(reg.withdrawnAt, false)}
                    </p>
                  )}

                  {/* Hackathon status & stage */}
                  {h && (
                    <div className="mt-4 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={h.status} />
                        {(h as any).lifecycleStage && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 capitalize">
                            Stage: {String((h as any).lifecycleStage).replace(/_/g, " ")}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="mt-6 border-t border-[--color-border] pt-4">
                  <Link
                    to={reg.status === "registered" ? `/student/hackathons/${hackathonId}/base` : `/student/hackathons/${hackathonId}`}
                    className={buttonVariants({
                      variant: reg.status === "registered" ? "primary" : "outline",
                      size: "sm",
                      className:
                        "w-full justify-between font-bold",
                    })}
                  >
                    {reg.status === "registered" ? "Open Workspace & Submit" : "View Hackathon"}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

