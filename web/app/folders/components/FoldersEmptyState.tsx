import { FolderOpen, Plus } from "lucide-react";

interface FoldersEmptyStateProps {
  onCreate: () => void;
}

export function FoldersEmptyState({ onCreate }: FoldersEmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-20">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100 mb-5">
        <FolderOpen className="h-7 w-7 text-violet-600" />
      </div>
      <p className="text-lg font-semibold">No folders yet</p>
      <p className="text-sm text-muted-foreground mt-1.5 mb-6 max-w-sm text-center">
        Create folders to organize your videos by project, team, or topic
      </p>
      <button
        onClick={onCreate}
        className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200"
      >
        <Plus className="h-4 w-4" />
        Create First Folder
      </button>
    </div>
  );
}
