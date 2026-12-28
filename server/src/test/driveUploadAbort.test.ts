// A Drive upload whose browser disappears halfway (tab closed, network lost)
// must fail on its own: no unhandled stream error, which would stop the
// whole server, and the request to Drive is ended too
import { stubPrisma, stubActivityLog, signToken, sameWorkspaceUsers } from "./harness.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import type { Readable } from "node:stream";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import authPlugin from "../plugins/auth.js";
import driveUploadRoutes from "../modules/drive/drive.routes.js";
import { setDriveUploadDeps } from "../modules/drive/drive.service.js";
import { googleTokenData } from "../lib/googleTokens.js";

const OWNER = "owner-1";
const app = Fastify({ logger: false });
await app.register(authPlugin);
await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024 * 1024, files: 1 } });
await app.register(driveUploadRoutes);
await app.listen({ port: 0, host: "127.0.0.1" });
const port = (app.server.address() as net.AddressInfo).port;
after(() => {
  setDriveUploadDeps();
  return app.close();
});

const uncaught: Error[] = [];
process.on("uncaughtException", (err) => uncaught.push(err));

const WEBM_HEAD = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(70_000, 1)]);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("closing the connection mid-upload ends the Drive request and crashes nothing", async () => {
  const videoUpdates: unknown[] = [];
  const row = {
    id: "video-1",
    userId: OWNER,
    title: "Demo",
    originalKey: "originals/owner-1/x/original.webm",
    mimeType: "video/webm",
    status: "UPLOADING",
  };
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
    update: async () => ({}),
  });
  stubPrisma("video", {
    findUnique: async () => row,
    update: async ({ data }: { data: unknown }) => {
      videoUpdates.push(data);
      return row;
    },
  });

  let bytesSeen = 0;
  let driveAborted = false;
  setDriveUploadDeps({
    getFolder: async () => "folder-1",
    share: async () => undefined,
    // Like Drive: reads the body until it ends, or until the request is aborted
    upload: (_access, _refresh, source, _name, _type, _folder, options) =>
      new Promise((resolve, reject) => {
        const stream = source as Readable;
        stream.on("data", (chunk: Buffer) => (bytesSeen += chunk.length));
        stream.on("error", () => undefined);
        stream.on("end", () => resolve({ fileId: "file-1", webViewLink: "", directLink: "" }));
        options?.signal?.addEventListener("abort", () => {
          driveAborted = true;
          reject(new Error("aborted"));
        });
      }),
  });

  const boundary = "----screendocktest";
  const socket = net.connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  socket.write(
    "POST /api/videos/video-1/upload/drive HTTP/1.1\r\nHost: api.test\r\n" +
      `Authorization: Bearer ${signToken(app, { id: OWNER })}\r\n` +
      `Content-Type: multipart/form-data; boundary=${boundary}\r\n` +
      "Content-Length: 50000000\r\n\r\n"
  );
  socket.write(
    Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.webm"\r\n` +
          "Content-Type: video/webm\r\n\r\n"
      ),
      WEBM_HEAD,
    ])
  );
  // Let the upload reach Drive, then drop the connection as a closed tab does
  for (let i = 0; i < 50 && bytesSeen === 0; i++) await wait(20);
  assert.ok(bytesSeen > 0, "the upload reached Drive before the connection dropped");
  socket.destroy();
  for (let i = 0; i < 100 && !driveAborted; i++) await wait(20);
  await wait(200);

  assert.deepEqual(uncaught.map((err) => err.message), []);
  assert.equal(driveAborted, true);
  // Never marked READY
  assert.deepEqual(videoUpdates, []);
});
