// DEP-10 desktop upload (restart replaces) and get_status. Prisma delegates
// are in-memory; Google is replaced by a fake Drive store.
import { bearer, buildApp, stubActivityLog, stubPrisma } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import net from "node:net";
import { Readable, Writable } from "node:stream";
import type { AddressInfo } from "node:net";
import desktopRoutes from "../modules/desktop/desktop.routes.js";
import { setUploadIdleMs } from "../modules/desktop/desktopUpload.js";
import {
  setDriveStore,
  setTranscodeEnqueue,
  type DesktopDriveCredentials,
  type DesktopDriveStore,
} from "../modules/desktop/desktop.service.js";

const app = await buildApp(desktopRoutes);
after(async () => {
  setDriveStore();
  setTranscodeEnqueue();
  setUploadIdleMs();
  await app.close();
});

const USER_A = "user-1";
const USER_B = "user-2";
const SIZE = 1000;
const FTYP = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

function mp4(size = SIZE): Buffer {
  return Buffer.concat([FTYP, Buffer.alloc(size - FTYP.length, 7)]);
}

interface VideoRow {
  id: string;
  title: string;
  userId: string;
  originalKey: string;
  processedKey: string | null;
  mimeType: string;
  fileSize: bigint | null;
  status: string;
  uploadProgress: number;
  idempotencyKey: string | null;
}

let videos: VideoRow[] = [];
// Fake Drive state and knobs
let driveFiles: Map<string, number>;
let deleted: string[];
let shared: string[];
let uploadCalls: number;
let credentials: DesktopDriveCredentials | null;
let credentialsError: unknown;
let uploadError: unknown;
let chunkSizes: number[];
let fileNames: string[];
// Set when the fake's upload was aborted through its signal / has returned
let sawAbort: boolean;
let uploadSettled: boolean;
// Makes the fake fail after reading its first chunk (a Drive error mid-stream)
let failMidStream: unknown;
let transcodeJobs: Array<{ videoId: string; originalKey: string; userId: string }>;
// Runs after the fake's upload finished reading, before the route claims READY
let afterUpload: (() => Promise<void> | void) | null;
let activityLogs: Array<{ action: string; targetId: string; metadata: unknown }>;

function addVideo(over: Partial<VideoRow> = {}): VideoRow {
  const row: VideoRow = {
    id: randomUUID(),
    title: "Standup",
    userId: USER_A,
    originalKey: "originals/x/original.mp4",
    processedKey: null,
    mimeType: "video/mp4",
    fileSize: BigInt(SIZE),
    status: "UPLOADING",
    uploadProgress: 0,
    idempotencyKey: randomUUID(),
    ...over,
  };
  videos.push(row);
  return row;
}

const fakeStore: DesktopDriveStore = {
  async getCredentials() {
    if (credentialsError) throw credentialsError;
    return credentials;
  },
  async upload(_creds, _userId, stream, fileName, signal) {
    uploadCalls++;
    fileNames.push(fileName);
    let total = 0;
    let chunks = 0;
    try {
      // Like googleapis: the source is pipe()d into a sink, so destroying the
      // source never ends this on its own - only the abort signal does
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          sawAbort = true;
          reject(new Error("aborted"));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
        // Chunk by chunk, so a test can prove nothing is held whole
        const sink = new Writable({
          write(chunk: Buffer, _enc, callback) {
            chunkSizes.push(chunk.length);
            total += chunk.length;
            chunks++;
            callback(chunks === 1 && failMidStream ? (failMidStream as Error) : null);
          },
        });
        sink.on("finish", resolve);
        sink.on("error", reject);
        stream.pipe(sink);
      });
      if (uploadError) throw uploadError;
      const id = `file-${randomUUID()}`;
      driveFiles.set(id, total);
      if (afterUpload) {
        const hook = afterUpload;
        afterUpload = null;
        await hook();
      }
      return { fileId: id };
    } finally {
      uploadSettled = true;
    }
  },
  async share(_creds, fileId) {
    shared.push(fileId);
  },
  async delete(_creds, fileId) {
    deleted.push(fileId);
    driveFiles.delete(fileId);
  },
};

beforeEach(() => {
  videos = [];
  driveFiles = new Map();
  deleted = [];
  shared = [];
  uploadCalls = 0;
  credentials = { accessToken: "at", refreshToken: "rt", driveFolderId: null };
  credentialsError = null;
  uploadError = null;
  chunkSizes = [];
  fileNames = [];
  sawAbort = false;
  uploadSettled = false;
  failMidStream = null;
  transcodeJobs = [];
  setTranscodeEnqueue(async (job) => {
    transcodeJobs.push(job);
  });
  setUploadIdleMs();
  afterUpload = null;
  activityLogs = [];
  setDriveStore(fakeStore);

  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id: string } }) =>
      videos.find((v) => v.id === where.id) ?? null,
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: string; status: string };
      data: Partial<VideoRow>;
    }) => {
      const row = videos.find((v) => v.id === where.id && v.status === where.status);
      if (!row) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  });
  stubActivityLog();
  stubPrisma("activityLog", {
    create: async ({ data }: { data: { action: string; targetId: string; metadata: unknown } }) => {
      activityLogs.push(data);
      return {};
    },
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

// The body in several chunks, so the stream is still flowing mid-upload
function chunked(buf: Buffer, step = 100): Readable {
  return Readable.from(
    (function* () {
      for (let i = 0; i < buf.length; i += step) yield buf.subarray(i, i + step);
    })()
  );
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
}

let port = 0;
async function listen(): Promise<number> {
  if (!port) {
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  }
  return port;
}

function put(
  id: string,
  opts: {
    payload?: Buffer | Readable;
    headers?: Record<string, string>;
    userId?: string;
    auth?: boolean;
  } = {}
) {
  const payload = opts.payload ?? mp4();
  return app.inject({
    method: "PUT",
    url: `/api/desktop/videos/${id}/file`,
    headers: {
      ...(opts.auth === false ? {} : bearer(desktopToken(opts.userId))),
      "content-type": "video/mp4",
      "content-length": String(Buffer.isBuffer(payload) ? payload.length : SIZE),
      ...opts.headers,
    },
    payload,
  });
}

function status(id: string, userId = USER_A) {
  return app.inject({
    method: "GET",
    url: `/api/desktop/videos/${id}/status`,
    headers: bearer(desktopToken(userId)),
  });
}

function assertDesktopError(res: { statusCode: number; body: string }, code: number, errCode: string) {
  assert.equal(res.statusCode, code, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, false);
  assert.equal(body.data, null);
  assert.equal(body.code, errCode);
}

function assertNothingOnDrive() {
  assert.equal(driveFiles.size, 0);
  assert.equal(uploadCalls, 0);
}

// ─── Upload ─────────────────────────────────────────────────────────────────

test("DEP-10 upload: a valid MP4 turns the video READY and shares the file", async () => {
  const v = addVideo();
  const res = await put(v.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(JSON.parse(res.body), {
    success: true,
    data: { status: "ready" },
    error: null,
    code: null,
  });
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(v.status, "READY");
  assert.equal(v.uploadProgress, 100);
  assert.match(v.originalKey, /^gdrive:file-/);
  assert.equal(v.processedKey, v.originalKey);
  assert.equal(driveFiles.size, 1);
  assert.equal(shared.length, 1);
  assert.deepEqual(deleted, []);
  assert.equal(activityLogs[0]?.action, "video.upload_complete");
  assert.equal((activityLogs[0]?.metadata as { source: string }).source, "desktop");
  // No Drive file id in the response
  assert.ok(!res.body.includes("file-"));
});

test("DEP-10 upload: a 2 MB body is streamed in several chunks", async () => {
  const size = 2 * 1024 * 1024;
  const v = addVideo({ fileSize: BigInt(size) });
  const whole = mp4(size);
  const source = Readable.from(
    (function* () {
      for (let i = 0; i < whole.length; i += 64 * 1024) yield whole.subarray(i, i + 64 * 1024);
    })()
  );
  const res = await app.inject({
    method: "PUT",
    url: `/api/desktop/videos/${v.id}/file`,
    headers: {
      ...bearer(desktopToken()),
      "content-type": "video/mp4",
      "content-length": String(size),
    },
    payload: source,
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(chunkSizes.length > 1, `saw ${chunkSizes.length} chunk(s)`);
  assert.ok(Math.max(...chunkSizes) < size);
  assert.equal(chunkSizes.reduce((a, b) => a + b, 0), size);
  assert.equal([...driveFiles.values()][0], size);
});

test("DEP-10 upload: a short body is LENGTH_MISMATCH, its file is deleted, a full retry succeeds", async () => {
  const v = addVideo();
  // Declares 1000 bytes, delivers 600 and ends
  const first = await put(v.id, {
    payload: mp4(600),
    headers: { "content-length": String(SIZE) },
  });
  assertDesktopError(first, 400, "LENGTH_MISMATCH");
  assert.equal(driveFiles.size, 0);
  assert.equal(deleted.length, 1);
  assert.equal(v.status, "UPLOADING");

  const second = await put(v.id);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(v.status, "READY");
  assert.equal(driveFiles.size, 1);
});

test("DEP-10 upload: a dropped connection over a real socket aborts the Drive upload and is retryable", async () => {
  const v = addVideo();
  const socket = net.connect(await listen(), "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
  socket.on("error", () => {});
  socket.write(
    `PUT /api/desktop/videos/${v.id}/file HTTP/1.1\r\nHost: x\r\n` +
      `Authorization: Bearer ${desktopToken()}\r\nContent-Type: video/mp4\r\n` +
      `Content-Length: ${SIZE}\r\n\r\n`
  );
  socket.write(mp4(400));
  await until(() => chunkSizes.length > 0);
  assert.ok(chunkSizes.length > 0, "the upload started");
  socket.destroy();
  await until(() => uploadSettled);

  // The handler settled: the Drive request was aborted, not left hanging
  assert.ok(uploadSettled, "upload settled after the client dropped");
  assert.ok(sawAbort, "upload saw the abort signal");
  assert.equal(v.status, "UPLOADING");
  assert.equal(driveFiles.size, 0);
  const retry = await put(v.id);
  assert.equal(retry.statusCode, 200, retry.body);
});

test("DEP-10 upload: a stalled client times out and the Drive upload is aborted", async () => {
  setUploadIdleMs(150);
  const v = addVideo();
  const socket = net.connect(await listen(), "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
  socket.on("error", () => {});
  let closed = false;
  socket.on("close", () => (closed = true));
  // Sends part of the body, then goes quiet without closing
  socket.write(
    `PUT /api/desktop/videos/${v.id}/file HTTP/1.1\r\nHost: x\r\n` +
      `Authorization: Bearer ${desktopToken()}\r\nContent-Type: video/mp4\r\n` +
      `Content-Length: ${SIZE}\r\n\r\n`
  );
  socket.write(mp4(400));
  await until(() => uploadSettled && closed);
  socket.destroy();
  assert.ok(sawAbort, "upload saw the abort signal");
  // Destroying the request body takes the stalled connection down with it
  assert.ok(closed, "server dropped the stalled connection");
  assert.equal(driveFiles.size, 0);
  assert.equal(v.status, "UPLOADING");
});

test("DEP-10 upload: a refusal before the body is read closes the connection", async () => {
  const socket = net.connect(await listen(), "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
  socket.on("error", () => {});
  socket.write(
    `PUT /api/desktop/videos/${randomUUID()}/file HTTP/1.1\r\nHost: x\r\n` +
      `Content-Type: video/mp4\r\nContent-Length: ${SIZE}\r\n\r\n`
  );
  const head = await new Promise<string>((resolve) => {
    let text = "";
    socket.on("data", (d) => {
      text += d.toString();
      if (text.includes("\r\n\r\n")) resolve(text);
    });
  });
  socket.destroy();
  assert.match(head, /^HTTP\/1\.1 401/);
  assert.match(head, /connection: close/i);
});

test("DEP-10 upload: Drive failing mid-stream is classified as Drive's error, not LENGTH_MISMATCH", async () => {
  const quota = Object.assign(new Error("The user's Drive storage quota has been exceeded."), {
    code: 403,
    errors: [{ reason: "storageQuotaExceeded" }],
  });
  const v = addVideo();
  failMidStream = quota;
  assertDesktopError(await put(v.id, { payload: chunked(mp4()) }), 507, "DRIVE_FULL");
  assert.equal(v.status, "UPLOADING");

  failMidStream = new Error("backend exploded");
  assertDesktopError(await put(v.id, { payload: chunked(mp4()) }), 500, "SERVER_ERROR");

  failMidStream = Object.assign(new Error("Invalid Credentials"), { code: 401 });
  assertDesktopError(await put(v.id, { payload: chunked(mp4()) }), 403, "DRIVE_GRANT_REVOKED");
  assert.equal(driveFiles.size, 0);
});

test("DEP-10 upload: a body that ends under 8 bytes is LENGTH_MISMATCH, unless it is the whole declared body", async () => {
  const v = addVideo();
  assertDesktopError(
    await put(v.id, { payload: Buffer.from("abc"), headers: { "content-length": String(SIZE) } }),
    400,
    "LENGTH_MISMATCH"
  );
  const tiny = addVideo({ fileSize: 5n });
  assertDesktopError(await put(tiny.id, { payload: Buffer.from("abcde") }), 415, "UNSUPPORTED_MEDIA");
  assertNothingOnDrive();
});

test("DEP-10 upload: success enqueues one transcode job with the gdrive key", async () => {
  const v = addVideo();
  assert.equal((await put(v.id)).statusCode, 200);
  assert.deepEqual(transcodeJobs, [
    { videoId: v.id, originalKey: v.originalKey, userId: USER_A },
  ]);
  assert.match(v.originalKey, /^gdrive:file-/);

  const failed = addVideo();
  uploadError = new Error("nope");
  await put(failed.id);
  assert.equal(transcodeJobs.length, 1);
});

test("DEP-10 upload: the claim throwing discards the Drive file and answers 500", async () => {
  const v = addVideo();
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id: string } }) =>
      videos.find((x) => x.id === where.id) ?? null,
    updateMany: async () => {
      throw new Error("db down");
    },
  });
  const res = await put(v.id);
  assertDesktopError(res, 500, "SERVER_ERROR");
  assert.ok(!res.body.includes("db down"));
  assert.equal(driveFiles.size, 0);
  assert.equal(deleted.length, 1);
  assert.equal(v.status, "UPLOADING");
  assert.deepEqual(transcodeJobs, []);
});

test("DEP-10 upload: a non-ASCII title keeps its letters in the Drive file name", async () => {
  const v = addVideo({ title: "Réunion équipe 会議 <b>!</b>" });
  assert.equal((await put(v.id)).statusCode, 200);
  assert.equal(fileNames[0], `Réunion équipe 会議 bb-${v.id.slice(0, 8)}.mp4`);
});

test("DEP-10 upload and status: error replies are no-store", async () => {
  const v = addVideo();
  const replies = [
    await put(v.id, { headers: { "content-type": "video/webm" } }),
    await put(randomUUID()),
    await status(randomUUID()),
    await put(v.id, { headers: { "content-length": "abc" } }),
  ];
  for (const res of replies) {
    assert.ok(res.statusCode >= 400);
    assert.equal(res.headers["cache-control"], "no-store", res.body);
  }
});

test("DEP-10 upload and status: an expired desktop token is 401 TOKEN_EXPIRED", async () => {
  const v = addVideo();
  const expired = desktopToken(USER_A, { iat: Math.floor(Date.now() / 1000) - 7200 });
  const putRes = await put(v.id, { headers: bearer(expired), auth: false });
  assertDesktopError(putRes, 401, "TOKEN_EXPIRED");
  const statusRes = await app.inject({
    method: "GET",
    url: `/api/desktop/videos/${v.id}/status`,
    headers: bearer(expired),
  });
  assertDesktopError(statusRes, 401, "TOKEN_EXPIRED");
  assertNothingOnDrive();
});

test("DEP-10 upload: a video already READY is 409 and Drive is untouched", async () => {
  const v = addVideo({ status: "READY" });
  assertDesktopError(await put(v.id), 409, "VIDEO_ALREADY_READY");
  assertNothingOnDrive();
});

test("DEP-10 upload: two PUTs racing - one 200, the loser's file is deleted, 409", async () => {
  const v = addVideo();
  const [a, b] = await Promise.all([put(v.id), put(v.id)]);
  const codes = [a.statusCode, b.statusCode].sort();
  assert.deepEqual(codes, [200, 409]);
  assert.equal(driveFiles.size, 1);
  assert.equal(deleted.length, 1);
  assert.equal(v.status, "READY");
  // The file kept is the one the row points at
  assert.equal(v.originalKey, `gdrive:${[...driveFiles.keys()][0]}`);
});

test("DEP-10 upload: a second PUT winning mid-flight makes this one 409 and deletes its file", async () => {
  const v = addVideo();
  afterUpload = () => {
    v.status = "READY";
    v.originalKey = "gdrive:winner";
  };
  assertDesktopError(await put(v.id), 409, "VIDEO_ALREADY_READY");
  assert.equal(driveFiles.size, 0);
  assert.equal(deleted.length, 1);
  assert.equal(v.originalKey, "gdrive:winner");
});

test("DEP-10 upload: the video deleted mid-flight is 404 and its file is deleted", async () => {
  const v = addVideo();
  afterUpload = () => {
    videos = [];
  };
  assertDesktopError(await put(v.id), 404, "VIDEO_NOT_FOUND");
  assert.equal(driveFiles.size, 0);
  assert.equal(deleted.length, 1);
});

test("DEP-10 upload: wrong content type is 415 and nothing reaches Drive", async () => {
  const v = addVideo();
  assertDesktopError(await put(v.id, { headers: { "content-type": "video/webm" } }), 415, "UNSUPPORTED_MEDIA");
  assertDesktopError(await put(v.id, { headers: { "content-type": "application/json" } }), 415, "UNSUPPORTED_MEDIA");
  assertNothingOnDrive();
});

test("DEP-10 upload: a body without ftyp is 415 and nothing reaches Drive", async () => {
  const v = addVideo();
  const res = await put(v.id, { payload: Buffer.alloc(SIZE, 1) });
  assertDesktopError(res, 415, "UNSUPPORTED_MEDIA");
  assertNothingOnDrive();
  assert.equal(v.status, "UPLOADING");
});

test("DEP-10 upload: a missing or mismatched Content-Length is 400 VALIDATION_FAILED", async () => {
  const v = addVideo();
  assertDesktopError(await put(v.id, { headers: { "content-length": "999" } }), 400, "VALIDATION_FAILED");
  assertDesktopError(await put(v.id, { headers: { "content-length": "abc" } }), 400, "VALIDATION_FAILED");
  assertNothingOnDrive();
});

test("DEP-10 upload: Content-Length above the limit is 413 FILE_TOO_LARGE", async () => {
  const v = addVideo();
  const res = await put(v.id, { headers: { "content-length": String(6 * 1024 ** 3) } });
  assertDesktopError(res, 413, "FILE_TOO_LARGE");
  assertNothingOnDrive();
});

test("DEP-10 upload: no Drive tokens is 403 DRIVE_GRANT_REVOKED", async () => {
  const v = addVideo();
  credentials = null;
  assertDesktopError(await put(v.id), 403, "DRIVE_GRANT_REVOKED");
  assertNothingOnDrive();
});

test("DEP-10 upload: a refresh that answers invalid_grant is 403 DRIVE_GRANT_REVOKED", async () => {
  const v = addVideo();
  credentialsError = Object.assign(new Error("invalid_grant"), {
    response: { data: { error: "invalid_grant" } },
  });
  assertDesktopError(await put(v.id), 403, "DRIVE_GRANT_REVOKED");
  assertNothingOnDrive();
});

test("DEP-10 upload: Drive 401 mid-upload is 403 DRIVE_GRANT_REVOKED", async () => {
  const v = addVideo();
  uploadError = Object.assign(new Error("Invalid Credentials"), { code: 401 });
  assertDesktopError(await put(v.id), 403, "DRIVE_GRANT_REVOKED");
  assert.equal(v.status, "UPLOADING");
});

test("DEP-10 upload: quota exceeded is 507 DRIVE_FULL", async () => {
  const v = addVideo();
  uploadError = Object.assign(new Error("The user's Drive storage quota has been exceeded."), {
    code: 403,
    errors: [{ reason: "storageQuotaExceeded" }],
  });
  assertDesktopError(await put(v.id), 507, "DRIVE_FULL");
  assert.equal(v.status, "UPLOADING");
});

test("DEP-10 upload: any other Drive failure is 500 SERVER_ERROR", async () => {
  const v = addVideo();
  uploadError = new Error("backend exploded");
  const res = await put(v.id);
  assertDesktopError(res, 500, "SERVER_ERROR");
  assert.ok(!res.body.includes("exploded"));
  assert.equal(v.status, "UPLOADING");
});

test("DEP-10 upload: not mine, web-created, deleted or malformed id is 404 on both routes", async () => {
  const other = addVideo({ userId: USER_B });
  const web = addVideo({ idempotencyKey: null });
  for (const id of [other.id, web.id, randomUUID(), "not-a-uuid"]) {
    assertDesktopError(await put(id), 404, "VIDEO_NOT_FOUND");
    assertDesktopError(await status(id), 404, "VIDEO_NOT_FOUND");
  }
  assertNothingOnDrive();
});

test("DEP-10 upload and status: no or bad token is 401 before the body is read", async () => {
  const v = addVideo();
  const none = await put(v.id, { auth: false });
  assert.equal(none.statusCode, 401, none.body);
  const web = await put(v.id, { auth: false, headers: bearer(app.jwt.sign({ id: USER_A, email: "a@example.com", name: "A", role: "MEMBER", workspaceId: "ws-1" } as never)) });
  assert.equal(web.statusCode, 401, web.body);
  const noStatus = await app.inject({ method: "GET", url: `/api/desktop/videos/${v.id}/status` });
  assert.equal(noStatus.statusCode, 401);
  assertNothingOnDrive();
});

// ─── Status ─────────────────────────────────────────────────────────────────

test("DEP-10 status: internal states map to processing / ready / failed", async () => {
  const cases: Array<[string, string]> = [
    ["UPLOADING", "processing"],
    ["PROCESSING", "processing"],
    ["TRANSCRIBING", "processing"],
    ["SUMMARIZING", "processing"],
    ["READY", "ready"],
    ["FAILED", "failed"],
  ];
  for (const [internal, expected] of cases) {
    const v = addVideo({ status: internal });
    const res = await status(v.id);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(JSON.parse(res.body), {
      success: true,
      data: { status: expected },
      error: null,
      code: null,
    });
    assert.equal(res.headers["cache-control"], "no-store");
    assert.ok(!res.body.includes(internal) || internal === "READY" || internal === "FAILED");
  }
});
