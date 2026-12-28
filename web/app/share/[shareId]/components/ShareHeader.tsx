"use client";

import Link from "next/link";
import { Video, Link2 } from "lucide-react";
import { toast } from "sonner";

export function ShareHeader() {
  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied to clipboard!");
    } catch {
      toast.error("Could not copy the link");
    }
  };

  return (
    <header className="border-b border-gray-100 bg-white px-4 py-3 sm:px-8">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="flex items-center gap-2 transition-opacity hover:opacity-80"
          aria-label="Go to ScreenDock home"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500">
            <Video className="h-4 w-4 text-white" />
          </div>
          <span className="text-lg font-bold tracking-tight">
            Screen<span className="text-violet-600">Dock</span>
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <button
            onClick={copyShareLink}
            className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-purple transition-all duration-200 hover:bg-violet-700"
          >
            <Link2 className="h-4 w-4" />
            <span>Copy link</span>
          </button>
        </div>
      </div>
    </header>
  );
}
