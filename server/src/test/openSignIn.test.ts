// COMPANY_EMAIL_DOMAINS left empty: sign-in is open, so a person without a
// company (a personal Google account, any email) can use their own server
import "./setupEnvOpenSignIn.js";
import { bearer, signToken, stubActivityLog, stubPrisma, sameWorkspaceUsers } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import Fastify from "fastify";
import authPlugin from "../plugins/auth.js";
import authRoutes from "../modules/auth/auth.routes.js";
import workspaceRoutes from "../modules/workspaces/workspaces.routes.js";
import {
  assertCompanyGoogleProfile,
  buildLoginAuthUrl,
  upsertGoogleUser,
} from "../modules/google-auth/googleAuth.service.js";
import { buildCompanyDomainPermissions } from "../services/driveService.js";
import { resetUserStatusCache } from "../lib/accountStatus.js";
import { env } from "../config/env.js";

const app = Fastify({ logger: false });
await app.register(authPlugin);
await app.register(authRoutes);
await app.register(workspaceRoutes);
await app.ready();
after(() => app.close());

beforeEach(() => {
  stubActivityLog();
  resetUserStatusCache();
});

const GMAIL = "someone@gmail.com";

test("open sign-in: the setting is empty", () => {
  assert.deepEqual(env.COMPANY_EMAIL_DOMAINS, []);
});

test("open sign-in: a personal Google account signs in and gets an account", async () => {
  const created: Array<Record<string, unknown>> = [];
  stubPrisma("workspace", { findFirst: async () => ({ id: "ws-1" }) });
  stubPrisma("user", {
    findUnique: async () => null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data);
      return { id: "u1", ...data };
    },
  });
  const user = await upsertGoogleUser({
    email: GMAIL,
    name: "Someone",
    avatar: null,
    verifiedEmail: true,
    hd: null,
  });
  assert.equal(user.email, GMAIL);
  assert.equal(created.length, 1);
  assert.equal(created[0]!.workspaceId, "ws-1");
});

test("open sign-in: an unverified Google email is still refused", () => {
  assert.throws(() =>
    assertCompanyGoogleProfile({
      email: GMAIL,
      name: "Someone",
      avatar: null,
      verifiedEmail: false,
      hd: null,
    })
  );
});

test("open sign-in: Google is not told to show one domain only", () => {
  const url = new URL(
    buildLoginAuthUrl("http://api.test/api/auth/google/callback", null, "c".repeat(43))
  );
  assert.equal(url.searchParams.get("hd"), null);
});

test("open sign-in: a session for any email is accepted by the API", async () => {
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.disabledAt
        ? { disabledAt: null, sessionsRevokedAt: null, mustChangePassword: false }
        : {
            id: "u1",
            email: GMAIL,
            name: "Someone",
            avatar: null,
            role: "MEMBER",
            workspaceId: "ws-1",
            workspace: null,
            mustChangePassword: false,
            createdAt: new Date(),
          },
    findMany: sameWorkspaceUsers(),
  });
  const res = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: bearer(signToken(app, { id: "u1", email: GMAIL })),
  });
  assert.equal(res.statusCode, 200, res.body);
});

test("open sign-in: email and password works for any email", async () => {
  const hash = await bcrypt.hash("a long enough password", 4);
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
      where.email === GMAIL || where.id === "u1"
        ? {
            id: "u1",
            email: GMAIL,
            name: "Someone",
            avatar: null,
            role: "ADMIN",
            workspaceId: "ws-1",
            password: hash,
            disabledAt: null,
            mustChangePassword: false,
          }
        : null,
    findMany: sameWorkspaceUsers(),
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: GMAIL, password: "a long enough password" },
  });
  assert.equal(res.statusCode, 200, res.body);
});

test("open sign-in: an admin can invite any email", async () => {
  const created: Array<Record<string, unknown>> = [];
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
      where.email ? null : { disabledAt: null },
    findMany: sameWorkspaceUsers(),
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data);
      return { id: "u2", email: data.email, name: data.name, role: data.role, createdAt: new Date() };
    },
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/workspaces/invite",
    headers: bearer(signToken(app, { id: "admin-1", email: "me@outlook.com", role: "ADMIN" })),
    payload: { email: "friend@yahoo.com", name: "Friend" },
  });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(created[0]!.email, "friend@yahoo.com");
});

test("open sign-in: Drive files are shared with no domain (the owner's file stays private)", () => {
  assert.deepEqual(buildCompanyDomainPermissions(env.COMPANY_EMAIL_DOMAINS), []);
});
