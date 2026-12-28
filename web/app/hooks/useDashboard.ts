"use client";

import { useQuery } from "@tanstack/react-query";
import { videosApi, analyticsApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export function useDashboard() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const { data: videosData, isLoading: videosLoading } = useQuery({
    queryKey: ["videos", "recent"],
    queryFn: () => videosApi.list({ limit: 10, sort: "newest" }),
  });

  // Admins see workspace-wide numbers, not just their own videos
  const { data: overviewData, isLoading: overviewLoading } = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => analyticsApi.adminOverview(),
    enabled: isAdmin,
  });

  const videos = videosData?.data || [];
  const overview = overviewData?.data;

  const totalVideos = isAdmin
    ? overview?.totalVideos || 0
    : videosData?.pagination?.total || 0;
  const totalViews = isAdmin
    ? overview?.totalViews || 0
    : videos.reduce((sum, video) => sum + video.viewCount, 0);
  const storageUsed = isAdmin
    ? overview?.totalStorageBytes || 0
    : videos.reduce((sum, video) => sum + (Number(video.fileSize) || 0), 0);

  return {
    isAdmin,
    userName: user?.name?.split(" ")[0] || "there",
    videos,
    totalVideos,
    totalViews,
    storageUsed,
    videosLoading,
    statsLoading: isAdmin ? overviewLoading : videosLoading,
  };
}
