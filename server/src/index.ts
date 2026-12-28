import { isSignInOpen } from "./lib/companyAccount.js";
import Fastify, { type FastifyError, type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "./lib/prisma.js";
import { env } from "./config/env.js";
import authPlugin from "./plugins/auth.js";
import corsPlugin from "./plugins/cors.js";
import securityHeadersPlugin from "./plugins/securityHeaders.js";
import websocketPlugin from "./plugins/websocket.js";
import { initializeNotifications } from "./services/notificationService.js";
import { closeQueues, initQueues } from "./utils/queue.js";

import authRoutes from "./modules/auth/auth.routes.js";
import videoRoutes from "./modules/videos/videos.routes.js";
import commentRoutes from "./modules/comments/comments.routes.js";
import sharingRoutes from "./modules/sharing/sharing.routes.js";
import workspaceRoutes from "./modules/workspaces/workspaces.routes.js";
import folderRoutes from "./modules/folders/folders.routes.js";
import analyticsRoutes from "./modules/analytics/analytics.routes.js";
import adminRoutes from "./modules/admin/admin.routes.js";
import googleAuthRoutes from "./modules/google-auth/googleAuth.routes.js";
import driveUploadRoutes from "./modules/drive/drive.routes.js";
import desktopRoutes from "./modules/desktop/desktop.routes.js";

async function buildServer() {
  const fastify = Fastify({
    logger: {
      level: "info",
      // Paths only: OAuth codes, states and share passes travel in query strings
      serializers: {
        req: (req: FastifyRequest) => ({
          method: req.method,
          url: req.url.split("?")[0],
          remoteAddress: req.ip,
        }),
      },
      transport:
        env.NODE_ENV === "development"
          ? {
              target: "pino-pretty",
              options: {
                translateTime: "HH:MM:ss Z",
                ignore: "pid,hostname",
              },
            }
          : undefined,
    },
    // Trust only the first TRUST_PROXY_HOPS proxies, as Fastify does for a number
    trustProxy: (_address: string, hop: number) => hop < env.TRUST_PROXY_HOPS,
    bodyLimit: 10 * 1024 * 1024, // 10MB — needed for proxied chunk uploads
  });

  // Register plugins
  await fastify.register(securityHeadersPlugin);
  await fastify.register(corsPlugin);
  await fastify.register(authPlugin);
  await fastify.register(websocketPlugin);
  initializeNotifications(fastify.io);
  await fastify.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024 * 1024, // 5GB
      files: 1,
    },
  });

  // Accept raw binary bodies for video chunk uploads
  fastify.addContentTypeParser(
    ["application/octet-stream", "video/webm", "video/mp4"],
    { parseAs: "buffer" },
    (_req: FastifyRequest, body: Buffer, done: (err: null, body: Buffer) => void) => {
      done(null, body);
    }
  );

  // Decorate with prisma
  fastify.decorate("prisma", prisma);

  // Register routes
  await fastify.register(authRoutes);
  await fastify.register(videoRoutes);
  await fastify.register(commentRoutes);
  await fastify.register(sharingRoutes);
  await fastify.register(workspaceRoutes);
  await fastify.register(folderRoutes);
  await fastify.register(analyticsRoutes);
  await fastify.register(adminRoutes);
  await fastify.register(googleAuthRoutes);
  await fastify.register(driveUploadRoutes);
  await fastify.register(desktopRoutes);

  // Health check
  fastify.get("/api/health", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return reply.status(200).send({
        success: true,
        data: {
          status: "healthy",
          timestamp: new Date().toISOString(),
          uptime: process.uptime(),
        },
      });
    } catch {
      return reply.status(503).send({
        success: false,
        data: null,
        error: "Database connection failed",
      });
    }
  });

  // Global error handler
  fastify.setErrorHandler((error: FastifyError, _request, reply) => {
    fastify.log.error(error);

    if (error.validation) {
      return reply.status(400).send({
        success: false,
        data: null,
        error: `Validation error: ${error.message}`,
      });
    }

    if (error.statusCode) {
      return reply.status(error.statusCode).send({
        success: false,
        data: null,
        error: error.message,
      });
    }

    return reply.status(500).send({
      success: false,
      data: null,
      error:
        env.NODE_ENV === "production"
          ? "Internal server error"
          : error.message,
    });
  });

  // 404 handler
  fastify.setNotFoundHandler((_request, reply) => {
    reply.status(404).send({
      success: false,
      data: null,
      error: "Route not found",
    });
  });

  return fastify;
}

async function start() {
  const fastify = await buildServer();

  // Redis is optional — background video processing runs only when it is available
  const videoWorkers: Array<{ close: () => Promise<void> }> = [];
  const redisAvailable = await initQueues(env.REDIS_URL);
  if (redisAvailable) {
    fastify.log.info("Redis connected");
    const [{ startTranscodeWorker }, { startTranscriptionWorker }, { startSummaryWorker }] =
      await Promise.all([
        import("./workers/transcodeWorker.js"),
        import("./workers/transcriptionWorker.js"),
        import("./workers/summaryWorker.js"),
      ]);
    videoWorkers.push(
      startTranscodeWorker(),
      startTranscriptionWorker(),
      startSummaryWorker()
    );
    fastify.log.info("Video processing workers started");
  } else {
    fastify.log.warn("Redis not available (not required for basic record/playback)");
  }

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    fastify.log.info(`Received ${signal}, shutting down gracefully...`);
    try {
      await Promise.all(videoWorkers.map((worker) => worker.close()));
      await closeQueues();
      await fastify.close();
      await prisma.$disconnect();
      fastify.log.info("Server shut down successfully");
      process.exit(0);
    } catch (error) {
      fastify.log.error({ err: error }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  process.on("unhandledRejection", (reason) => {
    fastify.log.error(reason as Error, "Unhandled rejection");
  });

  // Connect to database and start server
  try {
    await prisma.$connect();
    fastify.log.info("Connected to database");

    await fastify.listen({
      port: env.SERVER_PORT,
      host: "0.0.0.0",
    });

    fastify.log.info(
      `ScreenDock server running on http://0.0.0.0:${env.SERVER_PORT}`
    );
    if (isSignInOpen(env.COMPANY_EMAIL_DOMAINS)) {
      fastify.log.warn(
        "Sign-in is open: anyone who can reach this server can sign in with a Google account, or create an account on the sign-up page, and join the workspace. Set COMPANY_EMAIL_DOMAINS to limit it to your own email domain."
      );
    }
  } catch (error) {
    fastify.log.error(error, "Failed to start server");
    await prisma.$disconnect();
    process.exit(1);
  }
}

start();

declare module "fastify" {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}
