// Step 4 security: no shared invite password, and members can change theirs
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
import bcrypt from "bcryptjs";
import authRoutes from "../modules/auth/auth.routes.js";
import workspaceRoutes from "../modules/workspaces/workspaces.routes.js";
import { upsertGoogleUser } from "../modules/google-auth/googleAuth.service.js";
import {
  generateTempPassword,
  newPasswordProblem,
  MIN_PASSWORD_LENGTH,
} from "../lib/password.js";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { resetUserStatusCache } from "../lib/accountStatus.js";

const app = await buildApp(authRoutes, workspaceRoutes);
after(() => app.close());

const DOMAIN = env.COMPANY_EMAIL_DOMAINS[0]!;
const EMAIL = `member@${DOMAIN}`;
const OLD = "one-time-Password-42";
const NEW = "a brand new long passphrase";

beforeEach(() => stubActivityLog());

// ─── Helpers ────────────────────────────────────────────────────────────────

test("temp passwords: 16 characters, random, no look-alikes", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const p = generateTempPassword();
    assert.equal(p.length, 16);
    assert.doesNotMatch(p, /[0O1lI]/);
    seen.add(p);
  }
  assert.equal(seen.size, 200);
});

test("new password rules", () => {
  const ctx = { email: "jane.doe@example.com", current: OLD };
  assert.match(newPasswordProblem("short", ctx)!, /at least 12/);
  assert.match(newPasswordProblem("x".repeat(129), ctx)!, /at most 128/);
  assert.match(newPasswordProblem(OLD, ctx)!, /different/);
  assert.match(newPasswordProblem("my-jane.doe-password", ctx)!, /email/);
  assert.equal(newPasswordProblem(NEW, ctx), null);
  assert.equal(MIN_PASSWORD_LENGTH, 12);
});

// ─── Invite ─────────────────────────────────────────────────────────────────

test("invite: a fresh random one-time password, flagged for change", async () => {
  const created: Array<Record<string, unknown>> = [];
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
      where.email ? null : { disabledAt: null },
    findMany: sameWorkspaceUsers(),
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data);
      return { id: `u${created.length}`, email: data.email, name: data.name, role: data.role, createdAt: new Date() };
    },
  });
  const headers = bearer(signToken(app, { id: "admin-1", role: "ADMIN" }));
  const passwords: string[] = [];
  for (const name of ["A", "B"]) {
    const res = await app.inject({
      method: "POST",
      url: "/api/workspaces/invite",
      headers,
      payload: { name, email: `${name.toLowerCase()}@${DOMAIN}` },
    });
    assert.equal(res.statusCode, 201);
    const data = res.json().data;
    assert.equal(typeof data.tempPassword, "string");
    assert.doesNotMatch(data.message, new RegExp(data.tempPassword));
    passwords.push(data.tempPassword);
  }
  assert.notEqual(passwords[0], passwords[1]);
  assert.ok(!passwords.includes("Welcome123!"));
  for (const [i, data] of created.entries()) {
    assert.equal(data.mustChangePassword, true);
    assert.ok(await bcrypt.compare(passwords[i]!, data.password as string));
  }
});

// ─── Change password ────────────────────────────────────────────────────────

function useAccount(password: string | null) {
  const updates: Array<Record<string, unknown>> = [];
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.password
        ? { email: EMAIL, password }
        : { disabledAt: null },
    findMany: sameWorkspaceUsers(),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      updates.push(data);
      return {};
    },
  });
  // Ending the other sessions (password change): no desktop sign-ins here
  stubPrisma("desktopRefreshToken", { findMany: async () => [] });
  stubPrisma("desktopOpenCode", { updateMany: async () => ({ count: 0 }) });
  // Interactive transactions run on the same stubbed client
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
  return updates;
}

async function change(body: Record<string, unknown>) {
  return app.inject({
    method: "PUT",
    url: "/api/auth/password",
    headers: bearer(signToken(app, { email: EMAIL })),
    payload: body,
  });
}

test("change password: the right current password sets the new one and clears the flag", async () => {
  const updates = useAccount(await bcrypt.hash(OLD, 4));
  const res = await change({ currentPassword: OLD, newPassword: NEW });
  assert.equal(res.statusCode, 200);
  assert.equal(updates[0]!.mustChangePassword, false);
  assert.ok(await bcrypt.compare(NEW, updates[0]!.password as string));
  // Every other session ends; this browser gets a fresh token
  assert.ok(updates[1]!.sessionsRevokedAt instanceof Date);
  assert.equal(typeof res.json().data.token, "string");
});

test("change password: a wrong current password is a 400 (session kept), nothing written", async () => {
  const updates = useAccount(await bcrypt.hash(OLD, 4));
  const res = await change({ currentPassword: "not-it", newPassword: NEW });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, "INVALID_CURRENT_PASSWORD");
  assert.equal(updates.length, 0);
});

test("change password: weak or same password refused", async () => {
  const updates = useAccount(await bcrypt.hash(OLD, 4));
  for (const newPassword of ["short", OLD, "member-password-123"]) {
    const res = await change({ currentPassword: OLD, newPassword });
    assert.equal(res.statusCode, 400, newPassword);
    assert.equal(res.json().code, "WEAK_PASSWORD", newPassword);
  }
  assert.equal(updates.length, 0);
});

test("change password: a Google-only account cannot add a password", async () => {
  const updates = useAccount(null);
  const res = await change({ currentPassword: "anything", newPassword: NEW });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, "PASSWORD_NOT_SET");
  assert.equal(updates.length, 0);
});

test("change password: needs a session and both fields", async () => {
  useAccount(await bcrypt.hash(OLD, 4));
  const anon = await app.inject({ method: "PUT", url: "/api/auth/password", payload: { currentPassword: OLD, newPassword: NEW } });
  assert.equal(anon.statusCode, 401);
  const missing = await change({ newPassword: NEW });
  assert.equal(missing.statusCode, 400);
});

// ─── Google sign-in drops the one-time password ─────────────────────────────

test("google sign-in: an invited member's one-time password is dropped", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const invited = { id: "u1", email: EMAIL, avatar: null, disabledAt: null, mustChangePassword: true, password: "hash" };
  stubPrisma("user", {
    findUnique: async () => invited,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      updates.push(data);
      return { ...invited, ...data };
    },
  });
  const user = await upsertGoogleUser({ email: EMAIL, name: "M", avatar: null, verifiedEmail: true, hd: DOMAIN });
  assert.equal(updates[0]!.password, null);
  assert.equal(updates[0]!.mustChangePassword, false);
  assert.equal(user.mustChangePassword, false);
});

test("google sign-in: a member who chose a password keeps it", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const member = { id: "u2", email: EMAIL, avatar: null, disabledAt: null, mustChangePassword: false, password: "hash" };
  stubPrisma("user", {
    findUnique: async () => member,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      updates.push(data);
      return { ...member, ...data };
    },
  });
  await upsertGoogleUser({ email: EMAIL, name: "M", avatar: null, verifiedEmail: true, hd: DOMAIN });
  assert.equal("password" in updates[0]!, false);
});

// ─── One-time password must be changed before anything else works ──────────

function useInvitedMember(state: { mustChangePassword: boolean }) {
  resetUserStatusCache();
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.disabledAt
        ? { disabledAt: null, sessionsRevokedAt: null, mustChangePassword: state.mustChangePassword }
        : {
            id: "viewer-1",
            email: EMAIL,
            name: "Member",
            avatar: null,
            role: "MEMBER",
            workspaceId: "ws-1",
            workspace: null,
            mustChangePassword: state.mustChangePassword,
            createdAt: new Date(),
          },
    findMany: sameWorkspaceUsers(),
  });
}

test("one-time password: only 'who am I' and 'change password' work until it is changed", async () => {
  const state = { mustChangePassword: true };
  useInvitedMember(state);
  const headers = bearer(signToken(app, { email: EMAIL }));

  const me = await app.inject({ method: "GET", url: "/api/auth/me", headers });
  assert.equal(me.statusCode, 200, me.body);

  for (const [method, url] of [
    ["GET", "/api/workspaces/members"],
    ["POST", "/api/auth/sign-out-other-devices"],
    ["PUT", "/api/auth/profile"],
  ] as const) {
    const res = await app.inject({ method, url, headers, payload: {} });
    assert.equal(res.statusCode, 403, `${method} ${url}`);
    assert.equal(res.json().code, "PASSWORD_CHANGE_REQUIRED", `${method} ${url}`);
  }
  // The change-password route itself is reachable (it then checks the body)
  const change = await app.inject({ method: "PUT", url: "/api/auth/password", headers, payload: {} });
  assert.notEqual(change.json().code, "PASSWORD_CHANGE_REQUIRED");

  // Changed: the block lifts at once, without waiting for the cache
  state.mustChangePassword = false;
  const after = await app.inject({ method: "GET", url: "/api/workspaces/members", headers });
  assert.notEqual(after.statusCode, 403, after.body);
});

test("one-time password: an invited admin gets no admin access before changing it", async () => {
  useInvitedMember({ mustChangePassword: true });
  const res = await app.inject({
    method: "POST",
    url: "/api/workspaces/invite",
    headers: bearer(signToken(app, { email: EMAIL, role: "ADMIN" })),
    payload: { email: `new@${DOMAIN}`, name: "New" },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "PASSWORD_CHANGE_REQUIRED");
});

// ─── Sign-in email ──────────────────────────────────────────────────────────

test("login: capitals or spaces in the typed email still find the account", async () => {
  resetUserStatusCache();
  const hash = await bcrypt.hash(NEW, 4);
  const asked: string[] = [];
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) => {
      if (where.email === undefined) return { disabledAt: null };
      asked.push(where.email);
      return where.email === EMAIL
        ? { id: "viewer-1", email: EMAIL, name: "Member", avatar: null, role: "MEMBER", workspaceId: "ws-1", password: hash, disabledAt: null, mustChangePassword: false }
        : null;
    },
    findMany: sameWorkspaceUsers(),
  });
  const typed = EMAIL.toUpperCase();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: typed, password: NEW },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(asked, [typed, EMAIL]);
});
