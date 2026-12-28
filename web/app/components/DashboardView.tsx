"use client";

import { useDashboard } from "../hooks/useDashboard";
import { DashboardHero } from "./DashboardHero";
import { DashboardStats } from "./DashboardStats";
import { VideoCarousel } from "./VideoCarousel";
import { RecentVideosEmptyState } from "./DashboardEmptyStates";

export function DashboardView() {
  const {
    isAdmin,
    userName,
    videos,
    totalVideos,
    totalViews,
    storageUsed,
    videosLoading,
    statsLoading,
  } = useDashboard();

  return (
    <div className="space-y-8 animate-fade-in p-[20px] container">
      <DashboardHero isAdmin={isAdmin} userName={userName} />

      {isAdmin && (
        <DashboardStats
          totalVideos={totalVideos}
          totalViews={totalViews}
          storageUsed={storageUsed}
          loading={statsLoading}
        />
      )}

      <VideoCarousel
        title="Recent Videos"
        seeAllHref="/videos"
        isLoading={videosLoading}
        videos={videos}
        emptyState={<RecentVideosEmptyState />}
      />
    </div>
  );
}
