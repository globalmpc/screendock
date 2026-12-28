// DEP-5a desktop sign-in: authorize → Google → code → exchange, and the
// desktop bearer check; DEP-5b refresh rotation, grace and revoke.
// Prisma delegates are in-memory; Google is mocked.
import {
  bearer,
  buildApp,
  signToken,
  stubPrisma,
} from "./harness.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { google } from "googleapis";
import desktopRoutes from "../modules/desktop/desktop.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import { hashToken, successorRefreshToken } from "../modules/desktop/desktopAuth.js";
import { prisma } from "../lib/prisma.js";
import { isEncryptedGoogleToken, readGoogleTokens } from "../lib/googleTokens.js";

// Test-only bearer route guarded by authenticateDesktop
async function desktopProbe(fastify: FastifyInstance) {
  fastify.get(
    "/test/desktop/me",
    { preHandler: [fastify.authenticateDesktop] },
    async (request) => ({ success: true, data: request.user, error: null, code: null })
  );
  fastify.get(
    "/test/optional/me",
    { preHandler: [fastify.authenticateOptional] },
    async (request) => ({ success: true, data: request.user ?? null, error: null })
  );
}

// Read per call by the OAuth client; without it Google URLs carry no client
process.env.GOOGLE_CLIENT_ID = "test-client-id";

const app = await buildApp(desktopRoutes, videoRoutes, desktopProbe);
after(() => app.close());

const REDIRECT = "screendock://record-auth";
const LOOPBACK = "http://127.0.0.1:53682/record-callback";
const DESKTOP_STATE = "desktop-state-123";
const VERIFIER = "v".repeat(40) + "-._~" + "0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const IDENTITY_SCOPES = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";

// ─── In-memory storage ──────────────────────────────────────────────────────

interface CodeRow {
  id: string;
  codeHash: string;
  userId: string;
  codeChallenge: string;
  redirectUri: string;
  driveGranted: boolean;
  familyId: string | null;
  expiresAt: Date;
  usedAt: Date | null;
}

interface RefreshRow {
  id: string;
  tokenHash: string;
  familyId: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedAt: Date | null;
}

// Equality (or `{ not }`) on every `where` key, so a query that drops a
// guard is caught
function matches(row: object, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    const value = (row as Record<string, unknown>)[k];
    if (v !== null && typeof v === "object" && "not" in v) return value !== v.not;
    return value === v;
  });
}

let codes: CodeRow[] = [];
let refreshTokens: RefreshRow[] = [];
let userUpdates: Array<Record<string, unknown>> = [];
let usersCreated = 0;
// Merged into the stored user (Drive token gone, email changed)
let userOverrides: Record<string, unknown> = {};
// Runs once inside the next refresh-token create (to race a second exchange)
let beforeRefreshCreate: (() => Promise<void>) | null = null;
// Runs once before the next rotation claim (both refreshes have read R1)
let beforeRotationClaim: (() => Promise<void>) | null = null;
const EMPLOYEE = {
  id: "user-1",
  email: "employee@example.com",
  name: "Employee",
  avatar: null,
  role: "MEMBER",
  workspaceId: "ws-1",
  googleRefreshToken: "google-refresh",
};

beforeEach(() => {
  beforeRefreshCreate = null;
  beforeRotationClaim = null;
  codes = [];
  refreshTokens = [];
  userUpdates = [];
  usersCreated = 0;
  userOverrides = {};

  stubPrisma("desktopAuthCode", {
    create: async ({ data }: { data: Omit<CodeRow, "id" | "familyId" | "usedAt"> }) => {
      const row = { id: `code-${codes.length}`, familyId: null, usedAt: null, ...data };
      codes.push(row);
      return row;
    },
    // Honours the real `where` only, so a query that drops `usedAt: null` is caught
    updateMany: async ({ where, data }: { where: { codeHash: string; usedAt?: null }; data: { usedAt: Date; familyId?: string } }) => {
      const row = codes.find(
        (c) => c.codeHash === where.codeHash && (!("usedAt" in where) || c.usedAt === where.usedAt)
      );
      if (!row) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
    findUnique: async ({ where }: { where: { codeHash: string } }) =>
      codes.find((c) => c.codeHash === where.codeHash) ?? null,
    update: async ({ where, data }: { where: { codeHash: string }; data: Partial<CodeRow> }) => {
      const row = codes.find((c) => c.codeHash === where.codeHash);
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return row;
    },
  });

  stubPrisma("desktopRefreshToken", {
    create: async ({ data }: { data: Omit<RefreshRow, "id" | "revokedAt" | "rotatedAt"> & { revokedAt?: Date | null } }) => {
      if (beforeRefreshCreate) {
        const hook = beforeRefreshCreate;
        beforeRefreshCreate = null;
        await hook();
      }
      if (refreshTokens.some((r) => r.tokenHash === data.tokenHash)) throw new Error("unique tokenHash");
      const row = { id: `rt-${refreshTokens.length}`, revokedAt: null, rotatedAt: null, ...data };
      refreshTokens.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<RefreshRow> }) => {
      if (beforeRotationClaim && "rotatedAt" in where) {
        const hook = beforeRotationClaim;
        beforeRotationClaim = null;
        await hook();
      }
      const rows = refreshTokens.filter((r) => matches(r, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    },
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      refreshTokens.filter((r) => matches(r, where)),
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      refreshTokens.find((r) => matches(r, where)) ?? null,
    findUnique: async ({ where }: { where: { tokenHash: string } }) =>
      refreshTokens.find((r) => r.tokenHash === where.tokenHash) ?? null,
  });
  // Interactive transactions run against the same in-memory delegates
  Object.defineProperty(prisma, "$transaction", {
    value: async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    configurable: true,
    writable: true,
  });

  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
      where.id === EMPLOYEE.id || where.email === EMPLOYEE.email
        ? { ...EMPLOYEE, ...userOverrides }
        : null,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      userUpdates.push(data);
      return { ...EMPLOYEE, ...data };
    },
    create: async () => {
      usersCreated++;
      return { ...EMPLOYEE };
    },
  });
  stubPrisma("workspace", { findFirst: async () => ({ id: "ws-1" }) });
  // DEP-8 Google check on refresh: the grant is alive (tests restore mocks
  // in t.after, so this is set again before each test)
  mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: { access_token: "google-access" },
  }));
});

// ─── Google mocks (nothing reaches the network) ─────────────────────────────

const googleMockable = google as unknown as Record<"oauth2", () => unknown>;
let revokeCalls = 0;

function stubGoogle(opts: {
  email?: string;
  hd?: string | null;
  scope?: string;
  getTokenFails?: boolean;
} = {}) {
  const getToken = mock.method(google.auth.OAuth2.prototype, "getToken", async () => {
    if (opts.getTokenFails) throw new Error("invalid_grant code=google-code");
    return {
      tokens: {
        access_token: "google-access",
        refresh_token: "google-refresh",
        scope: opts.scope ?? `${IDENTITY_SCOPES} ${DRIVE_SCOPE}`,
      },
    };
  });
  revokeCalls = 0;
  mock.method(google.auth.OAuth2.prototype, "revokeToken", async () => {
    revokeCalls++;
    return {};
  });
  mock.method(googleMockable, "oauth2", () => ({
    userinfo: {
      get: async () => ({
        data: {
          email: opts.email ?? EMPLOYEE.email,
          name: "Employee",
          picture: null,
          hd: opts.hd === undefined ? "example.com" : opts.hd,
          verified_email: true,
        },
      }),
    },
  }));
  return getToken;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function authorizeUrl(overrides: Record<string, string | undefined> = {}): string {
  const params: Record<string, string | undefined> = {
    client_id: "screendock-desktop",
    redirect_uri: REDIRECT,
    state: DESKTOP_STATE,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    ...overrides,
  };
  const query = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
    .join("&");
  return `/api/desktop/authorize?${query}`;
}

// authorize → Google consent → callback; returns the callback's redirect
async function signIn(overrides: Record<string, string | undefined> = {}) {
  const res = await app.inject({ method: "GET", url: authorizeUrl(overrides) });
  assert.equal(res.statusCode, 302);
  const google = new URL(String(res.headers.location));
  const signedState = google.searchParams.get("state") ?? "";
  const callback = await app.inject({
    method: "GET",
    url: `/api/desktop/authorize/callback?code=google-code&state=${encodeURIComponent(signedState)}`,
  });
  assert.equal(callback.statusCode, 302);
  return String(callback.headers.location);
}

function codeFrom(location: string): string {
  const code = new URL(location).searchParams.get("code");
  assert.ok(code, location);
  return code;
}

function exchange(body: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/token",
    payload: {
      grant_type: "authorization_code",
      code_verifier: VERIFIER,
      redirect_uri: REDIRECT,
      client_id: "screendock-desktop",
      ...body,
    },
  });
}

function assertDesktopError(res: { statusCode: number; body: string }, status: number, code: string) {
  assert.equal(res.statusCode, status, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, false);
  assert.equal(body.data, null);
  assert.equal(body.code, code);
}

// No sign options: passing any drops the plugin's default expiresIn
// A family with one live refresh token, as an exchange leaves it
function liveFamily(familyId: string) {
  refreshTokens.push({
    id: `rt-live-${familyId}`,
    tokenHash: `h-${familyId}`,
    familyId,
    userId: EMPLOYEE.id,
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    rotatedAt: null,
  });
}

function desktopToken(claims: Record<string, unknown> = {}) {
  return app.jwt.desktop.sign(
    {
      id: EMPLOYEE.id,
      email: EMPLOYEE.email,
      role: "MEMBER",
      workspaceId: "ws-1",
      fam: "fam-x",
      typ: "desktop",
      ...claims,
    } as never
  );
}

// ─── Authorize ──────────────────────────────────────────────────────────────

test("DEP-5a happy path: Google consent → code → tokens → bearer", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle();

  const auth = await app.inject({ method: "GET", url: authorizeUrl() });
  assert.equal(auth.statusCode, 302);
  const googleUrl = new URL(String(auth.headers.location));
  assert.equal(googleUrl.host, "accounts.google.com");
  assert.equal(googleUrl.searchParams.get("redirect_uri"), "http://localhost:80/api/desktop/authorize/callback");
  assert.equal(googleUrl.searchParams.get("client_id"), "test-client-id");
  const scopes = (googleUrl.searchParams.get("scope") ?? "").split(" ");
  for (const s of ["openid", "email", "profile", DRIVE_SCOPE]) assert.ok(scopes.includes(s), s);
  assert.equal(googleUrl.searchParams.get("access_type"), "offline");
  assert.match(googleUrl.searchParams.get("state") ?? "", /^desktop\./);
  // The the desktop app state and challenge only travel inside the signed state
  assert.ok(!String(auth.headers.location).includes(DESKTOP_STATE));

  const location = await signIn();
  assert.match(location, /^screendock:\/\/record-auth\?code=[\w-]{43}&state=desktop-state-123$/);
  const code = codeFrom(location);

  // Drive tokens saved encrypted (DEP-7); the code stored only as its hash,
  // bound to the request
  const saved = userUpdates.at(-1) as { googleAccessToken: string; googleRefreshToken: string };
  assert.deepEqual(Object.keys(saved).sort(), ["googleAccessToken", "googleRefreshToken"]);
  assert.ok(isEncryptedGoogleToken(saved.googleAccessToken));
  assert.ok(isEncryptedGoogleToken(saved.googleRefreshToken));
  assert.deepEqual(readGoogleTokens(EMPLOYEE.id, saved), {
    accessToken: "google-access",
    refreshToken: "google-refresh",
  });
  assert.equal(codes.length, 1);
  assert.equal(codes[0]!.codeHash, hashToken(code));
  assert.equal(codes[0]!.codeChallenge, CHALLENGE);
  assert.equal(codes[0]!.redirectUri, REDIRECT);
  assert.ok(codes[0]!.expiresAt.getTime() - Date.now() <= 60_000);

  const res = await exchange({ code });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.headers["cache-control"], "no-store");
  const body = JSON.parse(res.body);
  assert.equal(body.success, true);
  assert.equal(body.error, null);
  assert.equal(body.code, null);
  assert.equal(body.data.expires_in, 3600);
  assert.deepEqual(body.data.account, { id: EMPLOYEE.id, email: EMPLOYEE.email });
  assert.match(body.data.refresh_token, /^[\w-]{43}$/);

  // Refresh token: hash only, new family, 30 days
  assert.equal(refreshTokens.length, 1);
  const rt = refreshTokens[0]!;
  assert.equal(rt.tokenHash, hashToken(body.data.refresh_token));
  assert.equal(rt.userId, EMPLOYEE.id);
  assert.equal(codes[0]!.familyId, rt.familyId);
  const days = (rt.expiresAt.getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30, String(days));

  const claims = app.jwt.desktop.decode<Record<string, unknown>>(body.data.access_token);
  assert.equal(claims?.typ, "desktop");
  assert.equal(claims?.fam, rt.familyId);
  assert.equal((claims?.exp as number) - (claims?.iat as number), 3600);

  const me = await app.inject({
    method: "GET",
    url: "/test/desktop/me",
    headers: bearer(body.data.access_token),
  });
  assert.equal(me.statusCode, 200, me.body);
  assert.equal(JSON.parse(me.body).data.id, EMPLOYEE.id);
});

test("DEP-5a: the loopback redirect URI works end to end", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle();
  const location = await signIn({ redirect_uri: LOOPBACK });
  assert.ok(location.startsWith(`${LOOPBACK}?code=`), location);
  const res = await exchange({ code: codeFrom(location), redirect_uri: LOOPBACK });
  assert.equal(res.statusCode, 200, res.body);
});

test("DEP-5a: a redirect URI off the allowlist (or a wrong client_id) gets an HTML page, never a redirect", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle();
  const cases: Array<Record<string, string | undefined>> = [
    { redirect_uri: undefined },
    { redirect_uri: "http://localhost:53682/record-callback" },
    { redirect_uri: "http://127.0.0.1:53682/record-callback?x=<script>" },
    { redirect_uri: "http://127.0.0.1:53682/other" },
    { redirect_uri: "https://evil.example/record-auth" },
    { redirect_uri: "screendock://record-auth/extra" },
    { client_id: "other" },
    { client_id: undefined },
  ];
  for (const overrides of cases) {
    const res = await app.inject({ method: "GET", url: authorizeUrl(overrides) });
    const label = JSON.stringify(overrides);
    assert.equal(res.statusCode, 400, label);
    assert.equal(res.headers.location, undefined, label);
    assert.match(String(res.headers["content-type"]), /^text\/html/, label);
    assert.ok(!res.body.includes("<script>") && !res.body.includes("evil"), label);
    assert.ok(!res.body.includes(DESKTOP_STATE), label);
  }
  // Duplicated parameter → not a single allowlisted string
  const dup = await app.inject({
    method: "GET",
    url: `${authorizeUrl()}&redirect_uri=${encodeURIComponent(LOOPBACK)}`,
  });
  assert.equal(dup.statusCode, 400);
  assert.equal(getToken.mock.callCount(), 0);
});

test("DEP-5a: bad PKCE request → invalid_request back to the allowlisted URI", async () => {
  const cases: Array<Record<string, string | undefined>> = [
    { code_challenge_method: "plain" },
    { code_challenge_method: undefined },
    { code_challenge: undefined },
    { code_challenge: CHALLENGE.slice(1) },
    { code_challenge: `${CHALLENGE.slice(1)}=` },
  ];
  for (const overrides of cases) {
    const res = await app.inject({ method: "GET", url: authorizeUrl(overrides) });
    assert.equal(res.statusCode, 302, JSON.stringify(overrides));
    assert.equal(
      res.headers.location,
      `${REDIRECT}?error=invalid_request&state=${DESKTOP_STATE}`,
      JSON.stringify(overrides)
    );
  }
  const noState = await app.inject({ method: "GET", url: authorizeUrl({ state: undefined }) });
  assert.equal(noState.headers.location, `${REDIRECT}?error=invalid_request&state=`);
});

// ─── Callback outcomes ──────────────────────────────────────────────────────

test("DEP-5a: non-company account → company_account_required, nothing stored, grant revoked", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ email: "someone@gmail.com", hd: null });
  const location = await signIn();
  assert.equal(location, `${REDIRECT}?error=company_account_required&state=${DESKTOP_STATE}`);
  assert.equal(codes.length, 0);
  assert.equal(userUpdates.length, 0);
  assert.equal(usersCreated, 0);
  assert.equal(revokeCalls, 1);
});

test("DEP-5a: Google error → access_denied or server_error; a bad signed state → HTML page", async (t) => {
  t.after(() => mock.restoreAll());
  const getToken = stubGoogle();
  const auth = await app.inject({ method: "GET", url: authorizeUrl() });
  const signed = new URL(String(auth.headers.location)).searchParams.get("state") ?? "";
  const call = (query: string) =>
    app.inject({ method: "GET", url: `/api/desktop/authorize/callback?${query}` });

  const denied = await call(`error=access_denied&state=${encodeURIComponent(signed)}`);
  assert.equal(denied.headers.location, `${REDIRECT}?error=access_denied&state=${DESKTOP_STATE}`);
  const other = await call(`error=temporarily_unavailable&state=${encodeURIComponent(signed)}`);
  assert.equal(other.headers.location, `${REDIRECT}?error=server_error&state=${DESKTOP_STATE}`);
  const noCode = await call(`state=${encodeURIComponent(signed)}`);
  assert.equal(noCode.headers.location, `${REDIRECT}?error=server_error&state=${DESKTOP_STATE}`);

  for (const state of ["", "desktop.x.y", signed.slice(0, -2), `${signed}x`]) {
    const res = await call(`code=google-code&state=${encodeURIComponent(state)}`);
    assert.equal(res.statusCode, 400, state);
    assert.equal(res.headers.location, undefined, state);
  }
  assert.equal(getToken.mock.callCount(), 0);
});

test("DEP-5a: a failed Google exchange → server_error, nothing stored", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ getTokenFails: true });
  const location = await signIn();
  assert.equal(location, `${REDIRECT}?error=server_error&state=${DESKTOP_STATE}`);
  assert.equal(codes.length, 0);
});

test("DEP-5a: Drive unticked → code issued, exchange 403 DRIVE_NOT_GRANTED, code spent", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle({ scope: IDENTITY_SCOPES });
  const code = codeFrom(await signIn());
  assert.equal(userUpdates.some((u) => "googleAccessToken" in u), false);
  assert.equal(codes[0]!.driveGranted, false);

  assertDesktopError(await exchange({ code }), 403, "DRIVE_NOT_GRANTED");
  assert.equal(refreshTokens.length, 0);
  assertDesktopError(await exchange({ code }), 400, "INVALID_GRANT");
});

// ─── Exchange ───────────────────────────────────────────────────────────────

test("DEP-5a AC: a reused code → INVALID_GRANT and the first use's access token is revoked", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle();
  const code = codeFrom(await signIn());
  const first = await exchange({ code });
  assert.equal(first.statusCode, 200);
  const accessToken = JSON.parse(first.body).data.access_token as string;

  assertDesktopError(await exchange({ code }), 400, "INVALID_GRANT");
  assert.ok(refreshTokens.every((r) => r.revokedAt !== null));

  const me = await app.inject({ method: "GET", url: "/test/desktop/me", headers: bearer(accessToken) });
  assertDesktopError(me, 401, "TOKEN_REVOKED");
});

test("DEP-5a: expired, unknown, wrong-verifier and wrong-redirect codes → INVALID_GRANT; mismatches spend the code", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle();

  assertDesktopError(await exchange({ code: "not-a-real-code" }), 400, "INVALID_GRANT");
  assertDesktopError(await exchange({ code: undefined }), 400, "INVALID_GRANT");

  const expired = codeFrom(await signIn());
  codes.at(-1)!.expiresAt = new Date(Date.now() - 1);
  assertDesktopError(await exchange({ code: expired }), 400, "INVALID_GRANT");

  const badVerifier = codeFrom(await signIn());
  assertDesktopError(await exchange({ code: badVerifier, code_verifier: "w".repeat(43) }), 400, "INVALID_GRANT");
  assertDesktopError(await exchange({ code: badVerifier, code_verifier: CHALLENGE }), 400, "INVALID_GRANT");
  assertDesktopError(await exchange({ code: badVerifier }), 400, "INVALID_GRANT");

  const badRedirect = codeFrom(await signIn());
  assertDesktopError(await exchange({ code: badRedirect, redirect_uri: LOOPBACK }), 400, "INVALID_GRANT");
  assertDesktopError(await exchange({ code: badRedirect }), 400, "INVALID_GRANT");

  assert.equal(refreshTokens.length, 0);
});

test("DEP-5a: other grant types → UNSUPPORTED_GRANT_TYPE; bad body → envelope", async () => {
  assertDesktopError(await exchange({ grant_type: "password" }), 400, "UNSUPPORTED_GRANT_TYPE");
  assertDesktopError(await exchange({ grant_type: undefined }), 400, "UNSUPPORTED_GRANT_TYPE");
  assertDesktopError(await exchange({ code: "x", client_id: "other" }), 400, "INVALID_GRANT");

  const malformed = await app.inject({
    method: "POST",
    url: "/api/desktop/token",
    headers: { "content-type": "application/json" },
    payload: "{not json",
  });
  assertDesktopError(malformed, 400, "INVALID_REQUEST");
});

test("DEP-5a: an unexpected failure → 500 SERVER_ERROR in the envelope", async () => {
  stubPrisma("desktopAuthCode", {
    updateMany: async () => {
      throw new Error("db down");
    },
  });
  const res = await exchange({ code: "some-code" });
  assertDesktopError(res, 500, "SERVER_ERROR");
  assert.ok(!res.body.includes("db down"));
});

// ─── Bearer separation ──────────────────────────────────────────────────────

test("DEP-5a bearer: expired → TOKEN_EXPIRED; web, garbage, missing, wrong type → TOKEN_REVOKED", async () => {
  const me = (headers: Record<string, string>) =>
    app.inject({ method: "GET", url: "/test/desktop/me", headers });

  liveFamily("fam-x");
  const ok = await me(bearer(desktopToken()));
  assert.equal(ok.statusCode, 200, ok.body);

  const expired = desktopToken({ iat: Math.floor(Date.now() / 1000) - 7200 });
  assertDesktopError(await me(bearer(expired)), 401, "TOKEN_EXPIRED");

  assertDesktopError(await me(bearer(signToken(app))), 401, "TOKEN_REVOKED");
  assertDesktopError(await me(bearer("garbage")), 401, "TOKEN_REVOKED");
  assertDesktopError(await me({}), 401, "TOKEN_REVOKED");
  assertDesktopError(await me({ authorization: desktopToken() }), 401, "TOKEN_REVOKED");
  assertDesktopError(await me(bearer(desktopToken({ typ: undefined }))), 401, "TOKEN_REVOKED");
  assertDesktopError(await me(bearer(desktopToken({ fam: undefined }))), 401, "TOKEN_REVOKED");
  assertDesktopError(await me(bearer(desktopToken({ email: "x@gmail.com" }))), 401, "TOKEN_REVOKED");
  // A web token's claims with typ "desktop" are still signed with the web key
  assertDesktopError(await me(bearer(signToken(app, { typ: "desktop", fam: "fam-x" } as never))), 401, "TOKEN_REVOKED");
});

test("DEP-5a bearer: a revoked family → TOKEN_REVOKED", async () => {
  refreshTokens.push({
    id: "rt-r",
    tokenHash: "h",
    familyId: "fam-revoked",
    userId: EMPLOYEE.id,
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: new Date(),
    rotatedAt: null,
  });
  const res = await app.inject({
    method: "GET",
    url: "/test/desktop/me",
    headers: bearer(desktopToken({ fam: "fam-revoked" })),
  });
  assertDesktopError(res, 401, "TOKEN_REVOKED");
});

test("DEP-5a AC: a desktop access token gets 401 on existing /api routes", async () => {
  const res = await app.inject({
    method: "GET",
    url: "/api/videos",
    headers: bearer(desktopToken()),
  });
  assert.equal(res.statusCode, 401, res.body);
  // Even signed with the web key, a typ "desktop" token is refused
  const webKeyed = signToken(app, { typ: "desktop" } as never);
  const refused = await app.inject({ method: "GET", url: "/api/videos", headers: bearer(webKeyed) });
  assert.equal(refused.statusCode, 401, refused.body);
});

// ─── Review patches ─────────────────────────────────────────────────────────

test("DEP-5a: a reuse racing the first exchange still revokes the family", async (t) => {
  t.after(() => mock.restoreAll());
  stubGoogle();
  const code = codeFrom(await signIn());
  let reuse: { statusCode: number; body: string } | null = null;
  // The second exchange lands after the claim, before the refresh token exists
  beforeRefreshCreate = async () => {
    reuse = await exchange({ code });
  };
  const first = await exchange({ code });
  assert.equal(first.statusCode, 200, first.body);
  assert.ok(reuse);
  assertDesktopError(reuse!, 400, "INVALID_GRANT");

  const accessToken = JSON.parse(first.body).data.access_token as string;
  const me = await app.inject({ method: "GET", url: "/test/desktop/me", headers: bearer(accessToken) });
  assertDesktopError(me, 401, "TOKEN_REVOKED");
});

test("DEP-5a bearer: a family with no live row (user deleted, unknown, expired) → TOKEN_REVOKED", async () => {
  const me = (fam: string) =>
    app.inject({ method: "GET", url: "/test/desktop/me", headers: bearer(desktopToken({ fam })) });
  assertDesktopError(await me("fam-unknown"), 401, "TOKEN_REVOKED");
  refreshTokens.push({
    id: "rt-old",
    tokenHash: "h-old",
    familyId: "fam-old",
    userId: EMPLOYEE.id,
    expiresAt: new Date(Date.now() - 1000),
    revokedAt: null,
    rotatedAt: null,
  });
  assertDesktopError(await me("fam-old"), 401, "TOKEN_REVOKED");
});

test("DEP-5a: an empty or over-long state → invalid_request, Google never involved", async () => {
  for (const state of ["", "s".repeat(513)]) {
    const res = await app.inject({ method: "GET", url: authorizeUrl({ state }) });
    assert.equal(res.statusCode, 302, String(state.length));
    const location = new URL(res.headers.location as string);
    assert.equal(`${location.protocol}//${location.host}${location.pathname}`, REDIRECT);
    assert.equal(location.searchParams.get("error"), "invalid_request");
  }
  const ok = await app.inject({ method: "GET", url: authorizeUrl({ state: "s".repeat(512) }) });
  assert.match(ok.headers.location as string, /^https:\/\/accounts\.google\.com\//);
});

test("DEP-5a: authenticateOptional treats a desktop token as anonymous", async () => {
  liveFamily("fam-x");
  const res = await app.inject({
    method: "GET",
    url: "/test/optional/me",
    headers: bearer(desktopToken()),
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).data, null);
  // A user the store knows: a missing user counts as disabled (DEP-8)
  const webToken = signToken(app, { id: EMPLOYEE.id, email: EMPLOYEE.email });
  const web = await app.inject({ method: "GET", url: "/test/optional/me", headers: bearer(webToken) });
  assert.notEqual(JSON.parse(web.body).data, null);
});

// ─── DEP-5b refresh rotation, grace and revoke ──────────────────────────────

type TokenPair = { access_token: string; refresh_token: string };

// Date only, so inject's own timers keep running
function freezeClock(t: { after: (fn: () => void) => void }) {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.after(() => {
    mock.timers.reset();
    mock.restoreAll();
  });
}

// A completed sign-in: the exchange's pair
async function signedIn(): Promise<TokenPair> {
  stubGoogle();
  const res = await exchange({ code: codeFrom(await signIn()) });
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body).data;
}

function refresh(refreshToken: unknown, body: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/token",
    payload: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: "screendock-desktop", ...body },
  });
}

function revoke(token: unknown, body: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/revoke",
    payload: { token, token_type_hint: "refresh_token", client_id: "screendock-desktop", ...body },
  });
}

function me(accessToken: string) {
  return app.inject({ method: "GET", url: "/test/desktop/me", headers: bearer(accessToken) });
}

function rowOf(refreshToken: string): RefreshRow | undefined {
  return refreshTokens.find((r) => r.tokenHash === hashToken(refreshToken));
}

test("DEP-5b refresh: R1 → a new pair; R1 rotated; R2 is its successor, 30 days from now", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  mock.timers.tick(10 * 60_000);

  const res = await refresh(first.refresh_token);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.headers["cache-control"], "no-store");
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, true);
  assert.equal(body.code, null);
  assert.equal(body.data.expires_in, 3600);
  assert.deepEqual(body.data.account, { id: EMPLOYEE.id, email: EMPLOYEE.email });
  assert.equal(body.data.refresh_token, successorRefreshToken(first.refresh_token));
  assert.notEqual(body.data.access_token, first.access_token);

  const r1 = rowOf(first.refresh_token)!;
  const r2 = rowOf(body.data.refresh_token)!;
  assert.equal(r1.rotatedAt?.getTime(), Date.now());
  assert.equal(r2.familyId, r1.familyId);
  assert.equal(r2.rotatedAt, null);
  assert.equal(r2.expiresAt.getTime(), Date.now() + 30 * 86_400_000);

  const claims = app.jwt.desktop.decode<Record<string, number | string>>(body.data.access_token)!;
  assert.equal(claims.fam, r1.familyId);
  assert.equal(claims.iat, Math.floor(Date.now() / 1000));
  assert.equal((claims.exp as number) - (claims.iat as number), 3600);
  assert.equal((await me(body.data.access_token)).statusCode, 200);
  // The old access token stays valid until it expires
  assert.equal((await me(first.access_token)).statusCode, 200);
});

test("DEP-5b AC: R1 again 30 s later → the first refresh's response, byte for byte", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  const once = await refresh(first.refresh_token);
  assert.equal(once.statusCode, 200, once.body);
  const rows = refreshTokens.length;

  mock.timers.tick(30_000);
  const retry = await refresh(first.refresh_token);
  assert.equal(retry.statusCode, 200, retry.body);
  assert.equal(retry.body, once.body);
  assert.equal(refreshTokens.length, rows);
  assert.ok(refreshTokens.every((r) => r.revokedAt === null));

  // The grace window is inclusive of its last second
  mock.timers.tick(30_000);
  assert.equal((await refresh(first.refresh_token)).body, once.body);
});

test("DEP-5b: two concurrent refreshes of R1 → the same pair, one successor row", async (t) => {
  freezeClock(t);
  // Both read R1 unrotated and race the claim; or the second reads R1 just
  // after the claim, before the successor row exists
  for (const race of ["claim", "create"] as const) {
    refreshTokens = [];
    const first = await signedIn();
    const seconds: Array<{ statusCode: number; body: string }> = [];
    const hook = async () => {
      seconds.push(await refresh(first.refresh_token));
    };
    if (race === "claim") beforeRotationClaim = hook;
    else beforeRefreshCreate = hook;

    const other = await refresh(first.refresh_token);
    assert.equal(other.statusCode, 200, `${race}: ${other.body}`);
    const [second] = seconds;
    assert.ok(second, race);
    assert.equal(second.statusCode, 200, `${race}: ${second.body}`);
    assert.equal(second.body, other.body, race);

    const r2 = JSON.parse(other.body).data.refresh_token as string;
    assert.equal(refreshTokens.filter((r) => r.tokenHash === hashToken(r2)).length, 1, race);
    assert.equal(refreshTokens.length, 2, race);
  }
});

test("DEP-5b: a chain R1 → R2 → R3 rotates each time; the family stays live", async (t) => {
  freezeClock(t);
  let pair = await signedIn();
  const familyId = rowOf(pair.refresh_token)!.familyId;
  for (let i = 0; i < 3; i++) {
    mock.timers.tick(3600_000);
    const res = await refresh(pair.refresh_token);
    assert.equal(res.statusCode, 200, res.body);
    const next = JSON.parse(res.body).data as TokenPair;
    assert.ok(rowOf(pair.refresh_token)!.rotatedAt);
    assert.equal(rowOf(next.refresh_token)!.familyId, familyId);
    pair = next;
  }
  assert.equal(refreshTokens.length, 4);
  assert.ok(refreshTokens.every((r) => r.revokedAt === null));
  assert.equal((await me(pair.access_token)).statusCode, 200);
});

test("DEP-5b AC: R1 61 s after rotation → INVALID_GRANT and every access token of the family is revoked", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  const second = JSON.parse((await refresh(first.refresh_token)).body).data as TokenPair;
  mock.timers.tick(30_000);
  const third = JSON.parse((await refresh(second.refresh_token)).body).data as TokenPair;

  mock.timers.tick(31_000);
  assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
  assert.ok(refreshTokens.some((r) => r.revokedAt !== null));
  for (const pair of [first, second, third]) {
    assertDesktopError(await me(pair.access_token), 401, "TOKEN_REVOKED");
  }
  // The live successor is dead too, and a grace retry no longer helps
  assertDesktopError(await refresh(third.refresh_token), 400, "INVALID_GRANT");
  assertDesktopError(await refresh(second.refresh_token), 400, "INVALID_GRANT");
});

test("DEP-5b: unknown, expired, revoked-family, wrong client, missing or non-company → INVALID_GRANT", async (t) => {
  freezeClock(t);
  const first = await signedIn();

  assertDesktopError(await refresh("not-a-real-token"), 400, "INVALID_GRANT");
  assertDesktopError(await refresh(undefined), 400, "INVALID_GRANT");
  assertDesktopError(await refresh(""), 400, "INVALID_GRANT");
  assertDesktopError(await refresh(first.refresh_token, { client_id: "other" }), 400, "INVALID_GRANT");
  assertDesktopError(await refresh(first.refresh_token, { client_id: undefined }), 400, "INVALID_GRANT");
  // An access token is never a refresh credential
  assertDesktopError(await refresh(first.access_token), 400, "INVALID_GRANT");

  userOverrides = { email: "employee@gmail.com" };
  assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
  userOverrides = {};
  assert.equal(rowOf(first.refresh_token)!.rotatedAt, null);

  rowOf(first.refresh_token)!.expiresAt = new Date(Date.now());
  assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");

  const other = await signedIn();
  rowOf(other.refresh_token)!.revokedAt = new Date();
  assertDesktopError(await refresh(other.refresh_token), 400, "INVALID_GRANT");
  assert.equal(refreshTokens.length, 2);
});

test("DEP-5b: Drive grant gone → 403 DRIVE_GRANT_REVOKED, no rotation", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  userOverrides = { googleRefreshToken: null };
  assertDesktopError(await refresh(first.refresh_token), 403, "DRIVE_GRANT_REVOKED");
  assert.equal(rowOf(first.refresh_token)!.rotatedAt, null);
  assert.equal(refreshTokens.length, 1);
});

test("DEP-5b: reuse after grace still revokes the family when Drive is gone", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  assert.equal((await refresh(first.refresh_token)).statusCode, 200);
  mock.timers.tick(61_000);
  userOverrides = { googleRefreshToken: null };
  assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
  assertDesktopError(await me(first.access_token), 401, "TOKEN_REVOKED");
});

test("DEP-5b revoke: R2 or a rotated R1 ends the family; access tokens → TOKEN_REVOKED", async (t) => {
  freezeClock(t);
  for (const which of ["current", "rotated"] as const) {
    const first = await signedIn();
    const second = JSON.parse((await refresh(first.refresh_token)).body).data as TokenPair;

    const res = await revoke(which === "current" ? second.refresh_token : first.refresh_token);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(JSON.parse(res.body), { success: true, data: {}, error: null, code: null });

    assertDesktopError(await me(first.access_token), 401, "TOKEN_REVOKED");
    assertDesktopError(await me(second.access_token), 401, "TOKEN_REVOKED");
    assertDesktopError(await refresh(second.refresh_token), 400, "INVALID_GRANT");
    // Even inside the grace window
    assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
  }
});

test("DEP-5b revoke: again, unknown or expired → 200; bad client or no token → INVALID_REQUEST", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  const ok = { success: true, data: {}, error: null, code: null };

  assert.deepEqual(JSON.parse((await revoke(first.refresh_token)).body), ok);
  const rows = refreshTokens.length;
  const again = await revoke(first.refresh_token);
  assert.equal(again.statusCode, 200);
  assert.deepEqual(JSON.parse(again.body), ok);
  // Idempotent: no further marker rows
  assert.equal(refreshTokens.length, rows);

  const unknown = await revoke("not-a-real-token");
  assert.equal(unknown.statusCode, 200);
  assert.deepEqual(JSON.parse(unknown.body), ok);

  const expired = await signedIn();
  rowOf(expired.refresh_token)!.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await revoke(expired.refresh_token)).statusCode, 200);

  assertDesktopError(await revoke(first.refresh_token, { client_id: "other" }), 400, "INVALID_REQUEST");
  assertDesktopError(await revoke(first.refresh_token, { client_id: undefined }), 400, "INVALID_REQUEST");
  assertDesktopError(await revoke(undefined), 400, "INVALID_REQUEST");
  assertDesktopError(await revoke(""), 400, "INVALID_REQUEST");
});

test("DEP-5b: a deleted user's token → INVALID_GRANT, no rotation", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  rowOf(first.refresh_token)!.userId = "user-gone";
  assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
  assert.equal(rowOf(first.refresh_token)!.rotatedAt, null);
  assert.equal(refreshTokens.length, 1);
});

test("DEP-5b: Drive gone inside the grace window → 403 wins over the replay; the family stays live", async (t) => {
  freezeClock(t);
  const first = await signedIn();
  const second = JSON.parse((await refresh(first.refresh_token)).body).data as TokenPair;
  mock.timers.tick(10_000);
  userOverrides = { googleRefreshToken: null };
  assertDesktopError(await refresh(first.refresh_token), 403, "DRIVE_GRANT_REVOKED");
  assert.ok(refreshTokens.every((r) => r.revokedAt === null));
  assert.equal((await me(second.access_token)).statusCode, 200);
});

test("DEP-5b: reuse of an expired or no-longer-company rotated token still revokes the family", async (t) => {
  freezeClock(t);
  for (const why of ["expired", "non-company"] as const) {
    const first = await signedIn();
    const second = JSON.parse((await refresh(first.refresh_token)).body).data as TokenPair;
    mock.timers.tick(61_000);
    if (why === "expired") rowOf(first.refresh_token)!.expiresAt = new Date(Date.now() - 1000);
    else userOverrides = { email: "employee@gmail.com" };

    assertDesktopError(await refresh(first.refresh_token), 400, "INVALID_GRANT");
    userOverrides = {};
    assertDesktopError(await me(second.access_token), 401, "TOKEN_REVOKED");
    assertDesktopError(await refresh(second.refresh_token), 400, "INVALID_GRANT");
  }
});
