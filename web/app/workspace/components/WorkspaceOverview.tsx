"use client";

import { useWorkspace } from "../hooks/useWorkspace";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { WorkspaceStats } from "./WorkspaceStats";
import { WorkspaceQuickLinks } from "./WorkspaceQuickLinks";
import { WorkspaceLoading } from "./WorkspaceLoading";

export function WorkspaceOverview() {
  const { workspace, isLoading } = useWorkspace();

  if (isLoading) {
    return <WorkspaceLoading />;
  }

  return (
    <div className="space-y-6">
      <WorkspaceHeader workspace={workspace} />
      <WorkspaceStats workspace={workspace} />
      <WorkspaceQuickLinks />
    </div>
  );
}
