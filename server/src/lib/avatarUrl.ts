import { s3Configured } from "../config/aws.js";
import { getS3Url } from "../utils/s3.js";

/**
 * The URL a browser can load for a stored avatar. Uploaded avatars are kept
 * as "s3:<key>"; anything else (a Google profile picture) is already a URL.
 */
export async function resolveAvatarUrl(
  avatar: string | null
): Promise<string | null> {
  if (avatar && avatar.startsWith("s3:")) {
    // An avatar saved while S3 was set up must not break sign-in or video
    // lists once S3 is gone: show no picture instead
    if (!s3Configured) return null;
    return getS3Url(avatar.replace("s3:", ""), 86400).catch(() => null);
  }
  return avatar;
}
