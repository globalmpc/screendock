// NFR-2: one negative test per read path (plus the positives that must keep
// working). Every deny body is checked for leaked video metadata.
import {
  OWNER_ID,
  DRIVE_FILE_ID,
  SECRET_TITLE,
  assertNoVideoLeak,
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
  sameWorkspaceUsers,
  matchesListing,
  type ListingWhere,
  videoRow,
  STREAM_VIDEO,
  streamVideoRow,
  LOGIN_CHALLENGE,
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import type { Visibility } from "@prisma/client";
import videoRoutes from "../modules/videos/videos.routes.js";
import commentRoutes from "../modules/comments/comments.routes.js";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import folderRoutes from "../modules/folders/folders.routes.js";
import driveRoutes from "../modules/drive/drive.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import { formatVideo } from "../modules/videos/videos.formatter.js";
import { formatSharedVideo } from "../modules/sharing/sharing.service.js";
import { signDriveStreamUrl, signHlsShareQuery } from "../lib/streamUrl.js";
import { encodeLoginState } from "../lib/returnTo.js";
import { authorizeVideoJoin } from "../plugins/websocket.js";

const app = await buildApp(
  videoRoutes,
  commentRoutes,
  sharingRoutes,
  folderRoutes,
  driveRoutes,
  googleAuthRoutes
);
after(() => app.close());

const companyToken = signToken(app);
const ownerToken = signToken(app, { id: OWNER_ID, email: "owner@example.com" });
const gmailToken = signToken(app, { id: "gmail-1", email: "someone@gmail.com" });

// Swap in a fake video table holding exactly these rows
function useVideos(...rows: ReturnType<typeof videoRow>[]) {
  const byId = (id: string) => rows.find((r) => r.id === id) ?? null;
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id?: string; shareId?: string } }) =>
      where.id
        ? byId(where.id)
        : (rows.find((r) => r.shareId === where.shareId) ?? null),
  });
}

beforeEach(() => {
  stubActivityLog();
  stubPrisma("comment", { findMany: async () => [] });
  stubPrisma("reaction", { findMany: async () => [] });
});

// ─── Share API ───────────────────────────────────────────────────────────────

test("share API: anonymous on WORKSPACE → 401 SIGN_IN_REQUIRED, no metadata", async () => {
  useVideos(videoRow());
  const res = await app.inject({ method: "GET", url: "/api/share/share-abc" });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().code, "SIGN_IN_REQUIRED");
  assertNoVideoLeak(res.body);
});

test("share API: non-company token on WORKSPACE → 401 SIGN_IN_REQUIRED", async () => {
  useVideos(videoRow());
  const res = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(gmailToken),
  });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().code, "SIGN_IN_REQUIRED");
  assertNoVideoLeak(res.body);
});

test("share API: PRIVATE video of another user → 403 VIDEO_FORBIDDEN", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  const res = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "VIDEO_FORBIDDEN");
  assertNoVideoLeak(res.body);

  const anon = await app.inject({ method: "GET", url: "/api/share/share-abc" });
  assert.equal(anon.json().code, "SIGN_IN_REQUIRED");
  assertNoVideoLeak(anon.body);
});

test("share API: company viewer on WORKSPACE → 200 with signed stream URLs", async () => {
  useVideos(videoRow());
  const res = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 200);
  const data = res.json().data;
  assert.equal(data.title, SECRET_TITLE);
  assert.equal(data.isDriveVideo, true);
  assert.match(data.playbackUrl, /\/api\/drive\/stream\/[^?]+\?exp=\d+&sig=[\w-]+&acc=[\w-]+$/);

  // Polling returns the identical URL, so the player never reloads
  const again = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(companyToken),
  });
  assert.equal(again.json().data.playbackUrl, data.playbackUrl);
});

test("share API: ANYONE_WITH_LINK is open to anonymous viewers", async () => {
  useVideos(videoRow({ visibility: "ANYONE_WITH_LINK" }));
  const res = await app.inject({ method: "GET", url: "/api/share/share-abc" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().data.title, SECRET_TITLE);
});

test("share API: PASSWORD — missing, wrong, then correct password", async () => {
  useVideos(
    videoRow({ visibility: "PASSWORD", password: await bcrypt.hash("open-sesame", 4) })
  );

  const missing = await app.inject({ method: "GET", url: "/api/share/share-abc" });
  assert.equal(missing.statusCode, 401);
  assert.equal(missing.json().code, "PASSWORD_REQUIRED");
  assertNoVideoLeak(missing.body);

  const wrong = await app.inject({
    method: "GET",
    url: "/api/share/share-abc?password=nope",
  });
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.json().code, "INCORRECT_PASSWORD");
  assertNoVideoLeak(wrong.body);

  const ok = await app.inject({
    method: "GET",
    url: "/api/share/share-abc?password=open-sesame",
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().data.title, SECRET_TITLE);
});

test("share API: the password also arrives in a header, percent-encoded", async () => {
  // Not plain ASCII: a header could not carry it unencoded
  const secret = "pässwörd 비밀";
  useVideos(videoRow({ visibility: "PASSWORD", password: await bcrypt.hash(secret, 4) }));

  const wrong = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: { "x-share-password": encodeURIComponent("nope") },
  });
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.json().code, "INCORRECT_PASSWORD");

  const broken = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: { "x-share-password": "%E0%A4%A" },
  });
  assert.equal(broken.statusCode, 401);
  assert.equal(broken.json().code, "PASSWORD_REQUIRED");

  const ok = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: { "x-share-password": encodeURIComponent(secret) },
  });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().data.title, SECRET_TITLE);
});

test("share settings: password protection cannot be switched on without a password", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const row = videoRow({ visibility: "WORKSPACE", password: null });
  stubPrisma("video", {
    findUnique: async () => row,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      updates.push(data);
      return { ...row, ...data };
    },
  });
  const put = (payload: Record<string, unknown>) =>
    app.inject({
      method: "PUT",
      url: "/api/videos/video-1/share-settings",
      headers: bearer(signToken(app, { id: OWNER_ID })),
      payload,
    });

  const refused = await put({ visibility: "PASSWORD" });
  assert.equal(refused.statusCode, 400, refused.body);
  assert.equal(refused.json().code, "PASSWORD_NEEDED");
  assert.equal(updates.length, 0);

  const set = await put({ visibility: "PASSWORD", password: "open-sesame" });
  assert.equal(set.statusCode, 200, set.body);
  assert.equal(updates.length, 1);
  assert.equal(updates[0]!.visibility, "PASSWORD");
  assert.ok(typeof updates[0]!.password === "string" && updates[0]!.password !== "open-sesame");

  // Already protected: switching back to it keeps the stored password
  row.visibility = "PASSWORD";
  row.password = updates[0]!.password as string;
  const again = await put({ visibility: "PASSWORD" });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(updates[1]!.password, row.password);
});

// ─── Drive stream ────────────────────────────────────────────────────────────

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});

function stubDriveFetch() {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    return new Response("video-bytes", {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "11" },
    });
  }) as typeof fetch;
  return calls;
}

function streamPath(fileId: string) {
  const u = new URL(signDriveStreamUrl(fileId, STREAM_VIDEO));
  return {
    path: u.pathname,
    exp: u.searchParams.get("exp")!,
    sig: u.searchParams.get("sig")!,
    acc: u.searchParams.get("acc")!,
  };
}

test("Drive stream: no, bad, expired or foreign signature → 403, Drive never called", async () => {
  const calls = stubDriveFetch();
  stubPrisma("video", { findMany: async () => [streamVideoRow(OWNER_ID)] });
  const { path, exp, sig } = streamPath(DRIVE_FILE_ID);
  const other = streamPath("1SomeOtherFileId");
  const pastExp = Math.floor(Date.now() / 1000) - 10;

  const urls = [
    path,
    `${path}?exp=${exp}&sig=forged`,
    `${path}?exp=${pastExp}&sig=${sig}`,
    `${path}?exp=${other.exp}&sig=${other.sig}`,
    `${path}?sig=${sig}`,
  ];
  for (const url of urls) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().code, "STREAM_FORBIDDEN");
    assertNoVideoLeak(res.body);
  }
  assert.equal(calls.length, 0);
});

test("Drive stream: valid signature for an unknown fileId → 404 before Drive", async () => {
  const calls = stubDriveFetch();
  stubPrisma("video", { findMany: async () => [] });
  const { path, exp, sig } = streamPath("1UnknownFileId");
  const res = await app.inject({ method: "GET", url: `${path}?exp=${exp}&sig=${sig}` });
  assert.equal(res.statusCode, 404);
  assert.equal(calls.length, 0);
});

test("Drive stream: valid signature reaches Drive with the owner token, private cache", async () => {
  const calls = stubDriveFetch();
  stubPrisma("video", { findMany: async () => [streamVideoRow(OWNER_ID)] });
  stubPrisma("user", {
    findUnique: async () => ({ googleAccessToken: "owner-drive-token", googleRefreshToken: null }),
    findMany: sameWorkspaceUsers(),
  });
  const fileId = "1ValidStreamFileId";
  const { path, exp, sig, acc } = streamPath(fileId);

  // Signed by the server, but not under the video's current access settings
  // (no second signature, or one minted before the video was made private)
  const stale = new URL(signDriveStreamUrl(fileId, { ...STREAM_VIDEO, visibility: "ANYONE_WITH_LINK" }));
  for (const url of [
    `${path}?exp=${exp}&sig=${sig}`,
    `${path}?exp=${exp}&sig=${sig}&acc=${stale.searchParams.get("acc")}`,
  ]) {
    const refused = await app.inject({ method: "GET", url });
    assert.equal(refused.statusCode, 403, url);
    assert.equal(refused.json().code, "STREAM_FORBIDDEN");
  }
  assert.equal(calls.length, 0);

  const res = await app.inject({ method: "GET", url: `${path}?exp=${exp}&sig=${sig}&acc=${acc}` });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body, "video-bytes");
  assert.equal(res.headers["x-media-cache"], undefined);
  // The stream itself, plus the background cache warm: both with the owner token
  assert.ok(calls.length >= 1 && calls.length <= 2);
  for (const call of calls) {
    assert.ok(call.url.includes(`/files/${fileId}?alt=media`));
    assert.equal(call.headers.Authorization, "Bearer owner-drive-token");
  }
  assert.equal(res.headers["cache-control"], "private, max-age=3600");
  assert.equal(res.headers["access-control-allow-origin"], undefined);
});

// ─── HLS ─────────────────────────────────────────────────────────────────────

function hlsVideo(visibility: Visibility) {
  return videoRow({
    visibility,
    originalKey: "videos/owner-1/video-1/original.webm",
    processedKey: "videos/owner-1/video-1/hls/master.m3u8",
    thumbnailKey: null,
  });
}

test("HLS: ?share= on WORKSPACE without a company token → 401 SIGN_IN_REQUIRED", async () => {
  useVideos(hlsVideo("WORKSPACE"));
  for (const url of [
    "/api/videos/video-1/hls/master.m3u8?share=share-abc",
    `/api/videos/video-1/hls/master.m3u8?share=share-abc&token=${gmailToken}`,
    // ?token= is no longer a credential at all (PR #11 review)
    `/api/videos/video-1/hls/master.m3u8?share=share-abc&token=${companyToken}`,
    `/api/videos/video-1/hls/master.m3u8?token=${companyToken}`,
    "/api/videos/video-1/hls/master.m3u8",
    // A signature minted for another video does not carry over
    `/api/videos/video-1/hls/master.m3u8?${signHlsShareQuery({ ...hlsVideo("WORKSPACE"), id: "video-2" })}`,
  ]) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 401, url);
    assert.equal(res.json().code, "SIGN_IN_REQUIRED");
    assertNoVideoLeak(res.body);
  }
});

test("HLS: PRIVATE via share= → 401 (a company ?token= is ignored, PR #11 review)", async () => {
  useVideos(hlsVideo("PRIVATE"));
  const anon = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/hls/master.m3u8?share=share-abc",
  });
  assert.equal(anon.statusCode, 401);
  assertNoVideoLeak(anon.body);

  const company = await app.inject({
    method: "GET",
    url: `/api/videos/video-1/hls/master.m3u8?share=share-abc&token=${companyToken}`,
  });
  assert.equal(company.statusCode, 401);
  assert.equal(company.json().code, "SIGN_IN_REQUIRED");
  assertNoVideoLeak(company.body);
});

test("HLS: PASSWORD via an unsigned share= never plays (token or not)", async () => {
  useVideos(hlsVideo("PASSWORD"));
  for (const url of [
    "/api/videos/video-1/hls/master.m3u8?share=share-abc",
    `/api/videos/video-1/hls/master.m3u8?share=share-abc&token=${companyToken}`,
  ]) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 401, url);
    assertNoVideoLeak(res.body);
  }
});

test("HLS: a signed URL stops working once the password or visibility changes", async () => {
  const before = { ...hlsVideo("PASSWORD"), password: "hash-a" };
  const query = signHlsShareQuery(before);
  for (const after of [
    { ...before, password: "hash-b" },
    { ...before, password: null, visibility: "WORKSPACE" as Visibility },
    { ...before, visibility: "PRIVATE" as Visibility },
  ]) {
    useVideos(after);
    const res = await app.inject({
      method: "GET",
      url: `/api/videos/video-1/hls/master.m3u8?${query}`,
    });
    assert.equal(res.statusCode, 401, `${after.visibility}/${after.password}`);
    assertNoVideoLeak(res.body);
  }
});

// ─── GET /api/videos/:id ─────────────────────────────────────────────────────

test("GET /api/videos/:id: PASSWORD video, company non-owner → 403 VIDEO_FORBIDDEN", async () => {
  useVideos(videoRow({ visibility: "PASSWORD", password: "hash" }));
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "VIDEO_FORBIDDEN");
  assertNoVideoLeak(res.body);

  const owner = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(ownerToken),
  });
  assert.equal(owner.statusCode, 200);
});

test("GET /api/videos/:id: PRIVATE of another user → 403", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 403);
  assertNoVideoLeak(res.body);
});

// ─── View heartbeat ──────────────────────────────────────────────────────────

test("view heartbeat: denied viewer gets the normal reply, nothing recorded", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  let recorded = false;
  stubPrisma("videoView", {
    findFirst: async () => {
      recorded = true;
      return null;
    },
    create: async () => {
      recorded = true;
      return {};
    },
    update: async () => {
      recorded = true;
      return {};
    },
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/view",
    payload: { watchedSeconds: 3, completionRate: 0.1 },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().success, true);
  assert.equal(recorded, false);
  assert.ok(!res.body.includes(SECRET_TITLE));
});

test("view heartbeat: signed-out viewers are told apart by address and browser, not by a typed header", async () => {
  useVideos(videoRow({ visibility: "ANYONE_WITH_LINK" }));
  const lookups: Array<Record<string, unknown>> = [];
  const created: Array<Record<string, unknown>> = [];
  stubPrisma("videoView", {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      lookups.push(where);
      return null;
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data);
      return {};
    },
  });
  stubPrisma("video", {
    findUnique: async () => videoRow({ visibility: "ANYONE_WITH_LINK" }),
    update: async () => ({}),
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/view",
    remoteAddress: "203.0.113.7",
    headers: { "user-agent": "TestBrowser/1", "x-forwarded-for": "198.51.100.99" },
    payload: { watchedSeconds: 3, completionRate: 0.1 },
  });
  assert.equal(res.statusCode, 200, res.body);
  // The earlier-view lookup is narrowed to this address and browser
  assert.equal(lookups[0]!.userId, null);
  assert.equal(lookups[0]!.ipAddress, "203.0.113.7");
  assert.equal(lookups[0]!.userAgent, "TestBrowser/1");
  // The header a caller can type is not what gets stored
  assert.equal(created[0]!.ipAddress, "203.0.113.7");
});

// ─── Comments & reactions ────────────────────────────────────────────────────

test("comments GET: WORKSPACE anonymous → 401, PRIVATE other user → 403", async () => {
  useVideos(videoRow());
  const anon = await app.inject({ method: "GET", url: "/api/videos/video-1/comments" });
  assert.equal(anon.statusCode, 401);
  assert.equal(anon.json().code, "SIGN_IN_REQUIRED");
  assertNoVideoLeak(anon.body);

  useVideos(videoRow({ visibility: "PRIVATE" }));
  const other = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/comments",
    headers: bearer(companyToken),
  });
  assert.equal(other.statusCode, 403);
  assertNoVideoLeak(other.body);
});

test("comments GET: company viewer on WORKSPACE → 200", async () => {
  useVideos(videoRow());
  const res = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/comments",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 200);
});

test("comment POST: company user on another user's PRIVATE video → 403", async () => {
  useVideos(videoRow({ visibility: "PRIVATE" }));
  let created = false;
  stubPrisma("comment", {
    create: async () => {
      created = true;
      return {};
    },
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/comments",
    headers: bearer(companyToken),
    payload: { text: "hi" },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(created, false);
  assertNoVideoLeak(res.body);
});

test("reactions GET: missing video → 404; WORKSPACE anonymous → 401; PRIVATE other → 403", async () => {
  useVideos();
  const missing = await app.inject({ method: "GET", url: "/api/videos/nope/reactions" });
  assert.equal(missing.statusCode, 404);

  useVideos(videoRow());
  const anon = await app.inject({ method: "GET", url: "/api/videos/video-1/reactions" });
  assert.equal(anon.statusCode, 401);
  assertNoVideoLeak(anon.body);

  useVideos(videoRow({ visibility: "PRIVATE" }));
  const other = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/reactions",
    headers: bearer(companyToken),
  });
  assert.equal(other.statusCode, 403);
  assertNoVideoLeak(other.body);

  useVideos(videoRow({ visibility: "ANYONE_WITH_LINK" }));
  const open = await app.inject({ method: "GET", url: "/api/videos/video-1/reactions" });
  assert.equal(open.statusCode, 200);
});

// ─── Folder listing ──────────────────────────────────────────────────────────

test("folder list: other users' PRIVATE and PASSWORD videos are filtered out", async () => {
  const rows = [
    videoRow({ id: "v-ws", title: "Workspace video", folderId: "f1" }),
    videoRow({ id: "v-private", title: "Hidden private", visibility: "PRIVATE", folderId: "f1" }),
    videoRow({ id: "v-password", title: "Hidden password", visibility: "PASSWORD", folderId: "f1" }),
    videoRow({
      id: "v-mine",
      title: "My private",
      visibility: "PRIVATE",
      folderId: "f1",
      userId: "viewer-1",
    }),
  ];
  const matches = (row: (typeof rows)[number], where: ListingWhere) =>
    matchesListing(row, where, () => "ws-1");
  stubPrisma("folder", {
    findUnique: async () => ({ id: "f1", workspaceId: "ws-1" }),
  });
  stubPrisma("video", {
    findMany: async ({ where }: { where: ListingWhere }) => rows.filter((r) => matches(r, where)),
    count: async ({ where }: { where: ListingWhere }) => rows.filter((r) => matches(r, where)).length,
  });

  const res = await app.inject({
    method: "GET",
    url: "/api/folders/f1/videos",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 200);
  const titles = res.json().data.videos.map((v: { title: string }) => v.title).sort();
  assert.deepEqual(titles, ["My private", "Workspace video"]);
  assert.ok(!res.body.includes("Hidden"));
  assert.equal(res.json().data.pagination.total, 2);

  const admin = await app.inject({
    method: "GET",
    url: "/api/folders/f1/videos",
    headers: bearer(signToken(app, { id: "admin-1", role: "ADMIN" })),
  });
  // Admins get no override: other people's PRIVATE and PASSWORD stay hidden
  const adminTitles = admin.json().data.videos.map((v: { title: string }) => v.title);
  assert.deepEqual(adminTitles, ["Workspace video"]);
  assert.ok(!admin.body.includes("Hidden"));
});

// ─── Socket join ─────────────────────────────────────────────────────────────

test("socket join: the rule decides, without a password", () => {
  const company = { id: "viewer-1", role: "MEMBER" as const };
  const ws = {
    id: "video-1",
    userId: OWNER_ID,
    visibility: "WORKSPACE" as const,
    password: null,
  };
  assert.equal(authorizeVideoJoin(ws, null), false);
  assert.equal(authorizeVideoJoin(ws, company, undefined, { sameWorkspace: true }), true);
  assert.equal(authorizeVideoJoin(ws, company, undefined, { sameWorkspace: false }), false);
  assert.equal(authorizeVideoJoin(ws, company), false);
  assert.equal(authorizeVideoJoin({ ...ws, visibility: "PRIVATE" }, company), false);
  assert.equal(authorizeVideoJoin({ ...ws, visibility: "PASSWORD" }, company), false);
  assert.equal(authorizeVideoJoin({ ...ws, visibility: "PASSWORD" }, { id: OWNER_ID, role: "MEMBER" }), true);
  assert.equal(authorizeVideoJoin({ ...ws, visibility: "ANYONE_WITH_LINK" }, null), true);
  assert.equal(authorizeVideoJoin(null, company), false);
});

// ─── Formatters ──────────────────────────────────────────────────────────────

const DRIVE_IDS = [
  DRIVE_FILE_ID,
  "1ThumbFileIdXXXXXXXXXXXXXXXXXXXXX",
  "1SpriteFileIdXXXXXXXXXXXXXXXXXXXX",
];

function assertNoStorageKeys(json: string) {
  assert.ok(!json.includes("gdrive:"), "no gdrive: keys");
  const parsed = JSON.parse(json) as Record<string, unknown>;
  for (const key of ["originalKey", "processedKey", "thumbnailKey"]) {
    assert.ok(!(key in parsed), `no ${key}`);
  }
  // A Drive file id may appear only as the path of a signed stream URL
  for (const id of DRIVE_IDS) {
    const all = json.split(id).length - 1;
    const signed = (
      json.match(new RegExp(`/api/drive/stream/${id}\\?exp=\\d+&sig=[\\w-]+`, "g")) ?? []
    ).length;
    assert.equal(all, signed, `raw Drive id ${id} outside a signed URL`);
    assert.ok(signed > 0, `expected a signed URL for ${id}`);
  }
}

test("formatVideo: no storage keys or raw Drive ids, isDriveVideo set", async () => {
  const out = await formatVideo(videoRow() as never);
  assert.equal(out.isDriveVideo, true);
  assertNoStorageKeys(JSON.stringify(out));
});

test("formatSharedVideo: no storage keys or raw Drive ids, isDriveVideo set", async () => {
  const out = await formatSharedVideo(videoRow() as never);
  assert.equal(out.isDriveVideo, true);
  assertNoStorageKeys(JSON.stringify(out));
});

test("formatSharedVideo: HLS playback URL carries a signed share query, no JWT", async () => {
  const out = await formatSharedVideo(hlsVideo("PASSWORD") as never);
  assert.equal(out.isDriveVideo, false);
  assert.match(
    out.playbackUrl ?? "",
    /\/api\/videos\/video-1\/hls\/master\.m3u8\?share=share-abc&exp=\d+&sig=[\w-]+$/
  );
  assert.ok(!(out.playbackUrl ?? "").includes("token="));
});

// ─── Sign-in return ──────────────────────────────────────────────────────────

test("sign-in start: safe returnTo and the challenge go into a signed state, unsafe is dropped", async () => {
  const res = await app.inject({
    method: "GET",
    url: `/api/auth/google/login?returnTo=/share/abc&cc=${LOGIN_CHALLENGE}`,
  });
  assert.equal(res.statusCode, 302);
  const state = new URL(res.headers.location as string).searchParams.get("state");
  assert.equal(state, encodeLoginState("/share/abc", LOGIN_CHALLENGE));

  const unsafe = await app.inject({
    method: "GET",
    url: `/api/auth/google/login?returnTo=${encodeURIComponent("//evil.com")}&cc=${LOGIN_CHALLENGE}`,
  });
  assert.equal(
    new URL(unsafe.headers.location as string).searchParams.get("state"),
    encodeLoginState(null, LOGIN_CHALLENGE)
  );
});

test("sign-in start: without the browser's challenge nobody is sent to Google", async () => {
  for (const url of [
    "/api/auth/google/login?returnTo=/share/abc",
    "/api/auth/google/login?returnTo=/share/abc&cc=short",
  ]) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 302, url);
    const location = new URL(res.headers.location as string);
    assert.equal(`${location.origin}${location.pathname}`, "http://web.test/login", url);
    assert.ok(location.searchParams.get("error"), url);
    assert.equal(location.searchParams.get("returnTo"), "/share/abc", url);
  }
});

test("callback: a Google error= goes to /login, keeping the signed returnTo", async () => {
  const state = encodeURIComponent(encodeLoginState("/share/abc"));
  const res = await app.inject({
    method: "GET",
    url: `/api/auth/google/callback?error=access_denied&state=${state}`,
  });
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, "http://web.test/login?error=access_denied&returnTo=%2Fshare%2Fabc");

  // The old second callback is gone
  const legacy = await app.inject({
    method: "GET",
    url: `/api/auth/google/login/callback?error=access_denied&state=${state}`,
  });
  assert.equal(legacy.statusCode, 404);
});

test("callback failure without a valid returnTo keeps today's redirects", async () => {
  const plain = await app.inject({
    method: "GET",
    url: "/api/auth/google/callback?error=access_denied&state=login",
  });
  assert.equal(plain.headers.location, "http://web.test/login?error=access_denied");

  const forged = `login.${Buffer.from("/share/x").toString("base64url")}.AAAA`;
  const tampered = await app.inject({
    method: "GET",
    url: `/api/auth/google/callback?error=access_denied&state=${forged}`,
  });
  assert.equal(tampered.headers.location, "http://web.test/login?error=access_denied");

  // Google error= on Drive connect still lands on settings, whatever the state
  const drive = await app.inject({
    method: "GET",
    url: "/api/auth/google/callback?error=access_denied&state=3f1c2a9e-1111-4222-8333-944455556666",
  });
  assert.equal(
    drive.headers.location,
    "http://web.test/settings?google_drive=error&message=access_denied"
  );
});
