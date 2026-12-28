import type { FastifyInstance } from "fastify";
import type { RegisterRequest, LoginRequest } from "../../types/index.js";
import {
  registerHandler,
  loginHandler,
  meHandler,
  uploadAvatarHandler,
  updateProfileHandler,
  changePasswordHandler,
  signOutOtherDevicesHandler,
} from "./auth.controller.js";

export default async function authRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.post<{ Body: RegisterRequest }>(
    "/api/auth/register",
    registerHandler
  );

  fastify.post<{ Body: LoginRequest }>("/api/auth/login", loginHandler);

  fastify.get(
    "/api/auth/me",
    { preHandler: [fastify.authenticate] },
    meHandler
  );

  fastify.post(
    "/api/auth/avatar",
    { preHandler: [fastify.authenticate] },
    uploadAvatarHandler
  );

  fastify.put<{ Body: { name?: string; defaultVisibility?: string } }>(
    "/api/auth/profile",
    { preHandler: [fastify.authenticate] },
    updateProfileHandler
  );

  fastify.put<{ Body: { currentPassword?: string; newPassword?: string } }>(
    "/api/auth/password",
    { preHandler: [fastify.authenticate] },
    changePasswordHandler
  );

  fastify.post(
    "/api/auth/sign-out-other-devices",
    { preHandler: [fastify.authenticate] },
    signOutOtherDevicesHandler
  );
}
