"use client";

import { useFolderDetail } from "../hooks/useFolderDetail";
import { FolderBreadcrumb } from "./FolderBreadcrumb";
import { FolderDetailHeader } from "./FolderDetailHeader";
import { FolderVideosContent } from "./FolderVideosContent";
import { CreateSubfolderDialog } from "./CreateSubfolderDialog";

interface FolderDetailViewProps {
  folderId: string;
}

export function FolderDetailView({ folderId }: FolderDetailViewProps) {
  const {
    currentFolder,
    videos,
    isLoading,
    isCreateOpen,
    setIsCreateOpen,
    subfolderName,
    setSubfolderName,
    submitCreate,
    isCreating,
  } = useFolderDetail(folderId);

  const folderName = currentFolder?.name || "Folder";

  return (
    <div className="space-y-6">
      <FolderBreadcrumb folderName={folderName} />
      <FolderDetailHeader
        folderName={folderName}
        videoCount={videos.length}
        folderId={folderId}
        onCreateSubfolder={() => setIsCreateOpen(true)}
      />
      <FolderVideosContent isLoading={isLoading} videos={videos} />
      <CreateSubfolderDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        name={subfolderName}
        onNameChange={setSubfolderName}
        onSubmit={submitCreate}
        isCreating={isCreating}
      />
    </div>
  );
}
