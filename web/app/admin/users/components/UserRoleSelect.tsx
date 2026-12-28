import type { AdminUser } from "@/lib/api";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface UserRoleSelectProps {
  role: AdminUser["role"];
  onRoleChange: (role: string) => void;
}

export function UserRoleSelect({ role, onRoleChange }: UserRoleSelectProps) {
  return (
    <Select defaultValue={role} onValueChange={onRoleChange}>
      <SelectTrigger className="h-8 w-[100px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="ADMIN">Admin</SelectItem>
        <SelectItem value="MEMBER">Member</SelectItem>
        <SelectItem value="VIEWER">Viewer</SelectItem>
      </SelectContent>
    </Select>
  );
}
