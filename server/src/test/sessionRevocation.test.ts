// Step 4 security: a password change or "sign out of other devices" ends
// every other web session at once (not after the 7-day token expiry)
import {
  buildApp,
  stubPrisma,
  stubActivityLog,
  signToken,
  bearer,
  sameWorkspaceUsers,
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import authRoutes from "../modules/auth/auth.routes.js";
import workspaceRoutes from "../modules/workspaces/workspaces.routes.js";
import adminRoutes from "../modules/admin/admin.routes.js";
import { prisma } from "../lib/prisma.js";
import { isTokenRevoked, resetUserStatusCache } from "../lib/accountStatus.js";
import { withoutDisabledViewer } from "../plugins/websocket.js";
import type { UserPayload } from "../types/index.js";

async function probeRoutes(fastify: FastifyInstance) {
  fastify.get("/probe/web", { preHandler: [fastify.authenticate] }, async () => ({ ok: true }));
  fastify.get("/probe/admin", { preHandler: [fastify.requireAdmin] }, async () => ({ ok: true }));
  fastify.get("/probe/optional", { preHandler: [fastify.authenticateOptional] }, async (request) => ({
    user: (request.user as UserPayload | null)?.id ?? null,
  }));
}

const app = await buildApp(authRoutes, probeRoutes);
after(() => app.close());

const USER = "member-1";
let revokedAt: Date | null = null;

beforeEach(() => {
  revokedAt = null;
  resetUserStatusCache();
  stubActivityLog();
  stubPrisma("user", {
    findUnique: async () => ({ disabledAt: null, sessionsRevokedAt: revokedAt }),
    findMany: sameWorkspaceUsers(),
    update: async ({ data }: { data: { sessionsRevokedAt?: Date } }) => {
      if (data.sessionsRevokedAt) revokedAt = data.sessionsRevokedAt;
      return {};
    },
  });
  stubPrisma("desktopRefreshToken", { findMany: async () => [] });
  stubPrisma("desktopOpenCode", { updateMany: async () => ({ count: 0 }) });
  // Interactive transactions run on the same stubbed client
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
});

const token = () => signToken(app, { id: USER, role: "ADMIN" });
const get = (url: string, t?: string) =>
  app.inject({ method: "GET", url, headers: t ? bearer(t) : {} });

test("isTokenRevoked: older than the revocation second only", () => {
  assert.equal(isTokenRevoked(1000, null), false);
  assert.equal(isTokenRevoked(999, 1_000_000), true);
  assert.equal(isTokenRevoked(1000, 1_000_000), false, "same second stays valid");
  assert.equal(isTokenRevoked(1001, 1_000_000), false);
  assert.equal(isTokenRevoked(undefined, 1_000_000), true);
  assert.equal(isTokenRevoked("1000", 1_000_000), true);
});

test("a token from before the revocation: 401 SESSION_REVOKED, anonymous on optional", async () => {
  const old = token();
  revokedAt = new Date((Math.floor(Date.now() / 1000) + 5) * 1000);
  for (const url of ["/probe/web", "/probe/admin"]) {
    const res = await get(url, old);
    assert.equal(res.statusCode, 401, url);
    assert.equal(res.json().code, "SESSION_REVOKED", url);
  }
  const optional = await get("/probe/optional", old);
  assert.equal(optional.statusCode, 200);
  assert.equal(optional.json().user, null);
});

test("a token from after the revocation works", async () => {
  revokedAt = new Date((Math.floor(Date.now() / 1000) - 5) * 1000);
  assert.equal((await get("/probe/web", token())).statusCode, 200);
  assert.equal((await get("/probe/optional", token())).json().user, USER);
});

test("sign out of other devices: old tokens die at once, the new one works", async () => {
  const other = token();
  assert.equal((await get("/probe/web", other)).statusCode, 200);

  // Tokens carry whole seconds: make sure "other" is from an earlier second
  await new Promise((r) => setTimeout(r, 1100));
  const mine = token();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/sign-out-other-devices",
    headers: bearer(mine),
  });
  assert.equal(res.statusCode, 200);
  const fresh = res.json().data.token as string;
  assert.ok(revokedAt instanceof Date);

  // No 60 s cache wait in this process
  assert.equal((await get("/probe/web", other)).statusCode, 401);
  assert.equal((await get("/probe/web", fresh)).statusCode, 200);
});

test("sign out of other devices needs a session", async () => {
  const res = await app.inject({ method: "POST", url: "/api/auth/sign-out-other-devices" });
  assert.equal(res.statusCode, 401);
});

test("sockets: a revoked token counts as no token", async () => {
  const viewer = { id: USER, email: "m@example.com", name: "M", role: "MEMBER", workspaceId: "ws-1", iat: 1 } as UserPayload;
  const notDisabled = async () => false;
  assert.equal(await withoutDisabledViewer(viewer, notDisabled, async () => true), null);
  assert.deepEqual(await withoutDisabledViewer(viewer, notDisabled, async () => false), viewer);
});

// ─── Role changes ───────────────────────────────────────────────────────────


const wsApp = await buildApp(workspaceRoutes);
after(() => wsApp.close());

function useMember(member: { id: string; role: string; workspaceId: string } | null) {
  const writes: Array<Record<string, unknown>> = [];
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.role ? member : { disabledAt: null, sessionsRevokedAt: null },
    findMany: sameWorkspaceUsers(),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      writes.push(data);
      return { id: member?.id, name: "M", role: data.role ?? member?.role };
    },
  });
  return writes;
}

const changeRole = (memberId: string, role: unknown) =>
  wsApp.inject({
    method: "PUT",
    url: `/api/workspaces/members/${memberId}/role`,
    headers: bearer(wsApp.jwt.sign({ id: "admin-1", email: "a@example.com", name: "A", role: "ADMIN", workspaceId: "ws-1" })),
    payload: { role },
  });

test("role change: the member's sessions end so the new role applies now", async () => {
  const writes = useMember({ id: "m1", role: "ADMIN", workspaceId: "ws-1" });
  const res = await changeRole("m1", "MEMBER");
  assert.equal(res.statusCode, 200);
  assert.ok(writes.some((w) => w.role === "MEMBER"));
  assert.ok(writes.some((w) => w.sessionsRevokedAt instanceof Date));
});

test("role change: the same role ends nothing", async () => {
  const writes = useMember({ id: "m1", role: "MEMBER", workspaceId: "ws-1" });
  assert.equal((await changeRole("m1", "MEMBER")).statusCode, 200);
  assert.ok(!writes.some((w) => "sessionsRevokedAt" in w));
});

test("role change: another workspace's user or an unknown id → 404, nothing written", async () => {
  for (const member of [{ id: "x1", role: "MEMBER", workspaceId: "ws-2" }, null]) {
    const writes = useMember(member);
    const res = await changeRole("x1", "ADMIN");
    assert.equal(res.statusCode, 404);
    assert.equal(writes.length, 0);
  }
});

test("role change: a bad or missing role → 400", async () => {
  useMember({ id: "m1", role: "MEMBER", workspaceId: "ws-1" });
  assert.equal((await changeRole("m1", "OWNER")).statusCode, 400);
  assert.equal((await changeRole("m1", undefined)).statusCode, 400);
});

// The admin panel's role change follows the same rule as the workspace one

const adminApp = await buildApp(adminRoutes);
after(() => adminApp.close());

function useAdminTarget(role: string) {
  const writes: Array<Record<string, unknown>> = [];
  const target = {
    id: "m1",
    email: "m1@example.com",
    name: "M",
    avatar: null,
    role,
    workspaceId: "ws-1",
    createdAt: new Date("2026-10-01T00:00:00Z"),
    _count: { videos: 0 },
  };
  stubPrisma("user", {
    // The status check selects two fields; the handler wants the whole row
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select ? { disabledAt: null, sessionsRevokedAt: null } : target,
    findMany: sameWorkspaceUsers(),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      writes.push(data);
      return { ...target, ...data };
    },
  });
  return writes;
}

const adminChangeRole = (role: string) =>
  adminApp.inject({
    method: "PUT",
    url: "/api/admin/users/m1",
    headers: bearer(signToken(adminApp, { id: "admin-1", role: "ADMIN" })),
    payload: { role },
  });

test("admin role change: a demoted admin's sessions end at once", async () => {
  const writes = useAdminTarget("ADMIN");
  const res = await adminChangeRole("MEMBER");
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(writes.some((w) => w.role === "MEMBER"));
  assert.ok(writes.some((w) => w.sessionsRevokedAt instanceof Date));
});

test("admin role change: the same role ends nothing", async () => {
  const writes = useAdminTarget("MEMBER");
  assert.equal((await adminChangeRole("MEMBER")).statusCode, 200);
  assert.ok(!writes.some((w) => "sessionsRevokedAt" in w));
});
