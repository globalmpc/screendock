"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, sharingApi, videosApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUploadStore } from "@/lib/uploadStore";
import { isSafeShareId } from "@/lib/returnTo";
import { buildSignInUrl } from "@/lib/googleSignIn";

// SIGN_IN_REQUIRED is handled by the Google sign-in redirect below. A signed-in
// viewer the rule refuses gets one neutral page: the reply never says whether
// the video is private or workspace-only.
export type ShareAccessDenied = "no-access";

const ACCESS_DENIED_BY_CODE: Record<string, ShareAccessDenied> = {
  VIDEO_FORBIDDEN: "no-access",
};

export function useSharedVideo(shareId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const hasRedirectedToSignIn = useRef(false);
  const [password, setPassword] = useState("");
  const [submittedPassword, setSubmittedPassword] = useState<
    string | undefined
  >(undefined);
  const [currentTime, setCurrentTime] = useState(0);

  const activeUpload = useUploadStore((store) => store.activeUpload);
  const clearUpload = useUploadStore((store) => store.clearUpload);

  const { data, isLoading, error, refetch } = useQuery({
    // Keyed by viewer too, so signing in re-checks workspace-only access
    queryKey: ["shared-video", shareId, submittedPassword, user?.id],
    queryFn: () => sharingApi.getByShareId(shareId, submittedPassword),
    retry: false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => {
      const sharedVideo = query.state.data?.data;
      if (!sharedVideo) return false;

      const isStillProcessing =
        !sharedVideo.playbackUrl && sharedVideo.status !== "FAILED";
      if (isStillProcessing) return 1000;

      // Keep polling while the background optimization runs so the seek
      // preview sprite and the optimized MP4 arrive without a refresh
      const videoAgeMs =
        Date.now() - new Date(sharedVideo.createdAt).getTime();
      const isAwaitingOptimization =
        sharedVideo.isDriveVideo &&
        sharedVideo.mimeType.startsWith("video/webm") &&
        videoAgeMs < 30 * 60 * 1000;
      return isAwaitingOptimization ? 5000 : false;
    },
  });

  const video = data?.data;
  // Read through a ref so the hourly pass refresh never re-records a view
  const sharePassRef = useRef<string | undefined>(undefined);
  sharePassRef.current = video?.sharePass;
  const isOwner = Boolean(user && video && user.id === video.userId);
  const uploadState =
    video && activeUpload?.videoId === video.id ? activeUpload : null;

  useEffect(() => {
    if (uploadState?.status !== "done") return;
    queryClient.invalidateQueries({ queryKey: ["shared-video", shareId] });
    clearUpload();
  }, [uploadState?.status, shareId, queryClient, clearUpload]);

  useEffect(() => {
    if (video?.id && !isOwner) {
      videosApi
        .recordView(
          video.id,
          { watchedSeconds: 0, completionRate: 0 },
          sharePassRef.current,
        )
        .catch(() => {});
    }
  }, [video?.id, isOwner]);

  const errorCode = error instanceof ApiError ? error.code : undefined;
  const isPasswordRequired =
    !video &&
    (errorCode === "PASSWORD_REQUIRED" ||
      errorCode === "INCORRECT_PASSWORD" ||
      errorCode === "TOO_MANY_ATTEMPTS");
  // Shown on the password form: a wrong guess, or the server's wait message
  const passwordError =
    errorCode === "INCORRECT_PASSWORD"
      ? "Wrong password. Try again."
      : errorCode === "TOO_MANY_ATTEMPTS" && error instanceof Error
        ? error.message
        : null;

  // The server sends a failed company sign-in back here with ?signin=failed.
  // Never auto-redirect in that case, otherwise a non-company account would
  // bounce between Google and this page forever.
  const signInFailed = searchParams?.get("signin") === "failed";
  const canSignInHere = isSafeShareId(shareId);
  const needsSignIn = !video && errorCode === "SIGN_IN_REQUIRED";
  const isRedirectingToSignIn = needsSignIn && !signInFailed && canSignInHere;
  const isCompanyAccountRequired =
    canSignInHere && needsSignIn && signInFailed;

  useEffect(() => {
    if (!isRedirectingToSignIn || hasRedirectedToSignIn.current) return;
    hasRedirectedToSignIn.current = true;
    // replace(), not assign(): this automatic hop leaves no history entry, so
    // Back from Google skips the share page instead of bouncing to Google again
    // Google, or the sign-in page on a server without Google sign-in
    buildSignInUrl(`/share/${shareId}`).then((url) =>
      window.location.replace(url),
    );
  }, [isRedirectingToSignIn, shareId]);

  // Safety net: with replace() this page normally leaves history, but if a
  // browser still restores it from the back/forward cache with the guard set,
  // it would sit on the skeleton forever. Reset the guard and load it fresh.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !hasRedirectedToSignIn.current) return;
      hasRedirectedToSignIn.current = false;
      window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // A user click: a normal navigation, so Back returns to this page
  const signInWithAnotherAccount = () => {
    if (!canSignInHere) return;
    buildSignInUrl(`/share/${shareId}`).then((url) =>
      window.location.assign(url),
    );
  };

  // Why the API refused to show this video (null when it didn't)
  const accessDenied: ShareAccessDenied | null =
    !video && error instanceof ApiError && error.status === 403
      ? ACCESS_DENIED_BY_CODE[error.code ?? ""] ?? null
      : null;

  const submitPassword = () => {
    if (password.trim()) {
      setSubmittedPassword(password.trim());
    }
  };

  const invalidateVideo = () => {
    queryClient.invalidateQueries({ queryKey: ["shared-video", shareId] });
  };

  // Signed media URLs expire; same query, so the submitted password is
  // reused (the player waits for it)
  const refreshVideo = () => refetch();

  return {
    video,
    isLoading,
    isOwner,
    // Signed-out viewers see "try ScreenDock" prompts; existing users don't
    isGuest: !user,
    uploadState,
    isPasswordRequired,
    passwordError,
    isRedirectingToSignIn,
    isCompanyAccountRequired,
    signInWithAnotherAccount,
    accessDenied,
    password,
    setPassword,
    submitPassword,
    currentTime,
    setCurrentTime,
    invalidateVideo,
    refreshVideo,
  };
}
