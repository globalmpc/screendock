import "../test/setupEnv.js";
import { test, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { env } from "../config/env.js";
import {
  encryptGoogleToken,
  encryptLegacyGoogleTokens,
  googleTokenData,
  isEncryptedGoogleToken,
  isReadableGoogleToken,
  readGoogleTokenColumn,
  readGoogleTokens,
} from "./googleTokens.js";

const ACCESS = "ya29.a0-access-token-value";
const REFRESH = "1//0g-refresh-token-value";

// Captures console.error lines; a test asserts no token value reaches them
function captureErrors(t: TestContext): string[] {
  const lines: string[] = [];
  mock.method(console, "error", (...args: unknown[]) => lines.push(args.map(String).join(" ")));
  t.after(() => mock.restoreAll());
  return lines;
}

function withKey(t: TestContext, key: string) {
  const original = env.GOOGLE_TOKEN_KEY;
  env.GOOGLE_TOKEN_KEY = key;
  t.after(() => {
    env.GOOGLE_TOKEN_KEY = original;
  });
}

function assertNoSecrets(lines: string[], ...secrets: string[]) {
  for (const line of lines) {
    for (const secret of secrets) assert.ok(!line.includes(secret), "log leaked a token value");
  }
}

test("round trip: both columns stored as v1:, read back to the originals", () => {
  const data = googleTokenData("user-1", { accessToken: ACCESS, refreshToken: REFRESH });
  assert.match(data.googleAccessToken!, /^v1:[\w-]{16}:[\w-]{22}:[\w-]+$/);
  assert.ok(isEncryptedGoogleToken(data.googleRefreshToken));
  assert.ok(!data.googleAccessToken!.includes(ACCESS));
  assert.deepEqual(readGoogleTokens("user-1", data), { accessToken: ACCESS, refreshToken: REFRESH });
});

test("a null refresh token stays null", () => {
  const data = googleTokenData("user-1", { accessToken: ACCESS, refreshToken: null });
  assert.equal(data.googleRefreshToken, null);
  assert.deepEqual(readGoogleTokens("user-1", data), { accessToken: ACCESS, refreshToken: null });
});

test("a random IV per write: the same token encrypts differently each time", () => {
  const a = encryptGoogleToken("user-1", "googleAccessToken", ACCESS);
  const b = encryptGoogleToken("user-1", "googleAccessToken", ACCESS);
  assert.notEqual(a, b);
  assert.notEqual(a.split(":")[1], b.split(":")[1]);
});

test("AAD: a value copied to another user or column does not decrypt → not connected", (t) => {
  const errors = captureErrors(t);
  const a = googleTokenData("user-a", { accessToken: ACCESS, refreshToken: REFRESH });
  // User A's ciphertext in user B's row
  assert.equal(readGoogleTokens("user-b", a), null);
  // Access and refresh swapped within one row
  assert.equal(
    readGoogleTokens("user-a", {
      googleAccessToken: a.googleRefreshToken,
      googleRefreshToken: a.googleAccessToken,
    }),
    null
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0]!, /user user-b \(googleAccessToken\)/);
  assertNoSecrets(errors, ACCESS, REFRESH, a.googleAccessToken!, a.googleRefreshToken!);
});

test("a failure in the refresh column names that column", (t) => {
  const errors = captureErrors(t);
  const a = googleTokenData("user-a", { accessToken: ACCESS, refreshToken: REFRESH });
  const other = googleTokenData("user-b", { accessToken: ACCESS, refreshToken: REFRESH });
  assert.equal(
    readGoogleTokens("user-a", {
      googleAccessToken: a.googleAccessToken,
      googleRefreshToken: other.googleRefreshToken,
    }),
    null
  );
  assert.match(errors[0]!, /user user-a \(googleRefreshToken\)/);
});

test("tampering with the ciphertext, tag or IV → not connected", (t) => {
  const errors = captureErrors(t);
  const stored = encryptGoogleToken("user-1", "googleAccessToken", ACCESS);
  const [prefix, iv, tag, ct] = stored.split(":");
  const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
  for (const bad of [
    [prefix, iv, tag, flip(ct!)],
    [prefix, iv, flip(tag!), ct],
    [prefix, flip(iv!), tag, ct],
    [prefix, iv, tag],
    [prefix, iv!.slice(2), tag, ct],
  ]) {
    assert.equal(
      readGoogleTokens("user-1", { googleAccessToken: bad.join(":"), googleRefreshToken: null }),
      null
    );
  }
  assert.equal(errors.length, 5);
  assertNoSecrets(errors, ACCESS, stored);
});

test("wrong key → not connected, logged without values", (t) => {
  const errors = captureErrors(t);
  const data = googleTokenData("user-1", { accessToken: ACCESS, refreshToken: REFRESH });
  withKey(t, Buffer.alloc(32, 9).toString("base64"));
  assert.equal(readGoogleTokens("user-1", data), null);
  assert.equal(errors.length, 1);
  assertNoSecrets(errors, ACCESS, REFRESH, data.googleAccessToken!);
});

test("legacy plain text is read as is; a mixed row reads both", () => {
  assert.deepEqual(
    readGoogleTokens("user-1", { googleAccessToken: ACCESS, googleRefreshToken: REFRESH }),
    { accessToken: ACCESS, refreshToken: REFRESH }
  );
  assert.deepEqual(
    readGoogleTokens("user-1", {
      googleAccessToken: encryptGoogleToken("user-1", "googleAccessToken", ACCESS),
      googleRefreshToken: REFRESH,
    }),
    { accessToken: ACCESS, refreshToken: REFRESH }
  );
});

test("null: no row or no access token → not connected, nothing logged", (t) => {
  const errors = captureErrors(t);
  assert.equal(readGoogleTokens("user-1", null), null);
  assert.equal(readGoogleTokens("user-1", undefined), null);
  assert.equal(readGoogleTokens("user-1", { googleAccessToken: null, googleRefreshToken: REFRESH }), null);
  assert.deepEqual(googleTokenData("user-1", { accessToken: null, refreshToken: null }), {
    googleAccessToken: null,
    googleRefreshToken: null,
  });
  assert.equal(errors.length, 0);
});

test("a key that doesn't decode to 32 bytes refuses to encrypt, naming GOOGLE_TOKEN_KEY only", (t) => {
  const shortKey = Buffer.alloc(16, 1).toString("base64");
  withKey(t, shortKey);
  assert.throws(
    () => encryptGoogleToken("user-1", "googleAccessToken", ACCESS),
    (err: Error) =>
      /GOOGLE_TOKEN_KEY/.test(err.message) && !err.message.includes(shortKey) && !err.message.includes(ACCESS)
  );
});

test("isEncryptedGoogleToken: only the v1: prefix", () => {
  assert.equal(isEncryptedGoogleToken("v1:a:b:c"), true);
  assert.equal(isEncryptedGoogleToken(ACCESS), false);
  assert.equal(isEncryptedGoogleToken(REFRESH), false);
  assert.equal(isEncryptedGoogleToken(null), false);
  assert.equal(isEncryptedGoogleToken(undefined), false);
});

test("encryptLegacyGoogleTokens: only plain columns, null when nothing is left", () => {
  const encAccess = encryptGoogleToken("user-1", "googleAccessToken", ACCESS);
  const plainBoth = encryptLegacyGoogleTokens("user-1", { googleAccessToken: ACCESS, googleRefreshToken: REFRESH });
  assert.deepEqual(readGoogleTokens("user-1", { googleAccessToken: null, googleRefreshToken: null, ...plainBoth }), {
    accessToken: ACCESS,
    refreshToken: REFRESH,
  });
  const mixed = encryptLegacyGoogleTokens("user-1", { googleAccessToken: encAccess, googleRefreshToken: REFRESH });
  assert.deepEqual(Object.keys(mixed!), ["googleRefreshToken"]);
  assert.equal(encryptLegacyGoogleTokens("user-1", { googleAccessToken: encAccess, googleRefreshToken: null }), null);
  assert.equal(encryptLegacyGoogleTokens("user-1", { googleAccessToken: null, googleRefreshToken: null }), null);
});

test("readGoogleTokenColumn / isReadableGoogleToken: one column, logged only by the reader", (t) => {
  const errors = captureErrors(t);
  const enc = encryptGoogleToken("user-1", "googleRefreshToken", REFRESH);
  assert.deepEqual(readGoogleTokenColumn("user-1", "googleRefreshToken", enc), { value: REFRESH });
  assert.deepEqual(readGoogleTokenColumn("user-1", "googleRefreshToken", REFRESH), { value: REFRESH });
  assert.deepEqual(readGoogleTokenColumn("user-1", "googleRefreshToken", null), { value: null });
  assert.equal(isReadableGoogleToken("user-1", "googleRefreshToken", enc), true);
  assert.equal(isReadableGoogleToken("user-2", "googleRefreshToken", enc), false);
  assert.equal(errors.length, 0);
  assert.equal(readGoogleTokenColumn("user-2", "googleRefreshToken", enc), "undecryptable");
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /user-2 \(googleRefreshToken\)/);
  assertNoSecrets(errors, REFRESH, enc);
});
