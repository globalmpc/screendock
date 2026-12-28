import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import fastifyJwt from "@fastify/jwt";
import fp from "fastify-plugin";
import { createHmac } from "node:crypto";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import type {
  ApiResponse,
  DesktopTokenClaims,
  UserPayload,
} from "../types/index.js";
import {
  COMPANY_ACCOUNT_MESSAGE,
  COMPANY_ACCOUNT_REQUIRED,
  isCompanyEmail,
} from "../lib/companyAccount.js";
import {
  ACCOUNT_DISABLED,
  ACCOUNT_DISABLED_MESSAGE,
  isUserDisabled,
  isUserDisabledUncached,
  isWebSessionRevoked,
  mustChangePassword,
  PASSWORD_CHANGE_REQUIRED,
  PASSWORD_CHANGE_REQUIRED_MESSAGE,
  SESSION_REVOKED,
  SESSION_REVOKED_MESSAGE,
} from "../lib/accountStatus.js";
import {
  ANONYMOUS_VIEWER,
  classifyViewer,
  type ClassifiedViewer,
} from "../lib/viewerAccessLog.js";

// Tokens issued before company-only sign-in may belong to other domains;
// the email is fixed at sign-in, so checking the payload needs no DB lookup
function isCompanyPayload(user: UserPayload | null | undefined): boolean {
  return isCompanyEmail(user?.email, env.COMPANY_EMAIL_DOMAINS);
}

function sendCompanyAccountRequired(reply: FastifyReply) {
  return reply.status(403).send({
    success: false,
    data: null,
    error: COMPANY_ACCOUNT_MESSAGE,
    code: COMPANY_ACCOUNT_REQUIRED,
  } satisfies ApiResponse<null>);
}

// DEP-8: a valid token of a disabled user (web and desktop alike)
function sendAccountDisabled(reply: FastifyReply) {
  return reply.status(403).send({
    success: false,
    data: null,
    error: ACCOUNT_DISABLED_MESSAGE,
    code: ACCOUNT_DISABLED,
  } satisfies ApiResponse<null>);
}

// A web token from before the user's last password change or "sign out of
// other devices": 401, so the web app drops it and goes to sign-in
function sendSessionRevoked(reply: FastifyReply) {
  return reply.status(401).send({
    success: false,
    data: null,
    error: SESSION_REVOKED_MESSAGE,
    code: SESSION_REVOKED,
  } satisfies ApiResponse<null>);
}

// With a one-time invite password only these work: seeing who you are and
// choosing your own password
const PASSWORD_CHANGE_ROUTES = new Set(["GET /api/auth/me", "PUT /api/auth/password"]);

function isPasswordChangeRoute(request: FastifyRequest): boolean {
  return PASSWORD_CHANGE_ROUTES.has(`${request.method} ${request.routeOptions.url}`);
}

function sendPasswordChangeRequired(reply: FastifyReply) {
  return reply.status(403).send({
    success: false,
    data: null,
    error: PASSWORD_CHANGE_REQUIRED_MESSAGE,
    code: PASSWORD_CHANGE_REQUIRED,
  } satisfies ApiResponse<null>);
}

function tokenIat(user: unknown): unknown {
  return (user as { iat?: unknown } | null)?.iat;
}

// Desktop access tokens (DEP-5) use their own key, so neither verifier
// accepts the other's tokens
function desktopAccessKey(): string {
  return createHmac("sha256", env.JWT_SECRET)
    .update("desktop-access-v1")
    .digest("base64url");
}

// A desktop token is never a web credential, even if it ever verified
function isDesktopPayload(user: unknown): boolean {
  return (user as { typ?: unknown } | null)?.typ === "desktop";
}

type DesktopTokenError = "TOKEN_EXPIRED" | "TOKEN_REVOKED";

function sendDesktopUnauthorized(reply: FastifyReply, code: DesktopTokenError) {
  return reply.status(401).send({
    success: false,
    data: null,
    error: code === "TOKEN_EXPIRED" ? "Access token expired" : "Access token is not valid",
    code,
  } satisfies ApiResponse<null>);
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match?.[1] ?? null;
}

async function authPlugin(fastify: FastifyInstance): Promise<void> {
  await fastify.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: {
      expiresIn: "7d",
    },
  });

  // fastify.jwt.desktop: HS256 with the derived key, 1 h by default
  await fastify.register(fastifyJwt, {
    namespace: "desktop",
    secret: desktopAccessKey(),
    sign: { algorithm: "HS256", expiresIn: env.DESKTOP_ACCESS_TTL_SECONDS },
    verify: { algorithms: ["HS256"] },
  });

  fastify.decorate(
    "authenticate",
    async function (request: FastifyRequest, reply: FastifyReply) {
      try {
        await request.jwtVerify();
        if (isDesktopPayload(request.user)) throw new Error("desktop token");
      } catch (err) {
        return reply.status(401).send({
          success: false,
          data: null,
          error: "Unauthorized: Invalid or expired token",
        });
      }
      if (!isCompanyPayload(request.user)) {
        return sendCompanyAccountRequired(reply);
      }
      if (await isUserDisabled((request.user as UserPayload).id)) {
        return sendAccountDisabled(reply);
      }
      if (await isWebSessionRevoked((request.user as UserPayload).id, tokenIat(request.user))) {
        return sendSessionRevoked(reply);
      }
      if (
        !isPasswordChangeRoute(request) &&
        (await mustChangePassword((request.user as UserPayload).id))
      ) {
        return sendPasswordChangeRequired(reply);
      }
    }
  );

  fastify.decorate(
    "authenticateOptional",
    async function (request: FastifyRequest, _reply: FastifyReply) {
      try {
        await request.jwtVerify();
      } catch {
        // Optional auth — do nothing if token is missing or invalid
      }
      // DEP-11: keep what the nulling below hides, so the access log can tell
      // a non-company viewer from an anonymous one
      request.accessViewer = request.user
        ? classifyViewer(request.user, env.COMPANY_EMAIL_DOMAINS)
        : ANONYMOUS_VIEWER;
      // Non-company and desktop tokens are treated as anonymous (request.user unset)
      if (
        request.user &&
        (!isCompanyPayload(request.user) || isDesktopPayload(request.user))
      ) {
        (request as { user: UserPayload | null }).user = null;
      }
      // DEP-8: a disabled user is fully anonymous, in the access log too
      if (request.user && (await isUserDisabled((request.user as UserPayload).id))) {
        (request as { user: UserPayload | null }).user = null;
        request.accessViewer = ANONYMOUS_VIEWER;
      }
      // An ended session is no session: anonymous, like no token at all
      if (
        request.user &&
        (await isWebSessionRevoked((request.user as UserPayload).id, tokenIat(request.user)))
      ) {
        (request as { user: UserPayload | null }).user = null;
        request.accessViewer = ANONYMOUS_VIEWER;
      }
      // Still on the one-time invite password: no access as a member yet
      if (request.user && (await mustChangePassword((request.user as UserPayload).id))) {
        (request as { user: UserPayload | null }).user = null;
        request.accessViewer = ANONYMOUS_VIEWER;
      }
    }
  );

  fastify.decorate(
    "requireAdmin",
    async function (request: FastifyRequest, reply: FastifyReply) {
      try {
        await request.jwtVerify();
        if (isDesktopPayload(request.user)) throw new Error("desktop token");
      } catch (err) {
        return reply.status(401).send({
          success: false,
          data: null,
          error: "Unauthorized: Invalid or expired token",
        });
      }
      const user = request.user as UserPayload;
      if (!isCompanyPayload(user)) {
        return sendCompanyAccountRequired(reply);
      }
      if (await isUserDisabled(user.id)) {
        return sendAccountDisabled(reply);
      }
      if (await isWebSessionRevoked(user.id, tokenIat(user))) {
        return sendSessionRevoked(reply);
      }
      if (await mustChangePassword(user.id)) {
        return sendPasswordChangeRequired(reply);
      }
      if (user.role !== "ADMIN") {
        return reply.status(403).send({
          success: false,
          data: null,
          error: "Forbidden: Admin access required",
        });
      }
    }
  );

  // Desktop bearer routes (contract §2.3): expired → TOKEN_EXPIRED; web
  // tokens, garbage, revoked families and non-company emails → TOKEN_REVOKED;
  // a disabled user → 403 ACCOUNT_DISABLED (DEP-8)
  fastify.decorate(
    "authenticateDesktop",
    async function (request: FastifyRequest, reply: FastifyReply) {
      const token = bearerToken(request);
      if (!token) return sendDesktopUnauthorized(reply, "TOKEN_REVOKED");

      let claims: DesktopTokenClaims;
      try {
        claims = fastify.jwt.desktop.verify<DesktopTokenClaims>(token);
      } catch (err) {
        const expired = (err as { code?: unknown }).code === "FAST_JWT_EXPIRED";
        return sendDesktopUnauthorized(reply, expired ? "TOKEN_EXPIRED" : "TOKEN_REVOKED");
      }

      if (
        claims.typ !== "desktop" ||
        typeof claims.id !== "string" ||
        typeof claims.fam !== "string" ||
        !isCompanyEmail(claims.email, env.COMPANY_EMAIL_DOMAINS)
      ) {
        return sendDesktopUnauthorized(reply, "TOKEN_REVOKED");
      }

      // Before the family check: disabling revokes the family too, and the
      // client must learn why
      if (await isUserDisabled(claims.id)) return sendAccountDisabled(reply);

      // Live family only: any revoked row kills it, and so does having no
      // unexpired row at all (user deleted, family unknown or expired)
      const rows = await prisma.desktopRefreshToken.findMany({
        where: { familyId: claims.fam },
        select: { revokedAt: true, expiresAt: true },
      });
      const now = Date.now();
      if (
        rows.some((r) => r.revokedAt !== null) ||
        !rows.some((r) => r.expiresAt.getTime() > now)
      ) {
        // A dead family may be another process's disable that this cache
        // has not seen yet: ask the database before answering
        if (await isUserDisabledUncached(claims.id)) return sendAccountDisabled(reply);
        return sendDesktopUnauthorized(reply, "TOKEN_REVOKED");
      }

      // No `name` claim on desktop tokens
      (request as { user: unknown }).user = claims;
    }
  );
}

export default fp(authPlugin, {
  name: "auth",
});

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (
      request: FastifyRequest,
      reply: FastifyReply
    ) => Promise<void>;
    authenticateOptional: (
      request: FastifyRequest,
      reply: FastifyReply
    ) => Promise<void>;
    requireAdmin: (
      request: FastifyRequest,
      reply: FastifyReply
    ) => Promise<void>;
    authenticateDesktop: (
      request: FastifyRequest,
      reply: FastifyReply
    ) => Promise<void>;
  }
}

declare module "fastify" {
  interface FastifyRequest {
    // Set by authenticateOptional only (DEP-11 access log)
    accessViewer?: ClassifiedViewer;
  }
}

declare module "@fastify/jwt" {
  interface JWT {
    desktop: JWT;
  }
}
