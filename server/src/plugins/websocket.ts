import type { FastifyInstance } from "fastify";
import { Server as SocketIOServer } from "socket.io";
import fp from "fastify-plugin";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { isCompanyEmail } from "../lib/companyAccount.js";
import { isUserDisabled, isWebSessionRevoked } from "../lib/accountStatus.js";
import {
  decideVideoAccess,
  type AccessOptions,
  type AccessVideo,
  type AccessViewer,
} from "../lib/videoAccess.js";
import { workspaceAccess } from "../lib/workspaceAccess.js";
import { sharePassAccess, type SharePassVideo } from "../lib/streamUrl.js";
import type { UserPayload } from "../types/index.js";

// Joining a video room is a read: same rule. PASSWORD videos need the share
// pass the share API issued for that video (it stands in for the password).
export function authorizeVideoJoin(
  video: (AccessVideo & SharePassVideo) | null,
  viewer: AccessViewer | null | undefined,
  sharePass?: unknown,
  workspace: Pick<AccessOptions, "sameWorkspace"> = {}
): boolean {
  return (
    video !== null &&
    decideVideoAccess(video, viewer, {
      ...sharePassAccess(video, sharePass),
      ...workspace,
    }).allowed
  );
}

// `join-video` takes the legacy bare video id or `{ videoId, sharePass }`
export function parseJoinVideoPayload(
  payload: unknown
): { videoId: string; sharePass?: string } | null {
  if (typeof payload === "string") return payload ? { videoId: payload } : null;
  if (!payload || typeof payload !== "object") return null;
  const { videoId, sharePass } = payload as {
    videoId?: unknown;
    sharePass?: unknown;
  };
  if (typeof videoId !== "string" || !videoId) return null;
  return typeof sharePass === "string" ? { videoId, sharePass } : { videoId };
}

// Handshake viewer ({ auth: { token } }): only a valid Company Account token
// counts; anything else (missing, invalid, expired, non-company) is anonymous
export function resolveSocketViewer(
  token: unknown,
  verifyToken: (token: string) => UserPayload,
  companyDomains: readonly string[]
): UserPayload | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const payload = verifyToken(token);
    return isCompanyEmail(payload.email, companyDomains) ? payload : null;
  } catch {
    return null;
  }
}

// DEP-8: a disabled user's token, or one from before their sessions were
// ended, counts as no token. Checked at the handshake only; sockets already
// open stay open.
export async function withoutDisabledViewer(
  viewer: UserPayload | null,
  isDisabled: (userId: string) => Promise<boolean> = isUserDisabled,
  isRevoked: (userId: string, iat: unknown) => Promise<boolean> = isWebSessionRevoked
): Promise<UserPayload | null> {
  if (!viewer) return null;
  if (await isDisabled(viewer.id)) return null;
  const iat = (viewer as { iat?: unknown }).iat;
  return (await isRevoked(viewer.id, iat)) ? null : viewer;
}

// The one personal room a /notifications socket may be in (null = refuse)
export function notificationRoomFor(
  viewer: UserPayload | null
): string | null {
  return viewer && typeof viewer.id === "string" && viewer.id
    ? `user:${viewer.id}`
    : null;
}

// Relays only from sockets that passed the rule for that video's room
export function canRelayToVideo(
  rooms: ReadonlySet<string>,
  videoId: unknown
): videoId is string {
  return typeof videoId === "string" && rooms.has(`video:${videoId}`);
}

async function websocketPlugin(fastify: FastifyInstance): Promise<void> {
  const io = new SocketIOServer(fastify.server, {
    cors: {
      origin: env.NODE_ENV === "development"
        ? [env.CLIENT_URL, "http://localhost:3000"]
        : [env.CLIENT_URL],
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  const videoNamespace = io.of("/videos");

  // Optional handshake auth ({ auth: { token } }); only Company Accounts count
  videoNamespace.use(async (socket, next) => {
    const viewer = resolveSocketViewer(
      socket.handshake.auth?.token,
      (token) => fastify.jwt.verify<UserPayload>(token),
      env.COMPANY_EMAIL_DOMAINS
    );
    try {
      socket.data.viewer = await withoutDisabledViewer(viewer);
    } catch (err) {
      // The raw error goes to the log, never to the client
      fastify.log.error(err as Error, "socket handshake status lookup failed");
      next(new Error("SERVER_ERROR"));
      return;
    }
    next();
  });

  videoNamespace.on("connection", (socket) => {
    fastify.log.info(`Socket connected: ${socket.id}`);

    const inRoom = (videoId: unknown) => canRelayToVideo(socket.rooms, videoId);

    socket.on("join-video", async (payload: unknown) => {
      const join = parseJoinVideoPayload(payload);
      if (!join) return;
      const { videoId } = join;
      try {
        const video = await prisma.video.findUnique({
          where: { id: videoId },
          // password: only to check the share pass against the current hash
          select: { id: true, userId: true, visibility: true, password: true },
        });
        const workspace = video
          ? await workspaceAccess(video, socket.data.viewer)
          : {};
        if (
          !authorizeVideoJoin(video, socket.data.viewer, join.sharePass, workspace)
        ) {
          return;
        }
        socket.join(`video:${videoId}`);
        fastify.log.info(`Socket ${socket.id} joined video:${videoId}`);
      } catch (err) {
        fastify.log.warn(err as Error, "join-video lookup failed");
      }
    });

    socket.on("leave-video", (videoId: string) => {
      socket.leave(`video:${videoId}`);
      fastify.log.info(`Socket ${socket.id} left video:${videoId}`);
    });

    socket.on("new-comment", (data: { videoId: string; comment: unknown }) => {
      if (!inRoom(data?.videoId)) return;
      socket
        .to(`video:${data.videoId}`)
        .emit("comment-added", data.comment);
    });

    socket.on(
      "new-reaction",
      (data: { videoId: string; reaction: unknown }) => {
        if (!inRoom(data?.videoId)) return;
        socket
          .to(`video:${data.videoId}`)
          .emit("reaction-added", data.reaction);
      }
    );

    socket.on("typing", (data: { videoId: string; user: unknown }) => {
      if (!inRoom(data?.videoId)) return;
      socket.to(`video:${data.videoId}`).emit("user-typing", data.user);
    });

    socket.on("disconnect", () => {
      fastify.log.info(`Socket disconnected: ${socket.id}`);
    });
  });

  const notificationNamespace = io.of("/notifications");

  // Every event here is personal: no valid Company Account token, no socket
  notificationNamespace.use(async (socket, next) => {
    let viewer: UserPayload | null;
    try {
      viewer = await withoutDisabledViewer(
        resolveSocketViewer(
          socket.handshake.auth?.token,
          (token) => fastify.jwt.verify<UserPayload>(token),
          env.COMPANY_EMAIL_DOMAINS
        )
      );
    } catch (err) {
      fastify.log.error(err as Error, "socket handshake status lookup failed");
      next(new Error("SERVER_ERROR"));
      return;
    }
    if (notificationRoomFor(viewer) === null) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    socket.data.viewer = viewer;
    next();
  });

  notificationNamespace.on("connection", (socket) => {
    // Room comes from the verified token only, never from client input
    const room = notificationRoomFor(socket.data.viewer);
    if (room) socket.join(room);

    // Old clients still emit this; it joins nothing, whatever the payload
    socket.on("join-user", () => {});

    socket.on("disconnect", () => {
      fastify.log.info(
        `Notification socket disconnected: ${socket.id}`
      );
    });
  });

  fastify.decorate("io", io);
  fastify.decorate("videoNamespace", videoNamespace);
  fastify.decorate("notificationNamespace", notificationNamespace);

  fastify.addHook("onClose", async () => {
    io.close();
  });
}

export default fp(websocketPlugin, {
  name: "websocket",
  dependencies: ["auth"],
});

declare module "fastify" {
  interface FastifyInstance {
    io: SocketIOServer;
    videoNamespace: ReturnType<SocketIOServer["of"]>;
    notificationNamespace: ReturnType<SocketIOServer["of"]>;
  }
}
