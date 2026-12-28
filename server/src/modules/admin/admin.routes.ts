import type { FastifyInstance } from "fastify";
import type { AdminUserUpdateRequest } from "../../types/index.js";
import {
  listUsersHandler,
  updateUserHandler,
  retranscodeVideoHandler,
  getStorageHandler,
  listLogsHandler,
} from "./admin.controller.js";

export default async function adminRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get<{
    Querystring: { page?: string; limit?: string; search?: string };
  }>(
    "/api/admin/users",
    { preHandler: [fastify.requireAdmin] },
    listUsersHandler
  );

  fastify.put<{ Params: { id: string }; Body: AdminUserUpdateRequest }>(
    "/api/admin/users/:id",
    { preHandler: [fastify.requireAdmin] },
    updateUserHandler
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/admin/videos/:id/retranscode",
    { preHandler: [fastify.requireAdmin] },
    retranscodeVideoHandler
  );

  fastify.get(
    "/api/admin/storage",
    { preHandler: [fastify.requireAdmin] },
    getStorageHandler
  );

  fastify.get<{
    Querystring: {
      page?: string;
      limit?: string;
      userId?: string;
      action?: string;
      search?: string;
    };
  }>(
    "/api/admin/logs",
    { preHandler: [fastify.requireAdmin] },
    listLogsHandler
  );
}
