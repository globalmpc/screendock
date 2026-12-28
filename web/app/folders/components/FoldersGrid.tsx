import type { Folder } from "@/lib/api";
import { FolderCard } from "./FolderCard";

interface FoldersGridProps {
  folders: Folder[];
}

export function FoldersGrid({ folders }: FoldersGridProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {folders.map((folder) => (
        <FolderCard key={folder.id} folder={folder} />
      ))}
    </div>
  );
}
