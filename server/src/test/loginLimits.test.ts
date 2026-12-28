// Step 4 security: wrong passwords are limited (sign-in, password change,
// share-page passwords)
import {
  buildApp,
  stubPrisma,
  stubActivityLog,
  signToken,
  bearer,
  sameWorkspaceUsers,
  videoRow,
} from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import authRoutes from "../modules/auth/auth.routes.js";
import sharingRoutes from "../modules/sharing/sharing.routes.js";
import { AttemptLimiter } from "../lib/attemptLimiter.js";
import { env } from "../config/env.js";

const app = await buildApp(authRoutes, sharingRoutes);
after(() => app.close());

const DOMAIN = env.COMPANY_EMAIL_DOMAINS[0]!;
const RIGHT = "the right long password";
const HASH = await bcrypt.hash(RIGHT, 4);

beforeEach(() => {
  stubActivityLog();
  stubPrisma("viewerAccessLog", { findFirst: async () => null, create: async () => ({}) });
});

// ─── The limiter itself ─────────────────────────────────────────────────────

test("limiter: blocks at the limit, for the rest of the window only", () => {
  let now = 0;
  const limiter = new AttemptLimiter(3, 1000, () => now);
  for (let i = 0; i < 3; i++) {
    assert.equal(limiter.retryAfterMs("k"), 0);
    limiter.fail("k");
  }
  assert.equal(limiter.retryAfterMs("k"), 1000);
  assert.equal(limiter.retryAfterMs("other"), 0);
  now = 400;
  assert.equal(limiter.retryAfterMs("k"), 600);
  now = 1000;
  assert.equal(limiter.retryAfterMs("k"), 0);
  limiter.fail("k");
  assert.equal(limiter.retryAfterMs("k"), 0, "a new window starts at 1");
});

test("limiter: a success clears the count", () => {
  const limiter = new AttemptLimiter(2, 1000, () => 0);
  limiter.fail("k");
  limiter.reset("k");
  limiter.fail("k");
  assert.equal(limiter.retryAfterMs("k"), 0);
});

// ─── Sign-in ────────────────────────────────────────────────────────────────

function useAccount(email: string) {
  const lookups = { count: 0 };
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { email?: string } }) => {
      if (!where.email) return { disabledAt: null };
      lookups.count += 1;
      return {
        id: "u-" + email,
        email,
        name: "Member",
        password: HASH,
        avatar: null,
        role: "MEMBER",
        workspaceId: "ws-1",
        disabledAt: null,
        mustChangePassword: false,
      };
    },
    findMany: sameWorkspaceUsers(),
  });
  return lookups;
}

function login(email: string, password: string, remoteAddress = "10.0.0.1") {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress,
    payload: { email, password },
  });
}

test("sign-in: the 6th try after 5 wrong passwords is refused, even the right one", async () => {
  const email = `locked@${DOMAIN}`;
  const lookups = useAccount(email);
  for (let i = 0; i < 5; i++) {
    assert.equal((await login(email, "wrong guess")).statusCode, 401);
  }
  const blocked = await login(email, RIGHT);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.json().code, "TOO_MANY_ATTEMPTS");
  assert.ok(Number(blocked.headers["retry-after"]) > 0);
  assert.equal(lookups.count, 5, "a blocked try never reaches the password check");
  // Upper case does not open a new counter
  assert.equal((await login(`LOCKED@${DOMAIN.toUpperCase()}`, RIGHT)).statusCode, 429);
});

test("sign-in: a right password clears the account's count", async () => {
  const email = `forgetful@${DOMAIN}`;
  useAccount(email);
  for (let i = 0; i < 4; i++) await login(email, "wrong guess", "10.0.0.2");
  assert.equal((await login(email, RIGHT, "10.0.0.2")).statusCode, 200);
  for (let i = 0; i < 4; i++) {
    assert.equal((await login(email, "wrong guess", "10.0.0.2")).statusCode, 401);
  }
});

test("sign-in: one address trying many accounts is stopped after 20", async () => {
  for (let i = 0; i < 20; i++) {
    const email = `spray${i}@${DOMAIN}`;
    useAccount(email);
    assert.equal((await login(email, "wrong guess", "10.0.0.3")).statusCode, 401);
  }
  useAccount(`spray-last@${DOMAIN}`);
  assert.equal((await login(`spray-last@${DOMAIN}`, RIGHT, "10.0.0.3")).statusCode, 429);
  // Another address is not affected
  assert.equal((await login(`spray-last@${DOMAIN}`, RIGHT, "10.0.0.4")).statusCode, 200);
});

// ─── Password change ────────────────────────────────────────────────────────

test("password change: 5 wrong current passwords, then 429", async () => {
  stubPrisma("user", {
    findUnique: async ({ select }: { select?: Record<string, boolean> }) =>
      select?.password ? { email: `pc@${DOMAIN}`, password: HASH } : { disabledAt: null },
    findMany: sameWorkspaceUsers(),
    update: async () => ({}),
  });
  const headers = bearer(signToken(app, { id: "pc-user", email: `pc@${DOMAIN}` }));
  const change = (currentPassword: string) =>
    app.inject({
      method: "PUT",
      url: "/api/auth/password",
      headers,
      payload: { currentPassword, newPassword: "another long passphrase" },
    });
  for (let i = 0; i < 5; i++) {
    assert.equal((await change("wrong guess")).statusCode, 400);
  }
  assert.equal((await change(RIGHT)).statusCode, 429);
});

// ─── Share-page passwords ───────────────────────────────────────────────────

test("share password: 10 wrong guesses from one address, then 429", async () => {
  const video = videoRow({
    id: "limit-video",
    shareId: "share-limit",
    visibility: "PASSWORD",
    password: HASH,
  });
  stubPrisma("video", {
    findUnique: async ({ where }: { where: { shareId?: string; id?: string } }) =>
      where.shareId === "share-limit" || where.id === "limit-video" ? video : null,
  });
  const open = (password: string, remoteAddress = "10.0.0.5") =>
    app.inject({
      method: "GET",
      url: `/api/share/share-limit?password=${encodeURIComponent(password)}`,
      remoteAddress,
    });
  for (let i = 0; i < 10; i++) {
    assert.equal((await open("wrong guess")).statusCode, 401);
  }
  const blocked = await open(RIGHT);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.json().code, "TOO_MANY_ATTEMPTS");
  // Someone else who has the password still gets in
  assert.equal((await open(RIGHT, "10.0.0.6")).statusCode, 200);
});
