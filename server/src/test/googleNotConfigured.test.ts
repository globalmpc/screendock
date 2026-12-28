// A server without the Google keys (an S3-only setup): people sign in with
// email and password, and nothing sends them to Google
import {
  LOGIN_CHALLENGE,
  bearer,
  buildApp,
  signToken,
  stubActivityLog,
  stubPrisma,
} from "./harness.js";
import { test, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import authRoutes from "../modules/auth/auth.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import { isGoogleConfigured } from "../lib/googleConfig.js";
import { resetUserStatusCache } from "../lib/accountStatus.js";

const app = await buildApp(authRoutes, googleAuthRoutes);
after(() => app.close());

const KEYS = {
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
};

function removeGoogleKeys() {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
}

beforeEach(() => {
  stubActivityLog();
  resetUserStatusCache();
});
afterEach(() => {
  Object.assign(process.env, KEYS);
});

test("isGoogleConfigured: both keys are needed, blanks do not count", () => {
  assert.equal(isGoogleConfigured({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }), true);
  assert.equal(isGoogleConfigured({}), false);
  assert.equal(isGoogleConfigured({ GOOGLE_CLIENT_ID: "id" }), false);
  assert.equal(isGoogleConfigured({ GOOGLE_CLIENT_SECRET: "secret" }), false);
  assert.equal(isGoogleConfigured({ GOOGLE_CLIENT_ID: "  ", GOOGLE_CLIENT_SECRET: "secret" }), false);
  assert.equal(isGoogleConfigured({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "" }), false);
});

test("GET /api/auth/providers is public and follows the Google keys", async () => {
  const withKeys = await app.inject({ method: "GET", url: "/api/auth/providers" });
  assert.equal(withKeys.statusCode, 200);
  assert.equal(withKeys.json().data.google, true);

  removeGoogleKeys();
  const without = await app.inject({ method: "GET", url: "/api/auth/providers" });
  assert.equal(without.statusCode, 200);
  assert.equal(without.json().data.google, false);
});

test("no Google keys: the Google sign-in address goes back to the sign-in page, not to Google", async () => {
  removeGoogleKeys();
  const res = await app.inject({
    method: "GET",
    url: `/api/auth/google/login?returnTo=/share/abc&cc=${LOGIN_CHALLENGE}`,
  });
  assert.equal(res.statusCode, 302);
  const location = new URL(res.headers.location as string);
  assert.equal(location.origin, "http://web.test");
  assert.equal(location.pathname, "/login");
  assert.match(location.searchParams.get("error") ?? "", /not set up on this server/);
  // The way back to the shared video survives, for the password sign-in
  assert.equal(location.searchParams.get("returnTo"), "/share/abc");
});

test("with Google keys the same address still goes to Google", async () => {
  const res = await app.inject({
    method: "GET",
    url: `/api/auth/google/login?cc=${LOGIN_CHALLENGE}`,
  });
  assert.equal(res.statusCode, 302);
  assert.equal(new URL(res.headers.location as string).hostname, "accounts.google.com");
});

test("no Google keys: connecting Google Drive is refused with a clear reason", async () => {
  removeGoogleKeys();
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/google/connect-url",
    headers: bearer(signToken(app)),
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().code, "GOOGLE_NOT_CONFIGURED");
  assert.equal(res.json().data, null);
});

test("no Google keys: the storage status tells the web app to hide Google Drive", async () => {
  removeGoogleKeys();
  stubPrisma("user", {
    findUnique: async () => ({
      disabledAt: null,
      googleAccessToken: null,
      googleRefreshToken: null,
      googleDriveFolder: null,
    }),
  });
  const res = await app.inject({
    method: "GET",
    url: "/api/auth/google/status",
    headers: bearer(signToken(app)),
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().data.googleConfigured, false);
  assert.equal(res.json().data.connected, false);
});

test("no Google keys: email and password sign-in still works", async () => {
  removeGoogleKeys();
  const password = "correct horse battery";
  const user = {
    id: "u-1",
    email: "admin@example.com",
    name: "Admin",
    role: "ADMIN",
    workspaceId: "ws-1",
    password: await bcrypt.hash(password, 4),
    avatar: null,
    disabledAt: null,
    mustChangePassword: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  stubPrisma("user", {
    findUnique: async () => user,
    findFirst: async () => user,
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: user.email, password },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(res.json().data.token);
});
