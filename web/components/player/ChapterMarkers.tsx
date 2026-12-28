"use client";

import React from "react";
import { Play } from "lucide-react";
import { formatDuration } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";

interface Chapter {
  time: number;
  title: string;
}

interface ChapterMarkersProps {
  chapters: Chapter[];
  currentTime: number;
  onSeek: (time: number) => void;
}

export function ChapterMarkers({
  chapters,
  currentTime,
  onSeek,
}: ChapterMarkersProps) {
  if (chapters.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        No chapters available
      </div>
    );
  }

  const activeIndex = chapters.findIndex((ch, i) => {
    const next = chapters[i + 1];
    if (next) {
      return currentTime >= ch.time && currentTime < next.time;
    }
    return currentTime >= ch.time;
  });

  return (
    <ScrollArea className="h-[300px]">
      <div className="space-y-1 pr-4">
        {chapters.map((chapter, i) => {
          const isActive = i === activeIndex;

          return (
            <button
              key={i}
              className={cn(
                "w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors",
                isActive
                  ? "bg-primary/10 text-primary"
                  : "hover:bg-muted",
              )}
              onClick={() => onSeek(chapter.time)}
            >
              <div
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-md shrink-0",
                  isActive
                    ? "bg-primary text-white"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {isActive ? (
                  <Play className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <span className="text-xs font-medium">{i + 1}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{chapter.title}</p>
                <p className="text-xs text-muted-foreground">
                  {formatDuration(chapter.time)}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}
