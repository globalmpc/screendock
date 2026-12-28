"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import type { ShareAccessDenied } from "../hooks/useSharedVideo";

interface ShareAccessGateProps {
  reason: ShareAccessDenied;
}

const COPY: Record<ShareAccessDenied, { title: string; message: string }> = {
  "no-access": {
    title: "You don't have access",
    message: "Ask the person who shared this video to give you access.",
  },
};

export function ShareAccessGate({ reason }: ShareAccessGateProps) {
  const { title, message } = COPY[reason];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-soft text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 mx-auto mb-5">
          <Lock className="h-6 w-6 text-violet-600" />
        </div>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground mt-1 mb-6">{message}</p>
        <Link
          href="/"
          className="flex h-10 w-full items-center justify-center rounded-xl border border-gray-200 text-sm font-semibold hover:bg-gray-50 transition-colors"
        >
          Go to ScreenDock
        </Link>
      </div>
    </div>
  );
}
