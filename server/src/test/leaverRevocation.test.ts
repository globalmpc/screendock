// DEP-8 leaver revocation: one disable ends every web, desktop and Open Code
// credential; desktop refresh also asks Google whether the grant still lives.
// Prisma delegates are in-memory; Google is mocked.
import {
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
  videoRow,
  LOGIN_CHALLENGE,
  LOGIN_VERIFIER,
} from "./harness.js";
import { encodeLoginState } from "../lib/returnTo.js";
import { mintLoginCode } from "../lib/loginCode.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import Fastify, { type FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { io as connectClient, type Socket as ClientSocket } from "socket.io-client";
import { google } from "googleapis";
import desktopRoutes from "../modules/desktop/desktop.routes.js";
import authRoutes from "../modules/auth/auth.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import {
  encodeAuthorizeState,
  hashToken,
  successorRefreshToken,
} from "../modules/desktop/desktopAuth.js";
import {
  disableUser,
  issueAuthorizationCode,
} from "../modules/desktop/desktop.service.js";
import {
  ACCOUNT_DISABLED_MESSAGE,
  isUserDisabled,
  resetUserStatusCache,
  userStatusCacheSize,
} from "../lib/accountStatus.js";
import { ANONYMOUS_VIEWER } from "../lib/viewerAccessLog.js";
import { encodeDriveState } from "../lib/driveState.js";
import { refreshTokensOrThrow } from "../services/driveService.js";
import authPlugin from "../plugins/auth.js";
import websocketPlugin, { withoutDisabledViewer } from "../plugins/websocket.js";
import { runUserStatus } from "../scripts/userStatus.js";
import { prisma } from "../lib/prisma.js";
import { googleTokenData, isEncryptedGoogleToken, readGoogleTokens } from "../lib/googleTokens.js";

// Test-only routes, one per decorator
async function probes(fastify: FastifyInstance) {
  fastify.get("/test/web", { preHandler: [fastify.authenticate] }, async (request) => ({
    success: true,
    data: request.user,
  }));
  fastify.get("/test/admin", { preHandler: [fastify.requireAdmin] }, async () => ({
    success: true,
    data: "admin",
  }));
  fastify.get(
    "/test/optional",
    { preHandler: [fastify.authenticateOptional] },
    async (request) => ({
      success: true,
      data: { user: request.user ?? null, viewer: request.accessViewer ?? null },
    })
  );
  fastify.get(
    "/test/desktop",
    { preHandler: [fastify.authenticateDesktop] },
    async (request) => ({ success: true, data: request.user, error: null, code: null })
  );
}

process.env.GOOGLE_CLIENT_ID = "test-client-id";

const app = await buildApp(desktopRoutes, authRoutes, googleAuthRoutes, videoRoutes, probes);
after(() => app.close());

const PASSWORD = "correct horse battery staple";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const REDIRECT = "screendock://record-auth";
const VERIFIER = "v".repeat(40) + "-._~" + "0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

// ─── In-memory storage ──────────────────────────────────────────────────────

interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: "MEMBER" | "ADMIN";
  workspaceId: string;
  password: string | null;
  googleAccessToken: string | null;
  googleRefreshToken: string | null;
  disabledAt: Date | null;
}

type Row = Record<string, unknown>;

// Equality, `{ not }`, `{ in }` and `{ gt }` on every `where` key, so a
// query that drops a guard is caught
function matches(row: object, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    const value = (row as Row)[k];
    if (v !== null && typeof v === "object" && !(v instanceof Date)) {
      if ("not" in v) return value !== (v as { not: unknown }).not;
      if ("in" in v) return (v as { in: unknown[] }).in.includes(value);
      if ("gt" in v) return (value as Date).getTime() > (v as { gt: Date }).gt.getTime();
    }
    return value === v;
  });
}

let users: UserRow[] = [];
let refreshTokens: Row[] = [];
let openCodes: Row[] = [];
let authCodes: Row[] = [];
let videos: Row[] = [];
let userWrites: Row[] = [];
let statusLookups = 0;
let accessLog: Row[] = [];

const EMPLOYEE_ID = "user-1";
const EMPLOYEE_EMAIL = "employee@example.com";

function employee(): UserRow {
  return users.find((u) => u.id === EMPLOYEE_ID)!;
}

beforeEach(() => {
  resetUserStatusCache();
  users = [
    {
      id: EMPLOYEE_ID,
      email: EMPLOYEE_EMAIL,
      name: "Employee",
      avatar: null,
      role: "ADMIN",
      workspaceId: "ws-1",
      password: PASSWORD_HASH,
      googleAccessToken: "google-access",
      googleRefreshToken: "google-refresh",
      disabledAt: null,
    },
  ];
  refreshTokens = [];
  openCodes = [];
  authCodes = [];
  videos = [];
  userWrites = [];
  statusLookups = 0;

  stubPrisma("user", {
    findUnique: async ({ where, select }: { where: { id?: string; email?: string }; select?: Row }) => {
      // The status lookup (lib/accountStatus.ts)
      if (select && "disabledAt" in select && "sessionsRevokedAt" in select) statusLookups++;
      const u = users.find((x) => (where.id ? x.id === where.id : x.email === where.email));
      return u ? { ...u } : null;
    },
    findMany: async ({ where }: { where: { email: { equals: string; mode: string } } }) =>
      users
        .filter((u) => u.email.toLowerCase() === where.email.equals.toLowerCase())
        .map((u) => ({ ...u })),
    updateMany: async ({ where, data }: { where: Row; data: Partial<UserRow> }) => {
      userWrites.push(data);
      const rows = users.filter((u) => matches(u, where));
      for (const u of rows) Object.assign(u, data);
      return { count: rows.length };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<UserRow> }) => {
      userWrites.push(data);
      const u = users.find((x) => x.id === where.id);
      if (!u) throw new Error("not found");
      Object.assign(u, data);
      return { ...u };
    },
  });
  stubPrisma("desktopRefreshToken", {
    create: async ({ data }: { data: Row }) => {
      const row = { id: `rt-${refreshTokens.length}`, revokedAt: null, rotatedAt: null, ...data };
      refreshTokens.push(row);
      return row;
    },
    createMany: async ({ data }: { data: Row[] }) => {
      for (const d of data) {
        refreshTokens.push({ id: `rt-${refreshTokens.length}`, revokedAt: null, rotatedAt: null, ...d });
      }
      return { count: data.length };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const rows = refreshTokens.filter((r) => matches(r, where));
      for (const r of rows) Object.assign(r, data);
      return { count: rows.length };
    },
    findMany: async ({ where }: { where: Row }) => refreshTokens.filter((r) => matches(r, where)),
    findFirst: async ({ where }: { where: Row }) =>
      refreshTokens.find((r) => matches(r, where)) ?? null,
    findUnique: async ({ where }: { where: { tokenHash: string } }) =>
      refreshTokens.find((r) => r.tokenHash === where.tokenHash) ?? null,
  });
  stubPrisma("desktopOpenCode", {
    create: async ({ data }: { data: Row }) => {
      const row = { id: `oc-${openCodes.length}`, usedAt: null, ...data };
      openCodes.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const rows = openCodes.filter((c) => matches(c, where));
      for (const c of rows) Object.assign(c, data);
      return { count: rows.length };
    },
    findUnique: async ({ where }: { where: { codeHash: string } }) => {
      const row = openCodes.find((c) => c.codeHash === where.codeHash);
      return row ? { ...row, user: { ...users.find((u) => u.id === row.userId)! } } : null;
    },
  });
  stubPrisma("desktopAuthCode", {
    create: async ({ data }: { data: Row }) => {
      const row = { id: `ac-${authCodes.length}`, familyId: null, usedAt: null, ...data };
      authCodes.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const rows = authCodes.filter((c) => matches(c, where));
      for (const c of rows) Object.assign(c, data);
      return { count: rows.length };
    },
    findUnique: async ({ where }: { where: { codeHash: string } }) =>
      authCodes.find((c) => c.codeHash === where.codeHash) ?? null,
    update: async ({ where, data }: { where: { codeHash: string }; data: Row }) => {
      const row = authCodes.find((c) => c.codeHash === where.codeHash)!;
      Object.assign(row, data);
      return row;
    },
  });
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id: string } }) =>
      videos.find((v) => v.id === where.id) ?? null,
  });
  stubPrisma("workspace", { findFirst: async () => ({ id: "ws-1" }) });
  accessLog = [];
  stubPrisma("viewerAccessLog", {
    findFirst: async () => null,
    create: async ({ data }: { data: Row }) => {
      accessLog.push(data);
      return data;
    },
  });
  stubActivityLog();
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });
  // Google's answer to the refresh check: the grant is alive
  mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "google-access" },
  }));
});

// ─── Helpers ────────────────────────────────────────────────────────────────

// Date only, so inject's own timers keep running
function freezeClock(t: { after: (fn: () => void) => void }, apis: Array<"Date" | "setTimeout"> = ["Date"]) {
  mock.timers.enable({ apis, now: Date.now() });
  t.after(() => {
    mock.timers.reset();
    mock.restoreAll();
  });
}

function webToken() {
  return signToken(app, { id: EMPLOYEE_ID, email: EMPLOYEE_EMAIL, role: "ADMIN" });
}

// A desktop sign-in as the exchange leaves it: one live refresh token
function desktopSignIn(): { familyId: string; refreshToken: string; accessToken: string } {
  const familyId = randomUUID();
  const refreshToken = `r1-${randomUUID()}`;
  refreshTokens.push({
    id: `rt-${refreshTokens.length}`,
    tokenHash: hashToken(refreshToken),
    familyId,
    userId: EMPLOYEE_ID,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
    revokedAt: null,
    rotatedAt: null,
  });
  const accessToken = app.jwt.desktop.sign({
    id: EMPLOYEE_ID,
    email: EMPLOYEE_EMAIL,
    role: "ADMIN",
    workspaceId: "ws-1",
    fam: familyId,
    typ: "desktop",
  } as never);
  return { familyId, refreshToken, accessToken };
}

function get(url: string, token?: string) {
  return app.inject({ method: "GET", url, headers: token ? bearer(token) : {} });
}

function refresh(refreshToken: string) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/token",
    payload: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: "screendock-desktop" },
  });
}

function login() {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: EMPLOYEE_EMAIL, password: PASSWORD },
  });
}

function addDesktopVideo(): string {
  const id = randomUUID();
  videos.push({ id, userId: EMPLOYEE_ID, idempotencyKey: randomUUID() });
  return id;
}

async function mintCode(accessToken: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/desktop/open-codes",
    headers: bearer(accessToken),
    payload: { video_id: addDesktopVideo() },
  });
  assert.equal(res.statusCode, 201, res.body);
  return new URL(JSON.parse(res.body).data.open_url).searchParams.get("code")!;
}

function exchangeCode(code: string) {
  return app.inject({ method: "POST", url: "/api/desktop/open-codes/exchange", payload: { code } });
}

function assertError(res: { statusCode: number; body: string }, status: number, code: string) {
  assert.equal(res.statusCode, status, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, false);
  assert.equal(body.data, null);
  assert.equal(body.code, code);
}

function assertDisabled(res: { statusCode: number; body: string }) {
  assertError(res, 403, "ACCOUNT_DISABLED");
  assert.equal(JSON.parse(res.body).error, "This account has been disabled");
}

function familyRevoked(familyId: string): boolean {
  return refreshTokens.some((r) => r.familyId === familyId && r.revokedAt !== null);
}

function stubGoogleSignIn() {
  mock.method(google.auth.OAuth2.prototype, "getToken", async () => ({
    tokens: {
      access_token: "new-google-access",
      refresh_token: "new-google-refresh",
      scope: `openid ${DRIVE_SCOPE}`,
    },
  }));
  mock.method(google as unknown as Record<"oauth2", () => unknown>, "oauth2", () => ({
    userinfo: {
      get: async () => ({
        data: {
          email: EMPLOYEE_EMAIL,
          name: "Employee",
          picture: null,
          hd: "example.com",
          verified_email: true,
        },
      }),
    },
  }));
}

// ─── Status cache ───────────────────────────────────────────────────────────

test("DEP-8 cache: one lookup per 60 s; a missing user counts as disabled", async (t) => {
  freezeClock(t);
  assert.equal(await isUserDisabled(EMPLOYEE_ID), false);
  employee().disabledAt = new Date();
  // Another process disabled the user: this one learns within the TTL
  mock.timers.tick(59_999);
  assert.equal(await isUserDisabled(EMPLOYEE_ID), false);
  assert.equal(statusLookups, 1);
  mock.timers.tick(1);
  assert.equal(await isUserDisabled(EMPLOYEE_ID), true);
  assert.equal(statusLookups, 2);

  assert.equal(await isUserDisabled("user-gone"), true);
});

test("DEP-8 cache: a DB error propagates (no fail-open), and is not cached", async () => {
  stubPrisma("user", {
    findUnique: async () => {
      throw new Error("db down");
    },
  });
  await assert.rejects(isUserDisabled(EMPLOYEE_ID), /db down/);
  const res = await get("/test/web", webToken());
  assert.equal(res.statusCode, 500);
  stubPrisma("user", { findUnique: async () => ({ disabledAt: null }) });
  assert.equal(await isUserDisabled(EMPLOYEE_ID), false);
});

// ─── Web ────────────────────────────────────────────────────────────────────

test("DEP-8 web: not disabled → unchanged, one cached lookup for many requests", async () => {
  const token = webToken();
  for (let i = 0; i < 3; i++) {
    assert.equal((await get("/test/web", token)).statusCode, 200);
    assert.equal((await get("/test/admin", token)).statusCode, 200);
  }
  const optional = JSON.parse((await get("/test/optional", token)).body).data;
  assert.equal(optional.user.id, EMPLOYEE_ID);
  assert.equal(optional.viewer.kind, "COMPANY");
  assert.equal(statusLookups, 1);
  // Anonymous requests never look anything up
  assert.equal((await get("/test/optional")).statusCode, 200);
  assert.equal(statusLookups, 1);
});

test("DEP-8 web: disabled → 403 on authenticate/requireAdmin, anonymous on optional", async () => {
  const token = webToken();
  assert.equal((await get("/test/web", token)).statusCode, 200);
  await disableUser(EMPLOYEE_ID);

  // In this process the cache entry is dropped at once
  assertDisabled(await get("/test/web", token));
  assertDisabled(await get("/test/admin", token));
  const optional = await get("/test/optional", token);
  assert.equal(optional.statusCode, 200);
  assert.deepEqual(JSON.parse(optional.body).data, { user: null, viewer: ANONYMOUS_VIEWER });
});

test("DEP-8 web AC: disabled elsewhere → refused once the 60 s cache runs out", async (t) => {
  freezeClock(t);
  const token = webToken();
  assert.equal((await get("/test/web", token)).statusCode, 200);
  employee().disabledAt = new Date();
  mock.timers.tick(30_000);
  assert.equal((await get("/test/web", token)).statusCode, 200);
  mock.timers.tick(31_000);
  assertDisabled(await get("/test/web", token));
});

test("DEP-8 socket handshake: a disabled user is anonymous", async () => {
  const viewer = { id: EMPLOYEE_ID, email: EMPLOYEE_EMAIL, name: "E", role: "MEMBER" as const, workspaceId: "ws-1" };
  assert.deepEqual(await withoutDisabledViewer(viewer), viewer);
  assert.equal(await withoutDisabledViewer(null), null);
  await disableUser(EMPLOYEE_ID);
  assert.equal(await withoutDisabledViewer(viewer), null);
});

test("DEP-8 web: the HLS ?token= of a disabled user is anonymous; Drive-connect ?token= → 403", async () => {
  const token = webToken();
  videos.push(
    videoRow({
      visibility: "WORKSPACE",
      originalKey: "videos/owner-1/video-1/original.webm",
      processedKey: "videos/owner-1/video-1/hls/master.m3u8",
      thumbnailKey: null,
    })
  );
  await disableUser(EMPLOYEE_ID);

  const hls = await get(`/api/videos/video-1/hls/master.m3u8?token=${token}`);
  await new Promise((r) => setImmediate(r));
  assert.equal(hls.statusCode, 401, hls.body);
  assert.equal(JSON.parse(hls.body).code, "SIGN_IN_REQUIRED");
  assert.equal(accessLog.length, 1);
  assert.equal(accessLog[0]!.viewerKind, "ANONYMOUS");
  assert.equal(accessLog[0]!.userId, null);

  assertDisabled(
    await app.inject({
      method: "POST",
      url: "/api/auth/google/connect-url",
      headers: bearer(token),
    })
  );
});

// ─── Desktop ────────────────────────────────────────────────────────────────

test("DEP-8 desktop: live access token of a disabled user → 403 ACCOUNT_DISABLED, not TOKEN_REVOKED", async () => {
  const { accessToken, familyId } = desktopSignIn();
  assert.equal((await get("/test/desktop", accessToken)).statusCode, 200);
  await disableUser(EMPLOYEE_ID);
  assert.ok(familyRevoked(familyId));
  assertDisabled(await get("/test/desktop", accessToken));
});

test("DEP-8 desktop: refresh after disable → 403 ACCOUNT_DISABLED; the family stays revoked", async () => {
  const { refreshToken, familyId } = desktopSignIn();
  await disableUser(EMPLOYEE_ID);
  assertDisabled(await refresh(refreshToken));
  assert.ok(familyRevoked(familyId));
  assert.equal(refreshTokens.filter((r) => r.rotatedAt).length, 0);
});

test("DEP-8 desktop: authorization-code grant of a disabled user → 403 ACCOUNT_DISABLED", async () => {
  const code = await issueAuthorizationCode({
    userId: EMPLOYEE_ID,
    codeChallenge: CHALLENGE,
    redirectUri: REDIRECT,
    driveGranted: true,
  });
  employee().disabledAt = new Date();
  const res = await app.inject({
    method: "POST",
    url: "/api/desktop/token",
    payload: {
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: "screendock-desktop",
    },
  });
  assertDisabled(res);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(refreshTokens.length, 0);
});

test("DEP-8 desktop authorize: a disabled user → redirect with error=account_disabled, no code, no Drive tokens", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogleSignIn();
  employee().disabledAt = new Date();
  const state = encodeAuthorizeState({ redirectUri: REDIRECT, state: "desktop-1", codeChallenge: CHALLENGE });
  const res = await app.inject({
    method: "GET",
    url: `/api/desktop/authorize/callback?code=g&state=${encodeURIComponent(state)}`,
  });
  assert.equal(res.statusCode, 302);
  const location = new URL(String(res.headers.location));
  assert.equal(location.searchParams.get("error"), "account_disabled");
  assert.equal(location.searchParams.get("state"), "desktop-1");
  assert.equal(location.searchParams.get("code"), null);
  assert.equal(authCodes.length, 0);
  assert.equal(employee().googleRefreshToken, "google-refresh");
  // Refused before upsertGoogleUser writes anything
  assert.equal(userWrites.length, 0);
});

// ─── Google check on refresh ────────────────────────────────────────────────

test("DEP-8 Google grant dead: invalid_grant → 403 DRIVE_GRANT_REVOKED, family revoked, user and tokens kept", async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => {
    throw Object.assign(new Error("invalid_grant"), {
      response: { status: 400, data: { error: "invalid_grant" } },
    });
  });
  const { refreshToken, accessToken, familyId } = desktopSignIn();
  assertError(await refresh(refreshToken), 403, "DRIVE_GRANT_REVOKED");
  assert.ok(familyRevoked(familyId));
  assertError(await get("/test/desktop", accessToken), 401, "TOKEN_REVOKED");
  assert.equal(employee().disabledAt, null);
  assert.equal(employee().googleRefreshToken, "google-refresh");
  assert.equal(userWrites.length, 0);
});

test("DEP-8 Google down: 5xx or a 401 from Google → normal rotation, warning logged", async (t) => {
  t.after(() => mock.restoreAll());
  const warn = mock.method(console, "warn", () => {});
  for (const status of [503, 401]) {
    mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => {
      throw Object.assign(new Error(`Google ${status}`), {
        response: { status, data: { error: status === 401 ? "invalid_client" : "backendError" } },
      });
    });
    const { refreshToken } = desktopSignIn();
    const res = await refresh(refreshToken);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).data.refresh_token, successorRefreshToken(refreshToken));
  }
  assert.equal(warn.mock.callCount(), 2);
  assert.match(String(warn.mock.calls[0]!.arguments[0]), /Google token check failed/);
});

test("DEP-7 stored Google tokens that don't decrypt: probe skipped, normal rotation (fails open), logged by id and column", async (t) => {
  t.after(() => mock.restoreAll());
  const error = mock.method(console, "error", () => {});
  const probe = mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "never" },
  }));
  // Another user's ciphertext (same outcome as a changed GOOGLE_TOKEN_KEY)
  Object.assign(
    employee(),
    googleTokenData("someone-else", { accessToken: "google-access", refreshToken: "google-refresh" })
  );
  const stored = { ...employee() };
  const { refreshToken } = desktopSignIn();
  const res = await refresh(refreshToken);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(probe.mock.callCount(), 0);
  assert.equal(userWrites.length, 0);
  assert.equal(employee().googleRefreshToken, stored.googleRefreshToken);
  assert.equal(error.mock.callCount(), 1);
  const line = String(error.mock.calls[0]!.arguments[0]);
  // The probe needs only the refresh token, so that is the column read
  assert.match(line, new RegExp(`${EMPLOYEE_ID} \\(googleRefreshToken\\)`));
  assert.ok(!line.includes(stored.googleAccessToken!) && !line.includes("google-access"));
});

test("DEP-7 probe needs only the refresh token: null access column, invalid_grant → 403 DRIVE_GRANT_REVOKED", async (t) => {
  t.after(() => mock.restoreAll());
  const probe = mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => {
    throw Object.assign(new Error("invalid_grant"), {
      response: { status: 400, data: { error: "invalid_grant" } },
    });
  });
  for (const refreshStored of [
    "google-refresh",
    googleTokenData(EMPLOYEE_ID, { accessToken: null, refreshToken: "google-refresh" }).googleRefreshToken,
  ]) {
    employee().googleAccessToken = null;
    employee().googleRefreshToken = refreshStored;
    const { refreshToken, familyId } = desktopSignIn();
    assertError(await refresh(refreshToken), 403, "DRIVE_GRANT_REVOKED");
    assert.ok(familyRevoked(familyId));
  }
  assert.equal(probe.mock.callCount(), 2);
});

test("DEP-7 probe: an access column that doesn't decrypt still probes with the refresh token", async (t) => {
  t.after(() => mock.restoreAll());
  const error = mock.method(console, "error", () => {});
  const probe = mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "google-access-2" },
  }));
  employee().googleAccessToken = googleTokenData("someone-else", {
    accessToken: "google-access",
    refreshToken: null,
  }).googleAccessToken;
  const { refreshToken } = desktopSignIn();
  const res = await refresh(refreshToken);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(probe.mock.callCount(), 1);
  assert.equal(error.mock.callCount(), 1);
  // The fresh access token replaces the unreadable one
  assert.deepEqual(readGoogleTokens(EMPLOYEE_ID, employee()), {
    accessToken: "google-access-2",
    refreshToken: "google-refresh",
  });
});

test("DEP-8 Google timeout → normal rotation after 5 s, warning logged", async (t) => {
  freezeClock(t, ["Date", "setTimeout"]);
  const warn = mock.method(console, "warn", () => {});
  const probe = mock.method(
    google.auth.OAuth2.prototype,
    "refreshAccessToken",
    () => new Promise(() => {})
  );
  const { refreshToken } = desktopSignIn();
  const pending = refresh(refreshToken);
  while (probe.mock.callCount() === 0) await new Promise((r) => setImmediate(r));
  mock.timers.tick(5000);
  const res = await pending;
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0]!.arguments[1]), /timed out/);
});

test("DEP-8 Google check: fresh rotations only; a grace replay never calls Google", async (t) => {
  freezeClock(t);
  const probe = mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "google-access" },
  }));
  const { refreshToken } = desktopSignIn();
  const once = await refresh(refreshToken);
  assert.equal(once.statusCode, 200, once.body);
  assert.equal(probe.mock.callCount(), 1);
  mock.timers.tick(30_000);
  const replay = await refresh(refreshToken);
  assert.equal(replay.body, once.body);
  assert.equal(probe.mock.callCount(), 1);
});

// ─── Open Code ──────────────────────────────────────────────────────────────

test("DEP-8 Open Code: family revoked after mint → OPEN_CODE_INVALID, code burned", async () => {
  const { accessToken, refreshToken } = desktopSignIn();
  const code = await mintCode(accessToken);
  // the desktop app signs out: the family ends inside the code's 60 s
  const revoked = await app.inject({
    method: "POST",
    url: "/api/desktop/revoke",
    payload: { token: refreshToken, client_id: "screendock-desktop" },
  });
  assert.equal(revoked.statusCode, 200);
  assertError(await exchangeCode(code), 400, "OPEN_CODE_INVALID");
  assert.ok(openCodes[0]!.usedAt);
});

test("DEP-8 Open Code: disable burns unused codes; a disabled user's code → OPEN_CODE_INVALID", async () => {
  const { accessToken } = desktopSignIn();
  const unused = await mintCode(accessToken);
  const spent = await mintCode(accessToken);
  assert.equal((await exchangeCode(spent)).statusCode, 200);

  const summary = await disableUser(EMPLOYEE_ID);
  assert.equal(summary.openCodesBurned, 1);
  assert.ok(openCodes.every((c) => c.usedAt));
  assertError(await exchangeCode(unused), 400, "OPEN_CODE_INVALID");

  // A code that escaped the burn (minted in the same instant) still fails
  openCodes[0]!.usedAt = null;
  assertError(await exchangeCode(unused), 400, "OPEN_CODE_INVALID");
  assert.ok(openCodes[0]!.usedAt);
});

test("DEP-8 Open Code: a live family and an enabled user still exchange", async () => {
  const { accessToken, familyId } = desktopSignIn();
  const code = await mintCode(accessToken);
  assert.equal(openCodes[0]!.familyId, familyId);
  const res = await exchangeCode(code);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).data.user.id, EMPLOYEE_ID);
});

// ─── Sign-in ────────────────────────────────────────────────────────────────

test("DEP-8 sign-in: password login of a disabled user → 403 ACCOUNT_DISABLED (only with the right password)", async () => {
  employee().disabledAt = new Date();
  assertDisabled(await login());
  const wrong = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: EMPLOYEE_EMAIL, password: "wrong" },
  });
  assert.equal(wrong.statusCode, 401);
});

test("DEP-8 sign-in: web Google login of a disabled user → /login?error=<message> or 403", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogleSignIn();
  employee().disabledAt = new Date();
  const state = encodeURIComponent(encodeLoginState(null, LOGIN_CHALLENGE));
  for (const path of ["/api/auth/google/callback"]) {
    const res = await app.inject({ method: "GET", url: `${path}?code=c&state=${state}` });
    assert.equal(res.statusCode, 302, path);
    const location = new URL(String(res.headers.location));
    assert.equal(`${location.origin}${location.pathname}`, "http://web.test/login", path);
    assert.equal(location.searchParams.get("error"), ACCOUNT_DISABLED_MESSAGE, path);
    assert.equal(location.searchParams.get("token"), null, path);
    assert.equal(location.searchParams.get("code"), null, path);
  }
  // Refused before upsertGoogleUser writes anything
  assert.equal(userWrites.length, 0);
  // Disabled between Google and the hand-off: the code buys no session
  const session = await app.inject({
    method: "POST",
    url: "/api/auth/google/session",
    payload: {
      code: mintLoginCode(EMPLOYEE_ID, LOGIN_CHALLENGE),
      verifier: LOGIN_VERIFIER,
    },
  });
  assertDisabled(session);
  assert.equal(userWrites.length, 0);
});

// ─── Scripts: disable, re-enable, unknown email ─────────────────────────────

test("DEP-8 user:disable then user:enable: sign-in works again; old desktop tokens stay dead", async () => {
  const lines: string[] = [];
  const web = webToken();
  const { accessToken, refreshToken, familyId } = desktopSignIn();
  // An already-dead family gets no further marker row
  const old = desktopSignIn();
  refreshTokens.find((r) => r.familyId === old.familyId)!.revokedAt = new Date();
  const rowsBefore = refreshTokens.length;

  // Case-insensitive email
  assert.equal(await runUserStatus(["disable", "Employee@EXAMPLE.com"], (l) => lines.push(l)), 0);
  assert.ok(employee().disabledAt);
  assert.match(lines.join("\n"), /Disabled employee@example\.com/);
  assert.match(lines.join("\n"), /Revoked desktop sign-ins: 1/);
  assert.equal(refreshTokens.length, rowsBefore + 1);
  assert.ok(familyRevoked(familyId));

  // Disabling twice keeps the first time
  const first = employee().disabledAt!.getTime();
  assert.equal(await runUserStatus(["disable", EMPLOYEE_EMAIL], (l) => lines.push(l)), 0);
  assert.equal(employee().disabledAt!.getTime(), first);
  assert.match(lines.join("\n"), /already disabled/);

  assertDisabled(await login());
  assertDisabled(await get("/test/web", web));

  assert.equal(await runUserStatus(["enable", EMPLOYEE_EMAIL], (l) => lines.push(l)), 0);
  assert.equal(employee().disabledAt, null);
  assert.equal((await login()).statusCode, 200);
  assert.equal((await get("/test/web", web)).statusCode, 200);
  assertError(await get("/test/desktop", accessToken), 401, "TOKEN_REVOKED");
  assertError(await refresh(refreshToken), 400, "INVALID_GRANT");
});

test("DEP-8 user:disable with an unknown email → exit 1, 'no such user', no writes", async () => {
  const lines: string[] = [];
  desktopSignIn();
  const rows = refreshTokens.length;
  assert.equal(await runUserStatus(["disable", "nobody@example.com"], (l) => lines.push(l)), 1);
  assert.match(lines.join("\n"), /No such user/i);
  assert.equal(await runUserStatus(["enable", "nobody@example.com"], (l) => lines.push(l)), 1);
  assert.equal(userWrites.length, 0);
  assert.equal(refreshTokens.length, rows);
  assert.equal(await runUserStatus(["disable"], (l) => lines.push(l)), 2);
});

// ─── Review loop 1 ──────────────────────────────────────────────────────────

test("DEP-8 cache: an expired entry is evicted on read; past 1000 entries expired ones are pruned", async (t) => {
  freezeClock(t);
  await isUserDisabled(EMPLOYEE_ID);
  mock.timers.tick(60_000);
  stubPrisma("user", {
    findUnique: async () => {
      throw new Error("db down");
    },
  });
  // The stale entry is gone even though the lookup failed
  await assert.rejects(isUserDisabled(EMPLOYEE_ID), /db down/);
  assert.equal(userStatusCacheSize(), 0);

  stubPrisma("user", { findUnique: async () => ({ disabledAt: null }) });
  for (let i = 0; i < 1000; i++) await isUserDisabled(`user-${i}`);
  assert.equal(userStatusCacheSize(), 1000);
  mock.timers.tick(60_000);
  await isUserDisabled("user-new");
  assert.equal(userStatusCacheSize(), 1);
});

test("DEP-8 disableUser: hundreds of families in a constant number of writes", async (t) => {
  t.after(() => mock.restoreAll());
  const families = Array.from({ length: 300 }, () => desktopSignIn().familyId);
  // Already dead families are left alone
  const dead = desktopSignIn();
  refreshTokens.find((r) => r.familyId === dead.familyId)!.revokedAt = new Date();
  const rowsBefore = refreshTokens.length;
  const delegate = prisma.desktopRefreshToken as unknown as Record<string, (...a: never[]) => unknown>;
  const updateMany = mock.method(delegate, "updateMany");
  const createMany = mock.method(delegate, "createMany");
  const create = mock.method(delegate, "create");

  const summary = await disableUser(EMPLOYEE_ID);
  assert.equal(summary.familiesRevoked, 300);
  assert.equal(updateMany.mock.callCount(), 1);
  assert.equal(createMany.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 0);
  assert.ok(families.every(familyRevoked));
  // One marker row per live family, as revokeFamily adds
  const markers = refreshTokens.slice(rowsBefore);
  assert.equal(markers.length, 300);
  for (const m of markers) {
    assert.equal(m.userId, EMPLOYEE_ID);
    assert.ok(m.revokedAt instanceof Date);
    assert.equal((m.expiresAt as Date).getTime(), (m.revokedAt as Date).getTime());
  }
  assert.ok(!markers.some((m) => m.familyId === dead.familyId));
});

test("DEP-8 Google check: a refreshed Google access token is stored; tokens are never cleared", async (t) => {
  t.after(() => mock.restoreAll());
  mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "google-access-2" },
  }));
  const { refreshToken } = desktopSignIn();
  const res = await refresh(refreshToken);
  assert.equal(res.statusCode, 200, res.body);
  // Stored encrypted (DEP-7); the legacy plain row is upgraded by the write
  assert.ok(isEncryptedGoogleToken(employee().googleAccessToken));
  assert.ok(isEncryptedGoogleToken(employee().googleRefreshToken));
  assert.deepEqual(readGoogleTokens(EMPLOYEE_ID, employee()), {
    accessToken: "google-access-2",
    refreshToken: "google-refresh",
  });
  assert.equal(userWrites.length, 1);
  assert.deepEqual(Object.keys(userWrites[0]!).sort(), ["googleAccessToken", "googleRefreshToken"]);
});

test("DEP-8 Google timeout aborts the request itself", async (t) => {
  freezeClock(t, ["Date", "setTimeout"]);
  mock.method(console, "warn", () => {});
  let signal: AbortSignal | undefined;
  mock.method(
    google.auth.OAuth2.prototype,
    "refreshAccessToken",
    function (this: { transporter: { defaults: { signal?: AbortSignal } } }) {
      signal = this.transporter.defaults.signal;
      return new Promise(() => {});
    }
  );
  const { refreshToken } = desktopSignIn();
  const pending = refresh(refreshToken);
  while (!signal) await new Promise((r) => setImmediate(r));
  assert.equal(signal.aborted, false);
  mock.timers.tick(5000);
  assert.equal((await pending).statusCode, 200);
  assert.equal(signal.aborted, true);
});

test("DEP-8 Google check: the abort signal ends a real in-flight request", async (t) => {
  // A token endpoint that never answers
  const hanging = createServer(() => {});
  await new Promise<void>((r) => hanging.listen(0, "127.0.0.1", r));
  t.after(() => {
    hanging.closeAllConnections();
    hanging.close();
    mock.restoreAll();
  });
  const url = `http://127.0.0.1:${(hanging.address() as AddressInfo).port}/token`;
  // The client's real transport, as refreshTokensOrThrow built it
  mock.method(
    google.auth.OAuth2.prototype,
    "refreshAccessToken",
    function (this: { transporter: { request: (o: object) => Promise<unknown> } }) {
      return this.transporter.request({ url, method: "POST" });
    }
  );
  const abort = new AbortController();
  const pending = refreshTokensOrThrow("a", "r", abort.signal);
  setTimeout(() => abort.abort(), 50);
  await assert.rejects(pending, /aborted/i);
});

test("DEP-8 refresh order: reuse detection still runs first for a disabled user", async (t) => {
  freezeClock(t);
  const { refreshToken, familyId } = desktopSignIn();
  assert.equal((await refresh(refreshToken)).statusCode, 200);
  // Disabled elsewhere, family not (yet) revoked
  employee().disabledAt = new Date();
  mock.timers.tick(61_000);
  assertError(await refresh(refreshToken), 400, "INVALID_GRANT");
  assert.ok(familyRevoked(familyId));
});

test("DEP-8 refresh order: a live family of a disabled user → 403 ACCOUNT_DISABLED, no rotation", async () => {
  const { refreshToken } = desktopSignIn();
  // A family created while disableUser ran
  employee().disabledAt = new Date();
  assertDisabled(await refresh(refreshToken));
  assert.equal(refreshTokens.filter((r) => r.rotatedAt).length, 0);
});

test("DEP-8 Open Code order: company check first, then disabled and family checks", async () => {
  const { accessToken, refreshToken } = desktopSignIn();
  const code = await mintCode(accessToken);
  await app.inject({
    method: "POST",
    url: "/api/desktop/revoke",
    payload: { token: refreshToken, client_id: "screendock-desktop" },
  });
  employee().disabledAt = new Date();
  employee().email = "employee@gmail.com";
  assertError(await exchangeCode(code), 403, "COMPANY_ACCOUNT_REQUIRED");
  assert.ok(openCodes[0]!.usedAt);
});

test("DEP-8 Open Code: a code minted before DEP-8 (no family) still exchanges; disabled still refuses", async () => {
  for (const disabled of [false, true]) {
    employee().disabledAt = disabled ? new Date() : null;
    const code = `legacy-${randomUUID()}`;
    openCodes.push({
      id: `oc-${openCodes.length}`,
      codeHash: hashToken(code),
      userId: EMPLOYEE_ID,
      videoId: addDesktopVideo(),
      familyId: null,
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const res = await exchangeCode(code);
    if (disabled) assertError(res, 400, "OPEN_CODE_INVALID");
    else assert.equal(res.statusCode, 200, res.body);
  }
});

test("DEP-8 desktop: disabled in another process → ACCOUNT_DISABLED inside the cache window", async (t) => {
  freezeClock(t);
  const { accessToken, familyId } = desktopSignIn();
  assert.equal((await get("/test/desktop", accessToken)).statusCode, 200);
  // Another process ran disableUser: this cache still says enabled
  employee().disabledAt = new Date();
  refreshTokens.find((r) => r.familyId === familyId)!.revokedAt = new Date();
  mock.timers.tick(1_000);
  assertDisabled(await get("/test/desktop", accessToken));
});

test("DEP-8 desktop AC: disabled elsewhere → bearer and Open Code refused once the 60 s cache runs out", async (t) => {
  freezeClock(t);
  const { accessToken } = desktopSignIn();
  assert.equal((await get("/test/desktop", accessToken)).statusCode, 200);
  // Disabled elsewhere; the family is untouched and this cache is not cleared
  employee().disabledAt = new Date();
  mock.timers.tick(30_000);
  const code = await mintCode(accessToken);
  mock.timers.tick(31_000);
  assertDisabled(await get("/test/desktop", accessToken));
  assertError(await exchangeCode(code), 400, "OPEN_CODE_INVALID");
  assert.ok(openCodes[0]!.usedAt);
});

test("DEP-8 Drive-connect callback: a disabled user saves no Drive tokens", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogleSignIn();
  const revoke = mock.method(google.auth.OAuth2.prototype, "revokeToken", async () => ({}));
  employee().disabledAt = new Date();
  const state = encodeURIComponent(encodeDriveState(EMPLOYEE_ID));
  const res = await app.inject({ method: "GET", url: `/api/auth/google/callback?code=c&state=${state}` });
  assert.equal(res.statusCode, 302);
  assert.equal(
    res.headers.location,
    "http://web.test/settings?google_drive=error&code=ACCOUNT_DISABLED"
  );
  assert.equal(userWrites.length, 0);
  assert.equal(employee().googleAccessToken, "google-access");
  // The refused grant is handed back, as for the other Drive refusals
  assert.equal(revoke.mock.callCount(), 1);
});

test("DEP-8 socket handshake (registered middleware): disabled → anonymous / refused; a DB error is not leaked", async () => {
  const wsApp = Fastify({ logger: false });
  await wsApp.register(authPlugin);
  await wsApp.register(websocketPlugin);
  await wsApp.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(wsApp.server.address() as AddressInfo).port}`;
  const clients: ClientSocket[] = [];
  const outcome = (namespace: string, token: string) => {
    const c = connectClient(`${base}${namespace}`, {
      auth: { token },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    clients.push(c);
    return Promise.race([
      new Promise<string>((resolve) => {
        c.on("connect", () => resolve("connected"));
        c.on("connect_error", (e) => resolve(e.message));
      }),
      new Promise<string>((resolve) => setTimeout(() => resolve("timed out"), 2000)),
    ]);
  };
  const token = webToken();
  try {
    assert.equal(await outcome("/notifications", token), "connected");
    assert.equal(await outcome("/videos", token), "connected");

    await disableUser(EMPLOYEE_ID);
    assert.equal(await outcome("/notifications", token), "UNAUTHORIZED");
    // Anonymous viewer: /videos stays open to anyone
    assert.equal(await outcome("/videos", token), "connected");

    resetUserStatusCache();
    stubPrisma("user", {
      findUnique: async () => {
        throw new Error("db down: secret detail");
      },
    });
    assert.equal(await outcome("/notifications", token), "SERVER_ERROR");
    assert.equal(await outcome("/videos", token), "SERVER_ERROR");
  } finally {
    for (const c of clients) c.close();
    await wsApp.close();
  }
});
