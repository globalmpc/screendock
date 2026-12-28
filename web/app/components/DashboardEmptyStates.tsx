import Link from "next/link";
import { Play, Video } from "lucide-react";

export function RecentVideosEmptyState() {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-16">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100 mb-5">
        <Play className="h-7 w-7 text-violet-600 ml-0.5" />
      </div>
      <p className="text-lg font-semibold text-foreground">No videos yet</p>
      <p className="text-sm text-muted-foreground mt-1 mb-5 max-w-sm text-center">
        Record your first video to get started. It only takes a few seconds.
      </p>
      <Link
        href="/record"
        className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200"
      >
        <Video className="h-4 w-4" />
        Record Now
      </Link>
    </div>
  );
}
