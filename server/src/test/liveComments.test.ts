// Live comments: people watching a video hear about a new, edited or deleted
// comment; people who may not see the video hear nothing
import { bearer, signToken, stubActivityLog, stubPrisma, videoRow } from "./harness.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { AddressInfo } from "node:net";
import { io as connectClient, type Socket as ClientSocket } from "socket.io-client";
import authPlugin from "../plugins/auth.js";
import websocketPlugin from "../plugins/websocket.js";
import commentRoutes from "../modules/comments/comments.routes.js";
import { initializeNotifications } from "../services/notificationService.js";
import { prisma } from "../lib/prisma.js";

test("comments: watchers of the video are told about new, edited and deleted comments", async () => {
  stubActivityLog();
  const now = new Date("2026-10-01T00:00:00Z");
  const comment = {
    id: "c-1",
    videoId: "video-1",
    userId: "viewer-1",
    user: { id: "viewer-1", name: "Viewer", avatar: null },
    text: "Hello",
    timestamp: null,
    parentId: null,
    replies: [],
    createdAt: now,
    updatedAt: now,
  };
  // PRIVATE: only its owner may watch it
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === "video-1" ? videoRow({ visibility: "PRIVATE", userId: "viewer-1" }) : null,
  });
  stubPrisma("comment", {
    findUnique: async () => comment,
    create: async () => comment,
    update: async () => comment,
    delete: async () => comment,
    deleteMany: async () => ({ count: 0 }),
  });
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });

  const app = Fastify({ logger: false });
  await app.register(authPlugin);
  await app.register(websocketPlugin);
  await app.register(commentRoutes);
  await app.ready();
  initializeNotifications(app.io);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/videos`;

  const ownerToken = signToken(app); // viewer-1 owns the video
  const strangerToken = signToken(app, { id: "stranger-1", email: "s@example.com" });
  const clients: ClientSocket[] = [];
  const watch = async (token: string) => {
    const client = connectClient(url, {
      auth: { token },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    clients.push(client);
    const heard: string[] = [];
    client.on("comment-added", () => heard.push("added"));
    client.on("comments-changed", () => heard.push("changed"));
    await new Promise<void>((resolve, reject) => {
      client.on("connect", () => resolve());
      client.on("connect_error", reject);
    });
    client.emit("join-video", { videoId: "video-1" });
    return heard;
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  try {
    const owner = await watch(ownerToken);
    const stranger = await watch(strangerToken);
    await wait(150); // let the server decide on both joins

    const headers = bearer(ownerToken);
    const created = await app.inject({
      method: "POST",
      url: "/api/videos/video-1/comments",
      headers,
      payload: { text: "Hello" },
    });
    assert.equal(created.statusCode, 201, created.body);
    const edited = await app.inject({
      method: "PUT",
      url: "/api/comments/c-1",
      headers,
      payload: { text: "Hello again" },
    });
    assert.equal(edited.statusCode, 200, edited.body);
    const removed = await app.inject({ method: "DELETE", url: "/api/comments/c-1", headers });
    assert.equal(removed.statusCode, 200, removed.body);
    await wait(150);

    assert.deepEqual(owner, ["added", "changed", "changed"]);
    // Not allowed to see the video: never let into its room
    assert.deepEqual(stranger, []);
  } finally {
    for (const client of clients) client.close();
    await app.close();
  }
});
