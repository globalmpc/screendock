import { getCloudfrontSignedUrl, s3Configured } from "../config/aws.js";
import { getS3Url } from "./s3.js";
import { env } from "../config/env.js";
import { signDriveStreamUrl, type StreamSignedVideo } from "../lib/streamUrl.js";

export async function generateSignedUrl(
  resourceKey: string,
  expiresInSeconds: number = 7200
): Promise<string> {
  if (
    env.CLOUDFRONT_DOMAIN &&
    env.CLOUDFRONT_KEY_PAIR_ID &&
    env.CLOUDFRONT_PRIVATE_KEY
  ) {
    return getCloudfrontSignedUrl(resourceKey, expiresInSeconds);
  }

  // Use S3 presigned URL when CloudFront is not configured
  return getS3Url(resourceKey, expiresInSeconds);
}

// `video` is the video the image belongs to: a Drive image URL is bound to
// that video's access settings
export async function generateThumbnailUrl(
  thumbnailKey: unknown,
  video: StreamSignedVideo
): Promise<string | null> {
  // Keys can come from JSON columns (preview sprite): anything but a
  // non-empty string is treated as no key
  if (typeof thumbnailKey !== "string" || !thumbnailKey) {
    return null;
  }

  // Drive files go through the signed stream route, never as raw file IDs
  if (thumbnailKey.startsWith("gdrive:")) {
    return signDriveStreamUrl(thumbnailKey.replace("gdrive:", ""), video);
  }

  // An S3 key on a server without S3 has no URL: show no thumbnail
  if (!s3Configured) return null;

  return generateSignedUrl(thumbnailKey, 86400);
}

export async function generatePlaybackUrl(
  processedKey: string | null,
  originalKey: string
): Promise<string> {
  const key = processedKey ?? originalKey;
  return generateSignedUrl(key, 7200);
}
