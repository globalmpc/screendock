"use client";

import { formatDuration } from "@/lib/utils";
import type { Video } from "@/lib/api";

interface VideoSummaryTabProps {
  video: Video;
}

export function VideoSummaryTab({ video }: VideoSummaryTabProps) {
  if (!video.summary) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center px-6">
        <div className="text-5xl mb-4">✨</div>
        <h3 className="text-base font-semibold text-foreground">
          Summary loading from the universe...
        </h3>
        <p className="text-sm text-muted-foreground mt-2 max-w-xs">
          Our AI guru is watching your video with deep focus. Key points, chapters, and
          wisdom will manifest here shortly.
        </p>
        <div className="mt-4 flex items-center gap-1.5 text-xs text-violet-500 font-medium bg-violet-50 rounded-full px-3 py-1.5">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-violet-400 animate-pulse" />
          AI enlightenment in progress
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-2">
          Summary
        </h4>
        <p className="text-sm">{video.summary}</p>
      </div>
      {video.keyPoints && video.keyPoints.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-2">
            Key Points
          </h4>
          <ul className="space-y-1.5">
            {video.keyPoints.map((point, i) => (
              <li key={i} className="text-sm flex items-start gap-2">
                <span className="text-violet-500 mt-1 shrink-0">•</span>
                {point}
              </li>
            ))}
          </ul>
        </div>
      )}
      {video.chapters && video.chapters.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-2">
            Chapters
          </h4>
          <div className="space-y-1.5">
            {video.chapters.map((ch, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="font-mono text-xs text-violet-500 w-10">
                  {formatDuration(ch.time)}
                </span>
                <span>{ch.title}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
