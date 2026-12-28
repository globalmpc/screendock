import type { FastifyInstance } from "fastify";
import {
  driveConnectUrlHandler,
  googleCallbackHandler,
  driveConnectHandler,
  driveStatusHandler,
  driveDisconnectHandler,
  loginRedirectHandler,
  loginSessionHandler,
  signInProvidersHandler,
} from "./googleAuth.controller.js";

export default async function googleAuthRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.post(
    "/api/auth/google/connect-url",
    { preHandler: [fastify.authenticate] },
    driveConnectUrlHandler
  );

  fastify.get<{
    Querystring: { code?: string; state?: string; error?: string };
  }>("/api/auth/google/callback", googleCallbackHandler);

  fastify.post<{ Body: { code: string } }>(
    "/api/auth/google/connect",
    { preHandler: [fastify.authenticate] },
    driveConnectHandler
  );

  fastify.get(
    "/api/auth/google/status",
    { preHandler: [fastify.authenticate] },
    driveStatusHandler
  );

  fastify.post(
    "/api/auth/google/disconnect",
    { preHandler: [fastify.authenticate] },
    driveDisconnectHandler
  );

  fastify.get("/api/auth/providers", signInProvidersHandler);

  fastify.get<{ Querystring: { returnTo?: string; cc?: string } }>(
    "/api/auth/google/login",
    loginRedirectHandler
  );

  fastify.post<{ Body: { code?: unknown; verifier?: unknown } }>(
    "/api/auth/google/session",
    loginSessionHandler
  );
}
