"use client";

import React from "react";
import type { Video } from "@/lib/api";
import { VideoCard } from "./VideoCard";

interface VideoGridProps {
  videos: Video[];
}

export function VideoGrid({ videos }: VideoGridProps) {
  const videoList = Array.isArray(videos) ? videos : [];
  return (
    <div className="grid gap-6 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {videoList.map((video) => (
        <VideoCard key={video.id} video={video} />
      ))}
    </div>
  );
}
