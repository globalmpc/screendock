// Uploads are trusted by their bytes, never by the name or type the client
// sends: a video must start like a WebM or MP4 file and an image like a PNG,
// JPEG, GIF or WebP file, so the app cannot be used to hand out programs or
// web pages behind a share link.
import { Readable } from "node:stream";

export type VideoType = "video/webm" | "video/mp4";
export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

// Enough bytes for every signature below
export const SIGNATURE_BYTES = 16;

export function sniffVideo(head: Buffer): VideoType | null {
  // WebM/Matroska: EBML header
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return "video/webm";
  // MP4/QuickTime: `ftyp` box right after the 4-byte box size
  if (head.length >= 8 && head.subarray(4, 8).toString("latin1") === "ftyp") return "video/mp4";
  return null;
}

export function sniffImage(head: Buffer): ImageType | null {
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head.length >= 6 && /^GIF8[79]a$/.test(head.subarray(0, 6).toString("latin1"))) return "image/gif";
  if (
    head.length >= 12 &&
    head.subarray(0, 4).toString("latin1") === "RIFF" &&
    head.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export const VIDEO_EXTENSION: Record<VideoType, string> = {
  "video/webm": "webm",
  "video/mp4": "mp4",
};

// The browser's declared type, reduced to one we store ("video/webm;
// codecs=vp9" → "video/webm"); anything else is refused
export function allowedVideoType(declared: unknown): VideoType | null {
  if (typeof declared !== "string") return null;
  const base = (declared.split(";")[0] ?? "").trim().toLowerCase();
  return base === "video/webm" || base === "video/mp4" ? base : null;
}

const SAFE_SERVED_TYPES = new Set([
  "video/webm",
  "video/mp4",
  "video/quicktime",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "audio/mpeg",
]);

// Media we proxy is sent only as a media type; anything else (an old file,
// a type set elsewhere) goes out as a plain download that no browser runs
export function safeServedType(contentType: string | null | undefined): string {
  const base = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return SAFE_SERVED_TYPES.has(base) ? base : "application/octet-stream";
}

// Reads the first `bytes` of a stream and hands back a stream that still
// yields everything, so the head can be checked before anything is stored
export async function peekStream(
  source: Readable,
  bytes: number = SIGNATURE_BYTES
): Promise<{ head: Buffer; stream: Readable }> {
  const iterator = source[Symbol.asyncIterator]();
  const taken: Buffer[] = [];
  let length = 0;
  let done = false;
  while (length < bytes) {
    const next = await iterator.next();
    if (next.done) {
      done = true;
      break;
    }
    const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    taken.push(chunk);
    length += chunk.length;
  }
  const first = Buffer.concat(taken);
  async function* replay() {
    if (first.length > 0) yield first;
    if (done) return;
    while (true) {
      const next = await iterator.next();
      if (next.done) return;
      yield next.value as Buffer;
    }
  }
  return { head: first.subarray(0, bytes), stream: Readable.from(replay(), { objectMode: false }) };
}
