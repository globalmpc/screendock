// Step 4 security: uploads are checked by their bytes and size, every S3
// upload step needs the video's owner and its own key, and nothing the API
// serves can run as a page in the browser
import {
  stubPrisma,
  stubActivityLog,
  signToken,
  bearer,
  sameWorkspaceUsers,
} from "./harness.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import authPlugin from "../plugins/auth.js";
import securityHeadersPlugin, { SECURITY_HEADERS } from "../plugins/securityHeaders.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import authRoutes from "../modules/auth/auth.routes.js";
import driveUploadRoutes from "../modules/drive/drive.routes.js";
import { s3Client } from "../config/aws.js";
import { googleTokenData } from "../lib/googleTokens.js";
import { isServableContentType } from "../services/mediaCache.js";
import { deleteVideoWithAssets } from "../modules/videos/videos.service.js";

const app = Fastify({ logger: false });
await app.register(securityHeadersPlugin);
await app.register(authPlugin);
await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024 * 1024, files: 1 } });
// As in index.ts: raw chunk bodies for the proxied part upload
app.addContentTypeParser(
  ["application/octet-stream", "video/webm", "video/mp4"],
  { parseAs: "buffer" },
  (_req, body, done) => done(null, body)
);
await app.register(videoRoutes);
await app.register(authRoutes);
await app.register(driveUploadRoutes);
await app.ready();
after(() => app.close());

const OWNER = "owner-1";
const VIDEO_ID = "video-1";
const STORED_KEY = `originals/${OWNER}/${VIDEO_ID}/recording.webm`;

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]);
const HTML = Buffer.from("<html><script>alert(document.cookie)</script></html>");
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(40, 0),
]);

type Sent = { name: string; input: Record<string, unknown> };
let sent: Sent[] = [];
let s3Head: Buffer = WEBM;
let videoUpdates: Array<Record<string, unknown>> = [];

function video(overrides: Record<string, unknown> = {}) {
  return {
    id: VIDEO_ID,
    userId: OWNER,
    title: "Demo",
    originalKey: STORED_KEY,
    mimeType: "video/webm",
    status: "UPLOADING",
    ...overrides,
  };
}
let videoRow: Record<string, unknown> | null = video();

beforeEach(() => {
  sent = [];
  s3Head = WEBM;
  videoUpdates = [];
  videoRow = video();
  stubActivityLog();
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.googleAccessToken
        ? {
            googleDriveFolder: "folder-1",
            ...googleTokenData(OWNER, { accessToken: "drive-access", refreshToken: null }),
          }
        : { disabledAt: null, sessionsRevokedAt: null },
    findMany: sameWorkspaceUsers(),
  });
  stubPrisma("video", {
    findUnique: async () => videoRow,
    findFirst: async () => videoRow,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      videoUpdates.push(data);
      return { ...videoRow, ...data };
    },
  });
  mock.method(s3Client, "send", async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    if (name === "CreateMultipartUploadCommand") return { UploadId: "upload-1", Key: command.input.Key };
    if (name === "UploadPartCommand") return { ETag: '"etag-1"' };
    if (name === "GetObjectCommand") return { Body: { transformToByteArray: async () => s3Head } };
    return {};
  });
});

const owner = () => bearer(signToken(app, { id: OWNER }));
const stranger = () => bearer(signToken(app, { id: "stranger-1" }));

function post(url: string, headers: Record<string, string>, payload?: unknown) {
  return app.inject({ method: "POST", url, headers, payload: payload as object });
}

function multipartBody(file: Buffer, filename: string, contentType: string) {
  const boundary = "----screendocktest";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function upload(url: string, headers: Record<string, string>, file: Buffer, name: string, type: string) {
  const form = multipartBody(file, name, type);
  return app.inject({
    method: "POST",
    url,
    headers: { ...headers, "content-type": form.contentType },
    payload: form.body,
  });
}

// ── S3 upload: type and key ───────────────────────────────────────────────

test("initiate: a non-video type is refused with 415 and starts nothing", async () => {
  const res = await post(`/api/videos/${VIDEO_ID}/upload/initiate`, owner(), {
    filename: "page.html",
    contentType: "text/html",
  });
  assert.equal(res.statusCode, 415);
  assert.equal(res.json().code, "UNSUPPORTED_MEDIA");
  assert.equal(sent.length, 0);
});

test("initiate: the key's extension and S3 type come from the type, not the file name", async () => {
  const res = await post(`/api/videos/${VIDEO_ID}/upload/initiate`, owner(), {
    filename: "evil.html",
    contentType: "video/mp4; codecs=avc1",
  });
  assert.equal(res.statusCode, 200, res.body);
  const create = sent.find((s) => s.name === "CreateMultipartUploadCommand")!;
  assert.match(String(create.input.Key), /\.mp4$/);
  assert.equal(create.input.ContentType, "video/mp4");
});

test("initiate: someone else's video is 404", async () => {
  const res = await post(`/api/videos/${VIDEO_ID}/upload/initiate`, stranger(), {
    filename: "a.webm",
    contentType: "video/webm",
  });
  assert.equal(res.statusCode, 404);
});

for (const step of ["presign", "part", "complete"] as const) {
  const call = (headers: Record<string, string>, key: string) =>
    step === "part"
      ? app.inject({
          method: "POST",
          url: `/api/videos/${VIDEO_ID}/upload/part?key=${encodeURIComponent(key)}&uploadId=u&partNumber=1`,
          headers: { ...headers, "content-type": "application/octet-stream" },
          payload: WEBM,
        })
      : post(`/api/videos/${VIDEO_ID}/upload/${step}`, headers, {
          key,
          uploadId: "u",
          partNumber: 1,
          parts: [{ PartNumber: 1, ETag: "e" }],
        });

  test(`${step}: someone else's video is 404 and nothing reaches S3`, async () => {
    const res = await call(stranger(), STORED_KEY);
    assert.equal(res.statusCode, 404);
    assert.equal(sent.length, 0);
    assert.equal(videoUpdates.length, 0);
  });

  test(`${step}: the owner naming another key is 404 and nothing reaches S3`, async () => {
    const res = await call(owner(), `originals/${OWNER}/other-video/recording.webm`);
    assert.equal(res.statusCode, 404);
    assert.equal(sent.length, 0);
    assert.equal(videoUpdates.length, 0);
  });
}

test("complete: non-video bytes are deleted, the video FAILED, 415", async () => {
  s3Head = HTML;
  const res = await post(`/api/videos/${VIDEO_ID}/upload/complete`, owner(), {
    key: STORED_KEY,
    uploadId: "u",
    parts: [{ PartNumber: 1, ETag: "e" }],
  });
  assert.equal(res.statusCode, 415);
  assert.ok(sent.some((s) => s.name === "DeleteObjectCommand" && s.input.Key === STORED_KEY));
  assert.deepEqual(videoUpdates.at(-1), { status: "FAILED", uploadProgress: 0 });
});

test("complete: a real WebM is kept and the video goes on", async () => {
  const res = await post(`/api/videos/${VIDEO_ID}/upload/complete`, owner(), {
    key: STORED_KEY,
    uploadId: "u",
    parts: [{ PartNumber: 1, ETag: "e" }],
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(!sent.some((s) => s.name === "DeleteObjectCommand"));
  assert.notEqual(videoUpdates.at(-1)?.status, "FAILED");
});

// ── Images ────────────────────────────────────────────────────────────────

test("avatar: HTML sent as image/png is refused with 415", async () => {
  const res = await upload("/api/auth/avatar", owner(), HTML, "me.png", "image/png");
  assert.equal(res.statusCode, 415);
  assert.equal(res.json().code, "UNSUPPORTED_MEDIA");
});

test("avatar: an image over 2 MB is refused with 413", async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 10, 0)]);
  const res = await upload("/api/auth/avatar", owner(), big, "me.png", "image/png");
  assert.equal(res.statusCode, 413);
  assert.equal(res.json().code, "FILE_TOO_LARGE");
});

test("thumbnail: SVG is refused with 415", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const res = await upload(`/api/videos/${VIDEO_ID}/thumbnail`, owner(), svg, "t.svg", "image/svg+xml");
  assert.equal(res.statusCode, 415);
});

test("thumbnail: with S3, an S3 video's thumbnail goes to S3 with its real type", async () => {
  const res = await upload(`/api/videos/${VIDEO_ID}/thumbnail`, owner(), PNG, "t.jpg", "image/jpeg");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().data, { saved: true });
  const put = sent.find((call) => call.name === "PutObjectCommand");
  assert.equal(put?.input.Key, `thumbnails/${OWNER}/${VIDEO_ID}/thumb.jpg`);
  assert.equal(put?.input.ContentType, "image/png");
  assert.deepEqual(videoUpdates, [{ thumbnailKey: `thumbnails/${OWNER}/${VIDEO_ID}/thumb.jpg` }]);
});

test("delete: everything under the video's own S3 prefixes goes, nothing else", async () => {
  stubPrisma("$transaction", (async () => undefined) as never);
  const stored = [
    `videos/${OWNER}/${VIDEO_ID}/ab12cd34.webm`,
    `videos/${OWNER}/${VIDEO_ID}/processed/master.m3u8`,
    `videos/${OWNER}/${VIDEO_ID}/processed/720p_000.ts`,
    `videos/${OWNER}/${VIDEO_ID}/audio.mp3`,
  ];
  mock.method(s3Client, "send", async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    if (name === "ListObjectsV2Command" && command.input.Prefix === `videos/${OWNER}/${VIDEO_ID}/`) {
      return { Contents: stored.map((Key) => ({ Key })) };
    }
    return {};
  });
  await deleteVideoWithAssets(
    video({
      // A key outside the video's own prefix (an old row, or someone else's
      // file) is never sent to S3 for deletion
      originalKey: "videos/victim-1/video-9/processed/master.m3u8",
      processedKey: `videos/${OWNER}/${VIDEO_ID}/processed/master.m3u8`,
      thumbnailKey: "gdrive:file-1",
    }) as never,
    { warn: () => undefined } as never
  );
  assert.deepEqual(
    sent.filter((call) => call.name === "ListObjectsV2Command").map((call) => call.input.Prefix),
    [`videos/${OWNER}/${VIDEO_ID}/`, `thumbnails/${OWNER}/${VIDEO_ID}/`]
  );
  const deletes = sent.filter((call) => call.name.startsWith("DeleteObject"));
  assert.equal(deletes.length, 1);
  assert.deepEqual(
    (deletes[0]!.input.Delete as { Objects: Array<{ Key: string }> }).Objects.map((o) => o.Key),
    stored
  );
});

test("delete: the uploaded original goes only from the owner's own originals folder", async () => {
  stubPrisma("$transaction", (async () => undefined) as never);
  mock.method(s3Client, "send", async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    sent.push({ name: command.constructor.name, input: command.input });
    return {};
  });
  const singleDeletes = () =>
    sent.filter((call) => call.name === "DeleteObjectCommand").map((call) => call.input.Key);

  const own = `originals/${OWNER}/0b0e7c0e-1111-4222-8333-944455556666/original.webm`;
  await deleteVideoWithAssets(
    video({ originalKey: own, processedKey: null, thumbnailKey: null }) as never,
    { warn: () => undefined } as never
  );
  assert.deepEqual(singleDeletes(), [own]);

  sent.length = 0;
  await deleteVideoWithAssets(
    video({
      originalKey: "originals/victim-1/0b0e7c0e-1111-4222-8333-944455556666/original.webm",
      processedKey: null,
      thumbnailKey: null,
    }) as never,
    { warn: () => undefined } as never
  );
  assert.deepEqual(singleDeletes(), []);
});

test("create: a storage key sent by the client is ignored", async () => {
  let created: Record<string, unknown> = {};
  stubPrisma("video", {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created = data;
      return {
        ...video(data),
        user: { id: OWNER, name: "Owner", avatar: null },
        transcription: null,
        comments: [],
        reactions: [],
        shareId: "share-1",
        visibility: "WORKSPACE",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    },
  });
  const res = await post("/api/videos", owner(), {
    title: "Mine",
    originalKey: "videos/victim-1/video-9/processed/master.m3u8",
  });
  assert.equal(res.statusCode, 201, res.body);
  assert.match(String(created.originalKey), new RegExp(`^originals/${OWNER}/`));
});

// ── Drive upload ──────────────────────────────────────────────────────────

test("drive upload: HTML sent as video/webm is refused with 415 before Drive", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () => {
    throw new Error("Drive must not be called");
  });
  try {
    const res = await upload(`/api/videos/${VIDEO_ID}/upload/drive`, owner(), HTML, "a.webm", "video/webm");
    assert.equal(res.statusCode, 415);
    assert.equal(res.json().code, "UNSUPPORTED_MEDIA");
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally {
    fetchMock.mock.restore();
  }
});

// ── What the API serves ───────────────────────────────────────────────────

test("every response carries the no-sniff, no-frame, no-script headers", async () => {
  const res = await app.inject({ method: "GET", url: "/api/videos/nope/upload/initiate" });
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(res.headers[name.toLowerCase()], value, name);
  }
});

test("the Drive media cache only keeps plain media types", () => {
  assert.equal(isServableContentType("video/webm"), true);
  assert.equal(isServableContentType("image/png"), true);
  assert.equal(isServableContentType("image/svg+xml"), false);
  assert.equal(isServableContentType("text/html"), false);
  assert.equal(isServableContentType("video/x-evil"), false);
});
