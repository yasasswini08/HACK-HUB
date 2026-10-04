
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

            const hackathonId = extractId(reg.hackathon as never);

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

                  {/* Hackathon status */}
                  {h && (
                    <div className="mt-5">
                      <p className="mb-2 text-xs font-medium text-[--color-muted]">
                        Hackathon status
                      </p>

                      <StatusBadge status={h.status} />
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="mt-6 border-t border-[--color-border] pt-4">
                  <Link
                    to={`/student/hackathons/${hackathonId}`}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                      className:
                        "w-full justify-between group-hover:border-[--color-primary] group-hover:text-[--color-primary]",
                    })}
                  >
                    View hackathon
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

