"use client";

import { useSharedVideo } from "../hooks/useSharedVideo";
import { ShareHeader } from "./ShareHeader";
import { ShareSkeleton } from "./ShareSkeleton";
import { PasswordGate } from "./PasswordGate";
import { ShareAccessGate } from "./ShareAccessGate";
import { VideoNotFound } from "./VideoNotFound";
import { CompanyAccountRequired } from "./CompanyAccountRequired";
import { VideoPlayerSection } from "./VideoPlayerSection";
import { VideoInfoCard } from "./VideoInfoCard";
import { AiSummaryCard } from "./AiSummaryCard";
import { ShareSidebar } from "./ShareSidebar";

interface SharedVideoViewProps {
  shareId: string;
}

export function SharedVideoView({ shareId }: SharedVideoViewProps) {
  const {
    video,
    isLoading,
    isOwner,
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
  } = useSharedVideo(shareId);

  // While the browser heads to Google sign-in, keep showing the skeleton
  if (isLoading || isRedirectingToSignIn) {
    return <ShareSkeleton />;
  }

  if (accessDenied) {
    return <ShareAccessGate reason={accessDenied} />;
  }

  if (isPasswordRequired) {
    return (
      <PasswordGate
        password={password}
        error={passwordError}
        onPasswordChange={setPassword}
        onSubmit={submitPassword}
      />
    );
  }

  if (isCompanyAccountRequired) {
    return (
      <CompanyAccountRequired
        onTryAnotherAccount={signInWithAnotherAccount}
      />
    );
  }

  if (!video) {
    return <VideoNotFound />;
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA]">
      <ShareHeader />

      <div className="px-4 py-6 sm:px-8">
        <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
          <div className="min-w-0 space-y-5">
            <VideoPlayerSection
              video={video}
              uploadState={uploadState}
              onTimeUpdate={setCurrentTime}
              onSourceExpired={refreshVideo}
            />
            <VideoInfoCard
              video={video}
              currentTime={currentTime}
              isOwner={isOwner}
              onVideoUpdated={invalidateVideo}
            />
            <AiSummaryCard video={video} />
          </div>

          <div className="self-start lg:sticky lg:top-6">
            <ShareSidebar video={video} />
          </div>
        </div>
      </div>
    </div>
  );
}
