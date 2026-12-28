import { UserPlus } from "lucide-react";

interface MembersHeaderProps {
  memberCount: number;
  isAdmin: boolean;
  onInvite: () => void;
}

export function MembersHeader({ memberCount, isAdmin, onInvite }: MembersHeaderProps) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Team Members</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {memberCount} member{memberCount !== 1 ? "s" : ""} in your workspace
        </p>
      </div>
      {isAdmin && (
        <button
          onClick={onInvite}
          className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200"
        >
          <UserPlus className="h-4 w-4" />
          Invite Member
        </button>
      )}
    </div>
  );
}
