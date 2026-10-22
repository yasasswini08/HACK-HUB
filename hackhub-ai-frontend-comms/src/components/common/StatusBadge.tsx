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
  reject: "danger",
  verified: "success",
  needs_manual_review: "warning",
  failed: "danger",
};

export function StatusBadge({ status, className }: { status?: string | null; className?: string }) {
  if (!status) {
    return (
      <Badge tone="default" className={className || "capitalize"}>
        Active
      </Badge>
    );
  }
  const tone = statusTone[status] ?? "default";
  const label = typeof status === "string" ? status.replace(/_/g, " ") : String(status);
  return (
    <Badge tone={tone} className={className || "capitalize"}>
      {label}
    </Badge>
  );
}
