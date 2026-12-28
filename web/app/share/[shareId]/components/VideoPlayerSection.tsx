"use client";

import { Clapperboard, CloudUpload } from "lucide-react";
import type { Video } from "@/lib/api";
import type { ActiveUpload } from "@/lib/uploadStore";
import { Progress } from "@/components/ui/progress";
import { VideoPlayer } from "@/components/player/VideoPlayer";

interface VideoPlayerSectionProps {
  video: Video;
  uploadState: ActiveUpload | null;
  onTimeUpdate: (time: number) => void;
  onSourceExpired?: () => Promise<unknown> | void;
}

export function VideoPlayerSection({
  video,
  uploadState,
  onTimeUpdate,
  onSourceExpired,
}: VideoPlayerSectionProps) {
  if (uploadState && uploadState.status !== "done") {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-5 rounded-2xl border border-violet-100 bg-violet-50/60 shadow-soft-md">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100">
          <CloudUpload className="h-7 w-7 text-violet-600 animate-pulse" />
        </div>
        <div className="w-full max-w-sm space-y-2 px-6 text-center">
          <p className="font-semibold text-violet-700">
            {uploadState.progress < 100
              ? "Uploading your video..."
              : "Almost done..."}
          </p>
          <Progress value={uploadState.progress} className="h-2" />
          <p className="text-sm text-muted-foreground">
            {uploadState.progress}% uploaded — you can edit the title while you
            wait, or copy the link and share it now
          </p>
        </div>
      </div>
    );
  }

  if (!video.playbackUrl) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-5 rounded-2xl border border-violet-100 bg-violet-50/60 shadow-soft-md">
        <div className="relative">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100">
            <Clapperboard className="h-7 w-7 text-violet-600" />
          </div>
          <div className="absolute -bottom-1 -right-1 h-5 w-5 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600 bg-white" />
        </div>
        <div className="text-center">
          <p className="font-semibold text-violet-700">
            This video is still being prepared...
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            It will start automatically as soon as it is ready
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl overflow-hidden shadow-soft-md bg-black">
      <VideoPlayer
        src={video.playbackUrl}
        poster={video.thumbnailUrl || undefined}
        knownDuration={video.duration}
        previewSprite={video.previewSprite}
        onTimeUpdate={onTimeUpdate}
        onSourceExpired={onSourceExpired}
      />
    </div>
  );
}
