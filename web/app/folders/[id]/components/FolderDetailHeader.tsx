import Link from "next/link";
import { FolderPlus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";

interface FolderDetailHeaderProps {
  folderName: string;
  videoCount: number;
  folderId: string;
  onCreateSubfolder: () => void;
}

export function FolderDetailHeader({
  folderName,
  videoCount,
  folderId,
  onCreateSubfolder,
}: FolderDetailHeaderProps) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{folderName}</h1>
        <p className="text-muted-foreground">
          {videoCount} video{videoCount !== 1 ? "s" : ""}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onCreateSubfolder} className="gap-2">
          <FolderPlus className="h-4 w-4" />
          New Subfolder
        </Button>
        <Link href={`/record?folderId=${folderId}`}>
          <Button className="bg-violet-600 hover:bg-violet-700 text-white gap-2 shadow-purple">
            <Upload className="h-4 w-4" />
            Record to Folder
          </Button>
        </Link>
      </div>
    </div>
  );
}
