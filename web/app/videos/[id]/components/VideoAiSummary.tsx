"use client";

import { formatDuration } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Video } from "@/lib/api";

interface VideoAiSummaryProps {
  video: Video;
}

export function VideoAiSummary({ video }: VideoAiSummaryProps) {
  if (!video.summary && !video.keyPoints && !video.chapters) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">AI Summary</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {video.summary && (
          <p className="text-sm text-muted-foreground">{video.summary}</p>
        )}

        {video.keyPoints && video.keyPoints.length > 0 && (
          <div>
            <p className="text-sm font-medium mb-2">Key Points</p>
            <ul className="space-y-1">
              {video.keyPoints.map((point, i) => (
                <li
                  key={i}
                  className="text-sm text-muted-foreground flex items-start gap-2"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
                  {point}
                </li>
              ))}
            </ul>
          </div>
        )}

        {video.chapters && video.chapters.length > 0 && (
          <div>
            <p className="text-sm font-medium mb-2">Chapters</p>
            <div className="space-y-1">
              {video.chapters.map((ch, i) => (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatDuration(ch.time)}
                  </span>
                  <span>{ch.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
