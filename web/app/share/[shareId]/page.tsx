import type { Metadata } from "next";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import { formatDuration } from "@/lib/utils";
import { fetchSharePreview } from "./sharePreview";
import { SharedVideoView } from "./components/SharedVideoView";

interface SharedVideoPageProps {
  params: { shareId: string };
}

// Link previews for Slack, KakaoTalk, etc. The preview image itself comes
// from ./opengraph-image.tsx. Share pages are never indexed by search engines.
// NFR-2: the preview call is anonymous, so only ANYONE_WITH_LINK videos get a
// real title; WORKSPACE, PRIVATE and PASSWORD get the generic copy below.
export async function generateMetadata({
  params,
}: SharedVideoPageProps): Promise<Metadata> {
  const preview = await fetchSharePreview(params.shareId);
  const url = `/share/${params.shareId}`;

  let title: string;
  let description: string;
  if (preview?.isPublic) {
    title = preview.title;
    // Never the owner's name, even for link-open videos
    const byline = preview.durationSeconds
      ? `${formatDuration(preview.durationSeconds)} video`
      : "Video";
    description = `${byline} · Watch on ScreenDock — the free screen recorder with AI notes.`;
  } else if (preview) {
    // Private, workspace-only, or password-protected: reveal nothing
    title = "A video shared on ScreenDock";
    description = "This video is only available to people with access.";
  } else {
    title = "Video not found";
    description = "This ScreenDock video may have been deleted or moved.";
  }

  return {
    metadataBase: new URL(SITE_URL),
    title: `${title} | ${SITE_NAME}`,
    description,
    alternates: { canonical: url },
    robots: { index: false, follow: false },
    openGraph: {
      type: "video.other",
      url,
      siteName: SITE_NAME,
      title,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default function SharedVideoPage({ params }: SharedVideoPageProps) {
  return <SharedVideoView shareId={params.shareId} />;
}
