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
  return <Badge tone={roleTone[role]}>{roleLabel[role]}</Badge>;
}
