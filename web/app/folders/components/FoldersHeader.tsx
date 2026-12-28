import { Plus } from "lucide-react";

interface FoldersHeaderProps {
  onCreate: () => void;
}

export function FoldersHeader({ onCreate }: FoldersHeaderProps) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Folders</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Organize your videos into folders
        </p>
      </div>
      <button
        onClick={onCreate}
        className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200 shrink-0"
      >
        <Plus className="h-4 w-4" />
        New Folder
      </button>
    </div>
  );
}
