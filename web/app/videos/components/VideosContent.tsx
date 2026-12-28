"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Video, Film, Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { VideoGrid } from "@/components/video/VideoGrid";
import { VideoCard } from "@/components/video/VideoCard";
import type { Video as VideoType } from "@/lib/api";
import type { VideosView } from "../hooks/useVideosLibrary";

interface VideosContentProps {
  videos: VideoType[];
  isLoading: boolean;
  view: VideosView;
  search: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}

interface LoadMoreSentinelProps {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}

function LoadMoreSentinel({
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: LoadMoreSentinelProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) {
          onLoadMore();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  if (!hasNextPage && !isFetchingNextPage) return null;

  return (
    <div ref={sentinelRef} className="flex items-center justify-center py-8">
      {isFetchingNextPage && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
          Loading more videos...
        </div>
      )}
    </div>
  );
}

export function VideosContent({
  videos,
  isLoading,
  view,
  search,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: VideosContentProps) {
  if (isLoading) {
    return (
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i}>
            <Skeleton className="aspect-video w-full rounded-xl" />
            <div className="mt-3 space-y-2">
              <Skeleton className="h-4 w-3/4 rounded-lg" />
              <Skeleton className="h-3 w-1/2 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-20">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100 mb-5">
          <Film className="h-7 w-7 text-violet-600" />
        </div>
        <p className="text-lg font-semibold text-foreground">No videos found</p>
        <p className="text-sm text-muted-foreground mt-1.5 mb-6 max-w-sm text-center">
          {search
            ? "Try adjusting your search or filters"
            : "Record or upload your first video to get started"}
        </p>
        <Link
          href="/record"
          className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200"
        >
          <Video className="h-4 w-4" />
          Record a Video
        </Link>
      </div>
    );
  }

  if (view === "grid") {
    return (
      <>
        <VideoGrid videos={videos} />
        <LoadMoreSentinel
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          onLoadMore={onLoadMore}
        />
      </>
    );
  }

  return (
    <>
      <div className="space-y-4">
        {videos.map((video) => (
          <div key={video.id} className="max-w-md">
            <VideoCard video={video} />
          </div>
        ))}
      </div>
      <LoadMoreSentinel
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </>
  );
}
