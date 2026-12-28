import type { FastifyRequest } from "fastify";
import { sniffImage, SIGNATURE_BYTES, type ImageType } from "./fileSignature.js";

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const THUMBNAIL_MAX_BYTES = 5 * 1024 * 1024;

export type ImageUpload =
  | { ok: true; buffer: Buffer; type: ImageType }
  | { ok: false; status: 400 | 413 | 415; code: string; error: string };

// One small image from a multipart request: refused when it is missing, over
// `maxBytes` (never held in memory past the limit) or not really a PNG, JPEG,
// GIF or WebP file, whatever its name or declared type says
export async function readImageUpload(
  request: FastifyRequest,
  maxBytes: number
): Promise<ImageUpload> {
  const data = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
  if (!data) {
    return { ok: false, status: 400, code: "NO_FILE", error: "No file uploaded" };
  }
  const chunks: Buffer[] = [];
  for await (const chunk of data.file) {
    chunks.push(chunk as Buffer);
  }
  if (data.file.truncated) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return { ok: false, status: 413, code: "FILE_TOO_LARGE", error: `Images can be at most ${mb} MB` };
  }
  const buffer = Buffer.concat(chunks);
  const type = sniffImage(buffer.subarray(0, SIGNATURE_BYTES));
  if (!type) {
    return {
      ok: false,
      status: 415,
      code: "UNSUPPORTED_MEDIA",
      error: "Only PNG, JPEG, GIF or WebP images are accepted",
    };
  }
  return { ok: true, buffer, type };
}
