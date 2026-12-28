import type { Video } from "@/lib/api";
import { formatRelativeTime, formatDuration } from "@/lib/utils";

interface DetailsTabProps {
  video: Video;
}

export function DetailsTab({ video }: DetailsTabProps) {
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-medium text-muted-foreground uppercase">
          Created by
        </p>
        <p className="text-sm font-medium mt-1">{video.user?.name}</p>
      </div>
      <div>
        <p className="text-xs font-medium text-muted-foreground uppercase">
          Duration
        </p>
        <p className="text-sm font-medium mt-1">
          {video.duration ? formatDuration(video.duration) : "Unknown"}
        </p>
      </div>
      <div>
        <p className="text-xs font-medium text-muted-foreground uppercase">
          Created
        </p>
        <p className="text-sm font-medium mt-1">
          {formatRelativeTime(video.createdAt)}
        </p>
      </div>
      {video.chapters && video.chapters.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted-foreground uppercase mb-2">
            Chapters
          </p>
          <div className="space-y-1">
            {video.chapters.map((chapter, index) => (
              <div key={index} className="flex gap-2 text-sm">
                <span className="text-violet-500 font-mono text-xs w-10">
                  {formatDuration(chapter.time)}
                </span>
                <span>{chapter.title}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
