import type { FastifyInstance } from "fastify";
import type {
  FolderCreateRequest,
  FolderUpdateRequest,
} from "../../types/index.js";
import {
  listFoldersHandler,
  createFolderHandler,
  updateFolderHandler,
  deleteFolderHandler,
  getFolderVideosHandler,
} from "./folders.controller.js";

export default async function folderRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get(
    "/api/folders",
    { preHandler: [fastify.authenticate] },
    listFoldersHandler
  );

  fastify.post<{ Body: FolderCreateRequest }>(
    "/api/folders",
    { preHandler: [fastify.authenticate] },
    createFolderHandler
  );

  fastify.put<{ Params: { id: string }; Body: FolderUpdateRequest }>(
    "/api/folders/:id",
    { preHandler: [fastify.authenticate] },
    updateFolderHandler
  );

  fastify.delete<{ Params: { id: string } }>(
    "/api/folders/:id",
    { preHandler: [fastify.authenticate] },
    deleteFolderHandler
  );

  fastify.get<{
    Params: { id: string };
    Querystring: { page?: string; limit?: string };
  }>(
    "/api/folders/:id/videos",
    { preHandler: [fastify.authenticate] },
    getFolderVideosHandler
  );
}
