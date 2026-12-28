import { test } from "node:test";
import assert from "node:assert/strict";
import { envSchema } from "./envSchema.js";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/x",
  JWT_SECRET: "a".repeat(32),
  NODE_ENV: "production",
  COMPANY_EMAIL_DOMAINS: "example.com",
  GOOGLE_TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"),
};
const keys = {
  AWS_ACCESS_KEY_ID: "k",
  AWS_SECRET_ACCESS_KEY: "s",
  AWS_S3_BUCKET: "b",
  OPENAI_API_KEY: "o",
  ANTHROPIC_API_KEY: "a",
};

test("all keys set parses", () => {
  assert.equal(envSchema.safeParse({ ...base, ...keys }).success, true);
});

test("S3 and AI keys are optional in production", () => {
  assert.equal(envSchema.safeParse(base).success, true);
  assert.equal(envSchema.safeParse({ ...base, APP_ENV: "production" }).success, true);
});

test("each AI key is optional on its own", () => {
  const { OPENAI_API_KEY: _o, ANTHROPIC_API_KEY: _a, ...s3 } = keys;
  assert.equal(envSchema.safeParse({ ...base, ...s3 }).success, true);
  assert.equal(envSchema.safeParse({ ...base, OPENAI_API_KEY: "o" }).success, true);
});

test("blank optional keys count as unset", () => {
  const blank = {
    AWS_ACCESS_KEY_ID: "",
    AWS_SECRET_ACCESS_KEY: " ",
    AWS_S3_BUCKET: "",
    CLOUDFRONT_DOMAIN: "",
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  };
  const r = envSchema.safeParse({ ...base, ...blank });
  assert.equal(r.success, true);
  if (r.success) {
    assert.equal(r.data.AWS_ACCESS_KEY_ID, undefined);
    assert.equal(r.data.OPENAI_API_KEY, undefined);
    assert.equal(r.data.CLOUDFRONT_DOMAIN, undefined);
  }
});

test("half-configured S3 refuses, naming the missing keys", () => {
  const r = envSchema.safeParse({ ...base, AWS_S3_BUCKET: "b" });
  assert.equal(r.success, false);
  if (!r.success) {
    assert.deepEqual(
      r.error.issues.map((i) => [i.path[0], i.message]),
      [
        ["AWS_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID is required when S3 is configured"],
        ["AWS_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY is required when S3 is configured"],
      ]
    );
  }
});

test("staging: S3 and AI keys are optional", () => {
  const r = envSchema.safeParse({ ...base, APP_ENV: "staging" });
  assert.equal(r.success, true);
});

test("COMPANY_EMAIL_DOMAINS parses into a normalized list", () => {
  const r = envSchema.safeParse({
    ...base,
    ...keys,
    COMPANY_EMAIL_DOMAINS: " Example.Com , b.io ",
  });
  assert.equal(r.success, true);
  if (r.success) assert.deepEqual(r.data.COMPANY_EMAIL_DOMAINS, ["example.com", "b.io"]);
});

test("COMPANY_EMAIL_DOMAINS unset or empty is allowed: sign-in is then open", () => {
  const { COMPANY_EMAIL_DOMAINS: _omit, ...noDomains } = base;
  for (const env of [
    { ...noDomains, ...keys },
    { ...noDomains, ...keys, NODE_ENV: "development" },
    { ...noDomains, APP_ENV: "staging" },
    { ...base, ...keys, COMPANY_EMAIL_DOMAINS: "" },
    { ...base, ...keys, COMPANY_EMAIL_DOMAINS: " , " },
  ]) {
    const r = envSchema.safeParse(env);
    assert.equal(r.success, true);
    if (r.success) assert.deepEqual(r.data.COMPANY_EMAIL_DOMAINS, []);
  }
});

test("GOOGLE_TOKEN_KEY missing or not 32 base64 bytes refuses, naming the key", () => {
  const { GOOGLE_TOKEN_KEY: _omit, ...noKey } = base;
  for (const env of [
    { ...noKey, ...keys },
    { ...noKey, APP_ENV: "staging" },
    { ...base, ...keys, GOOGLE_TOKEN_KEY: "" },
    { ...base, ...keys, GOOGLE_TOKEN_KEY: Buffer.alloc(16).toString("base64") },
    { ...base, ...keys, GOOGLE_TOKEN_KEY: Buffer.alloc(33).toString("base64") },
    { ...base, ...keys, GOOGLE_TOKEN_KEY: "not base64 at all, but 44 characters long!!" },
  ]) {
    const r = envSchema.safeParse(env);
    assert.equal(r.success, false);
    if (!r.success) {
      assert.deepEqual(r.error.issues.map((i) => i.path[0]), ["GOOGLE_TOKEN_KEY"]);
    }
  }
});
