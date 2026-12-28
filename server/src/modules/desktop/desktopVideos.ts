import { createHash } from "node:crypto";
import { env } from "../../config/env.js";

// Desktop create_video rules (contract v1 §2.5, §4.4). Pure so every
// rule is unit-tested.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_FIELDS = ["title", "visibility", "mime_type", "byte_size", "duration_ms"];
const MAX_TITLE_LENGTH = 255;
// C0 controls and DEL: no NUL, newline or escape in a title
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export interface DesktopVideoInput {
  title: string;
  visibility: "WORKSPACE";
  mimeType: "video/mp4";
  byteSize: number;
  durationMs: number;
}

export type DesktopVideoValidation =
  | { ok: true; input: DesktopVideoInput }
  | { ok: false; reason: "validation" | "too-large" };

// Stored lowercase, so the same key in another case is the same key
export function parseIdempotencyKey(header: unknown): string | null {
  if (typeof header !== "string" || !UUID.test(header)) return null;
  return header.toLowerCase();
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// byte_size only needs to be a positive integer: one past the safe range is
// a too-large video (413), not a malformed body
function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

// Strict: unknown fields are rejected. The size limit is checked last, so a
// bad body is always 400 before a big one is 413.
export function validateDesktopVideoBody(body: unknown): DesktopVideoValidation {
  const invalid = { ok: false, reason: "validation" } as const;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return invalid;
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((key) => !BODY_FIELDS.includes(key))) return invalid;

  if (typeof b.title !== "string") return invalid;
  // NFC first, so the same text typed on another platform hashes the same
  const title = b.title.normalize("NFC").trim();
  if (CONTROL_CHARS.test(title)) return invalid;
  // Counted in code points, so an emoji is one character, not two
  const length = [...title].length;
  if (length < 1 || length > MAX_TITLE_LENGTH) return invalid;
  if (b.visibility !== "WORKSPACE") return invalid;
  if (b.mime_type !== "video/mp4") return invalid;
  if (!isPositiveInteger(b.byte_size) || !isPositiveInt(b.duration_ms)) return invalid;

  if (b.byte_size > env.DESKTOP_MAX_VIDEO_BYTES) return { ok: false, reason: "too-large" };
  return {
    ok: true,
    input: {
      title,
      visibility: "WORKSPACE",
      mimeType: "video/mp4",
      byteSize: b.byte_size,
      durationMs: b.duration_ms,
    },
  };
}

// Fixed field order, so JSON key order and whitespace never change the hash
export function hashVideoBody(input: DesktopVideoInput): string {
  const canonical = JSON.stringify([
    input.title,
    input.visibility,
    input.mimeType,
    input.byteSize,
    input.durationMs,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}
