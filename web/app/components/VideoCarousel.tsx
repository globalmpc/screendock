"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import type { Video } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { VideoCard } from "@/components/video/VideoCard";

interface VideoCarouselProps {
  title: string;
  seeAllHref: string;
  isLoading: boolean;
  videos: Video[];
  emptyState: ReactNode;
}

export function VideoCarousel({
  title,
  seeAllHref,
  isLoading,
  videos,
  emptyState,
}: VideoCarouselProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    setCanScrollLeft(container.scrollLeft > 4);
    setCanScrollRight(
      container.scrollLeft + container.clientWidth < container.scrollWidth - 4,
    );
  }, []);

  useEffect(() => {
    updateScrollState();
    window.addEventListener("resize", updateScrollState);
    return () => window.removeEventListener("resize", updateScrollState);
  }, [updateScrollState, videos.length, isLoading]);

  const scrollByDirection = (direction: 1 | -1) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollBy({
      left: direction * container.clientWidth * 0.8,
      behavior: "smooth",
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <Link
          href={seeAllHref}
          className="flex items-center gap-1 text-sm font-medium text-violet-600 hover:text-violet-700 transition-colors"
        >
          See all
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {isLoading ? (
        <div className="flex gap-5 overflow-x-auto pb-4 scrollbar-hide">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="min-w-[300px]">
              <Skeleton className="aspect-video w-full rounded-xl" />
              <div className="mt-3 space-y-2">
                <Skeleton className="h-4 w-3/4 rounded-lg" />
                <Skeleton className="h-3 w-1/2 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      ) : videos.length === 0 ? (
        emptyState
      ) : (
        <div className="relative">
          {canScrollLeft && (
            <button
              onClick={() => scrollByDirection(-1)}
              aria-label="Scroll left"
              className="absolute -left-4 top-[84px] z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-md hover:bg-gray-50 hover:text-violet-600 transition-all duration-200"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <div
            ref={scrollContainerRef}
            onScroll={updateScrollState}
            className="flex gap-5 overflow-x-auto pb-4 scrollbar-hide"
          >
            {videos.map((video) => (
              <div key={video.id} className="min-w-[300px] max-w-[300px]">
                <VideoCard video={video} />
              </div>
            ))}
          </div>
          {canScrollRight && (
            <button
              onClick={() => scrollByDirection(1)}
              aria-label="Scroll right"
              className="absolute -right-4 top-[84px] z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-md hover:bg-gray-50 hover:text-violet-600 transition-all duration-200"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
