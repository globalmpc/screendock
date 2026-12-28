import Link from "next/link";
import { Clapperboard, AlertTriangle, Video } from "lucide-react";

interface VideoProcessingPanelProps {
  status: string;
}

export function VideoProcessingPanel({ status }: VideoProcessingPanelProps) {
  if (status === "UPLOADING") {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-xl border border-amber-100 bg-amber-50">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100">
          <AlertTriangle className="h-6 w-6 text-amber-500" />
        </div>
        <div className="text-center">
          <p className="font-semibold text-amber-700">Upload was interrupted</p>
          <p className="mt-1 text-sm text-amber-600">
            The page was closed before the upload finished, so this recording
            was lost.
          </p>
        </div>
        <Link
          href="/record"
          className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200"
        >
          <Video className="h-4 w-4" />
          Record Again
        </Link>
      </div>
    );
  }

  if (status === "FAILED") {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-xl border border-red-100 bg-red-50">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100">
          <AlertTriangle className="h-6 w-6 text-red-500" />
        </div>
        <div className="text-center">
          <p className="font-semibold text-red-600">Processing failed</p>
          <p className="mt-1 text-sm text-red-500">
            Something went wrong while processing this video.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-5 rounded-xl border border-violet-100 bg-violet-50/60">
      <div className="relative">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100">
          <Clapperboard className="h-7 w-7 text-violet-600" />
        </div>
        <div className="absolute -bottom-1 -right-1 h-5 w-5 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600 bg-white" />
      </div>
      <div className="text-center">
        <p className="font-semibold text-violet-700">
          Optimizing your video for streaming...
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          This usually takes a moment — the page will update automatically
        </p>
      </div>
    </div>
  );
}
