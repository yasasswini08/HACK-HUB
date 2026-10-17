import { Badge } from "@/components/ui/Badge";
import type { Role } from "@/types";

const roleTone: Record<Role, "primary" | "success" | "warning" | "default"> = {
  admin: "warning",
  organizer: "primary",
  judge: "success",
  student: "default",
};

const roleLabel: Record<Role, string> = {
  admin: "Admin",
  organizer: "Organizer",
  judge: "Judge",
  student: "Student",
};

export function RoleBadge({ role }: { role: Role }) {
  if (role === "organizer") {
    return (
      <span className="inline-flex items-center gap-1 border-2 border-[var(--hackhub-ink)] rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap bg-[#E0F2FE] text-[#0284C7]">
        Organizer
      </span>
    );
  }
  return <Badge tone={roleTone[role]}>{roleLabel[role]}</Badge>;
}
