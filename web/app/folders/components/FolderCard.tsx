import Link from "next/link";
import { FolderOpen, Video } from "lucide-react";
import type { Folder } from "@/lib/api";
import { formatRelativeTime } from "@/lib/utils";

interface FolderCardProps {
  folder: Folder;
}

export function FolderCard({ folder }: FolderCardProps) {
  return (
    <Link
      href={`/folders/${folder.id}`}
      className="group rounded-2xl border border-gray-100 bg-white p-5 shadow-soft transition-all duration-200 hover:shadow-soft-md hover:border-violet-200"
    >
      <div className="flex items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 group-hover:bg-violet-100 transition-colors">
          <FolderOpen className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-sm group-hover:text-violet-700 transition-colors truncate">
            {folder.name}
          </h3>
          <div className="flex items-center gap-2 mt-1.5 text-xs text-muted-foreground">
            <Video className="h-3 w-3" />
            <span>{folder.videoCount || 0} videos</span>
          </div>
          {folder.createdAt && (
            <p className="text-xs text-muted-foreground mt-1">
              Created {formatRelativeTime(folder.createdAt)}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}
