// A company server (COMPANY_EMAIL_DOMAINS set): nobody can sign up on their
// own, because the server cannot prove who owns a typed company email
import { buildApp, stubActivityLog, stubPrisma } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import authRoutes from "../modules/auth/auth.routes.js";
import googleAuthRoutes from "../modules/google-auth/googleAuth.routes.js";
import { env } from "../config/env.js";

const app = await buildApp(authRoutes, googleAuthRoutes);
after(() => app.close());

let touched = 0;
beforeEach(() => {
  stubActivityLog();
  touched = 0;
  const touch = async () => {
    touched += 1;
    return null;
  };
  stubPrisma("user", { findUnique: touch, create: touch });
  stubPrisma("workspace", { findFirst: touch, create: touch });
});

test("company server: the web app is told sign-up is off", async () => {
  assert.ok(env.COMPANY_EMAIL_DOMAINS.length > 0);
  const res = await app.inject({ method: "GET", url: "/api/auth/providers" });
  assert.equal(res.json().data.signUp, false);
});

test("company server: sign-up is refused, even for a company email, and nothing is created", async () => {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      name: "Sam",
      email: `sam@${env.COMPANY_EMAIL_DOMAINS[0]}`,
      password: "a long enough passphrase",
    },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, "REGISTRATION_DISABLED");
  assert.equal(touched, 0);
});
