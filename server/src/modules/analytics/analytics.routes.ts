import type { FastifyInstance } from "fastify";
import {
  getVideoAnalyticsHandler,
  getOverviewAnalyticsHandler,
  getStorageAnalyticsHandler,
  getUsageAnalyticsHandler,
} from "./analytics.controller.js";

export default async function analyticsRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get<{ Params: { id: string } }>(
    "/api/videos/:id/analytics",
    { preHandler: [fastify.authenticate] },
    getVideoAnalyticsHandler
  );

  fastify.get(
    "/api/admin/analytics/overview",
    { preHandler: [fastify.requireAdmin] },
    getOverviewAnalyticsHandler
  );

  fastify.get(
    "/api/admin/analytics/storage",
    { preHandler: [fastify.requireAdmin] },
    getStorageAnalyticsHandler
  );

  fastify.get(
    "/api/admin/analytics/usage",
    { preHandler: [fastify.requireAdmin] },
    getUsageAnalyticsHandler
  );
}
