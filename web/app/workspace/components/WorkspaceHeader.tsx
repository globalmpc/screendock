import type { Workspace } from "@/lib/api";

interface WorkspaceHeaderProps {
  workspace?: Workspace;
}

export function WorkspaceHeader({ workspace }: WorkspaceHeaderProps) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">
        {workspace?.name || "Workspace"}
      </h1>
      <p className="text-muted-foreground">
        Manage your workspace and team members
      </p>
    </div>
  );
}
