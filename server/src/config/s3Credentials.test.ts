import { test } from "node:test";
import assert from "node:assert/strict";
import { s3Credentials } from "./s3Credentials.js";

test("configured: returns explicit static credentials", () => {
  const creds = s3Credentials({
    AWS_ACCESS_KEY_ID: "k",
    AWS_SECRET_ACCESS_KEY: "s",
    AWS_S3_BUCKET: "b",
  });
  assert.deepEqual(creds, { accessKeyId: "k", secretAccessKey: "s" });
});

test("unconfigured: provider rejects, never falls back to default chain", async () => {
  for (const vars of [{}, { AWS_ACCESS_KEY_ID: "k", AWS_SECRET_ACCESS_KEY: "s" }]) {
    const creds = s3Credentials(vars);
    assert.equal(typeof creds, "function");
    await assert.rejects(
      (creds as () => Promise<unknown>)(),
      /S3 is not configured in this environment/
    );
  }
});
