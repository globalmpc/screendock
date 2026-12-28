// Server-side lookup for share-link previews (Open Graph tags and the
// generated preview image). Uses the API's lightweight preview endpoint,
// which never reveals non-public videos and doesn't count as a view.

export type SharePreview =
  | {
      isPublic: true;
      title: string;
      durationSeconds: number | null;
      thumbnailUrl: string | null;
    }
  | { isPublic: false };

// Server-to-server calls may use an internal URL; otherwise the public one
const API_BASE =
  process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

/** Returns the preview, or null when the video doesn't exist or the API is unreachable. */
export async function fetchSharePreview(shareId: string): Promise<SharePreview | null> {
  try {
    const response = await fetch(
      `${API_BASE}/api/share/${encodeURIComponent(shareId)}/preview`,
      // Never cached: a video made private must stop unfurling at once.
      // Sent without cookies or a token, so the API answers as for anyone.
      { cache: "no-store" },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { success: boolean; data: SharePreview };
    return body.success ? body.data : null;
  } catch {
    return null;
  }
}
