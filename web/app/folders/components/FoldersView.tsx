"use client";

import { useFolders } from "../hooks/useFolders";
import { FoldersHeader } from "./FoldersHeader";
import { CreateFolderModal } from "./CreateFolderModal";
import { FoldersEmptyState } from "./FoldersEmptyState";
import { FoldersGrid } from "./FoldersGrid";
import { FoldersSkeleton } from "./FoldersSkeleton";

export function FoldersView() {
  const {
    folders,
    isLoading,
    isCreateOpen,
    openCreate,
    closeCreate,
    folderName,
    setFolderName,
    submitCreate,
    isCreating,
  } = useFolders();

  if (isLoading) {
    return <FoldersSkeleton />;
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <FoldersHeader onCreate={openCreate} />

      {isCreateOpen && (
        <CreateFolderModal
          name={folderName}
          onNameChange={setFolderName}
          onClose={closeCreate}
          onSubmit={submitCreate}
          isCreating={isCreating}
        />
      )}

      {folders.length === 0 ? (
        <FoldersEmptyState onCreate={openCreate} />
      ) : (
        <FoldersGrid folders={folders} />
      )}
    </div>
  );
}
