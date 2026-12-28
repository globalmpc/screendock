import { prisma } from "../../lib/prisma.js";
import type {
  AnalyticsOverview,
  StorageAnalytics,
  UsageAnalytics,
  VideoAnalytics,
} from "../../types/index.js";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const idx = Math.min(i, sizes.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(2)} ${sizes[idx]}`;
}

export async function findVideoForAnalytics(id: string) {
  return prisma.video.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      userId: true,
      viewCount: true,
    },
  });
}

export async function getVideoAnalytics(video: {
  id: string;
  title: string;
  viewCount: number;
}): Promise<VideoAnalytics> {
  const views = await prisma.videoView.findMany({
    where: { videoId: video.id },
    select: {
      userId: true,
      watchedSeconds: true,
      completionRate: true,
      createdAt: true,
    },
  });

  const uniqueViewers = new Set(views.map((v) => v.userId).filter(Boolean))
    .size;

  const avgWatchedSeconds =
    views.length > 0
      ? Math.round(
          views.reduce((sum, v) => sum + v.watchedSeconds, 0) / views.length
        )
      : 0;

  const avgCompletionRate =
    views.length > 0
      ? Math.round(
          (views.reduce((sum, v) => sum + v.completionRate, 0) /
            views.length) *
            100
        ) / 100
      : 0;

  const viewsByDate = new Map<string, number>();
  for (const view of views) {
    const date = view.createdAt.toISOString().split("T")[0] ?? "";
    viewsByDate.set(date, (viewsByDate.get(date) ?? 0) + 1);
  }

  const viewsOverTime = Array.from(viewsByDate.entries())
    .map(([date, viewsCount]) => ({ date, views: viewsCount }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    videoId: video.id,
    title: video.title,
    totalViews: video.viewCount,
    uniqueViewers,
    avgWatchedSeconds,
    avgCompletionRate,
    viewsOverTime,
  };
}

export async function getOverviewAnalytics(): Promise<AnalyticsOverview> {
  const [totalVideos, totalViewsResult, activeUsers, allVideos] =
    await Promise.all([
      prisma.video.count(),
      prisma.videoView.count(),
      prisma.user.count({
        where: {
          videos: { some: {} },
        },
      }),
      prisma.video.findMany({
        select: { fileSize: true },
      }),
    ]);

  const totalStorageBytes = allVideos.reduce(
    (sum, v) => sum + Number(v.fileSize ?? 0),
    0
  );

  const allViews = await prisma.videoView.findMany({
    select: { completionRate: true },
  });

  const avgCompletionRate =
    allViews.length > 0
      ? Math.round(
          (allViews.reduce((sum, v) => sum + v.completionRate, 0) /
            allViews.length) *
            100
        ) / 100
      : 0;

  return {
    totalVideos,
    totalViews: totalViewsResult,
    totalStorageBytes,
    totalStorageFormatted: formatBytes(totalStorageBytes),
    activeUsers,
    avgCompletionRate,
  };
}

export async function getStorageAnalytics(): Promise<StorageAnalytics> {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      videos: {
        select: { fileSize: true },
      },
    },
  });

  let totalBytes = 0;
  const byUser = users
    .map((u) => {
      const bytes = u.videos.reduce(
        (sum, v) => sum + Number(v.fileSize ?? 0),
        0
      );
      totalBytes += bytes;
      return {
        userId: u.id,
        userName: u.name,
        bytes,
        formatted: formatBytes(bytes),
        videoCount: u.videos.length,
      };
    })
    .filter((u) => u.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);

  return {
    totalBytes,
    formatted: formatBytes(totalBytes),
    byUser,
  };
}

export async function getUsageAnalytics(): Promise<UsageAnalytics> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [recentVideos, recentViews, creators] = await Promise.all([
    prisma.video.findMany({
      where: { createdAt: { gte: thirtyDaysAgo } },
      select: { createdAt: true },
    }),
    prisma.videoView.findMany({
      where: { createdAt: { gte: thirtyDaysAgo } },
      select: { createdAt: true },
    }),
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        _count: { select: { videos: true } },
        videos: {
          select: { viewCount: true },
        },
      },
      orderBy: {
        videos: { _count: "desc" },
      },
      take: 10,
    }),
  ]);

  const recordingsByDate = new Map<string, number>();
  for (const video of recentVideos) {
    const date = video.createdAt.toISOString().split("T")[0] ?? "";
    recordingsByDate.set(date, (recordingsByDate.get(date) ?? 0) + 1);
  }

  const viewsByDate = new Map<string, number>();
  for (const view of recentViews) {
    const date = view.createdAt.toISOString().split("T")[0] ?? "";
    viewsByDate.set(date, (viewsByDate.get(date) ?? 0) + 1);
  }

  const recordingsPerDay = Array.from(recordingsByDate.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const viewsPerDay = Array.from(viewsByDate.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const topCreators = creators.map((c) => ({
    userId: c.id,
    userName: c.name,
    videoCount: c._count.videos,
    totalViews: c.videos.reduce((sum, v) => sum + v.viewCount, 0),
  }));

  return {
    recordingsPerDay,
    viewsPerDay,
    topCreators,
  };
}
