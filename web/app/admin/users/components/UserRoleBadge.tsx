import type { AdminUser } from "@/lib/api";
import { Badge } from "@/components/ui/badge";

interface UserRoleBadgeProps {
  role: AdminUser["role"];
}

function roleBadgeVariant(role: string) {
  switch (role) {
    case "ADMIN":
      return "default" as const;
    case "MEMBER":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
}

export function UserRoleBadge({ role }: UserRoleBadgeProps) {
  return <Badge variant={roleBadgeVariant(role)}>{role}</Badge>;
}
