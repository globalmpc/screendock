"use client";

import { Separator } from "@/components/ui/separator";
import { useWorkspaceSettings } from "../hooks/useWorkspaceSettings";
import { SettingsHeader } from "./SettingsHeader";
import { GeneralSettingsCard } from "./GeneralSettingsCard";
import { StorageSettingsCard } from "./StorageSettingsCard";
import { SettingsFooter } from "./SettingsFooter";
import { SettingsLoading } from "./SettingsLoading";

export function WorkspaceSettingsView() {
  const {
    workspace,
    isLoading,
    name,
    setName,
    slug,
    setSlug,
    handleSave,
    isSaving,
    storagePercent,
  } = useWorkspaceSettings();

  if (isLoading) {
    return <SettingsLoading />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <SettingsHeader />

      <GeneralSettingsCard
        name={name}
        slug={slug}
        onNameChange={setName}
        onSlugChange={setSlug}
      />

      <StorageSettingsCard
        workspace={workspace}
        storagePercent={storagePercent}
      />


      <Separator />

      <SettingsFooter isSaving={isSaving} onSave={handleSave} />
    </div>
  );
}
