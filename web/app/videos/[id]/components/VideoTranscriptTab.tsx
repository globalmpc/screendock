"use client";

import { formatDuration } from "@/lib/utils";
import type { Video } from "@/lib/api";

interface VideoTranscriptTabProps {
  video: Video;
}

export function VideoTranscriptTab({ video }: VideoTranscriptTabProps) {
  if (!video.transcription) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center px-6">
        <div className="text-5xl mb-4">🎙️</div>
        <h3 className="text-base font-semibold text-foreground">
          Transcription is brewing...
        </h3>
        <p className="text-sm text-muted-foreground mt-2 max-w-xs">
          Our AI is meditating on your words. The transcript will appear here once the
          cosmic vibrations align.
        </p>
        <div className="mt-4 flex items-center gap-1.5 text-xs text-violet-500 font-medium bg-violet-50 rounded-full px-3 py-1.5">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-violet-400 animate-pulse" />
          Coming soon with AI magic
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {video.transcription.segments.map((seg, i) => (
        <div key={i} className="flex gap-3 group">
          <span className="text-xs font-mono text-violet-500 w-10 shrink-0 pt-0.5">
            {formatDuration(seg.start)}
          </span>
          <p className="text-sm text-muted-foreground">{seg.text}</p>
        </div>
      ))}
    </div>
  );
}
