// DEP-4 + media cache (merge of main's local Drive cache): a cache hit sits
// behind the same signature and live-video check as an uncached stream, and
// never carries a wildcard CORS or public cache header.
import {
  OWNER_ID,
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
  videoRow,
  STREAM_VIDEO,
  streamVideoRow,
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import driveRoutes from "../modules/drive/drive.routes.js";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import { signDriveStreamUrl } from "../lib/streamUrl.js";
import {
  MAX_FILE_BYTES,
  cacheMediaFromFile,
  cachedBytes,
  getCachedMedia,
  removeCachedMedia,
  settleMediaCache,
  warmMediaCache,
} from "../services/mediaCache.js";
import { envSchema } from "../config/envSchema.js";
import {
  forgetDriveFile,
  forgetVideoDriveFiles,
  resolveStreamAccess,
} from "../modules/drive/drive.service.js";
import { applyShareSettings } from "../modules/sharing/sharing.service.js";

const app = await buildApp(driveRoutes, sharingRoutes);
after(() => app.close());

const CACHED_BYTES = "cached-video-bytes";
const srcDir = mkdtempSync(join(tmpdir(), "screendock-test-src-"));
after(() => rmSync(srcDir, { recursive: true, force: true }));

async function seedCache(fileId: string, bytes = CACHED_BYTES, type = "video/mp4") {
  const src = join(srcDir, `${fileId}.src`);
  writeFileSync(src, bytes);
  await cacheMediaFromFile(fileId, src, type);
  assert.ok(getCachedMedia(fileId), "seeded");
}

function streamUrl(fileId: string) {
  const u = new URL(signDriveStreamUrl(fileId, STREAM_VIDEO));
  return `${u.pathname}${u.search}`;
}

let driveCalls = 0;
beforeEach(() => {
  driveCalls = 0;
  globalThis.fetch = (async () => {
    driveCalls += 1;
    return new Response("drive-bytes", { status: 200 });
  }) as typeof fetch;
  stubActivityLog();
  stubPrisma("viewerAccessLog", {
    findFirst: async () => null,
    create: async () => ({}),
  });
});

function ownedFile() {
  stubPrisma("video", { findMany: async () => [streamVideoRow(OWNER_ID)] });
}

function assertNoOpenHeaders(headers: Record<string, unknown>) {
  assert.equal(headers["access-control-allow-origin"], undefined);
  assert.doesNotMatch(String(headers["cache-control"] ?? ""), /public/);
}

test("cache hit: no signature (anonymous or non-company token) → 403, no bytes", async () => {
  const fileId = "1CacheHitNoSigFileId01";
  await seedCache(fileId);
  ownedFile();
  const gmail = signToken(app, { id: "gmail-1", email: "x@gmail.com" });
  const path = new URL(signDriveStreamUrl(fileId, STREAM_VIDEO)).pathname;
  for (const headers of [{}, bearer(gmail)]) {
    for (const url of [path, `${path}?exp=9999999999&sig=forged`]) {
      const res = await app.inject({ method: "GET", url, headers });
      assert.equal(res.statusCode, 403, url);
      assert.equal(res.json().code, "STREAM_FORBIDDEN");
      assert.ok(!res.body.includes(CACHED_BYTES));
      assertNoOpenHeaders(res.headers);
    }
  }
  assert.equal(driveCalls, 0);
});

test("cache hit: a signature for another file does not unlock this one", async () => {
  const fileId = "1CacheHitForeignSig002";
  await seedCache(fileId);
  ownedFile();
  const other = new URL(signDriveStreamUrl("1SomeOtherFileId00003", STREAM_VIDEO));
  const res = await app.inject({
    method: "GET",
    url: `/api/drive/stream/${fileId}${other.search}`,
  });
  assert.equal(res.statusCode, 403);
  assert.ok(!res.body.includes(CACHED_BYTES));
});

test("cache hit: valid signature but no live video references the file → 404", async () => {
  const fileId = "1CacheHitOrphanFile004";
  await seedCache(fileId);
  stubPrisma("video", { findMany: async () => [] });
  const res = await app.inject({ method: "GET", url: streamUrl(fileId) });
  assert.equal(res.statusCode, 404);
  assert.ok(!res.body.includes(CACHED_BYTES));
});

test("cache hit: valid signature → served from disk, private, no ACAO *", async () => {
  const fileId = "1CacheHitValidSig00005";
  await seedCache(fileId);
  ownedFile();
  const res = await app.inject({ method: "GET", url: streamUrl(fileId) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, CACHED_BYTES);
  assert.equal(res.headers["x-media-cache"], undefined);
  assert.equal(res.headers["cache-control"], "private, max-age=3600");
  assertNoOpenHeaders(res.headers);
  assert.equal(driveCalls, 0);

  const ranged = await app.inject({
    method: "GET",
    url: streamUrl(fileId),
    headers: { range: "bytes=0-5" },
  });
  assert.equal(ranged.statusCode, 206);
  assert.equal(ranged.body, CACHED_BYTES.slice(0, 6));
  assertNoOpenHeaders(ranged.headers);
});

test("share API on a WORKSPACE video with cached media: anonymous and non-company get no URL", async () => {
  const fileId = "1CacheHitWorkspace0006";
  await seedCache(fileId);
  const row = videoRow({ originalKey: `gdrive:${fileId}`, processedKey: `gdrive:${fileId}` });
  stubPrisma("video", { findUnique: async () => row });
  const gmail = signToken(app, { id: "gmail-1", email: "x@gmail.com" });
  for (const headers of [{}, bearer(gmail)]) {
    const res = await app.inject({ method: "GET", url: "/api/share/share-abc", headers });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().code, "SIGN_IN_REQUIRED");
    assert.ok(!res.body.includes(fileId) && !res.body.includes("/api/drive/stream"));
  }
});

test("delete purges every cached Drive asset of the video", async () => {
  const ids = ["1PurgeOnDeleteVideo07", "1PurgeOnDeleteThumb07", "1PurgeOnDeleteSprit07"];
  for (const id of ids) await seedCache(id);
  forgetVideoDriveFiles({
    originalKey: `gdrive:${ids[0]}`,
    processedKey: `gdrive:${ids[0]}`,
    thumbnailKey: `gdrive:${ids[1]}`,
    previewSprite: { key: `gdrive:${ids[2]}` },
  });
  for (const id of ids) assert.equal(getCachedMedia(id), null, id);
});

test("visibility change purges the cache; saving the same visibility does not", async () => {
  const fileId = "1PurgeOnVisibility008";
  await seedCache(fileId);
  const updated = {
    visibility: "PRIVATE",
    password: null,
    shareId: "share-abc",
    originalKey: `gdrive:${fileId}`,
    processedKey: null,
    thumbnailKey: null,
    previewSprite: null,
  };
  stubPrisma("video", { update: async () => updated });

  await applyShareSettings("video-1", "PRIVATE", undefined, null, "PRIVATE");
  assert.ok(getCachedMedia(fileId), "unchanged visibility keeps the cache");

  await applyShareSettings("video-1", "PRIVATE", undefined, null, "ANYONE_WITH_LINK");
  assert.equal(getCachedMedia(fileId), null);
});

// ─── Review patches: races, integrity, bookkeeping, hardening ────────────────

const cacheDir = process.env.MEDIA_CACHE_DIR!;
const partFiles = () => readdirSync(cacheDir).filter((n) => n.endsWith(".part"));

function driveResponse(body: ConstructorParameters<typeof Response>[0], headers: Record<string, string>) {
  globalThis.fetch = (async () => {
    driveCalls += 1;
    return new Response(body, { status: 200, headers });
  }) as typeof fetch;
}

async function warm(fileId: string, type = "video/mp4") {
  warmMediaCache(fileId, "token", type);
  await settleMediaCache(fileId);
}

test("tombstoned file: no cache hit, warm and copy refuse to re-add it", async () => {
  const fileId = "1TombstonedFileId0010";
  await seedCache(fileId);
  removeCachedMedia(fileId);
  ownedFile();
  const res = await app.inject({ method: "GET", url: streamUrl(fileId) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, "drive-bytes", "served from Drive, not the cache");

  driveResponse("abcdef", { "content-type": "video/mp4", "content-length": "6" });
  await warm(fileId);
  const src = join(srcDir, "tomb.src");
  writeFileSync(src, CACHED_BYTES);
  await cacheMediaFromFile(fileId, src, "video/mp4");
  assert.equal(getCachedMedia(fileId), null);
});

test("forgotten while a download runs: the finished download is discarded", async () => {
  const fileId = "1ForgottenMidWarm0011";
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  globalThis.fetch = (async () => {
    await gate;
    return new Response("abcdef", {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "6" },
    });
  }) as typeof fetch;
  warmMediaCache(fileId, "token", "video/mp4");
  forgetDriveFile(fileId);
  release();
  await settleMediaCache(fileId);
  assert.equal(getCachedMedia(fileId), null);
  assert.deepEqual(partFiles(), []);
});

test("forgotten while the stream lookup awaits: no token cache, no warm", async () => {
  const fileId = "1ForgottenMidLookup12";
  let lookups = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  stubPrisma("video", {
    findMany: async () => {
      lookups += 1;
      await gate;
      return [streamVideoRow(OWNER_ID)];
    },
  });
  stubPrisma("user", {
    findUnique: async () => ({ googleAccessToken: "plain-token", googleRefreshToken: null, disabledAt: null }),
    findMany: async () => [],
  });
  const pending = resolveStreamAccess(fileId);
  await new Promise((r) => setImmediate(r));
  forgetDriveFile(fileId);
  release();
  const access = await pending;
  assert.deepEqual(access, { found: true, accessToken: "plain-token", cacheable: false });
  await resolveStreamAccess(fileId);
  assert.equal(lookups, 4, "second lookup went back to the DB (2 queries each)");

  // Through the route: a non-cacheable lookup never starts a warm
  driveResponse("drive-bytes", { "content-type": "video/mp4", "content-length": "11" });
  let calls = 0;
  stubPrisma("video", {
    findMany: async () => {
      calls += 1;
      if (calls === 2) forgetDriveFile("1ForgottenRouteWarm13");
      return [streamVideoRow(OWNER_ID)];
    },
  });
  const res = await app.inject({ method: "GET", url: streamUrl("1ForgottenRouteWarm13") });
  assert.equal(res.statusCode, 200);
  await settleMediaCache("1ForgottenRouteWarm13");
  assert.equal(driveCalls, 1, "stream only, no background warm");
});

test("non-video content type: never cached from Drive or a file, dropped if found on disk", async () => {
  driveResponse("<html>", { "content-type": "text/html", "content-length": "6" });
  await warm("1HtmlFromDrive0000014", "text/html");
  assert.equal(getCachedMedia("1HtmlFromDrive0000014"), null);

  const src = join(srcDir, "page.src");
  writeFileSync(src, "<html>");
  await cacheMediaFromFile("1HtmlFromFile00000015", src, "text/html");
  assert.equal(getCachedMedia("1HtmlFromFile00000015"), null);

  // A file planted on disk with a bad type is treated as a miss and deleted
  const id = "1HtmlOnDisk000000016";
  writeFileSync(join(cacheDir, `${id}.bin`), "<script>");
  writeFileSync(join(cacheDir, `${id}.json`), JSON.stringify({ contentType: "text/html" }));
  ownedFile();
  driveResponse("drive-bytes", { "content-type": "video/mp4", "content-length": "11" });
  const res = await app.inject({ method: "GET", url: streamUrl(id) });
  assert.equal(res.body, "drive-bytes");
  await settleMediaCache(id);
  // Re-cached only with Drive's real video type
  assert.equal(getCachedMedia(id)?.contentType, "video/mp4");
});

test("missing Content-Length: streamed but not cached", async () => {
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode("abcdef"));
      c.close();
    },
  });
  driveResponse(stream, { "content-type": "video/mp4" });
  await warm("1NoContentLength00017");
  assert.equal(getCachedMedia("1NoContentLength00017"), null);
  assert.deepEqual(partFiles(), []);
});

test("size integrity: over the declared length aborts, short or empty is dropped", async () => {
  driveResponse("abcdefghij", { "content-type": "video/mp4", "content-length": "4" });
  await warm("1OverDeclared0000018");
  assert.equal(getCachedMedia("1OverDeclared0000018"), null);

  driveResponse(String(MAX_FILE_BYTES + 1), {
    "content-type": "video/mp4",
    "content-length": String(MAX_FILE_BYTES + 1),
  });
  await warm("1OverPerFileMax00019");
  assert.equal(getCachedMedia("1OverPerFileMax00019"), null);

  driveResponse("", { "content-type": "video/mp4", "content-length": "0" });
  await warm("1EmptyFile0000000020");
  assert.equal(getCachedMedia("1EmptyFile0000000020"), null);
  assert.deepEqual(partFiles(), []);

  driveResponse("abcdef", { "content-type": "video/mp4", "content-length": "6" });
  await warm("1ExactLength00000021");
  assert.equal(getCachedMedia("1ExactLength00000021")?.size, 6);
});

test("bookkeeping: replacing an entry doesn't double-count, copy skips in-flight files", async () => {
  const id = "1ReplaceEntry0000022";
  await seedCache(id, "12345");
  const before = cachedBytes();
  const src = join(srcDir, "replace.src");
  writeFileSync(src, "1234567890");
  await cacheMediaFromFile(id, src, "video/mp4");
  assert.equal(cachedBytes(), before + 5);

  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  globalThis.fetch = (async () => {
    await gate;
    return new Response("abcdef", {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "6" },
    });
  }) as typeof fetch;
  const inflightId = "1InflightCopy0000023";
  warmMediaCache(inflightId, "token", "video/mp4");
  await cacheMediaFromFile(inflightId, src, "video/mp4");
  assert.equal(getCachedMedia(inflightId), null, "copy skipped while downloading");
  release();
  await settleMediaCache(inflightId);
  assert.equal(getCachedMedia(inflightId)?.size, 6);
});

test("copy failure leaves no .part file and never throws", async () => {
  await cacheMediaFromFile("1MissingSource000024", join(srcDir, "does-not-exist"), "video/mp4");
  assert.equal(getCachedMedia("1MissingSource000024"), null);
  assert.deepEqual(partFiles(), []);
});

test("permissions: cache dir 0700, cached files 0600", async () => {
  await seedCache("1PermsCheck000000025");
  assert.equal(statSync(cacheDir).mode & 0o777, 0o700);
  for (const name of readdirSync(cacheDir)) {
    assert.equal(statSync(join(cacheDir, name)).mode & 0o777, 0o600, name);
  }
});

test("env: MEDIA_CACHE_MAX_MB falls back to 2048 unless finite and ≥ 64; dir optional", () => {
  const base = {
    DATABASE_URL: "postgresql://x:y@127.0.0.1:1/z",
    JWT_SECRET: "x".repeat(32),
    GOOGLE_TOKEN_KEY: process.env.GOOGLE_TOKEN_KEY,
    COMPANY_EMAIL_DOMAINS: "example.com",
    APP_ENV: "staging",
  };
  const parse = (extra: Record<string, string | undefined>) => envSchema.parse({ ...base, ...extra });
  for (const bad of [undefined, "", "abc", "Infinity", "10", "-5"]) {
    assert.equal(parse({ MEDIA_CACHE_MAX_MB: bad }).MEDIA_CACHE_MAX_MB, 2048, String(bad));
  }
  assert.equal(parse({ MEDIA_CACHE_MAX_MB: "64" }).MEDIA_CACHE_MAX_MB, 64);
  assert.equal(parse({ MEDIA_CACHE_DIR: "" }).MEDIA_CACHE_DIR, undefined);
  assert.equal(parse({ MEDIA_CACHE_DIR: "/srv/cache" }).MEDIA_CACHE_DIR, "/srv/cache");
});

test("env: TRUST_PROXY_HOPS is an integer ≥ 0, default 1", () => {
  const base = {
    DATABASE_URL: "postgresql://x:y@127.0.0.1:1/z",
    JWT_SECRET: "x".repeat(32),
    GOOGLE_TOKEN_KEY: process.env.GOOGLE_TOKEN_KEY,
    COMPANY_EMAIL_DOMAINS: "example.com",
    APP_ENV: "staging",
  };
  assert.equal(envSchema.parse(base).TRUST_PROXY_HOPS, 1);
  assert.equal(envSchema.parse({ ...base, TRUST_PROXY_HOPS: "0" }).TRUST_PROXY_HOPS, 0);
  assert.equal(envSchema.parse({ ...base, TRUST_PROXY_HOPS: "2" }).TRUST_PROXY_HOPS, 2);
  for (const bad of ["-1", "1.5", "true"]) {
    assert.equal(envSchema.safeParse({ ...base, TRUST_PROXY_HOPS: bad }).success, false, bad);
  }
});
