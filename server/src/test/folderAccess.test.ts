// NFR-2 "every read path": folder listings, folder counts and the shared
// list apply the single access rule, including WORKSPACE membership read from
// the database (company account AND current member of the owner's workspace).
import {
  OWNER_ID,
  bearer,
  buildApp,
  matchesListing,
  signToken,
  stubActivityLog,
  stubPrisma,
  videoRow,
  type ListingWhere,
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Role, Visibility } from "@prisma/client";
import folderRoutes from "../modules/folders/folders.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import { decideVideoAccess, visibleVideosWhere } from "../lib/videoAccess.js";
import { prisma } from "../lib/prisma.js";

const app = await buildApp(folderRoutes, videoRoutes);
after(() => app.close());

// The JWT says ws-1 for everyone; the database decides
let workspaces: Record<string, string | null> = {};
const workspaceOf = (id: string) => workspaces[id] ?? null;

const rows = [
  videoRow({ id: "v-ws", title: "Owner workspace video", folderId: "f1" }),
  videoRow({ id: "v-link", title: "Owner link video", visibility: "ANYONE_WITH_LINK", folderId: "f1" }),
  videoRow({ id: "v-private", title: "Owner private video", visibility: "PRIVATE", folderId: "f1" }),
];

beforeEach(() => {
  workspaces = { [OWNER_ID]: "ws-1", "viewer-1": "ws-1" };
  stubActivityLog();
  stubPrisma("user", {
    findUnique: async () => ({ disabledAt: null }),
    findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({ id, workspaceId: workspaceOf(id) })),
  });
  const filter = (where: ListingWhere) =>
    rows.filter((r) => matchesListing(r, where, workspaceOf));
  stubPrisma("video", {
    findMany: async ({ where }: { where: ListingWhere }) => filter(where),
    count: async ({ where }: { where: ListingWhere }) => filter(where).length,
  });
  stubPrisma("folder", {
    findUnique: async () => ({ id: "f1", workspaceId: "ws-1" }),
    findMany: async ({ include }: { include: { _count: { select: { videos: { where: ListingWhere } } } } }) => [
      {
        id: "f1",
        name: "Shared folder",
        parentId: null,
        workspaceId: "ws-1",
        createdAt: new Date("2026-10-01T00:00:00Z"),
        _count: { videos: filter({ folderId: "f1", ...include._count.select.videos.where }).length },
        children: [],
      },
    ],
  });
});

async function folderTitles(token: string) {
  const res = await app.inject({
    method: "GET",
    url: "/api/folders/f1/videos",
    headers: bearer(token),
  });
  assert.equal(res.statusCode, 200);
  return {
    titles: res.json().data.videos.map((v: { title: string }) => v.title).sort(),
    total: res.json().data.pagination.total,
    body: res.body,
  };
}

test("folder videos: workspace member sees the WORKSPACE video", async () => {
  const { titles } = await folderTitles(signToken(app));
  assert.deepEqual(titles, ["Owner link video", "Owner workspace video"]);
});

test("folder videos: non-member company user is refused the folder outright", async () => {
  // The folder gate reads DB membership too, so no listing (or count) leaks
  for (const ws of ["ws-2", null]) {
    workspaces["viewer-1"] = ws;
    const res = await app.inject({
      method: "GET",
      url: "/api/folders/f1/videos",
      headers: bearer(signToken(app)),
    });
    assert.equal(res.statusCode, 403, String(ws));
    assert.ok(!res.body.includes("Owner workspace video"));
  }
});

test("folder videos: an owner no longer in the folder's workspace is refused (live membership)", async () => {
  workspaces[OWNER_ID] = null;
  const res = await app.inject({
    method: "GET",
    url: "/api/folders/f1/videos",
    headers: bearer(signToken(app, { id: OWNER_ID, email: "owner@example.com" })),
  });
  assert.equal(res.statusCode, 403);
  assert.ok(!res.body.includes("Owner workspace video"));
});

test("folder videos: the owner still sees all of their own videos", async () => {
  const { titles } = await folderTitles(
    signToken(app, { id: OWNER_ID, email: "owner@example.com" })
  );
  assert.deepEqual(titles, ["Owner link video", "Owner private video", "Owner workspace video"]);
});

test("folder list counts hide WORKSPACE videos from a non-member", async () => {
  const count = async () => {
    const res = await app.inject({ method: "GET", url: "/api/folders", headers: bearer(signToken(app)) });
    assert.equal(res.statusCode, 200);
    return res.json().data[0].videoCount;
  };
  assert.equal(await count(), 2);
  workspaces["viewer-1"] = "ws-2";
  assert.equal(await count(), 1);
});

test("shared list: scoped to the viewer's current workspace from the DB", async () => {
  const wheres: unknown[] = [];
  stubPrisma("video", {
    findMany: async ({ where }: { where: unknown }) => {
      wheres.push(where);
      return [];
    },
    count: async () => 0,
  });
  workspaces["viewer-1"] = "ws-2"; // JWT still says ws-1
  await app.inject({ method: "GET", url: "/api/shared-videos", headers: bearer(signToken(app)) });
  assert.match(JSON.stringify(wheres[0]), /"workspaceId":"ws-2"/);
  assert.doesNotMatch(JSON.stringify(wheres[0]), /ws-1/);

  workspaces["viewer-1"] = null;
  await app.inject({ method: "GET", url: "/api/shared-videos", headers: bearer(signToken(app)) });
  assert.deepEqual(wheres[1], { id: { in: [] } });
});

test("listing filter matches decideVideoAccess on every case", () => {
  const visibilities: Visibility[] = ["PRIVATE", "WORKSPACE", "ANYONE_WITH_LINK", "PASSWORD"];
  const viewers: Array<{ id: string; role: Role }> = [
    { id: OWNER_ID, role: "MEMBER" },
    { id: "viewer-1", role: "MEMBER" },
    { id: "admin-1", role: "ADMIN" },
  ];
  const wsChoices = ["ws-1", "ws-2", null];
  for (const visibility of visibilities) {
    for (const viewer of viewers) {
      for (const viewerWs of wsChoices) {
        for (const ownerWs of wsChoices) {
          const ws: Record<string, string | null> = { [OWNER_ID]: ownerWs, [viewer.id]: viewerWs };
          if (viewer.id === OWNER_ID) ws[OWNER_ID] = viewerWs;
          const row = { folderId: null, userId: OWNER_ID, visibility };
          const listed = matchesListing(
            row,
            visibleVideosWhere(viewer, ws[viewer.id] ?? null) as ListingWhere,
            (id) => ws[id] ?? null
          );
          const viewerW = ws[viewer.id] ?? null;
          const ownerW = ws[OWNER_ID] ?? null;
          const decided = decideVideoAccess(row, viewer, {
            sameWorkspace: Boolean(viewerW && ownerW && viewerW === ownerW),
          }).allowed;
          assert.equal(listed, decided, JSON.stringify({ visibility, viewer, ws }));
        }
      }
    }
  }
});

// Folder writes and folder-video reads check workspace membership from the
// database too: the JWT's ws-1 is ignored once the member left or moved
function stubFolderWrites(folderOwnerId = "viewer-1") {
  const writes: string[] = [];
  const row = (data: { name?: string; workspaceId?: string } = {}) => ({
    id: "f1",
    name: data.name ?? "Shared folder",
    parentId: null,
    workspaceId: data.workspaceId ?? "ws-1",
    createdAt: new Date("2026-10-01T00:00:00Z"),
    _count: { videos: 0 },
    children: [],
  });
  stubPrisma("folder", {
    findUnique: async () => ({
      id: "f1",
      workspaceId: "ws-1",
      userId: folderOwnerId,
      children: [],
    }),
    create: async ({ data }: { data: { name: string; workspaceId: string } }) => {
      writes.push(`create:${data.workspaceId}`);
      return row(data);
    },
    update: async ({ data }: { data: { name: string } }) => {
      writes.push("rename");
      return row(data);
    },
    delete: async ({ where }: { where: { id: string } }) => {
      writes.push("delete");
      return { id: where.id };
    },
  });
  stubPrisma("video", { updateMany: async () => ({ count: 0 }) });
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
  return writes;
}

const PARENT_ID = "11111111-1111-4111-8111-111111111111"; // schema wants a uuid
const folderCalls = (token: string) => ({
  rename: () => app.inject({ method: "PUT", url: "/api/folders/f1", headers: bearer(token), payload: { name: "Renamed" } }),
  remove: () => app.inject({ method: "DELETE", url: "/api/folders/f1", headers: bearer(token) }),
  createIn: () => app.inject({ method: "POST", url: "/api/folders", headers: bearer(token), payload: { name: "Child", parentId: PARENT_ID } }),
  videos: () => app.inject({ method: "GET", url: "/api/folders/f1/videos", headers: bearer(token) }),
});

test("folders: JWT workspace without DB membership cannot rename, delete, create in or list videos", async () => {
  for (const ws of ["ws-2", null]) {
    const writes = stubFolderWrites();
    workspaces["viewer-1"] = ws; // JWT still says ws-1
    const calls = folderCalls(signToken(app));
    assert.equal((await calls.rename()).statusCode, 403, `rename ${ws}`);
    assert.equal((await calls.remove()).statusCode, 403, `delete ${ws}`);
    assert.equal((await calls.videos()).statusCode, 403, `videos ${ws}`);
    // Not a member anywhere: today's "no workspace" 400; elsewhere: parent mismatch 400
    const created = await calls.createIn();
    assert.equal(created.statusCode, 400, `create ${ws}`);
    assert.match(
      created.json().error,
      ws ? /Parent folder not found/ : /must belong to a workspace/,
      `create ${ws}`
    );
    assert.deepEqual(writes, [], String(ws));
  }
});

test("folders: no DB workspace lists no folders even when the JWT has one", async () => {
  workspaces["viewer-1"] = null;
  const res = await app.inject({ method: "GET", url: "/api/folders", headers: bearer(signToken(app)) });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().data, []);
});

test("folders: a stale JWT workspace does not decide where a folder is created", async () => {
  const writes = stubFolderWrites();
  workspaces["viewer-1"] = "ws-2"; // JWT still says ws-1
  const res = await app.inject({ method: "POST", url: "/api/folders", headers: bearer(signToken(app)), payload: { name: "Top" } });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(writes, ["create:ws-2"]);
});

test("folders: another member of the workspace can open a folder but not change it", async () => {
  // The folder belongs to a colleague in the same workspace
  const writes = stubFolderWrites(OWNER_ID);
  const calls = folderCalls(signToken(app));
  assert.equal((await calls.rename()).statusCode, 403);
  assert.equal((await calls.remove()).statusCode, 403);
  const created = await calls.createIn();
  assert.equal(created.statusCode, 400);
  assert.match(created.json().error, /Parent folder not found/);
  assert.deepEqual(writes, []);
  stubPrisma("video", { findMany: async () => [], count: async () => 0 });
  assert.equal((await calls.videos()).statusCode, 200);
});

test("folders: the folder's owner can still rename, delete, create in and list videos", async () => {
  const writes = stubFolderWrites();
  const calls = folderCalls(signToken(app));
  assert.equal((await calls.rename()).statusCode, 200);
  assert.equal((await calls.createIn()).statusCode, 201);
  assert.equal((await calls.remove()).statusCode, 200);
  assert.deepEqual(writes, ["rename", "create:ws-1", "delete"]);
  stubPrisma("video", { findMany: async () => [], count: async () => 0 });
  assert.equal((await calls.videos()).statusCode, 200);
});
