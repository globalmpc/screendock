import { safeServedType } from "../lib/fileSignature.js";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { env } from "../config/env.js";

// Local disk cache in front of Google Drive. Drive's media endpoint takes
// ~1s before the first byte of *every* request, so each play and each seek
// stalled. Cached files are served straight from disk, so playback and
// seeking start in milliseconds. Drive stays the source of truth: a miss is
// proxied from Drive as before while the full file downloads in the
// background, and the transcode worker pre-warms new videos.
// Callers must have passed the stream access check first (DEP-4).

const CACHE_DIR = env.MEDIA_CACHE_DIR || join(tmpdir(), "screendock-media-cache");
const MAX_BYTES = env.MEDIA_CACHE_MAX_MB * 1024 * 1024;
// One file may use at most a quarter of the cache, so a single huge upload
// can't flush everything else out
export const MAX_FILE_BYTES = MAX_BYTES / 4;
// Drive file IDs are URL-safe base64 — anything else never touches the disk
const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;
// A purged file stays uncacheable this long, so a download or copy that was
// already running when the video was deleted can't bring it back
const TOMBSTONE_TTL_MS = 10 * 60 * 1000;

export interface CachedMedia {
  fileId: string;
  path: string;
  size: number;
  contentType: string;
  lastAccess: number;
}

const entries = new Map<string, CachedMedia>();
const inflight = new Map<string, Promise<void>>();
const tombstones = new Map<string, number>();
let totalBytes = 0;
let initialized = false;

const binPath = (fileId: string) => join(CACHE_DIR, `${fileId}.bin`);
const metaPath = (fileId: string) => join(CACHE_DIR, `${fileId}.json`);
const partPath = (fileId: string) => join(CACHE_DIR, `${fileId}.part`);

export function isCacheableFileId(fileId: string): boolean {
  return DRIVE_FILE_ID.test(fileId);
}

// Only plain media types are cached and served: never SVG or HTML, which a
// browser could run as a page
export function isServableContentType(contentType: string): boolean {
  return safeServedType(contentType) !== "application/octet-stream";
}

export function isTombstoned(fileId: string): boolean {
  const until = tombstones.get(fileId);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  tombstones.delete(fileId);
  return false;
}

/** Total bytes the index holds (for tests and diagnostics). */
export function cachedBytes(): number {
  return totalBytes;
}

function init(): void {
  if (initialized) return;
  initialized = true;
  mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
  chmodSync(CACHE_DIR, 0o700);
  // Rebuild the index from disk so the cache survives process restarts
  for (const name of readdirSync(CACHE_DIR)) {
    if (name.endsWith(".part")) {
      rmSync(join(CACHE_DIR, name), { force: true });
    } else if (name.endsWith(".bin")) {
      loadEntry(name.slice(0, -".bin".length));
    }
  }
  evict();
}

function setEntry(entry: CachedMedia): void {
  const previous = entries.get(entry.fileId);
  if (previous) totalBytes -= previous.size;
  entries.set(entry.fileId, entry);
  totalBytes += entry.size;
}

function loadEntry(fileId: string): CachedMedia | null {
  try {
    const { contentType } = JSON.parse(readFileSync(metaPath(fileId), "utf8")) as {
      contentType: string;
    };
    const stats = statSync(binPath(fileId));
    const entry: CachedMedia = {
      fileId,
      path: binPath(fileId),
      size: stats.size,
      contentType,
      lastAccess: stats.mtimeMs,
    };
    setEntry(entry);
    return entry;
  } catch {
    // Missing or corrupt metadata — drop the orphan
    rmSync(binPath(fileId), { force: true });
    rmSync(metaPath(fileId), { force: true });
    return null;
  }
}

function addEntry(fileId: string, contentType: string): void {
  writeFileSync(metaPath(fileId), JSON.stringify({ contentType }), { mode: 0o600 });
  setEntry({
    fileId,
    path: binPath(fileId),
    size: statSync(binPath(fileId)).size,
    contentType,
    lastAccess: Date.now(),
  });
  evict(fileId);
}

// Removes a file without tombstoning it (eviction, bad entries)
function dropEntry(fileId: string): void {
  const entry = entries.get(fileId);
  if (entry) {
    entries.delete(fileId);
    totalBytes -= entry.size;
  }
  rmSync(binPath(fileId), { force: true });
  rmSync(metaPath(fileId), { force: true });
}

// Least-recently-used eviction down to the size limit
function evict(keep?: string): void {
  if (totalBytes <= MAX_BYTES) return;
  const byAge = [...entries.values()].sort((a, b) => a.lastAccess - b.lastAccess);
  for (const entry of byAge) {
    if (totalBytes <= MAX_BYTES) break;
    if (entry.fileId !== keep) dropEntry(entry.fileId);
  }
}

/** Returns the cached file for a Drive file ID, or null on a miss. */
export function getCachedMedia(fileId: string): CachedMedia | null {
  if (!isCacheableFileId(fileId) || isTombstoned(fileId)) return null;
  init();
  const entry =
    entries.get(fileId) ?? (existsSync(binPath(fileId)) ? loadEntry(fileId) : null);
  if (!entry) return null;
  if (!existsSync(entry.path) || !isServableContentType(entry.contentType)) {
    dropEntry(fileId);
    return null;
  }
  entry.lastAccess = Date.now();
  return entry;
}

/**
 * Deletes a file from the cache and keeps it uncacheable for a while, so an
 * in-flight download or copy can't re-add it.
 */
export function removeCachedMedia(fileId: string): void {
  if (!isCacheableFileId(fileId)) return;
  const now = Date.now();
  for (const [id, until] of tombstones) if (until <= now) tombstones.delete(id);
  tombstones.set(fileId, now + TOMBSTONE_TTL_MS);
  dropEntry(fileId);
  rmSync(partPath(fileId), { force: true });
}

/** Copies a local file into the cache (pre-warm after transcoding). Never throws. */
export async function cacheMediaFromFile(
  fileId: string,
  sourcePath: string,
  contentType: string
): Promise<void> {
  if (!isCacheableFileId(fileId) || !isServableContentType(contentType)) return;
  if (isTombstoned(fileId) || inflight.has(fileId)) return;
  const copy = (async () => {
    try {
      init();
      const size = statSync(sourcePath).size;
      if (size === 0 || size > MAX_FILE_BYTES) return;
      await copyFile(sourcePath, partPath(fileId));
      chmodSync(partPath(fileId), 0o600);
      if (isTombstoned(fileId)) {
        rmSync(partPath(fileId), { force: true });
        return;
      }
      renameSync(partPath(fileId), binPath(fileId));
      addEntry(fileId, contentType);
    } catch {
      rmSync(partPath(fileId), { force: true });
    }
  })().finally(() => inflight.delete(fileId));
  inflight.set(fileId, copy);
  await copy;
}

/**
 * Downloads a Drive file into the cache in the background. Concurrent calls
 * for the same file share one download; failures are silent (the request
 * that triggered it was already served from Drive). Files without a
 * Content-Length, over the per-file limit, or that arrive short or long are
 * never cached.
 */
export function warmMediaCache(
  fileId: string,
  accessToken: string | null,
  fallbackContentType: string
): void {
  if (!isCacheableFileId(fileId) || isTombstoned(fileId)) return;
  init();
  if (entries.has(fileId) || inflight.has(fileId)) return;

  const download = (async () => {
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
      { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} }
    );
    if (!response.ok || !response.body) return;

    const contentType = response.headers.get("content-type") || fallbackContentType;
    const declared = Number(response.headers.get("content-length") ?? NaN);
    if (
      !isServableContentType(contentType) ||
      !Number.isInteger(declared) ||
      declared <= 0 ||
      declared > MAX_FILE_BYTES
    ) {
      await response.body.cancel();
      return;
    }

    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > declared) {
          callback(new Error("Drive sent more bytes than declared"));
          return;
        }
        callback(null, chunk);
      },
    });

    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      counter,
      createWriteStream(partPath(fileId), { mode: 0o600 })
    );
    if (isTombstoned(fileId) || statSync(partPath(fileId)).size !== declared) {
      rmSync(partPath(fileId), { force: true });
      return;
    }
    renameSync(partPath(fileId), binPath(fileId));
    addEntry(fileId, contentType);
  })()
    .catch(() => {
      rmSync(partPath(fileId), { force: true });
    })
    .finally(() => {
      inflight.delete(fileId);
    });

  inflight.set(fileId, download);
}

/** Resolves when any running download or copy for this file has settled. */
export async function settleMediaCache(fileId: string): Promise<void> {
  await inflight.get(fileId);
}

/**
 * Parses a single-range `Range: bytes=...` header against a file size.
 * Returns null for "no range" (send the whole file) and "unsatisfiable"
 * when the range is outside the file. Multi-range requests are treated as
 * no range — browsers never send them for media.
 */
export function parseByteRange(
  header: string | undefined,
  size: number
): { start: number; end: number } | null | "unsatisfiable" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, startRaw, endRaw] = match;

  let start: number;
  let end: number;
  if (startRaw === "") {
    // "bytes=-500" → the last 500 bytes
    if (endRaw === "") return null;
    start = Math.max(0, size - Number(endRaw));
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === "" ? size - 1 : Math.min(Number(endRaw), size - 1);
  }

  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}
