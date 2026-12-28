// A Drive-only server (no S3 keys): every S3-only step answers plainly
// instead of failing inside the S3 client, and thumbnails follow their video
// to Google Drive
import "./setupEnvNoS3.js";
import {
  stubPrisma,
  stubActivityLog,
  signToken,
  bearer,
  sameWorkspaceUsers,
  STREAM_VIDEO,
} from "./harness.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import authPlugin from "../plugins/auth.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import authRoutes from "../modules/auth/auth.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import { s3Client, s3Configured } from "../config/aws.js";
import {
  deleteVideoWithAssets,
  setThumbnailDeps,
} from "../modules/videos/videos.service.js";
import { resolveAvatarUrl } from "../lib/avatarUrl.js";
import { generateThumbnailUrl } from "../utils/cloudfront.js";

const app = Fastify({ logger: false });
await app.register(authPlugin);
await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
await app.register(videoRoutes);
await app.register(authRoutes);
await app.register(googleAuthRoutes);
await app.ready();
after(() => {
  setThumbnailDeps();
  return app.close();
});

const OWNER = "owner-1";
const VIDEO_ID = "video-1";
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);

let s3Calls = 0;
let videoRow: Record<string, unknown>;
let videoUpdates: Array<Record<string, unknown>>;
let driveSaves: Array<{ videoId: string; bytes: number; type: string }>;
let driveFileId: string | null;
let queueUp: boolean;

beforeEach(() => {
  s3Calls = 0;
  videoUpdates = [];
  driveSaves = [];
  driveFileId = "thumb-file-1";
  queueUp = false;
  videoRow = {
    id: VIDEO_ID,
    userId: OWNER,
    title: "Demo",
    originalKey: "gdrive:video-file-1",
    processedKey: "gdrive:video-file-1",
    thumbnailKey: null,
    mimeType: "video/webm",
    status: "READY",
  };
  stubActivityLog();
  stubPrisma("user", {
    findUnique: async () => ({
      disabledAt: null,
      sessionsRevokedAt: null,
      googleAccessToken: null,
      googleRefreshToken: null,
      googleDriveFolder: null,
    }),
    findMany: sameWorkspaceUsers(),
  });
  stubPrisma("video", {
    findUnique: async () => videoRow,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      videoUpdates.push(data);
      return { ...videoRow, ...data };
    },
  });
  mock.method(s3Client, "send", async () => {
    s3Calls++;
    return {};
  });
  setThumbnailDeps({
    workerMakesThumbnails: () => queueUp,
    saveToDrive: async (video, buffer, type) => {
      driveSaves.push({ videoId: video.id, bytes: buffer.length, type });
      return driveFileId;
    },
  });
});

const owner = () => bearer(signToken(app, { id: OWNER }));

function sendImage(url: string) {
  const boundary = "----screendocktest";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="thumb.jpg"\r\n` +
        "Content-Type: image/jpeg\r\n\r\n"
    ),
    JPEG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({
    method: "POST",
    url,
    headers: { ...owner(), "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
}

test("this test file really runs without S3", () => {
  assert.equal(s3Configured, false);
});

test("thumbnail of a Drive video, no queue: stored on Drive, never S3", async () => {
  const res = await sendImage(`/api/videos/${VIDEO_ID}/thumbnail`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().data, { saved: true });
  assert.deepEqual(driveSaves, [{ videoId: VIDEO_ID, bytes: JPEG.length, type: "image/jpeg" }]);
  assert.deepEqual(videoUpdates, [{ thumbnailKey: "gdrive:thumb-file-1" }]);
  assert.equal(s3Calls, 0);
  // No Drive file id in the response
  assert.ok(!res.body.includes("thumb-file-1"));
});

test("thumbnail of a Drive video, queue running: left to the worker", async () => {
  queueUp = true;
  const res = await sendImage(`/api/videos/${VIDEO_ID}/thumbnail`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().data, { saved: false });
  assert.deepEqual(driveSaves, []);
  assert.deepEqual(videoUpdates, []);
  assert.equal(s3Calls, 0);
});

test("thumbnail when Drive is no longer connected: 409, not 500", async () => {
  driveFileId = null;
  const res = await sendImage(`/api/videos/${VIDEO_ID}/thumbnail`);
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "STORAGE_NOT_CONFIGURED");
  assert.deepEqual(videoUpdates, []);
});

test("thumbnail of a video that is not on Drive: 409, nothing reaches S3", async () => {
  videoRow.originalKey = `originals/${OWNER}/x/original.webm`;
  const res = await sendImage(`/api/videos/${VIDEO_ID}/thumbnail`);
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "STORAGE_NOT_CONFIGURED");
  assert.deepEqual(driveSaves, []);
  assert.equal(s3Calls, 0);
});

test("S3 upload start: 409 with a clear message, nothing reaches S3", async () => {
  const res = await app.inject({
    method: "POST",
    url: `/api/videos/${VIDEO_ID}/upload/initiate`,
    headers: owner(),
    payload: { filename: "recording.webm", contentType: "video/webm" },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "STORAGE_NOT_CONFIGURED");
  assert.match(res.json().error, /Google Drive/);
  assert.deepEqual(videoUpdates, []);
  assert.equal(s3Calls, 0);
});

test("avatar upload: 409 with a clear message, nothing reaches S3", async () => {
  const res = await sendImage("/api/auth/avatar");
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "STORAGE_NOT_CONFIGURED");
  assert.equal(s3Calls, 0);
});

test("Drive status tells the web app there is no S3", async () => {
  const res = await app.inject({
    method: "GET",
    url: "/api/auth/google/status",
    headers: owner(),
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().data, {
    connected: false,
    hasDriveFolder: false,
    s3Configured: false,
    googleConfigured: true,
  });
});

test("an old S3 avatar or thumbnail gives no URL instead of throwing", async () => {
  assert.equal(await resolveAvatarUrl("s3:avatars/u/avatar.jpg"), null);
  assert.equal(
    await resolveAvatarUrl("https://lh3.googleusercontent.com/a/pic"),
    "https://lh3.googleusercontent.com/a/pic"
  );
  assert.equal(await generateThumbnailUrl("thumbnails/u/v/thumb.jpg", STREAM_VIDEO), null);
  assert.match((await generateThumbnailUrl("gdrive:thumb-file-1", STREAM_VIDEO)) ?? "", /^http/);
});

test("deleting a Drive video sends nothing to S3 and logs no warning", async () => {
  const warnings: unknown[] = [];
  stubPrisma("$transaction", (async () => undefined) as never);
  await deleteVideoWithAssets(videoRow as never, {
    warn: (...args: unknown[]) => warnings.push(args),
  } as never);
  assert.equal(s3Calls, 0);
  assert.deepEqual(warnings, []);
});
