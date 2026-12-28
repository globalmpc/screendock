// DEP-9 desktop create_video with an idempotency key, DEP-14 key released
// when the video is deleted. Prisma delegates are in-memory; the unique
// (userId, idempotencyKey) index is enforced like Postgres would.
import { bearer, buildApp, signToken, stubActivityLog, stubPrisma } from "./harness.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import desktopRoutes from "../modules/desktop/desktop.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import { hashVideoBody } from "../modules/desktop/desktopVideos.js";
import { env } from "../config/env.js";
import { s3Client } from "../config/aws.js";
import { prisma } from "../lib/prisma.js";

const app = await buildApp(desktopRoutes, videoRoutes);
after(() => app.close());

const KEY = "3f2b8c1e-5a47-4d0e-9c1a-0b6f7e2d4a91";
const USER_A = "user-1";
const USER_B = "user-2";
const BODY = {
  title: "Standup",
  visibility: "WORKSPACE",
  mime_type: "video/mp4",
  byte_size: 1000,
  duration_ms: 5000,
};

interface VideoRow {
  id: string;
  title: string;
  userId: string;
  originalKey: string;
  processedKey: string | null;
  thumbnailKey: string | null;
  mimeType: string;
  fileSize: bigint | null;
  status: string;
  visibility: string;
  folderId: string | null;
  duration: number | null;
  shareId: string;
  idempotencyKey: string | null;
  idempotencyBodyHash: string | null;
}

let videos: VideoRow[] = [];
// Runs once right before the next video create (to race a second caller)
let beforeVideoCreate: (() => Promise<void>) | null = null;
let creates = 0;
let activityLogs: Array<{ action: string; targetId: string; metadata: unknown }> = [];

function p2002(): Error {
  return Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
}

function insertVideo(data: Partial<VideoRow> & Pick<VideoRow, "userId">): VideoRow {
  // Postgres unique indexes ignore NULL keys
  if (
    data.idempotencyKey != null &&
    videos.some((v) => v.userId === data.userId && v.idempotencyKey === data.idempotencyKey)
  ) {
    throw p2002();
  }
  const row: VideoRow = {
    id: randomUUID(),
    title: "t",
    originalKey: "",
    processedKey: null,
    thumbnailKey: null,
    mimeType: "video/webm",
    fileSize: null,
    // Sentinels, so the assertions prove the service sends these itself
    status: "UNSET",
    visibility: "UNSET",
    folderId: null,
    duration: null,
    shareId: randomUUID(),
    idempotencyKey: null,
    idempotencyBodyHash: null,
    ...data,
  };
  videos.push(row);
  return row;
}

beforeEach(() => {
  videos = [];
  beforeVideoCreate = null;
  creates = 0;
  activityLogs = [];

  stubPrisma("video", {
    create: async ({ data }: { data: Partial<VideoRow> & Pick<VideoRow, "userId"> }) => {
      creates++;
      if (beforeVideoCreate) {
        const hook = beforeVideoCreate;
        beforeVideoCreate = null;
        await hook();
      }
      return insertVideo(data);
    },
    // Both the idempotency compound key and the plain id lookup
    findUnique: async ({
      where,
    }: {
      where: { id?: string; userId_idempotencyKey?: { userId: string; idempotencyKey: string } };
    }) => {
      const compound = where.userId_idempotencyKey;
      return (
        videos.find((v) =>
          compound
            ? v.userId === compound.userId && v.idempotencyKey === compound.idempotencyKey
            : v.id === where.id
        ) ?? null
      );
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const index = videos.findIndex((v) => v.id === where.id);
      if (index === -1) throw new Error("not found");
      return videos.splice(index, 1)[0];
    },
  });
  for (const model of ["comment", "reaction", "videoView", "transcription"]) {
    stubPrisma(model, { deleteMany: async () => ({ count: 0 }) });
  }
  stubActivityLog();
  stubPrisma("activityLog", {
    create: async ({ data }: { data: { action: string; targetId: string; metadata: unknown } }) => {
      activityLogs.push(data);
      return {};
    },
  });
  // The web delete runs in a transaction against the same delegates
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
  stubPrisma("desktopRefreshToken", {
    findMany: async ({ where }: { where: { familyId: string } }) =>
      where.familyId.startsWith("fam-")
        ? [{ revokedAt: null, expiresAt: new Date(Date.now() + 86_400_000) }]
        : [],
  });
});

// ─── Helpers ────────────────────────────────────────────────────────────────

function desktopToken(userId = USER_A, claims: Record<string, unknown> = {}) {
  return app.jwt.desktop.sign({
    id: userId,
    email: `${userId}@example.com`,
    role: "MEMBER",
    workspaceId: "ws-1",
    fam: `fam-${userId}`,
    typ: "desktop",
    ...claims,
  } as never);
}

function create(opts: {
  body?: unknown;
  key?: string | null;
  userId?: string;
  headers?: Record<string, string>;
  rawBody?: string;
} = {}) {
  const key = opts.key === undefined ? KEY : opts.key;
  return app.inject({
    method: "POST",
    url: "/api/desktop/videos",
    headers: {
      ...bearer(desktopToken(opts.userId)),
      ...(key ? { "idempotency-key": key } : {}),
      ...(opts.rawBody !== undefined ? { "content-type": "application/json" } : {}),
      ...opts.headers,
    },
    ...(opts.rawBody !== undefined
      ? { payload: opts.rawBody }
      : { payload: (opts.body ?? BODY) as Record<string, unknown> }),
  });
}

function assertDesktopError(res: { statusCode: number; body: string }, status: number, code: string) {
  assert.equal(res.statusCode, status, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, false);
  assert.equal(body.data, null);
  assert.equal(body.code, code);
}

function dataOf(res: { body: string }) {
  return JSON.parse(res.body).data as { video_id: string; share_id: string; share_url: string };
}

// ─── Matrix ─────────────────────────────────────────────────────────────────

test("DEP-9 create: a new key makes a WORKSPACE video and stores the key", async () => {
  const res = await create();
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(res.headers["cache-control"], "no-store");
  const body = JSON.parse(res.body);
  assert.equal(body.success, true);
  assert.equal(body.error, null);
  assert.equal(body.code, null);
  assert.deepEqual(Object.keys(body.data).sort(), ["share_id", "share_url", "video_id"]);

  assert.equal(videos.length, 1);
  const row = videos[0]!;
  assert.equal(body.data.video_id, row.id);
  assert.equal(body.data.share_id, row.shareId);
  assert.equal(body.data.share_url, `${env.CLIENT_URL}/share/${row.shareId}`);
  assert.equal(row.userId, USER_A);
  assert.equal(row.visibility, "WORKSPACE");
  assert.equal(row.status, "UPLOADING");
  assert.equal(row.mimeType, "video/mp4");
  assert.equal(row.fileSize, BigInt(1000));
  assert.equal(row.folderId, null);
  assert.equal(row.duration, null);
  assert.match(row.originalKey, new RegExp(`^originals/${USER_A}/[0-9a-f-]{36}/original\\.mp4$`));
  assert.equal(row.idempotencyKey, KEY);
  assert.equal(row.idempotencyBodyHash, hashVideoBody({
    title: "Standup",
    visibility: "WORKSPACE",
    mimeType: "video/mp4",
    byteSize: 1000,
    durationMs: 5000,
  }));
});

test("DEP-9 create: the key is stored lowercase and matches in any case", async () => {
  const first = await create({ key: KEY.toUpperCase() });
  assert.equal(first.statusCode, 201, first.body);
  assert.equal(videos[0]!.idempotencyKey, KEY);
  const second = await create();
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(videos.length, 1);
});

test("DEP-9 replay: same key and body (keys reordered) → 200, same data, one row", async () => {
  const first = await create();
  assert.equal(first.statusCode, 201);
  const reordered = await create({
    rawBody: `{ "duration_ms": 5000, "byte_size": 1000, "mime_type": "video/mp4", "visibility": "WORKSPACE", "title": "  Standup " }`,
  });
  assert.equal(reordered.statusCode, 200, reordered.body);
  assert.deepEqual(dataOf(reordered), dataOf(first));
  assert.equal(reordered.headers["cache-control"], "no-store");
  assert.equal(JSON.parse(reordered.body).code, null);
  assert.equal(videos.length, 1);
});

test("DEP-9 body changed: same key, different title → 422 IDEMPOTENCY_KEY_REUSED, nothing created", async () => {
  await create();
  const res = await create({ body: { ...BODY, title: "Different" } });
  assertDesktopError(res, 422, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(videos.length, 1);
  assert.equal(videos[0]!.title, "Standup");
  assert.equal(creates, 1);
});

test("DEP-9 other user: B sends A's key → 201, B's own video", async () => {
  const a = await create({ userId: USER_A });
  const b = await create({ userId: USER_B });
  assert.equal(a.statusCode, 201);
  assert.equal(b.statusCode, 201, b.body);
  assert.notEqual(dataOf(a).video_id, dataOf(b).video_id);
  assert.deepEqual(videos.map((v) => v.userId).sort(), [USER_A, USER_B]);
  // B's replay is B's video, and a changed body is judged against B's row only
  assert.equal(dataOf(await create({ userId: USER_B })).video_id, dataOf(b).video_id);
  assertDesktopError(
    await create({ userId: USER_B, body: { ...BODY, title: "Different" } }),
    422,
    "IDEMPOTENCY_KEY_REUSED"
  );
  // A third user with A's key and a different body has no row to clash with
  const other = await create({ userId: "user-3", body: { ...BODY, title: "Different" } });
  assert.equal(other.statusCode, 201, other.body);
  assert.equal(videos.length, 3);
});

test("DEP-9 activity: a create is logged once; a replay logs nothing", async () => {
  const first = await create();
  assert.equal(first.statusCode, 201);
  const replay = await create();
  assert.equal(replay.statusCode, 200);
  // logActivity is fire-and-forget; let it settle
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(activityLogs.length, 1);
  assert.equal(activityLogs[0]!.action, "video.create");
  assert.equal(activityLogs[0]!.targetId, dataOf(first).video_id);
});

test("DEP-9 concurrent: two simultaneous first calls → one row, both answer with it", async () => {
  const [one, two] = await Promise.all([create(), create()]);
  assert.deepEqual([one.statusCode, two.statusCode].sort(), [200, 201]);
  assert.deepEqual(dataOf(one), dataOf(two));
  assert.equal(videos.length, 1);
});

test("DEP-9 concurrent: losing the create race (P2002) re-reads and answers 200 for the same body", async () => {
  const winner = (): VideoRow =>
    insertVideo({
      userId: USER_A,
      originalKey: "originals/winner",
      idempotencyKey: KEY,
      idempotencyBodyHash: hashVideoBody({
        title: "Standup",
        visibility: "WORKSPACE",
        mimeType: "video/mp4",
        byteSize: 1000,
        durationMs: 5000,
      }),
    });
  let winnerRow: VideoRow | null = null;
  beforeVideoCreate = async () => {
    winnerRow = winner();
  };

  const res = await create();
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(winnerRow);
  assert.equal(dataOf(res).video_id, (winnerRow as VideoRow).id);
  assert.equal(videos.length, 1);
  assert.equal(creates, 1);
});

test("DEP-9 concurrent: losing the race to a different body → 422", async () => {
  beforeVideoCreate = async () => {
    insertVideo({
      userId: USER_A,
      idempotencyKey: KEY,
      idempotencyBodyHash: hashVideoBody({
        title: "Another",
        visibility: "WORKSPACE",
        mimeType: "video/mp4",
        byteSize: 1000,
        durationMs: 5000,
      }),
    });
  };
  assertDesktopError(await create(), 422, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(videos.length, 1);
});

test("DEP-14 deleted: the key's video deleted via DELETE /api/videos/:id → next call is 201 and fresh", async () => {
  const sent: string[] = [];
  mock.method(s3Client, "send", async (command: { input: { Key?: string } }) => {
    // Single-object deletes only; the prefix listings carry no Key
    if (command.input.Key) sent.push(command.input.Key);
    return {};
  });
  try {
    const first = await create();
    assert.equal(first.statusCode, 201);
    const firstData = dataOf(first);
    const firstOriginalKey = videos[0]!.originalKey;

    const del = await app.inject({
      method: "DELETE",
      url: `/api/videos/${firstData.video_id}`,
      headers: bearer(signToken(app, { id: USER_A, workspaceId: "ws-1" })),
    });
    assert.equal(del.statusCode, 200, del.body);
    assert.equal(videos.length, 0);
    // Cleanup came from the deleted row's own key
    assert.deepEqual(sent, [firstOriginalKey]);

    const again = await create();
    assert.equal(again.statusCode, 201, again.body);
    const againData = dataOf(again);
    assert.notEqual(againData.video_id, firstData.video_id);
    assert.notEqual(againData.share_id, firstData.share_id);
    assert.equal(videos.length, 1);
    assert.equal(videos[0]!.idempotencyKey, KEY);
    // And the new key replays again
    assert.equal((await create()).statusCode, 200);
  } finally {
    mock.restoreAll();
  }
});

test("DEP-9 validation: bad visibility → 400 VALIDATION_FAILED", async () => {
  assertDesktopError(await create({ body: { ...BODY, visibility: "PUBLIC" } }), 400, "VALIDATION_FAILED");
  const { visibility: _omitted, ...missing } = BODY;
  assertDesktopError(await create({ body: missing }), 400, "VALIDATION_FAILED");
  assert.equal(videos.length, 0);
});

test("DEP-9 validation: other invalid bodies → 400 VALIDATION_FAILED", async () => {
  for (const body of [
    { ...BODY, title: "   " },
    { ...BODY, title: "a".repeat(256) },
    { ...BODY, mime_type: "video/webm" },
    { ...BODY, byte_size: 0 },
    { ...BODY, duration_ms: 1.5 },
    { ...BODY, folder_id: "f1" },
  ]) {
    assertDesktopError(await create({ body }), 400, "VALIDATION_FAILED");
  }
  assert.equal(videos.length, 0);
});

test("DEP-9 validation: non-JSON, malformed JSON, wrong type, no body → 400 VALIDATION_FAILED; other desktop routes keep INVALID_REQUEST", async () => {
  assertDesktopError(await create({ rawBody: "not json {" }), 400, "VALIDATION_FAILED");
  assertDesktopError(await create({ rawBody: "[1,2]" }), 400, "VALIDATION_FAILED");
  assertDesktopError(
    await create({ rawBody: "title=x", headers: { "content-type": "text/plain" } }),
    400,
    "VALIDATION_FAILED"
  );
  assertDesktopError(
    await create({ rawBody: "xx", headers: { "content-type": "application/octet-stream" } }),
    400,
    "VALIDATION_FAILED"
  );
  assertDesktopError(
    await app.inject({
      method: "POST",
      url: "/api/desktop/videos",
      headers: { ...bearer(desktopToken()), "idempotency-key": KEY },
    }),
    400,
    "VALIDATION_FAILED"
  );
  assert.equal(videos.length, 0);

  const revoke = await app.inject({
    method: "POST",
    url: "/api/desktop/revoke",
    headers: { "content-type": "application/json" },
    payload: "not json {",
  });
  assertDesktopError(revoke, 400, "INVALID_REQUEST");
});

test("DEP-9 header: missing or non-UUID Idempotency-Key → 400 VALIDATION_FAILED", async () => {
  assertDesktopError(await create({ key: null }), 400, "VALIDATION_FAILED");
  assertDesktopError(await create({ key: "not-a-uuid" }), 400, "VALIDATION_FAILED");
  assertDesktopError(await create({ key: `${KEY}0` }), 400, "VALIDATION_FAILED");
  assert.equal(videos.length, 0);
});

test("DEP-9 too large: byte_size over the limit → 413 FILE_TOO_LARGE; at the limit is fine", async () => {
  assertDesktopError(
    await create({ body: { ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES + 1 } }),
    413,
    "FILE_TOO_LARGE"
  );
  assert.equal(videos.length, 0);
  const atLimit = await create({ body: { ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES } });
  assert.equal(atLimit.statusCode, 201, atLimit.body);
  assert.equal(videos[0]!.fileSize, BigInt(env.DESKTOP_MAX_VIDEO_BYTES));
});

test("DEP-9 too large: an oversized AND invalid body is a validation failure", async () => {
  assertDesktopError(
    await create({ body: { ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES + 1, visibility: "PUBLIC" } }),
    400,
    "VALIDATION_FAILED"
  );
});

test("DEP-9 auth: missing, web, garbage, expired tokens are refused before the body is read", async () => {
  const post = (headers: Record<string, string>, payload: string = "not json {") =>
    app.inject({
      method: "POST",
      url: "/api/desktop/videos",
      headers: { "content-type": "application/json", "idempotency-key": KEY, ...headers },
      payload,
    });

  assertDesktopError(await post({}), 401, "TOKEN_REVOKED");
  assertDesktopError(await post(bearer(signToken(app))), 401, "TOKEN_REVOKED");
  assertDesktopError(await post(bearer("garbage")), 401, "TOKEN_REVOKED");
  const expired = desktopToken(USER_A, { iat: Math.floor(Date.now() / 1000) - 7200 });
  assertDesktopError(await post(bearer(expired)), 401, "TOKEN_EXPIRED");
  assertDesktopError(
    await post(bearer(desktopToken(USER_A, { fam: "revoked-family" })), JSON.stringify(BODY)),
    401,
    "TOKEN_REVOKED"
  );
  assert.equal(videos.length, 0);
});

test("DEP-9 server error: a failing create is SERVER_ERROR without detail", async () => {
  stubPrisma("video", {
    findUnique: async () => null,
    create: async () => {
      throw new Error("db down");
    },
  });
  const res = await create();
  assertDesktopError(res, 500, "SERVER_ERROR");
  assert.ok(!res.body.includes("db down"));
});
