import type { User, WorkspaceMember } from "@/lib/api";
import { MemberRow } from "./MemberRow";

interface MembersListProps {
  members: WorkspaceMember[];
  currentUser?: User | null;
  canManage: boolean;
  onChangeRole: (memberId: string, role: string) => void;
}

export function MembersList({
  members,
  currentUser,
  canManage,
  onChangeRole,
}: MembersListProps) {
  return (
    <div className="space-y-3">
      {members.map((member) => (
        <MemberRow
          key={member.id}
          member={member}
          isCurrentUser={member.id === currentUser?.id}
          canManage={canManage}
          onChangeRole={onChangeRole}
        />
      ))}
    </div>
  );
}
