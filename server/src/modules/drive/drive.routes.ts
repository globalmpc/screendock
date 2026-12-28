import type { FastifyInstance } from "fastify";
import {
  streamDriveFileHandler,
  uploadVideoToDriveHandler,
} from "./drive.controller.js";

export default async function driveRoutes(
  fastify: FastifyInstance
): Promise<void> {
  // No preHandler: access is the signed exp/sig query minted by the API
  fastify.get<{
    Params: { fileId: string };
    Querystring: { exp?: string; sig?: string };
  }>(
    "/api/drive/stream/:fileId",
    streamDriveFileHandler
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/videos/:id/upload/drive",
    { preHandler: [fastify.authenticate] },
    uploadVideoToDriveHandler
  );
}
