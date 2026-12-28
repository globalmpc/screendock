import Link from "next/link";
import { Video, Sparkles } from "lucide-react";

interface DashboardHeroProps {
  isAdmin: boolean;
  userName: string;
}

export function DashboardHero({ isAdmin, userName }: DashboardHeroProps) {
  return (
    <div className="relative overflow-hidden rounded-2xl gradient-hero p-8 sm:p-10">
      <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/3" />
      <div className="absolute bottom-0 left-20 w-32 h-32 bg-white/5 rounded-full translate-y-1/2" />

      <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="h-4 w-4 text-violet-200" />
            <span className="text-sm font-medium text-violet-200">
              {isAdmin ? "Dashboard" : "Welcome"}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Welcome back, {userName}
          </h1>
          <p className="text-violet-200 text-base max-w-md">
            {isAdmin
              ? "Here's what's happening with your videos. Record, share, and collaborate."
              : "Record, share, and collaborate with your team."}
          </p>
        </div>
        <Link
          href="/record"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-semibold text-violet-700 shadow-lg shadow-black/10 hover:bg-violet-50 transition-all duration-200 hover:shadow-xl shrink-0"
        >
          <Video className="h-4 w-4" />
          Start Recording
        </Link>
      </div>
    </div>
  );
}
