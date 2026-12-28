"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { VideoPlayer } from "@/components/player/VideoPlayer";
import { ShareModal } from "@/components/video/ShareModal";
import { useVideoDetail } from "../hooks/useVideoDetail";
import { VideoUploadingPanel } from "./VideoUploadingPanel";
import { VideoProcessingPanel } from "./VideoProcessingPanel";
import { VideoInfoHeader } from "./VideoInfoHeader";
import { VideoAiSummary } from "./VideoAiSummary";
import { VideoAnalyticsCard } from "./VideoAnalyticsCard";
import { VideoSidePanel } from "./VideoSidePanel";

interface VideoDetailProps {
  videoId: string;
}

export function VideoDetail({ videoId }: VideoDetailProps) {
  const {
    video,
    analytics,
    isLoading,
    uploadState,
    isCreator,
    shareOpen,
    setShareOpen,
    currentTime,
    setCurrentTime,
    editingTitle,
    setEditingTitle,
    titleValue,
    setTitleValue,
    titleMutation,
    handleDelete,
    handleInvalidateVideo,
    refreshVideo,
    handleBackToVideos,
  } = useVideoDetail(videoId);

  if (isLoading) {
    return (
      <div className="space-y-6">
        {uploadState ? (
          <VideoUploadingPanel upload={uploadState} />
        ) : (
          <Skeleton className="aspect-video w-full rounded-lg" />
        )}
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    );
  }

  if (!video) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <p className="text-lg font-medium">Video not found</p>
        <Button variant="outline" className="mt-4" onClick={handleBackToVideos}>
          Back to videos
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {uploadState ? (
            <VideoUploadingPanel upload={uploadState} />
          ) : video.playbackUrl ? (
            <VideoPlayer
              src={video.playbackUrl}
              poster={video.thumbnailUrl || undefined}
              knownDuration={video.duration}
              previewSprite={video.previewSprite}
              onTimeUpdate={setCurrentTime}
              onSourceExpired={refreshVideo}
            />
          ) : (
            <VideoProcessingPanel status={video.status} />
          )}

          <VideoInfoHeader
            video={video}
            videoId={videoId}
            currentTime={currentTime}
            isCreator={isCreator}
            editingTitle={editingTitle}
            setEditingTitle={setEditingTitle}
            titleValue={titleValue}
            setTitleValue={setTitleValue}
            onSubmitTitle={(title) => titleMutation.mutate(title)}
            onShare={() => setShareOpen(true)}
            onDelete={handleDelete}
          />

          <VideoAiSummary video={video} />

          {isCreator && analytics && <VideoAnalyticsCard analytics={analytics} />}
        </div>

        <VideoSidePanel
          video={video}
          videoId={videoId}
          currentTime={currentTime}
          isCreator={isCreator}
          onUpdate={handleInvalidateVideo}
        />
      </div>

      <ShareModal videoId={videoId} open={shareOpen} onOpenChange={setShareOpen} />
    </div>
  );
}
