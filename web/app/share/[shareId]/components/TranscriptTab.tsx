import { FileText } from "lucide-react";
import type { Video } from "@/lib/api";
import { formatDuration } from "@/lib/utils";

interface TranscriptTabProps {
  transcript: Video["transcription"];
}

export function TranscriptTab({ transcript }: TranscriptTabProps) {
  if (!transcript) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <FileText className="h-8 w-8 text-gray-300 mb-2" />
        <p className="text-sm text-muted-foreground">No transcript available</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {transcript.segments.map((segment, index) => (
        <div key={index} className="flex gap-3 group">
          <span className="text-xs font-mono text-violet-500 w-10 shrink-0 pt-0.5">
            {formatDuration(segment.start)}
          </span>
          <p className="text-sm text-muted-foreground">{segment.text}</p>
        </div>
      ))}
    </div>
  );
}
