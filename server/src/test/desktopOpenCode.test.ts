// DEP-6 desktop open code: mint (Bearer) and exchange (public) for a web
// session. Prisma delegates are in-memory; the app logs into a captured
// stream so the tests can prove the plain code never reaches a log line.
import "./setupEnv.js";
import { bearer, signToken, stubActivityLog, stubPrisma } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import Fastify from "fastify";
import type { FastifyRequest } from "fastify";
import authPlugin from "../plugins/auth.js";
import desktopRoutes from "../modules/desktop/desktop.routes.js";
import { hashToken } from "../modules/desktop/desktopAuth.js";

// Everything the app logs, as written
let logged = "";
const logStream = new Writable({
  write(chunk, _enc, callback) {
    logged += chunk.toString();
    callback();
  },
});

const app = Fastify({
  logger: {
    level: "info",
    stream: logStream,
    // The same serializer src/index.ts uses: paths only, no query string
    serializers: {
      req: (req: FastifyRequest) => ({
        method: req.method,
        url: req.url.split("?")[0],
        remoteAddress: req.ip,
      }),
    },
  },
});
await app.register(authPlugin);
await app.register(desktopRoutes);
await app.ready();
after(() => app.close());

const USER_A = "user-1";
const USER_B = "user-2";

interface VideoRow {
  id: string;
  userId: string;
  idempotencyKey: string | null;
}

interface OpenCodeRow {
  id: string;
  codeHash: string;
  userId: string;
  videoId: string;
  expiresAt: Date;
  usedAt: Date | null;
}

let videos: VideoRow[] = [];
let openCodes: OpenCodeRow[] = [];
// Merged into the stored user (email no longer company)
let userOverrides: Record<string, unknown> = {};

function user(id: string) {
  return {
    id,
    email: `${id}@example.com`,
    name: `Name ${id}`,
    avatar: null,
    role: "MEMBER",
    workspaceId: "ws-1",
    ...userOverrides,
  };
}

function addVideo(over: Partial<VideoRow> = {}): VideoRow {
  const row: VideoRow = {
    id: randomUUID(),
    userId: USER_A,
    idempotencyKey: randomUUID(),
    ...over,
  };
  videos.push(row);
  return row;
}

// Deleting a video cascades to its codes, as the foreign key does
function deleteVideo(id: string) {
  videos = videos.filter((v) => v.id !== id);
  openCodes = openCodes.filter((c) => c.videoId !== id);
}

beforeEach(() => {
  videos = [];
  openCodes = [];
  userOverrides = {};
  logged = "";

  stubPrisma("video", {
    findUnique: async ({ where }: { where: { id: string } }) =>
      videos.find((v) => v.id === where.id) ?? null,
  });
  stubPrisma("desktopOpenCode", {
    create: async ({ data }: { data: Omit<OpenCodeRow, "id" | "usedAt"> }) => {
      const row = { id: `oc-${openCodes.length}`, usedAt: null, ...data };
      openCodes.push(row);
      return row;
    },
    // One synchronous check-and-set, like the single SQL UPDATE; honours the
    // real `where`, so a query that drops `usedAt` or `expiresAt` is caught
    updateMany: async ({
      where,
      data,
    }: {
      where: { codeHash: string; usedAt?: null; expiresAt?: { gt: Date } };
      data: { usedAt: Date };
    }) => {
      const row = openCodes.find(
        (c) =>
          c.codeHash === where.codeHash &&
          (!("usedAt" in where) || c.usedAt === where.usedAt) &&
          (!where.expiresAt || c.expiresAt.getTime() > where.expiresAt.gt.getTime())
      );
      if (!row) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
    findUnique: async ({ where }: { where: { codeHash: string } }) => {
      const row = openCodes.find((c) => c.codeHash === where.codeHash);
      return row ? { ...row, user: user(row.userId) } : null;
    },
  });
  stubActivityLog();
  stubPrisma("desktopRefreshToken", {
    findMany: async ({ where }: { where: { familyId: string } }) =>
      where.familyId.startsWith("fam-")
        ? [{ revokedAt: null, expiresAt: new Date(Date.now() + 86_400_000) }]
        : [],
  });
});

// ─── Helpers ────────────────────────────────────────────────────────────────

function desktopToken(userId = USER_A, claims: Record<string, unknown> = {}) {
  return app.jwt.desktop.sign({
    id: userId,
    email: `${userId}@example.com`,
    role: "MEMBER",
    workspaceId: "ws-1",
    fam: `fam-${userId}`,
    typ: "desktop",
    ...claims,
  } as never);
}

function mint(body: unknown, headers: Record<string, string> = bearer(desktopToken())) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/open-codes",
    headers,
    payload: body as never,
  });
}

function exchange(body: unknown) {
  return app.inject({
    method: "POST",
    url: "/api/desktop/open-codes/exchange",
    payload: body as never,
  });
}

async function mintCode(videoId: string, userId = USER_A): Promise<string> {
  const res = await mint({ video_id: videoId }, bearer(desktopToken(userId)));
  assert.equal(res.statusCode, 201, res.body);
  return new URL(JSON.parse(res.body).data.open_url).searchParams.get("code") as string;
}

function assertDesktopError(res: { statusCode: number; body: string }, status: number, code: string) {
  assert.equal(res.statusCode, status, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, false);
  assert.equal(body.data, null);
  assert.equal(body.code, code);
}

// ─── Mint ───────────────────────────────────────────────────────────────────

test("DEP-6 mint: own desktop video → 201 open_url + expires_in, only the hash stored", async () => {
  const v = addVideo();
  const before = Date.now();
  const res = await mint({ video_id: v.id });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(res.headers["cache-control"], "no-store");
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, true);
  assert.equal(body.error, null);
  assert.equal(body.code, null);
  assert.equal(body.data.expires_in, 60);
  assert.match(body.data.open_url, /^http:\/\/web\.test\/desktop\/open\?code=[A-Za-z0-9_-]{43}$/);

  const code = new URL(body.data.open_url).searchParams.get("code") as string;
  assert.equal(openCodes.length, 1);
  const row = openCodes[0]!;
  assert.equal(row.codeHash, hashToken(code));
  assert.notEqual(row.codeHash, code);
  assert.equal(row.userId, USER_A);
  assert.equal(row.videoId, v.id);
  assert.equal(row.usedAt, null);
  // The TTL: 60 s from now
  const ttl = row.expiresAt.getTime() - before;
  assert.ok(ttl >= 60_000 && ttl < 62_000, `ttl ${ttl}`);
  assert.ok(!JSON.stringify(row).includes(code));
});

test("DEP-6 mint: other user's, web-created, unknown, malformed or missing id → 404 VIDEO_NOT_FOUND", async () => {
  const others = addVideo({ userId: USER_B });
  const web = addVideo({ idempotencyKey: null });
  for (const body of [
    { video_id: others.id },
    { video_id: web.id },
    { video_id: randomUUID() },
    { video_id: "not-a-uuid" },
    { video_id: 42 },
    {},
    undefined,
  ]) {
    assertDesktopError(await mint(body), 404, "VIDEO_NOT_FOUND");
  }
  assert.equal(openCodes.length, 0);
});

test("DEP-6 mint: none / web JWT / expired token → 401", async () => {
  const v = addVideo();
  const body = { video_id: v.id };
  assertDesktopError(await mint(body, {}), 401, "TOKEN_REVOKED");
  assertDesktopError(await mint(body, bearer(signToken(app))), 401, "TOKEN_REVOKED");
  const expired = desktopToken(USER_A, { iat: Math.floor(Date.now() / 1000) - 7200 });
  assertDesktopError(await mint(body, bearer(expired)), 401, "TOKEN_EXPIRED");
  assert.equal(openCodes.length, 0);
});

// ─── Exchange ───────────────────────────────────────────────────────────────

test("DEP-6 exchange: fresh code → 200 {token, user, video_id}; token is a web JWT for the minter", async () => {
  const v = addVideo();
  const code = await mintCode(v.id);
  const res = await exchange({ code });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.headers["cache-control"], "no-store");
  const body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body).sort(), ["code", "data", "error", "success"]);
  assert.equal(body.success, true);
  assert.equal(body.error, null);
  assert.equal(body.code, null);
  assert.deepEqual(Object.keys(body.data).sort(), ["token", "user", "video_id"]);
  assert.equal(body.data.video_id, v.id);
  assert.deepEqual(body.data.user, {
    id: USER_A,
    email: "user-1@example.com",
    name: "Name user-1",
    avatar: null,
    role: "MEMBER",
    // The stub user has no setting of their own: the narrow fallback
    defaultVisibility: "WORKSPACE",
    workspaceId: "ws-1",
    hasPassword: false,
    mustChangePassword: false,
  });

  // A web token: the web key verifies it, the desktop key does not
  const claims = app.jwt.verify<Record<string, unknown>>(body.data.token);
  assert.equal(claims.id, USER_A);
  assert.equal(claims.email, "user-1@example.com");
  assert.equal(claims.typ, undefined);
  assert.equal(claims.fam, undefined);
  assert.throws(() => app.jwt.desktop.verify(body.data.token));
  // Default web expiry (same as email login), not a short desktop one
  const login = app.jwt.verify<Record<string, number>>(signToken(app));
  assert.equal((claims.exp as number) - (claims.iat as number), login.exp! - login.iat!);
  assert.ok(openCodes[0]!.usedAt);
});

test("DEP-6 exchange: the landing video comes only from the code's row", async () => {
  const first = addVideo();
  const second = addVideo();
  const code = await mintCode(first.id);
  const res = await exchange({ code, video_id: second.id, redirect: "https://evil.example" });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).data.video_id, first.id);
});

test("DEP-6 exchange: replay → 400 OPEN_CODE_INVALID", async () => {
  const code = await mintCode(addVideo().id);
  assert.equal((await exchange({ code })).statusCode, 200);
  assertDesktopError(await exchange({ code }), 400, "OPEN_CODE_INVALID");
});

test("DEP-6 exchange: two racing exchanges → exactly one 200", async () => {
  const code = await mintCode(addVideo().id);
  const results = await Promise.all([exchange({ code }), exchange({ code }), exchange({ code })]);
  const codes = results.map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [200, 400, 400]);
  for (const r of results.filter((x) => x.statusCode === 400)) {
    assertDesktopError(r, 400, "OPEN_CODE_INVALID");
  }
});

test("DEP-6 exchange: a code older than 60 s → 400 OPEN_CODE_INVALID", async () => {
  const code = await mintCode(addVideo().id);
  // Backdate: the minted TTL is exactly 60 s from creation
  openCodes[0]!.expiresAt = new Date(Date.now() - 1);
  assertDesktopError(await exchange({ code }), 400, "OPEN_CODE_INVALID");
  // Rejected by the claim itself, so the row was never marked used
  assert.equal(openCodes[0]!.usedAt, null);
});

test("DEP-6 exchange: video deleted after mint → 400 OPEN_CODE_INVALID", async () => {
  const v = addVideo();
  const code = await mintCode(v.id);
  deleteVideo(v.id);
  assertDesktopError(await exchange({ code }), 400, "OPEN_CODE_INVALID");
});

test("DEP-6 exchange: missing, non-string, empty, oversized, unknown code or bad body → 400 OPEN_CODE_INVALID", async () => {
  await mintCode(addVideo().id);
  for (const body of [{}, { code: 42 }, { code: null }, { code: ["a"] }, { code: "" }, { code: "x".repeat(5000) }, { code: "unknown-code" }, undefined]) {
    assertDesktopError(await exchange(body), 400, "OPEN_CODE_INVALID");
  }
  // Unparseable JSON is just another bad code
  const res = await app.inject({
    method: "POST",
    url: "/api/desktop/open-codes/exchange",
    headers: { "content-type": "application/json" },
    payload: "{not json",
  });
  assertDesktopError(res, 400, "OPEN_CODE_INVALID");
  assert.equal(openCodes[0]!.usedAt, null);
});

test("DEP-6 exchange: user no longer a company account → 403, and the code stays burned", async () => {
  const code = await mintCode(addVideo().id);
  userOverrides = { email: "user-1@gmail.com" };
  const res = await exchange({ code });
  assertDesktopError(res, 403, "COMPANY_ACCOUNT_REQUIRED");
  assert.ok(!res.body.includes("token"));
  // Even once the account is fine again, the same code is spent
  userOverrides = {};
  assertDesktopError(await exchange({ code }), 400, "OPEN_CODE_INVALID");
});

test("DEP-6 exchange: a code is bound to the minter, not to whoever redeems it", async () => {
  const code = await mintCode(addVideo({ userId: USER_B }).id, USER_B);
  const res = await exchange({ code });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).data.user.id, USER_B);
});

// ─── Logs ───────────────────────────────────────────────────────────────────

test("DEP-6 logs: the plain code never appears while minting or exchanging", async () => {
  const v = addVideo();
  const code = await mintCode(v.id);
  // Even a hit on the page's own URL shape or a refused exchange stays clean
  await exchange({ code: "unknown-code-value" });
  const ok = await exchange({ code });
  assert.equal(ok.statusCode, 200);
  await exchange({ code });
  // Sanity: the logger is live and saw these requests
  assert.ok(logged.includes("/api/desktop/open-codes/exchange"), logged);
  assert.ok(logged.includes("incoming request"));
  assert.ok(!logged.includes(code), "plain code leaked into the logs");
  assert.ok(!logged.includes("unknown-code-value"));
  assert.ok(!logged.includes(JSON.parse(ok.body).data.token));
});
