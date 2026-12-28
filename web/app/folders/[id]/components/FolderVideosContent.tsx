import type { Video } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { VideoGrid } from "@/components/video/VideoGrid";

interface FolderVideosContentProps {  
  isLoading: boolean;
  videos: Video[];
}

export function FolderVideosContent({
  isLoading,
  videos,
}: FolderVideosContentProps) {
  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index}>
            <Skeleton className="aspect-video w-full rounded-lg" />
            <Skeleton className="mt-2 h-4 w-3/4" />
            <Skeleton className="mt-1 h-3 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <Card className="flex flex-col items-center justify-center py-16">
        <p className="text-lg font-medium">This folder is empty</p>
        <p className="text-sm text-muted-foreground mt-1">
          Upload videos or record new ones to add them here
        </p>
      </Card>
    );
  }

  return <VideoGrid videos={videos} />;
}
