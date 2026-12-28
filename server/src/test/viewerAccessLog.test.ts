// DEP-11: one row per access decision (share API, owner API, HLS master),
// with the response left exactly as it was. Writes are fire-and-forget, so
// each test flushes the event loop before looking at the rows.
import {
  OWNER_ID,
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
  videoRow,
} from "./harness.js";
import { test, after, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import videoRoutes from "../modules/videos/videos.routes.js";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import { signHlsShareQuery } from "../lib/streamUrl.js";
import { s3Client } from "../config/aws.js";

const app = await buildApp(videoRoutes, sharingRoutes);
after(() => app.close());

const companyToken = signToken(app);
const gmailToken = signToken(app, { id: "gmail-1", email: "Someone@Gmail.com" });

type Row = Record<string, unknown>;
let rows: Row[];
let failWrites = false;

function useVideos(...videos: ReturnType<typeof videoRow>[]) {
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id?: string; shareId?: string } }) =>
      videos.find((v) => (where.id ? v.id === where.id : v.shareId === where.shareId)) ??
      null,
  });
}

beforeEach(() => {
  rows = [];
  failWrites = false;
  stubActivityLog();
  // In-memory log honouring the dedupe query (equality fields + createdAt >=)
  stubPrisma("viewerAccessLog", {
    findFirst: async ({ where }: { where: Row & { createdAt: { gte: Date } } }) => {
      if (failWrites) throw new Error("db down");
      const { createdAt, ...key } = where;
      return (
        rows.find(
          (r) =>
            Object.entries(key).every(([k, v]) => r[k] === v) &&
            (r.createdAt as Date) >= createdAt.gte
        ) ?? null
      );
    },
    create: async ({ data }: { data: Row }) => {
      if (failWrites) throw new Error("db down");
      rows.push({ ...data, createdAt: new Date() });
      return data;
    },
  });
});

afterEach(() => mock.restoreAll());

// getPlaylistContent reads the playlist from S3 (cached for a minute per
// key, so tests use distinct file names). `null` makes the fetch fail.
function stubPlaylist(body: string | null) {
  mock.method(s3Client, "send", async () => {
    if (body === null) throw new Error("NoSuchKey");
    return { Body: { transformToString: async () => body } };
  });
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function hlsVideo(visibility: "WORKSPACE" | "PRIVATE" | "ANYONE_WITH_LINK") {
  return videoRow({
    visibility,
    originalKey: "videos/owner-1/video-1/original.webm",
    processedKey: "videos/owner-1/video-1/hls/master.m3u8",
    thumbnailKey: null,
  });
}

function share(headers: Record<string, string> = {}, query = "") {
  return app.inject({ method: "GET", url: `/api/share/share-abc${query}`, headers });
}

test("company on share: SHARE/COMPANY/ALLOWED, response 200", async () => {
  useVideos(videoRow({ visibility: "WORKSPACE" }));
  const res = await share(bearer(companyToken));
  await flush();
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    {
      videoId: rows[0]!.videoId,
      visibility: rows[0]!.visibility,
      viewerKind: rows[0]!.viewerKind,
      userId: rows[0]!.userId,
      emailDomain: rows[0]!.emailDomain,
      path: rows[0]!.path,
      outcome: rows[0]!.outcome,
    },
    {
      videoId: "video-1",
      visibility: "WORKSPACE",
      viewerKind: "COMPANY",
      userId: "viewer-1",
      emailDomain: "example.com",
      path: "SHARE",
      outcome: "ALLOWED",
    }
  );
  // No IP, user agent or email local part is stored
  assert.deepEqual(
    Object.keys(rows[0]!).sort(),
    ["createdAt", "emailDomain", "outcome", "path", "userId", "videoId", "viewerKind", "visibility"]
  );
});

test("non-company on share: NON_COMPANY gmail.com SIGN_IN_REQUIRED, unchanged 401", async () => {
  useVideos(videoRow({ visibility: "WORKSPACE" }));
  const res = await share(bearer(gmailToken));
  await flush();
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.json(), {
    success: false,
    data: null,
    error: res.json().error,
    code: "SIGN_IN_REQUIRED",
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.viewerKind, "NON_COMPANY");
  assert.equal(rows[0]!.emailDomain, "gmail.com");
  assert.equal(rows[0]!.userId, "gmail-1");
  assert.equal(rows[0]!.outcome, "SIGN_IN_REQUIRED");
});

test("anonymous on a link-open video: ANONYMOUS ALLOWED, 200", async () => {
  useVideos(videoRow({ visibility: "ANYONE_WITH_LINK" }));
  const res = await share();
  await flush();
  assert.equal(res.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.viewerKind, "ANONYMOUS");
  assert.equal(rows[0]!.userId, null);
  assert.equal(rows[0]!.emailDomain, null);
  assert.equal(rows[0]!.outcome, "ALLOWED");
});

test("wrong password: ANONYMOUS INCORRECT_PASSWORD, unchanged 401", async () => {
  const hash = await bcrypt.hash("open-sesame", 4);
  useVideos(videoRow({ visibility: "PASSWORD", password: hash }));
  const res = await share({}, "?password=nope");
  await flush();
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().code, "INCORRECT_PASSWORD");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.viewerKind, "ANONYMOUS");
  assert.equal(rows[0]!.outcome, "INCORRECT_PASSWORD");

  // No password at all is PASSWORD_REQUIRED
  await share();
  await flush();
  assert.equal(rows.length, 2);
  assert.equal(rows[1]!.outcome, "PASSWORD_REQUIRED");
});

test("share polling: 20 polls from one viewer → 1 row", async () => {
  useVideos(videoRow({ visibility: "WORKSPACE" }));
  for (let i = 0; i < 20; i++) {
    await share(bearer(companyToken));
    await flush();
  }
  assert.equal(rows.length, 1);
});

test("visibility flip between polls → 2 rows", async () => {
  const video = videoRow({ visibility: "WORKSPACE" });
  useVideos(video);
  await share(bearer(companyToken));
  await flush();
  video.visibility = "PRIVATE";
  const res = await share(bearer(companyToken));
  await flush();
  assert.equal(res.statusCode, 403);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.visibility, r.outcome]), [
    ["WORKSPACE", "ALLOWED"],
    ["PRIVATE", "VIDEO_FORBIDDEN"],
  ]);
});

test("share 404 writes no row", async () => {
  useVideos();
  const res = await share(bearer(companyToken));
  await flush();
  assert.equal(res.statusCode, 404);
  assert.equal(rows.length, 0);
});

test("owner page: company non-owner on PRIVATE → OWNER/COMPANY/VIDEO_FORBIDDEN, 403", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(companyToken),
  });
  await flush();
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "VIDEO_FORBIDDEN");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.path, "OWNER");
  assert.equal(rows[0]!.viewerKind, "COMPANY");
  assert.equal(rows[0]!.outcome, "VIDEO_FORBIDDEN");
});

test("owner page: owner allowed is logged; non-company is rejected with no row", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  const ownerToken = signToken(app, { id: OWNER_ID, email: "owner@example.com" });
  const ok = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(ownerToken),
  });
  await flush();
  assert.equal(ok.statusCode, 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.outcome, "ALLOWED");

  rows.length = 0;
  const gmail = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(gmailToken),
  });
  await flush();
  assert.equal(gmail.statusCode, 403);
  assert.equal(rows.length, 0);
});

test("company viewer of a WORKSPACE HLS video: OWNER/COMPANY/ALLOWED at mint, signed URL plays with no extra row", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  stubPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n");
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(companyToken),
  });
  await flush();
  assert.equal(res.statusCode, 200, res.body);
  const playbackUrl = new URL(res.json().data.playbackUrl);
  // PR #11 review: a signed query, never the session JWT
  assert.ok(playbackUrl.searchParams.get("sig"));
  assert.equal(playbackUrl.searchParams.get("token"), null);
  assert.ok(!res.body.includes(companyToken));
  assert.deepEqual(
    rows.map((r) => [r.path, r.viewerKind, r.outcome]),
    [["OWNER", "COMPANY", "ALLOWED"]]
  );

  const hls = await app.inject({
    method: "GET",
    url: `${playbackUrl.pathname}${playbackUrl.search}`,
  });
  await flush();
  assert.equal(hls.statusCode, 200);
  assert.equal(rows.length, 1);
});

test("HLS with a company ?token= only: ignored (PR #11 review), ANONYMOUS 401 row", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  stubPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n");
  const res = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/master.m3u8?token=${companyToken}`,
  });
  await flush();
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().code, "SIGN_IN_REQUIRED");
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0]!.path, rows[0]!.viewerKind, rows[0]!.outcome],
    ["HLS", "ANONYMOUS", "SIGN_IN_REQUIRED"]
  );
});

test("HLS signed variant playlist: 200 and no row (logged when the URL was minted)", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  stubPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n");
  const res = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/720p.m3u8?${signHlsShareQuery(hlsVideo("WORKSPACE"))}`,
  });
  await flush();
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /#EXTM3U/);
  assert.equal(rows.length, 0);
});

test("HLS playlist fetch fails: 404 and no ALLOWED row", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  stubPlaylist(null);
  const res = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/missing.m3u8?${signHlsShareQuery(hlsVideo("WORKSPACE"))}`,
  });
  await flush();
  assert.equal(res.statusCode, 404);
  assert.equal(rows.length, 0);
});

test("share API: formatSharedVideo throws → 500 and no ALLOWED row", async () => {
  const video = videoRow({ visibility: "WORKSPACE" });
  Object.defineProperty(video, "thumbnailKey", {
    get() {
      throw new Error("boom");
    },
  });
  useVideos(video);
  const res = await share(bearer(companyToken));
  await flush();
  assert.equal(res.statusCode, 500);
  assert.equal(rows.length, 0);
});

test("HLS bare share on WORKSPACE: ANONYMOUS SIGN_IN_REQUIRED, unchanged 401", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/hls/master.m3u8?share=share-abc",
  });
  await flush();
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().code, "SIGN_IN_REQUIRED");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.path, "HLS");
  assert.equal(rows[0]!.viewerKind, "ANONYMOUS");
  assert.equal(rows[0]!.outcome, "SIGN_IN_REQUIRED");

  // Any ?token= is ignored now: a non-company one is the same ANONYMOUS
  // decision, so the 30-min dedupe writes no second row
  const gmail = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/master.m3u8?share=share-abc&token=${gmailToken}`,
  });
  await flush();
  assert.equal(gmail.statusCode, 401);
  assert.equal(rows.length, 1);
});

test("HLS signed share and 404/400 write no row", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/master.m3u8?${signHlsShareQuery(hlsVideo("WORKSPACE"))}`,
  });
  const missing = await app.inject({
    method: "GET",
    url: `/api/videos/nope/hls/master.m3u8?token=${companyToken}`,
  });
  const bad = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/..%2Fx.txt?token=${companyToken}`,
  });
  await flush();
  assert.equal(missing.statusCode, 404);
  assert.equal(bad.statusCode, 400);
  assert.equal(rows.length, 0);
});

test("DB write fails: no row, response unchanged, warning logged", async () => {
  useVideos(videoRow({ visibility: "WORKSPACE" }));
  const healthy = await share(bearer(companyToken));
  await flush();
  rows.length = 0;
  failWrites = true;

  // A second app whose request.log records warnings
  const warnings: unknown[] = [];
  const spied = await buildApp(async (f) => {
    f.addHook("onRequest", async (request) => {
      request.log = { warn: (...a: unknown[]) => warnings.push(a) } as never;
    });
    await sharingRoutes(f);
  });
  try {
    const res = await spied.inject({
      method: "GET",
      url: "/api/share/share-abc",
      headers: bearer(companyToken),
    });
    await flush();
    assert.equal(res.statusCode, healthy.statusCode);
    assert.equal(res.body, healthy.body);
    assert.equal(rows.length, 0);
    assert.equal(warnings.length, 1);
  } finally {
    await spied.close();
  }
});
