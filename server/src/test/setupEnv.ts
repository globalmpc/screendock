// Import this FIRST in any test that loads app modules: config/env.ts
// validates process.env on import. The database URL points at a closed port
// so an un-stubbed Prisma call fails fast instead of touching a real DB.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Each test process gets its own empty media cache, removed on exit
const mediaCacheDir = mkdtempSync(join(tmpdir(), "screendock-test-cache-"));
process.on("exit", () => rmSync(mediaCacheDir, { recursive: true, force: true }));

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:1/screendock_test",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters",
  // Fixed so stored test tokens decrypt across files (32 bytes, base64)
  GOOGLE_TOKEN_KEY: "b3Blbmxvb20tdGVzdC1nb29nbGUtdG9rZW4ta2V5ISE=",
  COMPANY_EMAIL_DOMAINS: "example.com",
  // Placeholders: Google is "set up" in tests unless a test removes them
  GOOGLE_CLIENT_ID: "test-client-id",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  CLIENT_URL: "http://web.test",
  SERVER_URL: "http://api.test",
  AWS_ACCESS_KEY_ID: "test-key",
  AWS_SECRET_ACCESS_KEY: "test-secret",
  AWS_S3_BUCKET: "test-bucket",
  OPENAI_API_KEY: "sk-test",
  ANTHROPIC_API_KEY: "sk-ant-test",
  MEDIA_CACHE_DIR: mediaCacheDir,
});
delete process.env.APP_ENV;
delete process.env.CLOUDFRONT_DOMAIN;

