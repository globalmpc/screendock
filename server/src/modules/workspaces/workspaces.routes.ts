import type { FastifyInstance } from "fastify";
import type { WorkspaceUpdateRequest } from "../../types/index.js";
import {
  getCurrentWorkspaceHandler,
  updateWorkspaceHandler,
  listCurrentMembersHandler,
  inviteMemberHandler,
  changeMemberRoleHandler,
  listWorkspaceMembersHandler,
} from "./workspaces.controller.js";

export default async function workspaceRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get(
    "/api/workspaces/current",
    { preHandler: [fastify.authenticate] },
    getCurrentWorkspaceHandler
  );

  fastify.get(
    "/api/workspaces",
    { preHandler: [fastify.authenticate] },
    getCurrentWorkspaceHandler
  );

  fastify.put<{ Params: { id: string }; Body: WorkspaceUpdateRequest }>(
    "/api/workspaces/:id",
    { preHandler: [fastify.authenticate] },
    updateWorkspaceHandler
  );

  fastify.get(
    "/api/workspaces/members",
    { preHandler: [fastify.authenticate] },
    listCurrentMembersHandler
  );

  fastify.post<{ Body: { email: string; name: string; role?: string } }>(
    "/api/workspaces/invite",
    { preHandler: [fastify.authenticate] },
    inviteMemberHandler
  );

  fastify.put<{ Params: { memberId: string }; Body: { role: string } }>(
    "/api/workspaces/members/:memberId/role",
    { preHandler: [fastify.authenticate] },
    changeMemberRoleHandler
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/workspaces/:id/members",
    { preHandler: [fastify.authenticate] },
    listWorkspaceMembersHandler
  );
}
