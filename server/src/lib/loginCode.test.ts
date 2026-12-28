import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isLoginChallenge, mintLoginCode, redeemLoginCode } from "./loginCode.js";

const NOW = 1_800_000_000_000;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

test("a challenge is the base64url of a SHA-256 digest", () => {
  assert.equal(isLoginChallenge(CHALLENGE), true);
  for (const bad of [undefined, null, 5, "", "short", `${CHALLENGE}x`, `${CHALLENGE.slice(1)}=`]) {
    assert.equal(isLoginChallenge(bad), false, String(bad));
  }
});

test("the right verifier trades the code for the user, once", () => {
  const code = mintLoginCode("user-1", CHALLENGE, NOW);
  assert.equal(redeemLoginCode(code, VERIFIER, NOW + 1000), "user-1");
  assert.equal(redeemLoginCode(code, VERIFIER, NOW + 2000), null);
});

test("the code alone, as in a link sent to someone else, signs nobody in", () => {
  const code = mintLoginCode("user-1", CHALLENGE, NOW);
  assert.equal(redeemLoginCode(code, "w".repeat(43), NOW), null);
  assert.equal(redeemLoginCode(code, "", NOW), null);
  assert.equal(redeemLoginCode(code, undefined, NOW), null);
  // A wrong guess does not burn the code for its real owner
  assert.equal(redeemLoginCode(code, VERIFIER, NOW), "user-1");
});

test("an expired code is refused", () => {
  const code = mintLoginCode("user-1", CHALLENGE, NOW);
  assert.equal(redeemLoginCode(code, VERIFIER, NOW + 121_000), null);
});

test("a changed or malformed code is refused", () => {
  const code = mintLoginCode("user-1", CHALLENGE, NOW);
  const [payload, sig] = code.split(".");
  const other = Buffer.from(
    JSON.stringify({ u: "user-2", c: CHALLENGE, e: NOW / 1000 + 120, n: "n" })
  ).toString("base64url");
  for (const bad of [
    `${other}.${sig}`,
    `${payload}.${sig}x`,
    `${payload}`,
    `${code}.extra`,
    "",
    42,
    null,
  ]) {
    assert.equal(redeemLoginCode(bad, VERIFIER, NOW), null, String(bad));
  }
});
