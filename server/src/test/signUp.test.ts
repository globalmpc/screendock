// The sign-up page: on a server with open sign-in (no company email domain)
// a person can create their own account
import "./setupEnvOpenSignIn.js";
import { buildApp, stubActivityLog, stubPrisma } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import authRoutes from "../modules/auth/auth.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import { upsertGoogleUser } from "../modules/google-auth/googleAuth.service.js";
import { signUpByIp } from "../lib/attemptLimiter.js";
import { resetUserStatusCache } from "../lib/accountStatus.js";
import { prisma } from "../lib/prisma.js";

const app = await buildApp(authRoutes, googleAuthRoutes);
after(() => app.close());

const PASSWORD = "a long enough passphrase";
type Row = Record<string, unknown>;

let created: Row[];
let existing: Row | null;

beforeEach(() => {
  stubActivityLog();
  resetUserStatusCache();
  signUpByIp.reset("127.0.0.1");
  created = [];
  existing = null;
  stubPrisma("workspace", { findFirst: async () => ({ id: "ws-1" }) });
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { email?: string } }) =>
      existing && where.email === existing.email ? existing : null,
    create: async ({ data }: { data: Row }) => {
      created.push(data);
      return { id: "u-new", avatar: null, ...data };
    },
  });
});

function signUp(body: Row) {
  return app.inject({ method: "POST", url: "/api/auth/register", payload: body });
}

test("sign-up: the web app is told sign-up is available", async () => {
  const res = await app.inject({ method: "GET", url: "/api/auth/providers" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().data.signUp, true);
});

test("sign-up: creates a member in the workspace and signs them in", async () => {
  const res = await signUp({ name: "  Sam Lee ", email: "Sam@Gmail.com", password: PASSWORD });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(created.length, 1);
  const row = created[0]!;
  // Stored in lower case, like every other account
  assert.equal(row.email, "sam@gmail.com");
  assert.equal(row.name, "Sam Lee");
  assert.equal(row.role, "MEMBER");
  assert.equal(row.workspaceId, "ws-1");
  assert.equal(row.selfRegistered, true);
  // Only a hash is stored
  assert.notEqual(row.password, PASSWORD);
  assert.equal(await bcrypt.compare(PASSWORD, row.password as string), true);

  const data = res.json().data;
  const payload = app.jwt.verify<{ id: string; role: string }>(data.token);
  assert.equal(payload.id, "u-new");
  assert.equal(payload.role, "MEMBER");
  assert.equal(data.user.email, "sam@gmail.com");
  assert.equal("password" in data.user, false);
});

test("sign-up: a role or workspace sent by the browser is ignored", async () => {
  const res = await signUp({
    name: "Sam",
    email: "sam@gmail.com",
    password: PASSWORD,
    role: "ADMIN",
    workspaceId: "ws-other",
    workspaceName: "Mine",
    selfRegistered: false,
  });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(created[0]!.role, "MEMBER");
  assert.equal(created[0]!.workspaceId, "ws-1");
  assert.equal(created[0]!.selfRegistered, true);
});

test("sign-up: a short password, or one with the email in it, is refused", async () => {
  const short = await signUp({ name: "Sam", email: "sam@gmail.com", password: "short" });
  assert.equal(short.statusCode, 400);
  assert.equal(short.json().code, "WEAK_PASSWORD");

  const withEmail = await signUp({
    name: "Sam",
    email: "samuel@gmail.com",
    password: "samuel-is-my-password",
  });
  assert.equal(withEmail.statusCode, 400);
  assert.equal(withEmail.json().code, "WEAK_PASSWORD");
  assert.equal(created.length, 0);
});

test("sign-up: a missing name or a bad email is refused", async () => {
  for (const body of [
    { email: "sam@gmail.com", password: PASSWORD },
    { name: "   ", email: "sam@gmail.com", password: PASSWORD },
    { name: "Sam", email: "not-an-email", password: PASSWORD },
    { name: "Sam", email: "sam@gmail.com" },
  ]) {
    const res = await signUp(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(created.length, 0);
});

test("sign-up: an email that already has an account is refused, whatever its capitals", async () => {
  existing = { id: "u-1", email: "sam@gmail.com" };
  const res = await signUp({ name: "Sam", email: "SAM@gmail.com", password: PASSWORD });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "EMAIL_TAKEN");
  assert.equal(res.json().data, null);
  assert.equal(created.length, 0);
});

test("sign-up: two sign-ups for one email at the same moment: the second is refused", async () => {
  stubPrisma("user", {
    findUnique: async () => null,
    create: async () => {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    },
  });
  const res = await signUp({ name: "Sam", email: "sam@gmail.com", password: PASSWORD });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().code, "EMAIL_TAKEN");
});

test("sign-up: one address is stopped after 10 tries in an hour", async () => {
  for (let i = 0; i < 10; i++) {
    const res = await signUp({ name: "Sam", email: `sam${i}@gmail.com`, password: PASSWORD });
    assert.equal(res.statusCode, 201, res.body);
  }
  const blocked = await signUp({ name: "Sam", email: "sam10@gmail.com", password: PASSWORD });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.json().code, "TOO_MANY_ATTEMPTS");
  assert.ok(Number(blocked.headers["retry-after"]) > 0);
  assert.equal(created.length, 10);
});

test("sign-up: a form with mistakes does not use up the tries", async () => {
  for (let i = 0; i < 15; i++) {
    const res = await signUp({ name: "Sam", email: "sam@gmail.com", password: "short" });
    assert.equal(res.statusCode, 400);
  }
  const res = await signUp({ name: "Sam", email: "sam@gmail.com", password: PASSWORD });
  assert.equal(res.statusCode, 201, res.body);
});

// ─── The email on a signed-up account was typed, never proven ──────────────

function stubSessionEnding() {
  stubPrisma("desktopRefreshToken", { findMany: async () => [] });
  stubPrisma("desktopOpenCode", { updateMany: async () => ({ count: 0 }) });
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
}

test("google sign-in takes a signed-up account over: the password and old sessions stop working", async () => {
  stubSessionEnding();
  const updates: Row[] = [];
  const account = {
    id: "u-1",
    email: "sam@gmail.com",
    avatar: null,
    disabledAt: null,
    mustChangePassword: false,
    selfRegistered: true,
    password: "hash-set-by-whoever-signed-up",
  };
  stubPrisma("user", {
    findUnique: async () => account,
    update: async ({ data }: { data: Row }) => {
      updates.push(data);
      return { ...account, ...data };
    },
  });

  const user = await upsertGoogleUser({
    email: "sam@gmail.com",
    name: "Sam",
    avatar: null,
    verifiedEmail: true,
    hd: null,
  });

  assert.equal(updates[0]!.password, null);
  assert.equal(updates[0]!.selfRegistered, false);
  assert.equal(user.password, null);
  // Every session from before the take-over is ended
  const revoke = updates.find((u) => "sessionsRevokedAt" in u);
  assert.ok(revoke?.sessionsRevokedAt instanceof Date);
});

test("google sign-in leaves the password of an invited or older account alone", async () => {
  const updates: Row[] = [];
  const account = {
    id: "u-2",
    email: "sam@gmail.com",
    avatar: null,
    disabledAt: null,
    mustChangePassword: false,
    selfRegistered: false,
    password: "hash",
  };
  stubPrisma("user", {
    findUnique: async () => account,
    update: async ({ data }: { data: Row }) => {
      updates.push(data);
      return { ...account, ...data };
    },
  });
  await upsertGoogleUser({
    email: "sam@gmail.com",
    name: "Sam",
    avatar: null,
    verifiedEmail: true,
    hd: null,
  });
  assert.equal(updates.length, 1);
  assert.equal("password" in updates[0]!, false);
  assert.equal("selfRegistered" in updates[0]!, false);
});
