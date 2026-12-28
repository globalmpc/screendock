import type { FastifyInstance } from "fastify";
import type { ShareSettingsUpdate } from "../../types/index.js";
import {
  getShareSettingsHandler,
  updateShareSettingsHandler,
  getSharedVideoHandler,
  getSharePreviewHandler,
} from "./sharing.controller.js";

export default async function sharingRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get<{ Params: { id: string } }>(
    "/api/videos/:id/share-settings",
    { preHandler: [fastify.authenticate] },
    getShareSettingsHandler
  );

  fastify.put<{ Params: { id: string }; Body: ShareSettingsUpdate }>(
    "/api/videos/:id/share-settings",
    { preHandler: [fastify.authenticate] },
    updateShareSettingsHandler
  );

  fastify.get<{
    Params: { shareId: string };
    Querystring: { password?: string | string[] };
  }>(
    "/api/share/:shareId",
    // Optional: Workspace videos need a Company Account, link-open ones don't
    { preHandler: [fastify.authenticateOptional] },
    getSharedVideoHandler
  );

  // Public on purpose: returns title/thumbnail for ANYONE_WITH_LINK only
  fastify.get<{ Params: { shareId: string } }>(
    "/api/share/:shareId/preview",
    getSharePreviewHandler
  );
}
