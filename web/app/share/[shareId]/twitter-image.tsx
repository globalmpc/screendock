import { renderSharePreviewImage } from "./opengraph-image";

// Same preview card as the Open Graph image, for X/Twitter cards.
export const alt = "Video shared on ScreenDock";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function TwitterImage({ params }: { params: { shareId: string } }) {
  return renderSharePreviewImage(params.shareId);
}
