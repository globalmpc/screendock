import { ImageResponse } from "next/og";
import { formatDuration } from "@/lib/utils";
import { fetchSharePreview } from "./sharePreview";

// Preview image for shared video links (Slack, KakaoTalk, …): the video's
// thumbnail with a play button, the ScreenDock badge, and the duration.
// Non-public videos get a branded "sign in to watch" card that reveals
// nothing. The title isn't drawn here — chat apps already show og:title as
// text, and the image renderer has no Hangul font for Korean titles.
export const alt = "Video shared on ScreenDock";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Inline the thumbnail so a slow or failed fetch can fall back to the card
async function loadThumbnail(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const type = (response.headers.get("content-type") ?? "").split(";")[0];
    if (type !== "image/jpeg" && type !== "image/png") return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

function PlayIcon({ size: px, color }: { size: number; color: string }) {
  return (
    <svg width={px} height={px} viewBox="0 0 24 24" style={{ marginLeft: px * 0.12 }}>
      <path d="M8 5v14l11-7z" fill={color} />
    </svg>
  );
}

export async function renderSharePreviewImage(shareId: string) {
  const preview = await fetchSharePreview(shareId);
  const isPublic = preview?.isPublic === true;
  const thumbnail =
    preview?.isPublic && preview.thumbnailUrl ? await loadThumbnail(preview.thumbnailUrl) : null;
  const duration =
    preview?.isPublic && preview.durationSeconds ? formatDuration(preview.durationSeconds) : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          fontFamily: "sans-serif",
          background: "linear-gradient(135deg, #2a2152 0%, #1e1745 55%, #130f2e 100%)",
        }}
      >
        {thumbnail && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbnail}
            alt=""
            width={1200}
            height={630}
            style={{ position: "absolute", top: 0, left: 0, width: 1200, height: 630, objectFit: "cover" }}
          />
        )}
        {/* bottom shade keeps the badge readable on any thumbnail */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: "flex",
            background: thumbnail
              ? "linear-gradient(180deg, rgba(19,15,46,0) 45%, rgba(19,15,46,0.7) 100%)"
              : "radial-gradient(circle at 50% 40%, rgba(139,92,246,0.35), rgba(19,15,46,0) 60%)",
          }}
        />

        {/* centre: play button (public) or lock + message (no access) */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              width: 150,
              height: 150,
              borderRadius: 999,
              background: "rgba(255,255,255,0.96)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 24px 60px rgba(0,0,0,0.35)",
            }}
          >
            {isPublic ? (
              <PlayIcon size={66} color="#7c3aed" />
            ) : (
              <svg width={62} height={62} viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth={2.2}>
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            )}
          </div>
          {!isPublic && (
            <div style={{ display: "flex", marginTop: 34, fontSize: 40, color: "#ffffff", textShadow: "1px 0 0 #ffffff" }}>
              {preview ? "Sign in to watch this video" : "This video isn't available"}
            </div>
          )}
        </div>

        {/* bottom bar: brand badge + duration */}
        <div
          style={{
            position: "absolute",
            left: 48,
            right: 48,
            bottom: 40,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "12px 24px 12px 12px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.96)",
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "linear-gradient(135deg, #8b5cf6, #6366f1)",
              }}
            >
              <PlayIcon size={24} color="#ffffff" />
            </div>
            <div style={{ display: "flex", marginLeft: 14, fontSize: 30, color: "#171331", textShadow: "1px 0 0 #171331" }}>
              Screen<span style={{ color: "#7c3aed", textShadow: "1px 0 0 #7c3aed" }}>Dock</span>
            </div>
          </div>
          {duration && (
            <div
              style={{
                display: "flex",
                padding: "10px 20px",
                borderRadius: 14,
                fontSize: 30,
                color: "#ffffff",
                background: "rgba(0,0,0,0.65)",
                textShadow: "1px 0 0 #ffffff",
              }}
            >
              {duration}
            </div>
          )}
        </div>
      </div>
    ),
    size,
  );
}

export default async function OpengraphImage({ params }: { params: { shareId: string } }) {
  return renderSharePreviewImage(params.shareId);
}
