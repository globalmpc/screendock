"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, desktopApi } from "@/lib/api";
import { getToken, removeToken, setToken } from "@/lib/auth";

type Failure = "expired" | "company" | "retry";

const FAILURE_MESSAGES: Record<Failure, string> = {
  expired:
    "This link expired or was already used. Click Open video in the desktop app again.",
  company: "ScreenDock needs your company account. Sign in with it instead.",
  retry: "We couldn't open your video. Click Open video in the desktop app to try again.",
};

interface Switch {
  token: string;
  videoId: string;
  fromEmail: string;
  toEmail: string;
}

// Who a stored web token belongs to, read from its payload. Display only:
// the server still verifies every token
function tokenUser(token: string): { id: string; email: string } | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return typeof claims.id === "string" && typeof claims.email === "string"
      ? { id: claims.id, email: claims.email }
      : null;
  } catch {
    return null;
  }
}

function openVideo(token: string, videoId: string) {
  setToken(token);
  window.location.replace(`/videos/${encodeURIComponent(videoId)}`);
}

// the desktop app "Open video" landing (DEP-6): trades the one-time code in the URL for
// a browser session, then opens the video it was minted for
export default function DesktopOpenPage() {
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<Switch | null>(null);
  // The session this browser had before; parked so it can be kept or restored
  const previousToken = useRef<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Effects run twice in dev Strict Mode; the code is only read once
    if (started.current) return;
    started.current = true;

    // The code leaves the address bar and history before any request
    const code = new URLSearchParams(window.location.search).get("code");
    window.history.replaceState(null, "", "/desktop/open");

    // Park the old session before AuthProvider's effect runs, so a failing
    // getMe on it can't remove the token this page is about to store. Relies
    // on this page hydrating with the root layout: a loading.tsx above it
    // would delay this effect past AuthProvider's
    previousToken.current = getToken();
    removeToken();

    // Put the old session back once the exchange settles (AuthProvider has
    // checked the empty store by then), or if the tab goes away first
    const restore = () => {
      if (previousToken.current) setToken(previousToken.current);
      window.removeEventListener("pagehide", restore);
    };
    window.addEventListener("pagehide", restore);

    const fail = (reason: Failure) => {
      restore();
      setFailure(reason);
    };

    if (!code) {
      fail("expired");
      return;
    }
    desktopApi
      .exchangeOpenCode(code)
      .then((response) => {
        const { token, user, video_id } = response.data;
        restore();
        const previous = previousToken.current
          ? tokenUser(previousToken.current)
          : null;
        if (previous && previous.id !== user.id) {
          // Someone else's link must not silently swap this browser's account
          setPendingSwitch({
            token,
            videoId: video_id,
            fromEmail: previous.email,
            toEmail: user.email,
          });
          return;
        }
        openVideo(token, video_id);
      })
      .catch((error) => {
        if (error instanceof ApiError && error.status === 400) fail("expired");
        else if (error instanceof ApiError && error.status === 403) fail("company");
        else fail("retry");
      });
  }, []);

  // The old session is already back in storage
  const stay = () => window.location.replace("/");

  return (
    <div className="flex h-screen items-center justify-center bg-[#FAFAFA] px-4">
      {failure ? (
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <p className="text-sm font-medium text-foreground">
            {FAILURE_MESSAGES[failure]}
          </p>
          <Link
            href="/login"
            className="text-sm font-medium text-violet-600 hover:underline"
          >
            Go to login
          </Link>
        </div>
      ) : pendingSwitch ? (
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <p className="text-sm font-medium text-foreground">
            You&apos;re signed in as {pendingSwitch.fromEmail}. Switch to{" "}
            {pendingSwitch.toEmail} to open this video?
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() =>
                openVideo(pendingSwitch.token, pendingSwitch.videoId)
              }
              className="rounded-md bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700"
            >
              Switch
            </button>
            <button
              type="button"
              onClick={stay}
              className="rounded-md border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-foreground hover:bg-gray-50"
            >
              Stay as {pendingSwitch.fromEmail}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
          <p className="text-sm font-medium text-muted-foreground">
            Opening your video...
          </p>
        </div>
      )}
    </div>
  );
}
