// Review loop 1: share pass for PASSWORD videos and patches P2, P5, P6/P7,
// P9, P10, P11; review loop 2: R1, R7–R10. Same harness as readPaths.test.ts.
import {
  OWNER_ID,
  SECRET_TITLE,
  assertNoVideoLeak,
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
  videoRow,
  sameWorkspaceUsers,
  STREAM_VIDEO,
  streamVideoRow,
  LOGIN_CHALLENGE,
  LOGIN_VERIFIER,
} from "./harness.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { google } from "googleapis";
import type { Visibility } from "@prisma/client";
import videoRoutes from "../modules/videos/videos.routes.js";
import commentRoutes from "../modules/comments/comments.routes.js";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import folderRoutes from "../modules/folders/folders.routes.js";
import driveRoutes from "../modules/drive/drive.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import corsPlugin from "../plugins/cors.js";
import authPlugin from "../plugins/auth.js";
import { buildLoginRedirect } from "../modules/google-auth/googleAuth.controller.js";
import {
  folderVideosWhere,
  visibleVideosWhere,
} from "../modules/folders/folders.service.js";
import { singleOwnerId } from "../modules/drive/drive.service.js";
import {
  formatVideo,
  resolvePreviewSprite,
} from "../modules/videos/videos.formatter.js";
import { generateThumbnailUrl } from "../utils/cloudfront.js";
import {
  signDriveStreamUrl,
  signHlsShareQuery,
  signSharePass,
  verifySharePass,
} from "../lib/streamUrl.js";
import { s3Client } from "../config/aws.js";
import { encodeLoginState } from "../lib/returnTo.js";
import { decodeDriveState, encodeDriveState } from "../lib/driveState.js";
import websocketPlugin, {
  authorizeVideoJoin,
  canRelayToVideo,
  notificationRoomFor,
  parseJoinVideoPayload,
  resolveSocketViewer,
} from "../plugins/websocket.js";
import { initializeNotifications, notifyVideoReady } from "../services/notificationService.js";
import { io as connectClient, type Socket as ClientSocket } from "socket.io-client";
import { createHmac } from "node:crypto";
import { env } from "../config/env.js";
import type { AddressInfo } from "node:net";
import type { UserPayload } from "../types/index.js";

// Drive upload needs multipart, registered in the same scope as its routes
async function driveWithMultipart(fastify: FastifyInstance) {
  await fastify.register(multipart);
  await fastify.register(driveRoutes);
}

const app = await buildApp(
  videoRoutes,
  commentRoutes,
  sharingRoutes,
  folderRoutes,
  driveWithMultipart,
  googleAuthRoutes
);
after(() => app.close());

const companyToken = signToken(app);
const ownerToken = signToken(app, { id: OWNER_ID, email: "owner@example.com" });
const gmailToken = signToken(app, { id: "gmail-1", email: "someone@gmail.com" });

const PASSWORD = "open-sesame";
const passwordHash = await bcrypt.hash(PASSWORD, 4);
// Share passes are bound to the video and its current password hash
const PW1 = { id: "video-1", password: passwordHash };
const PW2 = { id: "video-2", password: passwordHash };

type Row = ReturnType<typeof videoRow>;

// Fake video table; `writes` records every mutation a handler attempted
function useVideos(...rows: Row[]) {
  const writes: string[] = [];
  const byId = (id: string) => rows.find((r) => r.id === id) ?? null;
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id?: string; shareId?: string } }) =>
      where.id
        ? byId(where.id)
        : (rows.find((r) => r.shareId === where.shareId) ?? null),
    create: async () => {
      writes.push("video.create");
      return {};
    },
    update: async () => {
      writes.push("video.update");
      return {};
    },
  });
  return writes;
}

function passwordVideo(overrides: Partial<Parameters<typeof videoRow>[0]> = {}) {
  return videoRow({ visibility: "PASSWORD", password: passwordHash, ...overrides });
}

// Records whether a view heartbeat reached the database
function trackViews() {
  const views = { recorded: 0 };
  stubPrisma("videoView", {
    findFirst: async () => null,
    create: async () => {
      views.recorded += 1;
      return {};
    },
    update: async () => {
      views.recorded += 1;
      return {};
    },
  });
  return views;
}

const NOW = new Date("2026-10-01T00:00:00Z");
const commentRow = {
  id: "c-1",
  videoId: "video-1",
  userId: "viewer-1",
  user: { id: "viewer-1", name: "Viewer", avatar: null },
  text: "hi",
  timestamp: null,
  parentId: null,
  replies: [],
  createdAt: NOW,
  updatedAt: NOW,
};

beforeEach(() => {
  stubActivityLog();
  stubPrisma("comment", {
    findMany: async () => [],
    findUnique: async () => commentRow,
    create: async () => commentRow,
  });
  stubPrisma("reaction", {
    findMany: async () => [],
    findFirst: async () => null,
    create: async () => ({
      id: "r-1",
      videoId: "video-1",
      userId: "viewer-1",
      user: { id: "viewer-1", name: "Viewer", avatar: null },
      emoji: "🔥",
      timestamp: 1,
      createdAt: NOW,
    }),
  });
});

function passHeader(pass: string) {
  return { "x-share-pass": pass };
}

// ─── Share pass: issued by the share API ─────────────────────────────────────

test("share API: sharePass only for PASSWORD after the correct password", async () => {
  useVideos(passwordVideo());
  const ok = await app.inject({
    method: "GET",
    url: `/api/share/share-abc?password=${PASSWORD}`,
  });
  assert.equal(ok.statusCode, 200);
  const pass = ok.json().data.sharePass;
  assert.equal(typeof pass, "string");
  assert.equal(verifySharePass(PW1, pass), true);

  const wrong = await app.inject({ method: "GET", url: "/api/share/share-abc?password=nope" });
  assert.equal(wrong.statusCode, 401);
  assert.ok(!wrong.body.includes("sharePass"));

  // Owner sees a PASSWORD video without a password: no pass minted
  const owner = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(ownerToken),
  });
  assert.equal(owner.statusCode, 200);
  assert.equal("sharePass" in owner.json().data, false);

  for (const visibility of ["WORKSPACE", "ANYONE_WITH_LINK"] as Visibility[]) {
    useVideos(videoRow({ visibility, password: passwordHash }));
    const res = await app.inject({
      method: "GET",
      url: `/api/share/share-abc?password=${PASSWORD}`,
      headers: bearer(companyToken),
    });
    assert.equal(res.statusCode, 200, visibility);
    assert.equal("sharePass" in res.json().data, false, visibility);
  }
});

// ─── Share pass: accepted by the companion calls ─────────────────────────────

test("PASSWORD + valid pass: reactions and comments open, writes allowed, view recorded", async () => {
  useVideos(passwordVideo());
  const views = trackViews();
  const headers = passHeader(signSharePass(PW1));

  const reactions = await app.inject({ method: "GET", url: "/api/videos/video-1/reactions", headers });
  assert.equal(reactions.statusCode, 200);
  const comments = await app.inject({ method: "GET", url: "/api/videos/video-1/comments", headers });
  assert.equal(comments.statusCode, 200);

  const signedIn = { ...headers, ...bearer(companyToken) };
  const toggle = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/reactions",
    headers: signedIn,
    payload: { emoji: "🔥", timestamp: 1 },
  });
  assert.equal(toggle.statusCode, 201);
  const comment = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/comments",
    headers: signedIn,
    payload: { text: "hi" },
  });
  assert.equal(comment.statusCode, 201);
  const reply = await app.inject({
    method: "POST",
    url: "/api/comments/c-1/replies",
    headers: signedIn,
    payload: { text: "hi back" },
  });
  assert.equal(reply.statusCode, 201);

  const view = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/view",
    headers,
    payload: { watchedSeconds: 0, completionRate: 0 },
  });
  assert.equal(view.statusCode, 200);
  assert.equal(views.recorded, 1);
});

test("PASSWORD without a valid pass: no, forged, expired or other-video pass → denied", async () => {
  useVideos(passwordVideo());
  const views = trackViews();
  const expired = signSharePass(PW1, Date.now() - 4 * 60 * 60 * 1000);
  const passes: Array<Record<string, string>> = [
    {},
    passHeader("123.forged"),
    passHeader(expired),
    passHeader(signSharePass(PW2)),
    // A Drive stream signature is not a share pass
    (() => {
      const u = new URL(signDriveStreamUrl("video-1", STREAM_VIDEO));
      return passHeader(`${u.searchParams.get("exp")}.${u.searchParams.get("sig")}`);
    })(),
  ];

  for (const headers of passes) {
    const label = JSON.stringify(headers);
    for (const path of ["reactions", "comments"]) {
      const anon = await app.inject({ method: "GET", url: `/api/videos/video-1/${path}`, headers });
      assert.equal(anon.statusCode, 401, `${path} ${label}`);
      assert.equal(anon.json().code, "SIGN_IN_REQUIRED");
      assertNoVideoLeak(anon.body);
    }
    const signedIn = { ...headers, ...bearer(companyToken) };
    const toggle = await app.inject({
      method: "POST",
      url: "/api/videos/video-1/reactions",
      headers: signedIn,
      payload: { emoji: "🔥", timestamp: 1 },
    });
    assert.equal(toggle.statusCode, 403, label);
    assertNoVideoLeak(toggle.body);
    const comment = await app.inject({
      method: "POST",
      url: "/api/videos/video-1/comments",
      headers: signedIn,
      payload: { text: "hi" },
    });
    assert.equal(comment.statusCode, 403, label);
    const reply = await app.inject({
      method: "POST",
      url: "/api/comments/c-1/replies",
      headers: signedIn,
      payload: { text: "hi" },
    });
    assert.equal(reply.statusCode, 403, label);

    await app.inject({
      method: "POST",
      url: "/api/videos/video-1/view",
      headers,
      payload: { watchedSeconds: 0, completionRate: 0 },
    });
  }
  assert.equal(views.recorded, 0);
});

test("a share pass grants nothing on PRIVATE or WORKSPACE videos", async () => {
  const headers = passHeader(signSharePass(PW1));
  for (const visibility of ["PRIVATE", "WORKSPACE"] as Visibility[]) {
    useVideos(videoRow({ visibility }));
    const views = trackViews();
    for (const path of ["reactions", "comments"]) {
      const anon = await app.inject({ method: "GET", url: `/api/videos/video-1/${path}`, headers });
      assert.equal(anon.statusCode, 401, `${visibility} ${path}`);
      assert.equal(anon.json().code, "SIGN_IN_REQUIRED");
      assertNoVideoLeak(anon.body);
    }
    await app.inject({
      method: "POST",
      url: "/api/videos/video-1/view",
      headers,
      payload: { watchedSeconds: 0, completionRate: 0 },
    });
    assert.equal(views.recorded, 0, visibility);
  }

  useVideos(videoRow({ visibility: "PRIVATE" }));
  const other = await app.inject({
    method: "GET",
    url: "/api/videos/video-1/reactions",
    headers: { ...headers, ...bearer(companyToken) },
  });
  assert.equal(other.statusCode, 403);
  assert.equal(other.json().code, "VIDEO_FORBIDDEN");

  // GET /api/videos/:id never takes a pass
  useVideos(passwordVideo());
  const byId = await app.inject({
    method: "GET",
    url: "/api/videos/video-1",
    headers: { ...headers, ...bearer(companyToken) },
  });
  assert.equal(byId.statusCode, 403);
});

test("CORS preflight allows the X-Share-Pass header", async () => {
  const corsApp = Fastify({ logger: false });
  await corsApp.register(corsPlugin);
  corsApp.get("/x", async () => ({}));
  await corsApp.ready();
  const res = await corsApp.inject({
    method: "OPTIONS",
    url: "/x",
    headers: {
      origin: "http://web.test",
      "access-control-request-method": "GET",
      "access-control-request-headers": "x-share-pass",
    },
  });
  await corsApp.close();
  assert.match(String(res.headers["access-control-allow-headers"]), /X-Share-Pass/i);
});

// ─── Socket ──────────────────────────────────────────────────────────────────

test("socket join: PASSWORD needs a valid pass for that video; it opens nothing else", () => {
  const company = { id: "viewer-1", role: "MEMBER" as const };
  const pw = {
    id: "video-1",
    userId: OWNER_ID,
    visibility: "PASSWORD" as const,
    password: passwordHash,
  };
  const pass = signSharePass(PW1);
  assert.equal(authorizeVideoJoin(pw, null, pass), true);
  assert.equal(authorizeVideoJoin(pw, company, pass), true);
  assert.equal(authorizeVideoJoin(pw, null), false);
  assert.equal(authorizeVideoJoin(pw, null, "1.forged"), false);
  assert.equal(authorizeVideoJoin(pw, null, signSharePass(PW2)), false);
  assert.equal(authorizeVideoJoin({ ...pw, visibility: "PRIVATE" }, null, pass), false);
  assert.equal(authorizeVideoJoin({ ...pw, visibility: "PRIVATE" }, company, pass), false);
  assert.equal(authorizeVideoJoin({ ...pw, visibility: "WORKSPACE" }, null, pass), false);
  assert.equal(authorizeVideoJoin(null, null, pass), false);
});

test("socket join payload: legacy id string or { videoId, sharePass }", () => {
  assert.deepEqual(parseJoinVideoPayload("video-1"), { videoId: "video-1" });
  assert.deepEqual(parseJoinVideoPayload({ videoId: "video-1", sharePass: "p" }), {
    videoId: "video-1",
    sharePass: "p",
  });
  assert.deepEqual(parseJoinVideoPayload({ videoId: "video-1", sharePass: 5 }), {
    videoId: "video-1",
  });
  for (const bad of ["", null, undefined, 42, {}, { videoId: "" }, { videoId: 1 }]) {
    assert.equal(parseJoinVideoPayload(bad), null, JSON.stringify(bad));
  }
});

test("socket handshake: company token → viewer; non-company, invalid or missing → anonymous", () => {
  const verify = (t: string) => app.jwt.verify<UserPayload>(t);
  const domains = ["example.com"];
  assert.equal(resolveSocketViewer(companyToken, verify, domains)?.id, "viewer-1");
  assert.equal(resolveSocketViewer(gmailToken, verify, domains), null);
  assert.equal(resolveSocketViewer("not-a-jwt", verify, domains), null);
  assert.equal(resolveSocketViewer(`${companyToken}x`, verify, domains), null);
  assert.equal(resolveSocketViewer("", verify, domains), null);
  assert.equal(resolveSocketViewer(undefined, verify, domains), null);
  assert.equal(resolveSocketViewer(123, verify, domains), null);
  const expired = () => {
    throw new Error("expired");
  };
  assert.equal(resolveSocketViewer(companyToken, expired, domains), null);
});

test("socket relay: dropped unless the socket joined that video's room", () => {
  const rooms = new Set(["socket-id", "video:video-1"]);
  assert.equal(canRelayToVideo(rooms, "video-1"), true);
  assert.equal(canRelayToVideo(rooms, "video-2"), false);
  assert.equal(canRelayToVideo(new Set(["socket-id"]), "video-1"), false);
  assert.equal(canRelayToVideo(rooms, undefined), false);
  assert.equal(canRelayToVideo(rooms, { videoId: "video-1" }), false);
});

// ─── NFR-2: /notifications handshake ─────────────────────────────────────────

test("notificationRoomFor: own user room for a viewer, null (refuse) otherwise", () => {
  const verify = (t: string) => app.jwt.verify<UserPayload>(t);
  const domains = ["example.com"];
  assert.equal(
    notificationRoomFor(resolveSocketViewer(companyToken, verify, domains)),
    "user:viewer-1"
  );
  for (const bad of [gmailToken, "not-a-jwt", `${companyToken}x`, "", undefined, 123, null]) {
    assert.equal(
      notificationRoomFor(resolveSocketViewer(bad, verify, domains)),
      null,
      String(bad)
    );
  }
  assert.equal(notificationRoomFor(null), null);
});

test("/notifications socket: refuses without a company token; join-user cannot spy", async () => {
  // Hand-made HS256 so expiry and secret are exact, whatever the signer allows
  const handSigned = (payload: object, secret: string) => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}`;
    return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const viewer = { id: "viewer-1", email: "viewer@example.com", role: "MEMBER" };
  const refused = [
    undefined,
    "not-a-jwt",
    `${companyToken}x`,
    `Bearer ${companyToken}`,
    gmailToken,
    handSigned({ ...viewer, iat: now - 120, exp: now - 60 }, env.JWT_SECRET), // expired
    handSigned({ ...viewer, iat: now }, "not-the-server-secret"), // forged
    handSigned({ email: viewer.email, iat: now, exp: now + 60 }, env.JWT_SECRET), // no id
  ];

  const wsApp = Fastify({ logger: false });
  await wsApp.register(authPlugin);
  await wsApp.register(websocketPlugin);
  await wsApp.ready();
  initializeNotifications(wsApp.io);
  await wsApp.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(wsApp.server.address() as AddressInfo).port}/notifications`;
  const clients: ClientSocket[] = [];
  const connect = (token?: string) => {
    const c = connectClient(url, {
      auth: token === undefined ? {} : { token },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    clients.push(c);
    return c;
  };
  // Never hang the suite on a server that does not answer
  const within = <T>(p: Promise<T>, what: string) =>
    Promise.race([
      p,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`timed out: ${what}`)), 2000)
      ),
    ]);
  const outcome = (c: ClientSocket) =>
    within(
      new Promise<string>((resolve) => {
        c.on("connect", () => resolve("connected"));
        c.on("connect_error", (e) => resolve(e.message));
      }),
      "handshake"
    );
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  try {
    for (const token of refused) {
      assert.equal(await outcome(connect(token)), "UNAUTHORIZED", String(token).slice(0, 12));
    }

    const a = connect(companyToken); // user viewer-1
    assert.equal(await outcome(a), "connected");
    const got: string[] = [];
    const mine = within(
      new Promise<void>((resolve) =>
        a.on("video-ready", (p: { videoId: string }) => {
          got.push(p.videoId);
          if (p.videoId === "vid-for-a") resolve();
        })
      ),
      "own notification"
    );
    for (const junk of ["owner-1", "viewer-1", null, 42, {}]) a.emit("join-user", junk);
    await wait(100); // let the server handle the join-user attempts first

    // One connection delivers in order: had B's event leaked, it lands before A's
    notifyVideoReady("owner-1", "vid-for-b", "Secret title");
    notifyVideoReady("viewer-1", "vid-for-a", "Mine");
    await mine;
    assert.deepEqual(got, ["vid-for-a"]);
  } finally {
    for (const c of clients) c.close();
    await wsApp.close();
  }
});

// ─── P2: client Drive keys, ambiguous Drive owners ───────────────────────────

test("P2: upload routes reject client-supplied gdrive: keys", async () => {
  const writes = useVideos(videoRow({ userId: "viewer-1" }));
  for (const key of ["gdrive:1VictimFileId", " GDrive:1VictimFileId"]) {
    // (Create takes no storage key from the client at all any more:
    // uploadChecks.test.ts "a storage key sent by the client is ignored")
    const complete = await app.inject({
      method: "POST",
      url: "/api/videos/video-1/upload/complete",
      headers: bearer(companyToken),
      payload: { key, uploadId: "u", parts: [] },
    });
    assert.equal(complete.statusCode, 400, key);

    const presign = await app.inject({
      method: "POST",
      url: "/api/videos/video-1/upload/presign",
      headers: bearer(companyToken),
      payload: { key, uploadId: "u", partNumber: 1 },
    });
    assert.equal(presign.statusCode, 400, key);
  }
  assert.deepEqual(writes, []);
});

test("P2: Drive stream for a fileId referenced by two owners → 404, Drive never called", async () => {
  const realFetch = globalThis.fetch;
  let driveCalls = 0;
  globalThis.fetch = (async () => {
    driveCalls += 1;
    return new Response("bytes");
  }) as typeof fetch;
  try {
    stubPrisma("video", {
      findMany: async () => [streamVideoRow(OWNER_ID), streamVideoRow("intruder-1")],
    });
    stubPrisma("user", {
      findUnique: async () => ({ googleAccessToken: "tok", googleRefreshToken: null }),
    });
    const u = new URL(signDriveStreamUrl("1SharedByTwoOwners", STREAM_VIDEO));
    const res = await app.inject({ method: "GET", url: `${u.pathname}${u.search}` });
    assert.equal(res.statusCode, 404);
    assert.equal(driveCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }

  assert.equal(singleOwnerId([]), null);
  assert.equal(singleOwnerId([{ userId: "a" }, { userId: "a" }]), "a");
  assert.equal(singleOwnerId([{ userId: "a" }, { userId: "b" }]), null);
});

// ─── P5: folder counts use the list's access filter ──────────────────────────

test("P5: folder video counts use the same filter as the folder list", async () => {
  stubPrisma("user", {
    findUnique: async () => ({ disabledAt: null }),
    findMany: sameWorkspaceUsers(),
  });
  const includes: Array<Record<string, any>> = [];
  stubPrisma("folder", {
    findMany: async ({ include }: { include: Record<string, any> }) => {
      includes.push(include);
      return [];
    },
  });

  await app.inject({ method: "GET", url: "/api/folders", headers: bearer(companyToken) });
  const member = { id: "viewer-1", role: "MEMBER" as const };
  const memberFilter = await visibleVideosWhere(member);
  assert.deepEqual(includes[0]!._count.select.videos.where, memberFilter);
  assert.deepEqual(includes[0]!.children.include._count.select.videos.where, memberFilter);
  assert.deepEqual(await folderVideosWhere("f1", member), { folderId: "f1", ...memberFilter });
  assert.ok(JSON.stringify(memberFilter).includes('"WORKSPACE"'));
  assert.ok(!JSON.stringify(memberFilter).includes('"PRIVATE"'));
  assert.ok(!JSON.stringify(memberFilter).includes('"PASSWORD"'));

  await app.inject({
    method: "GET",
    url: "/api/folders",
    headers: bearer(signToken(app, { id: "admin-1", role: "ADMIN" })),
  });
  // Admins get the same filter as members, never an unfiltered listing
  const adminFilter = await visibleVideosWhere({ id: "admin-1", role: "ADMIN" });
  assert.deepEqual(includes[1]!._count.select.videos.where, adminFilter);
  assert.ok(!JSON.stringify(adminFilter).includes('"PRIVATE"'));
});

// ─── P6 / P7: login callback redirects ───────────────────────────────────────

test("P6/P7: buildLoginRedirect", () => {
  const client = "http://web.test";
  assert.equal(
    buildLoginRedirect({ kind: "company-account-required" }, "/share/abc", client),
    "http://web.test/share/abc?signin=failed"
  );
  assert.match(
    buildLoginRedirect({ kind: "company-account-required" }, null, client),
    /^http:\/\/web\.test\/login\?error=/
  );
  // R9: the error path keeps a safe returnTo so a retry from /login comes back
  assert.equal(
    buildLoginRedirect({ kind: "error", message: "access_denied" }, "/share/abc", client),
    "http://web.test/login?error=access_denied&returnTo=%2Fshare%2Fabc"
  );
  assert.equal(
    buildLoginRedirect({ kind: "error", message: "access_denied" }, null, client),
    "http://web.test/login?error=access_denied"
  );
  // Unsafe values never travel, on any branch
  for (const unsafe of ["//evil.com", "https://evil.com", "/settings", "/share/a?x=1"]) {
    assert.equal(
      buildLoginRedirect({ kind: "error", message: "x" }, unsafe, client),
      "http://web.test/login?error=x",
      unsafe
    );
    assert.match(
      buildLoginRedirect({ kind: "company-account-required" }, unsafe, client),
      /^http:\/\/web\.test\/login\?error=[^&]*$/,
      unsafe
    );
    assert.equal(
      buildLoginRedirect({ kind: "success", code: "one.time" }, unsafe, client),
      "http://web.test/login?code=one.time&google=success",
      unsafe
    );
  }
  // Success carries a one-time code, never the session
  assert.equal(
    buildLoginRedirect({ kind: "success", code: "one.time" }, "/share/abc", client),
    "http://web.test/login?code=one.time&google=success&returnTo=%2Fshare%2Fabc"
  );
  assert.equal(
    buildLoginRedirect({ kind: "success", code: "one.time" }, null, client),
    "http://web.test/login?code=one.time&google=success"
  );
});

// googleapis' overloaded factories don't fit mock.method's typing
const googleMockable = google as unknown as Record<"oauth2" | "drive", () => unknown>;

// Refused Drive grants are revoked; counted here, never sent to Google
let revokeCalls = 0;

function stubGoogle(profile: { email: string; hd: string | null }) {
  const getToken = mock.method(google.auth.OAuth2.prototype, "getToken", async () => ({
    tokens: { access_token: "google-access" },
  }));
  revokeCalls = 0;
  mock.method(google.auth.OAuth2.prototype, "revokeToken", async () => {
    revokeCalls++;
    return {};
  });
  mock.method(googleMockable, "oauth2", () => ({
    userinfo: {
      get: async () => ({
        data: {
          email: profile.email,
          name: "Person",
          picture: null,
          hd: profile.hd,
          verified_email: true,
        },
      }),
    },
  }));
  return getToken;
}

const CALLBACKS = ["/api/auth/google/callback"];
// What a browser that started sign-in from this site sends through Google
const signedLoginState = () =>
  encodeURIComponent(encodeLoginState("/share/abc", LOGIN_CHALLENGE));

test("P6: non-company account with a signed returnTo → share page ?signin=failed only", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "someone@gmail.com", hd: null });
  const state = signedLoginState();
  for (const path of CALLBACKS) {
    const res = await app.inject({ method: "GET", url: `${path}?code=c&state=${state}` });
    assert.equal(res.statusCode, 302, path);
    assert.equal(res.headers.location, "http://web.test/share/abc?signin=failed", path);
  }
});

test("P6: company sign-in success → /login?code=…&google=success&returnTo=…, traded once for the session", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  stubPrisma("user", {
    findUnique: async () => ({
      id: "viewer-1",
      email: "viewer@example.com",
      name: "Viewer",
      avatar: null,
      role: "MEMBER",
      workspaceId: "ws-1",
    }),
    // Like Prisma: the updated row comes back
    update: async ({ data }: { data: Record<string, unknown> }) => ({
      id: "viewer-1",
      email: "viewer@example.com",
      name: "Viewer",
      avatar: null,
      role: "MEMBER",
      workspaceId: "ws-1",
      ...data,
    }),
  });
  const state = signedLoginState();
  for (const path of CALLBACKS) {
    const res = await app.inject({ method: "GET", url: `${path}?code=c&state=${state}` });
    assert.equal(res.statusCode, 302, path);
    const location = new URL(res.headers.location as string);
    assert.equal(`${location.origin}${location.pathname}`, "http://web.test/login", path);
    assert.equal(location.searchParams.get("google"), "success");
    assert.equal(location.searchParams.get("returnTo"), "/share/abc");
    // The session itself never appears in the address
    assert.equal(location.searchParams.get("token"), null);
    const code = location.searchParams.get("code")!;
    const trade = (verifier: string) =>
      app.inject({
        method: "POST",
        url: "/api/auth/google/session",
        payload: { code, verifier },
      });

    // Someone who only has the link (no verifier) gets nothing
    assert.equal((await trade("x".repeat(43))).statusCode, 400);
    const ok = await trade(LOGIN_VERIFIER);
    assert.equal(ok.statusCode, 200, ok.body);
    const payload = app.jwt.verify<UserPayload>(ok.json().data.token);
    assert.equal(payload.id, "viewer-1");
    // One-time
    assert.equal((await trade(LOGIN_VERIFIER)).statusCode, 400);
  }
});

test("P6: a sign-in that was not started from this site is not completed", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  // Signed state, but no challenge: nobody could trade the code in
  for (const state of ["login", encodeURIComponent(encodeLoginState("/share/abc"))]) {
    const res = await app.inject({
      method: "GET",
      url: `/api/auth/google/callback?code=c&state=${state}`,
    });
    const location = new URL(res.headers.location as string);
    assert.equal(location.pathname, "/login", state);
    assert.ok(location.searchParams.get("error"), state);
    assert.equal(location.searchParams.get("code"), null, state);
    assert.equal(location.searchParams.get("token"), null, state);
  }
  // Google was never asked
  assert.equal(getToken.mock.callCount(), 0);
});

test("P6/R9: other failures with a signed returnTo go to /login?error=…&returnTo=…", async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(google.auth.OAuth2.prototype, "getToken", async () => {
    throw new Error("invalid_grant");
  });
  const state = signedLoginState();
  for (const path of CALLBACKS) {
    const res = await app.inject({ method: "GET", url: `${path}?code=c&state=${state}` });
    assert.equal(
      res.headers.location,
      "http://web.test/login?error=invalid_grant&returnTo=%2Fshare%2Fabc",
      path
    );

    // Google's own ?error= and a missing code keep it too
    const denied = await app.inject({
      method: "GET",
      url: `${path}?error=access_denied&state=${state}`,
    });
    assert.equal(
      denied.headers.location,
      "http://web.test/login?error=access_denied&returnTo=%2Fshare%2Fabc",
      path
    );
    const noCode = new URL(
      (await app.inject({ method: "GET", url: `${path}?state=${state}` })).headers
        .location as string
    );
    assert.equal(noCode.pathname, "/login", path);
    assert.ok(noCode.searchParams.get("error"), path);
    assert.equal(noCode.searchParams.get("returnTo"), "/share/abc", path);

    // Tampered state → plain /login?error= with no returnTo
    const tampered = await app.inject({
      method: "GET",
      url: `${path}?code=c&state=${state}x`,
    });
    assert.ok(!String(tampered.headers.location).includes("returnTo"), path);
  }
});

// ─── P9: malformed sprite / thumbnail keys ───────────────────────────────────

test("P9: non-string sprite or thumbnail keys resolve to null, never throw", async () => {
  const base = { intervalSeconds: 2, tileWidth: 1, tileHeight: 1, columns: 1, frameCount: 1 };
  for (const key of [123, ["gdrive:x"], { k: 1 }, null, true, ""]) {
    assert.equal(await resolvePreviewSprite({ ...base, key } as never, STREAM_VIDEO), null, JSON.stringify(key));
    assert.equal(await generateThumbnailUrl(key, STREAM_VIDEO), null, JSON.stringify(key));
  }
  assert.equal(await resolvePreviewSprite("gdrive:x", STREAM_VIDEO), null);
  assert.equal(await resolvePreviewSprite([1, 2], STREAM_VIDEO), null);

  const out = await formatVideo(videoRow({ previewSprite: { ...base, key: 5 } }) as never);
  assert.equal(out.previewSprite, null);
  assert.equal(out.title, SECRET_TITLE);
});

// ─── P10: Drive upload response carries no Drive ids or URLs ────────────────

test("P10: Drive upload response has no Drive file id, Drive link or drive.google.com URL", async (t) => {
  t.after(() => mock.restoreAll());
  const NEW_FILE_ID = "1NewlyUploadedDriveFileIdXXXXXXX";
  const writes = useVideos(videoRow({ userId: "viewer-1", originalKey: "pending", processedKey: null }));
  stubPrisma("user", {
    findUnique: async () => ({
      googleAccessToken: "drive-token",
      googleRefreshToken: null,
      googleDriveFolder: "folder-1",
    }),
    update: async () => ({}),
  });
  const permissions: unknown[] = [];
  mock.method(googleMockable, "drive", () => ({
    files: {
      get: async () => ({ data: { id: "folder-1", trashed: false } }),
      create: async ({ media }: { media: { body: AsyncIterable<unknown> } }) => {
        for await (const _chunk of media.body) {
          // drain the upload stream
        }
        return {
          data: {
            id: NEW_FILE_ID,
            webViewLink: `https://drive.google.com/file/d/${NEW_FILE_ID}/view`,
          },
        };
      },
    },
    permissions: {
      create: async (args: { requestBody: unknown }) => {
        permissions.push(args.requestBody);
        return { data: {} };
      },
    },
  }));

  const boundary = "----screendocktest";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="recording.webm"\r\n` +
        `Content-Type: video/webm\r\n\r\n`
    ),
    // A WebM file starts with the EBML signature; the server checks it
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    Buffer.from(`fake-video-bytes\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/upload/drive",
    headers: {
      ...bearer(companyToken),
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: body,
  });

  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), { success: true, data: { videoId: "video-1", status: "READY" } });
  assert.ok(!res.body.includes(NEW_FILE_ID));
  assert.ok(!res.body.includes("drive.google.com"));
  assert.ok(writes.includes("video.update"));
  // The new file was shared with the company domain only
  assert.deepEqual(permissions, [
    { role: "reader", type: "domain", domain: "example.com", allowFileDiscovery: false },
  ]);
});

// ─── Review loop 2 ───────────────────────────────────────────────────────────

test("R1: a pass minted under password hash A fails once the hash is B", async () => {
  const hashB = await bcrypt.hash("new-password", 4);
  const passA = signSharePass(PW1);
  // Same video, password changed → every companion path denies the old pass
  useVideos(passwordVideo({ password: hashB }));
  const views = trackViews();
  const headers = passHeader(passA);
  for (const path of ["reactions", "comments"]) {
    const anon = await app.inject({ method: "GET", url: `/api/videos/video-1/${path}`, headers });
    assert.equal(anon.statusCode, 401, path);
    assertNoVideoLeak(anon.body);
  }
  const comment = await app.inject({
    method: "POST",
    url: "/api/videos/video-1/comments",
    headers: { ...headers, ...bearer(companyToken) },
    payload: { text: "hi" },
  });
  assert.equal(comment.statusCode, 403);
  await app.inject({
    method: "POST",
    url: "/api/videos/video-1/view",
    headers,
    payload: { watchedSeconds: 0, completionRate: 0 },
  });
  assert.equal(views.recorded, 0);

  const pwB = { id: "video-1", userId: OWNER_ID, visibility: "PASSWORD" as const, password: hashB };
  assert.equal(authorizeVideoJoin(pwB, null, passA), false);
  assert.equal(authorizeVideoJoin({ ...pwB, password: passwordHash }, null, passA), true);
  // Password cleared on a PASSWORD row → no pass is accepted
  assert.equal(authorizeVideoJoin({ ...pwB, password: null }, null, passA), false);

  // A pass the share API mints now is bound to hash B, and never echoes it
  const fresh = await app.inject({ method: "GET", url: "/api/share/share-abc?password=new-password" });
  assert.equal(fresh.statusCode, 200);
  const passB = fresh.json().data.sharePass as string;
  assert.equal(verifySharePass({ id: "video-1", password: hashB }, passB), true);
  assert.equal(verifySharePass(PW1, passB), false);
  assert.ok(!fresh.body.includes(hashB));
  assert.ok(!fresh.body.includes("$2"));
});

test("R7: a repeated ?password= (array) counts as missing → 401 PASSWORD_REQUIRED", async () => {
  useVideos(passwordVideo());
  for (const url of [
    `/api/share/share-abc?password=${PASSWORD}&password=${PASSWORD}`,
    "/api/share/share-abc?password=nope&password=nope",
  ]) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 401, url);
    assert.equal(res.json().code, "PASSWORD_REQUIRED", url);
    assertNoVideoLeak(res.body);
  }
});

test("R8: PASSWORD with no stored hash → 500 VIDEO_MISCONFIGURED, no metadata; owner still in", async (t) => {
  useVideos(videoRow({ visibility: "PASSWORD", password: null }));
  // The harness app logs nothing; a twin with a capturing log stream checks
  // that the misconfiguration is reported
  const logLines: string[] = [];
  const logged = Fastify({
    logger: { level: "error", stream: { write: (line: string) => logLines.push(line) } },
  });
  await logged.register(authPlugin);
  await logged.register(sharingRoutes);
  await logged.ready();
  t.after(() => logged.close());
  const anonRes = await logged.inject({ method: "GET", url: "/api/share/share-abc" });
  assert.equal(anonRes.statusCode, 500);
  assert.equal(logLines.length, 1);
  assert.match(logLines[0]!, /no stored password hash/);
  assert.match(logLines[0]!, /video-1/);

  const adminToken = signToken(app, { id: "admin-1", role: "ADMIN" });
  for (const headers of [{}, bearer(companyToken), bearer(gmailToken), bearer(adminToken)]) {
    for (const url of ["/api/share/share-abc", `/api/share/share-abc?password=${PASSWORD}`]) {
      const res = await app.inject({ method: "GET", url, headers });
      assert.equal(res.statusCode, 500, url);
      assert.deepEqual(res.json(), {
        success: false,
        data: null,
        error: "Video password configuration error",
        code: "VIDEO_MISCONFIGURED",
      });
      assertNoVideoLeak(res.body);
    }
  }

  const res = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(ownerToken),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().data.title, SECRET_TITLE);
  assert.equal("sharePass" in res.json().data, false);
});

test("R10: upload/part rejects a gdrive: key before touching storage", async (t) => {
  let s3Calls = 0;
  t.mock.method(s3Client, "send", async () => {
    s3Calls += 1;
    return {};
  });
  // Same raw-body parser the server registers in index.ts
  const partApp = await buildApp(async (fastify) => {
    fastify.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body)
    );
    await fastify.register(videoRoutes);
  });
  t.after(() => partApp.close());
  const token = signToken(partApp);
  for (const key of ["gdrive:1VictimFileId", " GDrive:1VictimFileId"]) {
    const res = await partApp.inject({
      method: "POST",
      url: `/api/videos/video-1/upload/part?key=${encodeURIComponent(key)}&uploadId=u&partNumber=1`,
      headers: { ...bearer(token), "content-type": "application/octet-stream" },
      payload: Buffer.from("chunk"),
    });
    assert.equal(res.statusCode, 400, key);
    assert.equal(res.json().error, "Invalid storage key");
  }
  assert.equal(s3Calls, 0);
});

test("R10: HLS with a signed share query → 200; variant links carry share&exp&sig", async (t) => {
  const master = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720",
    "720p.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360",
    "360p.m3u8",
  ].join("\n");
  const fetched: string[] = [];
  t.mock.method(s3Client, "send", async (command: { input: { Key: string } }) => {
    fetched.push(command.input.Key);
    return { Body: { transformToString: async () => master } };
  });
  // A video id of its own so the module's playlist cache can't serve it stale
  const row = videoRow({
    id: "video-hls",
    visibility: "WORKSPACE",
    originalKey: "videos/owner-1/video-hls/original.webm",
    processedKey: "videos/owner-1/video-hls/hls/master.m3u8",
    thumbnailKey: null,
  });
  useVideos(row);
  const query = signHlsShareQuery(row);
  const res = await app.inject({
    method: "GET",
    url: `/api/videos/video-hls/hls/master.m3u8?${query}`,
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.headers["content-type"], "application/vnd.apple.mpegurl");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.deepEqual(fetched, ["videos/owner-1/video-hls/processed/master.m3u8"]);

  const signed = new URLSearchParams(query);
  const variants = res.body.split("\n").filter((l) => l.endsWith(".m3u8") || l.includes(".m3u8?"));
  assert.equal(variants.length, 2);
  for (const line of variants) {
    const url = new URL(line);
    assert.match(url.pathname, /^\/api\/videos\/video-hls\/hls\/(720p|360p)\.m3u8$/);
    assert.equal(url.searchParams.get("share"), "share-abc");
    assert.equal(url.searchParams.get("exp"), signed.get("exp"));
    assert.equal(url.searchParams.get("sig"), signed.get("sig"));
    assert.equal(url.searchParams.get("token"), null);
  }
  // Comment and tag lines pass through untouched
  assert.ok(res.body.startsWith("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000"));
});

// NFR-2: Drive-connect state is signed and the Google account must be the user's own
const DRIVE_USER = { id: "viewer-1", email: "viewer@example.com" };
const CB = "/api/auth/google/callback";
const SETTINGS_ERR = "http://web.test/settings?google_drive=error&code=";

function stubDriveUsers(row: { id: string; email: string } | null = DRIVE_USER) {
  const updates: unknown[] = [];
  stubPrisma("user", {
    // Only the user the state or token names exists
    findUnique: async ({ where }: { where: { id?: string } }) =>
      row && where.id === row.id ? row : null,
    update: async (args: unknown) => {
      updates.push(args);
      return {};
    },
  });
  return updates;
}

test("NFR-2: valid state + own company account → tokens saved, success redirect", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle({ email: " Viewer@Example.Com ", hd: "example.com" });
  const updates = stubDriveUsers();
  const state = encodeURIComponent(encodeDriveState("viewer-1"));
  const res = await app.inject({ method: "GET", url: `${CB}?code=c&state=${state}` });
  assert.equal(res.headers.location, "http://web.test/settings?google_drive=success");
  assert.equal(getToken.mock.callCount(), 1);
  assert.equal(updates.length, 1);
  assert.deepEqual((updates[0] as { where: unknown }).where, { id: "viewer-1" });
  assert.equal(revokeCalls, 0);
});

test("NFR-2: bare user id, tampered, wrong-secret and expired state → refused before Google", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  const updates = stubDriveUsers();
  const good = encodeDriveState("viewer-1");
  const [head, payload, sig] = good.split(".");
  const forgedPayload = Buffer.from(
    JSON.stringify({ u: "victim-2", exp: Date.now() + 60_000 })
  ).toString("base64url");
  const states = [
    "3f1c2a9e-1111-4222-8333-944455556666",
    "viewer-1",
    `${head}.${forgedPayload}.${sig}`,
    `${head}.${payload}.${sig}x`,
    encodeDriveState("viewer-1", Date.now() - 11 * 60 * 1000),
    "drive.a.b",
  ];
  for (const state of states) {
    const res = await app.inject({
      method: "GET",
      url: `${CB}?code=c&state=${encodeURIComponent(state)}`,
    });
    assert.equal(res.statusCode, 302, state);
    assert.equal(res.headers.location, `${SETTINGS_ERR}DRIVE_STATE_INVALID`, state);
  }
  // No state at all
  const none = await app.inject({ method: "GET", url: `${CB}?code=c` });
  assert.equal(none.headers.location, `${SETTINGS_ERR}DRIVE_STATE_INVALID`);
  assert.equal(getToken.mock.callCount(), 0);
  assert.equal(updates.length, 0);
});

test("NFR-2: A's state completed by company user B → mismatch, nothing saved", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle({ email: "bob@example.com", hd: "example.com" });
  const updates = stubDriveUsers();
  const state = encodeURIComponent(encodeDriveState("viewer-1"));
  const res = await app.inject({ method: "GET", url: `${CB}?code=c&state=${state}` });
  assert.equal(res.headers.location, `${SETTINGS_ERR}DRIVE_ACCOUNT_MISMATCH`);
  assert.equal(getToken.mock.callCount(), 1);
  assert.equal(updates.length, 0);
  assert.equal(revokeCalls, 1);
});

test("NFR-2: valid state for a user no longer in the DB → mismatch, nothing saved", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  const updates = stubDriveUsers(null);
  const state = encodeURIComponent(encodeDriveState("gone-1"));
  const res = await app.inject({ method: "GET", url: `${CB}?code=c&state=${state}` });
  assert.equal(res.headers.location, `${SETTINGS_ERR}DRIVE_ACCOUNT_MISMATCH`);
  assert.equal(updates.length, 0);
});

test("NFR-2: valid state but non-company Google account → company refusal, nothing saved", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "viewer@gmail.com", hd: null });
  const updates = stubDriveUsers();
  const state = encodeURIComponent(encodeDriveState("viewer-1"));
  const res = await app.inject({ method: "GET", url: `${CB}?code=c&state=${state}` });
  const location = new URL(res.headers.location as string);
  assert.equal(location.searchParams.get("google_drive"), "error");
  assert.equal(location.searchParams.get("code"), null);
  assert.match(location.searchParams.get("message") ?? "", /company account/i);
  assert.equal(updates.length, 0);
  assert.equal(revokeCalls, 1);
});

test("NFR-2: Google error= param keeps the existing settings redirect for any state", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  for (const state of [encodeDriveState("viewer-1"), "garbage"]) {
    const res = await app.inject({
      method: "GET",
      url: `${CB}?error=access_denied&state=${encodeURIComponent(state)}`,
    });
    assert.equal(
      res.headers.location,
      "http://web.test/settings?google_drive=error&message=access_denied"
    );
  }
  assert.equal(getToken.mock.callCount(), 0);
});

test("NFR-2: POST /connect-url returns the Google address with a signed Drive state", async () => {
  // The session in the address is no longer accepted
  const old = await app.inject({
    method: "GET",
    url: `/api/auth/google?token=${companyToken}`,
  });
  assert.equal(old.statusCode, 404);
  const anonymous = await app.inject({ method: "POST", url: "/api/auth/google/connect-url" });
  assert.equal(anonymous.statusCode, 401);

  const res = await app.inject({
    method: "POST",
    url: "/api/auth/google/connect-url",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 200, res.body);
  const state = new URL(res.json().data.url as string).searchParams.get("state");
  assert.ok(state?.startsWith("drive."));
  // Signed for the token's own user, not just any well-formed state
  assert.equal(decodeDriveState(state), "viewer-1");
});

test("NFR-2: POST /connect with another Google account → 403 DRIVE_ACCOUNT_MISMATCH, nothing saved", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "bob@example.com", hd: "example.com" });
  const updates = stubDriveUsers();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/google/connect",
    headers: bearer(companyToken),
    payload: { code: "c" },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "DRIVE_ACCOUNT_MISMATCH");
  assert.equal(updates.length, 0);
  assert.equal(revokeCalls, 1);
});

test("NFR-2: POST /connect with the user's own account → saved", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "viewer@example.com", hd: "example.com" });
  const updates = stubDriveUsers();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/google/connect",
    headers: bearer(companyToken),
    payload: { code: "c" },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(updates.length, 1);
});

test("NFR-2: POST /connect with a non-company Google account keeps COMPANY_ACCOUNT_REQUIRED", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "viewer@gmail.com", hd: null });
  const updates = stubDriveUsers();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/google/connect",
    headers: bearer(companyToken),
    payload: { code: "c" },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "COMPANY_ACCOUNT_REQUIRED");
  assert.equal(updates.length, 0);
});
