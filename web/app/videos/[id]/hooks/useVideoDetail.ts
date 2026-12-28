"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { videosApi, analyticsApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUploadStore } from "@/lib/uploadStore";

export function useVideoDetail(videoId: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [shareOpen, setShareOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState("");

  const activeUpload = useUploadStore((store) => store.activeUpload);
  const clearUpload = useUploadStore((store) => store.clearUpload);
  const uploadState =
    activeUpload?.videoId === videoId ? activeUpload : null;

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["video", videoId],
    queryFn: () => videosApi.get(videoId),
    enabled: !!videoId,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => {
      const currentVideo = query.state.data?.data;
      if (!currentVideo) return false;
      if (currentVideo.status === "UPLOADING" && !uploadState) return false;

      const isStillProcessing =
        !currentVideo.playbackUrl &&
        currentVideo.status !== "READY" &&
        currentVideo.status !== "FAILED";
      if (isStillProcessing) return 1000;

      const videoAgeMs = Date.now() - new Date(currentVideo.createdAt).getTime();
      const isAwaitingDriveOptimization =
        currentVideo.isDriveVideo &&
        currentVideo.mimeType.startsWith("video/webm") &&
        videoAgeMs < 30 * 60 * 1000;
      return isAwaitingDriveOptimization ? 5000 : false;
    },
  });

  useEffect(() => {
    if (uploadState?.status !== "done") return;
    queryClient.invalidateQueries({ queryKey: ["video", videoId] });
    queryClient.invalidateQueries({ queryKey: ["videos"] });
    toast.success("Your video is ready!");
    clearUpload();
  }, [uploadState?.status, videoId, queryClient, clearUpload]);

  const { data: analyticsData } = useQuery({
    queryKey: ["video-analytics", videoId],
    queryFn: () => analyticsApi.videoAnalytics(videoId),
    enabled: !!videoId && data?.data?.userId === user?.id,
  });

  const viewTrackedRef = useRef(false);
  const isOwner = data?.data?.userId === user?.id;

  useEffect(() => {
    if (!videoId || !data?.data || viewTrackedRef.current || isOwner) return;

    const initialTimeout = setTimeout(() => {
      viewTrackedRef.current = true;
      videosApi.recordView(videoId, { watchedSeconds: 0, completionRate: 0 }).catch(() => {});
    }, 3000);

    const interval = setInterval(() => {
      if (!viewTrackedRef.current) return;
      const videoDuration = data.data.duration || 1;
      const completion = videoDuration > 0 ? Math.min(1, currentTime / videoDuration) : 0;
      videosApi.recordView(videoId, {
        watchedSeconds: Math.floor(currentTime),
        completionRate: isFinite(completion) ? completion : 0,
      }).catch(() => {});
    }, 10000);

    return () => {
      clearTimeout(initialTimeout);
      clearInterval(interval);
    };
  }, [videoId, data?.data, isOwner, currentTime]);

  const deleteMutation = useMutation({
    mutationFn: () => videosApi.delete(videoId),
    onSuccess: () => {
      toast.success("Video deleted");
      router.push("/videos");
    },
    onError: () => {
      toast.error("Failed to delete video");
    },
  });

  const video = data?.data;
  const analytics = analyticsData?.data;
  const isCreator = video?.userId === user?.id;

  const titleMutation = useMutation({
    mutationFn: (newTitle: string) => videosApi.update(videoId, { title: newTitle }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["video", videoId] });
      setEditingTitle(false);
      toast.success("Title updated");
    },
    onError: () => toast.error("Failed to update title"),
  });

  const handleDelete = () => {
    if (window.confirm("Are you sure you want to delete this video?")) {
      deleteMutation.mutate();
    }
  };

  const handleInvalidateVideo = () => {
    queryClient.invalidateQueries({ queryKey: ["video", videoId] });
  };

  // Signed media URLs expire; refetch to get fresh ones (the player waits)
  const refreshVideo = () => refetch();

  const handleBackToVideos = () => {
    router.push("/videos");
  };

  return {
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
  };
}
