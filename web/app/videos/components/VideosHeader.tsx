import Link from "next/link";
import { Video } from "lucide-react";

interface VideosHeaderProps {
  total: number;
}

export function VideosHeader({ total }: VideosHeaderProps) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My Videos</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {total} videos in your library
        </p>
      </div>
      <Link
        href="/record"
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200 shrink-0"
      >
        <Video className="h-4 w-4" />
        Record
      </Link>
    </div>
  );
}
