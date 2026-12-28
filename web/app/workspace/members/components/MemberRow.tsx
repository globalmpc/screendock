import type { WorkspaceMember } from "@/lib/api";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RoleBadge } from "./RoleBadge";

interface MemberRowProps {
  member: WorkspaceMember;
  isCurrentUser: boolean;
  canManage: boolean;
  onChangeRole: (memberId: string, role: string) => void;
}

function getInitials(name: string) {
  if (!name) {
    return "U";
  }
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function MemberRow({
  member,
  isCurrentUser,
  canManage,
  onChangeRole,
}: MemberRowProps) {
  const initials = getInitials(member.name);

  return (
    <div className="flex items-center justify-between rounded-2xl border border-gray-100 bg-white px-5 py-4 shadow-soft transition-all hover:shadow-soft-md">
      <div className="flex items-center gap-4">
        <Avatar className="h-10 w-10">
          <AvatarFallback className="bg-violet-100 text-violet-700 text-sm font-semibold">
            {initials}
          </AvatarFallback>
        </Avatar>
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">{member.name}</p>
            {isCurrentUser && (
              <span className="text-[10px] font-medium text-violet-600 bg-violet-50 px-1.5 py-0.5 rounded-full">
                You
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{member.email}</p>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <span className="text-xs text-muted-foreground hidden sm:block">
          {member.videoCount} video{member.videoCount !== 1 ? "s" : ""}
        </span>

        {canManage && !isCurrentUser ? (
          <Select
            defaultValue={member.role}
            onValueChange={(role) => onChangeRole(member.id, role)}
          >
            <SelectTrigger className="h-8 w-[120px] rounded-lg border-gray-200 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="ADMIN">Admin</SelectItem>
              <SelectItem value="MEMBER">Member</SelectItem>
              <SelectItem value="VIEWER">Viewer</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <RoleBadge role={member.role} />
        )}
      </div>
    </div>
  );
}
