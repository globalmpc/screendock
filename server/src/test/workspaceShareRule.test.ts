// Merged WORKSPACE rule (staging DEP-2/DEP-4 + main's workspace-only links):
// a Company Account AND a current member of the owner's workspace, read from
// the database. Staging's codes and deny envelope; DEP-11 logs the decision.
// Also: link previews never reveal WORKSPACE, PRIVATE or PASSWORD videos.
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
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Visibility } from "@prisma/client";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import commentRoutes from "../modules/comments/comments.routes.js";
import { workspaceAccess } from "../lib/workspaceAccess.js";
import { authorizeVideoJoin } from "../plugins/websocket.js";

const app = await buildApp(sharingRoutes, videoRoutes, commentRoutes);
after(() => app.close());

const companyToken = signToken(app);
const gmailToken = signToken(app, { id: "gmail-1", email: "someone@gmail.com" });

let logRows: Array<Record<string, unknown>> = [];
let membershipQueries = 0;

// Members by id → workspace, as stored in the database
function useMembers(byId: Record<string, string | null>) {
  stubPrisma("user", {
    findUnique: async () => ({ disabledAt: null }),
    findMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      membershipQueries += 1;
      return where.id.in
        .filter((id) => id in byId)
        .map((id) => ({ id, workspaceId: byId[id] }));
    },
  });
}

beforeEach(() => {
  logRows = [];
  membershipQueries = 0;
  stubActivityLog();
  stubPrisma("comment", { findMany: async () => [] });
  stubPrisma("reaction", { findMany: async () => [] });
  stubPrisma("viewerAccessLog", {
    findFirst: async () => null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      logRows.push(data);
      return data;
    },
  });
  const row = videoRow();
  stubPrisma("video", {
    findUnique: async () => row,
  });
});

async function flushLog() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("same workspace (from the DB): share API 200, logged ALLOWED", async () => {
  useMembers({ "viewer-1": "ws-1", [OWNER_ID]: "ws-1" });
  const res = await app.inject({
    method: "GET",
    url: "/api/share/share-abc",
    headers: bearer(companyToken),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().data.title, SECRET_TITLE);
  assert.equal(membershipQueries, 1);
  await flushLog();
  assert.equal(logRows[0]?.outcome, "ALLOWED");
  assert.equal(logRows[0]?.viewerKind, "COMPANY");
});

test("company account in another workspace: 403 VIDEO_FORBIDDEN, no metadata, logged", async () => {
  // The JWT still says ws-1; the database is the source of truth
  useMembers({ "viewer-1": "ws-2", [OWNER_ID]: "ws-1" });
  for (const url of ["/api/share/share-abc", "/api/videos/video-1", "/api/videos/video-1/comments"]) {
    const res = await app.inject({ method: "GET", url, headers: bearer(companyToken) });
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().code, "VIDEO_FORBIDDEN", url);
    assertNoVideoLeak(res.body);
  }
  await flushLog();
  assert.ok(logRows.some((r) => r.path === "SHARE" && r.outcome === "VIDEO_FORBIDDEN"));
});

test("company account with no workspace, or owner unknown: 403", async () => {
  const cases: Array<Record<string, string | null>> = [
    { "viewer-1": null, [OWNER_ID]: "ws-1" },
    { "viewer-1": "ws-1" },
  ];
  for (const members of cases) {
    useMembers(members);
    const res = await app.inject({
      method: "GET",
      url: "/api/share/share-abc",
      headers: bearer(companyToken),
    });
    assert.equal(res.statusCode, 403);
    assertNoVideoLeak(res.body);
  }
});

test("anonymous and non-company (even a same-workspace member): 401 SIGN_IN_REQUIRED", async () => {
  useMembers({ "gmail-1": "ws-1", [OWNER_ID]: "ws-1" });
  for (const headers of [{}, bearer(gmailToken)]) {
    const res = await app.inject({ method: "GET", url: "/api/share/share-abc", headers });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().code, "SIGN_IN_REQUIRED");
    assertNoVideoLeak(res.body);
  }
  assert.equal(membershipQueries, 0);
});

test("main's workspace codes are gone: no WORKSPACE_SIGN_IN_REQUIRED / MEMBERS_ONLY", async () => {
  useMembers({ "viewer-1": "ws-2", [OWNER_ID]: "ws-1" });
  for (const headers of [{}, bearer(companyToken)]) {
    const res = await app.inject({ method: "GET", url: "/api/share/share-abc", headers });
    assert.doesNotMatch(res.body, /WORKSPACE_SIGN_IN_REQUIRED|WORKSPACE_MEMBERS_ONLY/);
  }
});

test("workspaceAccess: queried only for WORKSPACE, non-owner viewers (admins included)", async () => {
  useMembers({ v: "ws-1", [OWNER_ID]: "ws-1" });
  const viewer = { id: "v", role: "MEMBER" as const };
  for (const visibility of ["PRIVATE", "ANYONE_WITH_LINK", "PASSWORD"] as const) {
    assert.deepEqual(await workspaceAccess({ userId: OWNER_ID, visibility }, viewer), {});
  }
  const ws = { userId: OWNER_ID, visibility: "WORKSPACE" as const };
  assert.deepEqual(await workspaceAccess(ws, null), {});
  assert.deepEqual(await workspaceAccess(ws, { id: OWNER_ID, role: "MEMBER" }), {});
  assert.equal(membershipQueries, 0);
  assert.deepEqual(await workspaceAccess(ws, viewer), { sameWorkspace: true });
  // An admin outside the owner's workspace is checked like anyone else
  assert.deepEqual(await workspaceAccess(ws, { id: "a", role: "ADMIN" }), { sameWorkspace: false });
});

// ─── Item 9: every read path denies a company user outside the workspace ────

const OUTSIDERS: Array<[string, string | null]> = [
  ["other workspace", "ws-2"],
  ["no workspace", null],
];

for (const [label, ws] of OUTSIDERS) {
  test(`cross-workspace (${label}): every WORKSPACE read path → 403 VIDEO_FORBIDDEN`, async () => {
    useMembers({ "viewer-1": ws, [OWNER_ID]: "ws-1" });
    const headers = bearer(companyToken);
    const json = { ...headers, "content-type": "application/json" };
    const calls: Array<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }> = [
      { method: "GET", url: "/api/videos/video-1" },
      { method: "GET", url: "/api/videos/video-1/comments" },
      { method: "POST", url: "/api/videos/video-1/comments", payload: { text: "hi" } },
      { method: "GET", url: "/api/videos/video-1/reactions" },
      { method: "POST", url: "/api/videos/video-1/reactions", payload: { emoji: "👍", timestamp: 1 } },
    ];
    for (const call of calls) {
      const res = await app.inject({ ...call, headers: call.payload ? json : headers });
      assert.equal(res.statusCode, 403, `${call.method} ${call.url}`);
      assert.equal(res.json().code, "VIDEO_FORBIDDEN", call.url);
      assertNoVideoLeak(res.body);
    }

    stubPrisma("video", {
      findUnique: async () =>
        videoRow({
          originalKey: "videos/owner-1/video-1/original.webm",
          processedKey: "videos/owner-1/video-1/hls/master.m3u8",
          thumbnailKey: null,
        }),
    });
    // The session token is no HLS credential (PR #11 review); without a
    // signed URL from the video API the outsider gets nothing
    const hls = await app.inject({
      method: "GET",
      url: `/api/videos/video-1/hls/master.m3u8?token=${companyToken}`,
    });
    assert.equal(hls.statusCode, 401);
    assert.equal(hls.json().code, "SIGN_IN_REQUIRED");
    assertNoVideoLeak(hls.body);
    await flushLog();
    assert.ok(logRows.some((r) => r.path === "HLS" && r.outcome === "SIGN_IN_REQUIRED"));
  });
}

test("cross-workspace: view heartbeat records nothing for an outsider, records for a member", async () => {
  let recorded = 0;
  stubPrisma("videoView", {
    findFirst: async () => null,
    create: async () => {
      recorded += 1;
      return {};
    },
    update: async () => ({}),
  });
  stubPrisma("video", {
    findUnique: async () => videoRow(),
    update: async () => ({}),
  });
  const heartbeat = () =>
    app.inject({
      method: "POST",
      url: "/api/videos/video-1/view",
      headers: { ...bearer(companyToken), "content-type": "application/json" },
      payload: { watchedSeconds: 3, completionRate: 0.1 },
    });
  for (const [, ws] of OUTSIDERS) {
    useMembers({ "viewer-1": ws, [OWNER_ID]: "ws-1" });
    const res = await heartbeat();
    assert.equal(res.statusCode, 200);
    assert.ok(!res.body.includes(SECRET_TITLE));
  }
  assert.equal(recorded, 0);
  useMembers({ "viewer-1": "ws-1", [OWNER_ID]: "ws-1" });
  await heartbeat();
  assert.equal(recorded, 1);
});

test("cross-workspace: socket join uses the DB membership (outsider refused, member joins)", async () => {
  const video = { id: "video-1", userId: OWNER_ID, visibility: "WORKSPACE" as const, password: null };
  const viewer = { id: "viewer-1", role: "MEMBER" as const };
  for (const [, ws] of OUTSIDERS) {
    useMembers({ "viewer-1": ws, [OWNER_ID]: "ws-1" });
    assert.equal(authorizeVideoJoin(video, viewer, undefined, await workspaceAccess(video, viewer)), false);
  }
  useMembers({ "viewer-1": "ws-1", [OWNER_ID]: "ws-1" });
  assert.equal(authorizeVideoJoin(video, viewer, undefined, await workspaceAccess(video, viewer)), true);
});

// ─── Link previews ───────────────────────────────────────────────────────────

function usePreviewRow(visibility: Visibility) {
  stubPrisma("video", {
    findUnique: async () => ({
      title: SECRET_TITLE,
      visibility,
      duration: 42,
      thumbnailKey: "gdrive:1ThumbFileIdXXXXXXXXXXXXXXXXXXXXX",
      user: { name: "Owner Person" },
    }),
  });
}

test("preview: WORKSPACE, PRIVATE, PASSWORD → isPublic false, no title/thumbnail/owner", async () => {
  for (const visibility of ["WORKSPACE", "PRIVATE", "PASSWORD"] as const) {
    usePreviewRow(visibility);
    // Even a company token does not unlock preview metadata
    for (const headers of [{}, bearer(companyToken), bearer(gmailToken)]) {
      const res = await app.inject({
        method: "GET",
        url: "/api/share/share-abc/preview",
        headers,
      });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().data, { isPublic: false }, visibility);
      assert.ok(!res.body.includes(SECRET_TITLE));
      assert.ok(!res.body.includes("Owner Person"));
      assert.ok(!res.body.includes("/api/drive/stream"));
    }
  }
});

test("preview: ANYONE_WITH_LINK keeps main's rich preview", async () => {
  usePreviewRow("ANYONE_WITH_LINK");
  const res = await app.inject({ method: "GET", url: "/api/share/share-abc/preview" });
  const data = res.json().data;
  assert.equal(data.isPublic, true);
  assert.equal(data.title, SECRET_TITLE);
  assert.match(data.thumbnailUrl, /\/api\/drive\/stream\/.+\?exp=\d+&sig=/);
  // Decision A (2026-10-26): never the owner's name, even for link-open videos
  assert.deepEqual(Object.keys(data).sort(), ["durationSeconds", "isPublic", "thumbnailUrl", "title"]);
  assert.ok(!res.body.includes("Owner Person"));
});
