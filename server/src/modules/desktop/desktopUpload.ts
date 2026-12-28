import { Transform } from "node:stream";
import type { Readable } from "node:stream";
import { env } from "../../config/env.js";

// Desktop upload and get_status rules (contract v1 §4.5, §4.6). Pure
// (apart from the stream helpers) so every rule is unit-tested.

export type DesktopVideoStatus = "processing" | "ready" | "failed";

// Internal states never leave the server (contract §4.6)
export function mapVideoStatus(status: string): DesktopVideoStatus {
  if (status === "READY") return "ready";
  if (status === "FAILED") return "failed";
  return "processing";
}

const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A malformed id is a 404, never a database error
export function isVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID.test(value);
}

export type UploadHeaderCheck =
  | { ok: true; contentLength: number }
  | { ok: false; status: 400 | 413 | 415; code: string; message: string };

// Steps 3-5 of the upload check order: type, then length, then size match
export function checkUploadHeaders(
  headers: { "content-type"?: unknown; "content-length"?: unknown },
  expectedSize: bigint | null,
  maxBytes: number = env.DESKTOP_MAX_VIDEO_BYTES
): UploadHeaderCheck {
  const type = headers["content-type"];
  const mediaType =
    typeof type === "string" ? (type.split(";")[0] ?? "").trim().toLowerCase() : "";
  if (mediaType !== "video/mp4") {
    return { ok: false, status: 415, code: "UNSUPPORTED_MEDIA", message: "Only video/mp4 is accepted" };
  }

  const raw = headers["content-length"];
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    return { ok: false, status: 400, code: "VALIDATION_FAILED", message: "Content-Length is required" };
  }
  const contentLength = Number(raw);
  if (!Number.isSafeInteger(contentLength)) {
    return { ok: false, status: 413, code: "FILE_TOO_LARGE", message: "Video is too large" };
  }
  if (contentLength > maxBytes) {
    return { ok: false, status: 413, code: "FILE_TOO_LARGE", message: "Video is too large" };
  }
  if (expectedSize === null || BigInt(contentLength) !== expectedSize) {
    return { ok: false, status: 400, code: "VALIDATION_FAILED", message: "Content-Length does not match byte_size" };
  }
  return { ok: true, contentLength };
}

// An MP4 carries `ftyp` at bytes 4-7 (after the 4-byte box size)
export function hasFtypSignature(head: Buffer): boolean {
  return head.length >= 8 && head.subarray(4, 8).toString("latin1") === "ftyp";
}

export type DriveErrorKind = "grant-revoked" | "drive-full" | "other";

interface GoogleLikeError {
  code?: unknown;
  message?: unknown;
  status?: unknown;
  errors?: Array<{ reason?: unknown }>;
  response?: {
    status?: unknown;
    data?: { error?: unknown; error_description?: unknown };
  };
}

function reasonsOf(err: GoogleLikeError): string[] {
  const reasons: string[] = [];
  for (const e of err.errors ?? []) {
    if (typeof e?.reason === "string") reasons.push(e.reason);
  }
  const nested = err.response?.data?.error;
  if (nested && typeof nested === "object") {
    const list = (nested as { errors?: Array<{ reason?: unknown }> }).errors;
    for (const e of list ?? []) {
      if (typeof e?.reason === "string") reasons.push(e.reason);
    }
  }
  return reasons;
}

// Google errors reach us as gaxios errors: `code` or `response.status` hold
// the HTTP status, `invalid_grant` shows up in the refresh response body
export function classifyDriveError(err: unknown): DriveErrorKind {
  if (!err || typeof err !== "object") return "other";
  const e = err as GoogleLikeError;
  const message = typeof e.message === "string" ? e.message : "";
  const status = Number(e.response?.status ?? e.status ?? e.code);

  if (
    e.response?.data?.error === "invalid_grant" ||
    message.includes("invalid_grant") ||
    status === 401
  ) {
    return "grant-revoked";
  }
  if (
    reasonsOf(e).includes("storageQuotaExceeded") ||
    message.toLowerCase().includes("storage quota")
  ) {
    return "drive-full";
  }
  return "other";
}

// The body ended early, ran long, or the connection dropped
export class LengthMismatchError extends Error {
  constructor() {
    super("Body length does not match Content-Length");
    this.name = "LengthMismatchError";
  }
}

export interface ByteCounter {
  stream: Transform;
  received: () => number;
}

// How long a body may go without a byte before the upload is dropped
export const DESKTOP_UPLOAD_IDLE_MS = 60_000;
let idleMs = DESKTOP_UPLOAD_IDLE_MS;

// Tests shorten the window; call with no argument to restore it
export function setUploadIdleMs(ms?: number): void {
  idleMs = ms ?? DESKTOP_UPLOAD_IDLE_MS;
}

export interface IdleTimer {
  touch: () => void;
  stop: () => void;
  fired: () => boolean;
}

// Calls `onIdle` once if `touch` is not called for the idle window
export function createIdleTimer(onIdle: () => void): IdleTimer {
  let timer: NodeJS.Timeout | null = null;
  let hasFired = false;
  const arm = () => {
    timer = setTimeout(() => {
      hasFired = true;
      onIdle();
    }, idleMs);
    timer.unref();
  };
  arm();
  return {
    touch() {
      if (timer && !hasFired) {
        clearTimeout(timer);
        arm();
      }
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
    fired: () => hasFired,
  };
}

export interface ByteCounter {
  stream: Transform;
  received: () => number;
}

// Counts bytes as they pass and refuses to pass more than was declared
export function createByteCounter(
  declaredLength: number,
  onChunk?: () => void
): ByteCounter {
  let count = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _enc, callback) {
      onChunk?.();
      count += chunk.length;
      if (count > declaredLength) {
        callback(new LengthMismatchError());
        return;
      }
      callback(null, chunk);
    },
  });
  return { stream, received: () => count };
}

export interface PeekResult {
  head: Buffer;
  // enough: `size` bytes read. ended: the body finished cleanly with fewer.
  // aborted: it errored or closed before finishing.
  reason: "enough" | "ended" | "aborted";
}

// Reads up to `size` leading bytes, then puts them back so the stream can be
// piped from byte 0. Resolves with fewer bytes if the stream ends or drops.
export function peekHead(
  stream: Readable,
  size: number,
  onChunk?: () => void
): Promise<PeekResult> {
  return new Promise((resolve) => {
    // Already over (client dropped during earlier awaits): no event is coming
    if (stream.readableEnded) return resolve({ head: Buffer.alloc(0), reason: "ended" });
    if (stream.destroyed) return resolve({ head: Buffer.alloc(0), reason: "aborted" });

    const chunks: Buffer[] = [];
    let length = 0;

    const finish = (reason: PeekResult["reason"]) => {
      stream.off("readable", onReadable);
      stream.off("end", onEnd);
      stream.off("close", onAbort);
      stream.off("error", onAbort);
      const head = Buffer.concat(chunks);
      if (reason === "enough") stream.unshift(head);
      resolve({ head: head.subarray(0, size), reason });
    };
    const onEnd = () => finish("ended");
    const onAbort = () => finish("aborted");
    const onReadable = () => {
      let chunk: Buffer | null;
      while (length < size && (chunk = stream.read()) !== null) {
        onChunk?.();
        chunks.push(chunk);
        length += chunk.length;
      }
      if (length >= size) finish("enough");
    };

    stream.on("readable", onReadable);
    stream.on("end", onEnd);
    stream.on("close", onAbort);
    stream.on("error", onAbort);
    onReadable();
  });
}
