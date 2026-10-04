import { Badge } from "@/components/ui/Badge";

const statusTone: Record<string, "default" | "primary" | "success" | "warning" | "danger" | "muted"> = {
  upcoming: "muted",
  open: "success",
  scheduled: "primary",
  ongoing: "primary",
  reviewing: "warning",
  completed: "default",
  closed: "muted",
  full: "warning",
  draft: "muted",
  submitted: "success",
  pending: "muted",
  active: "primary",
  finalized: "success",
  advance: "success",
  hold: "warning",
  eliminate: "danger",
  eliminated: "danger",
  winner: "success",
  published: "success",
  archived: "muted",
  registered: "success",
  withdrawn: "muted",
  pending_payment: "warning",
  payment_review: "warning",
  rejected: "danger",
  verified: "success",
  needs_manual_review: "warning",
  failed: "danger",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = statusTone[status] ?? "default";
  const label = status.replace(/_/g, " ");
  return (
    <Badge tone={tone} className="capitalize">
      {label}
    </Badge>
  );
}
