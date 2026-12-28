import "../../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  decodeAuthorizeState,
  encodeAuthorizeState,
  hashToken,
  isAllowedRedirectUri,
  isValidChallenge,
  isValidVerifier,
  newOpaqueToken,
  parseRedirectUris,
  successorRefreshToken,
  verifyPkce,
} from "./desktopAuth.js";
import { encodeDriveState } from "../../lib/driveState.js";

const NOW = 1_800_000_000_000;
const VERIFIER = "a".repeat(43) + "-._~" + "Z9".repeat(10);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const REQUEST = {
  redirectUri: "screendock://record-auth",
  state: "desktop-state-123",
  codeChallenge: CHALLENGE,
};

test("desktopAuth: allowlisted redirect URIs", () => {
  for (const uri of [
    "screendock://record-auth",
    "http://127.0.0.1:1/record-callback",
    "http://127.0.0.1:53682/record-callback",
    "http://127.0.0.1:65535/record-callback",
  ]) {
    assert.equal(isAllowedRedirectUri(uri), true, uri);
  }
});

test("desktopAuth: DESKTOP_REDIRECT_URIS parsing", () => {
  assert.deepEqual([...parseRedirectUris(undefined)], ["screendock://record-auth"]);
  assert.deepEqual([...parseRedirectUris("  ")], ["screendock://record-auth"]);
  assert.deepEqual(
    [...parseRedirectUris(" myapp://record-auth , ,myapp-dev://record-auth ")],
    ["myapp://record-auth", "myapp-dev://record-auth"]
  );
});

test("desktopAuth: everything else is refused", () => {
  for (const uri of [
    undefined,
    "",
    ["screendock://record-auth"],
    "screendock://record-auth/",
    "screendock://record-auth?x=1",
    "screendock://record-auth#f",
    "SCREENDOCK://record-auth",
    "screendock-prod://record-auth",
    "screendock://other",
    "http://localhost:5000/record-callback",
    "https://127.0.0.1:5000/record-callback",
    "http://127.0.0.1/record-callback",
    "http://127.0.0.1:0/record-callback",
    "http://127.0.0.1:065/record-callback",
    "http://127.0.0.1:65536/record-callback",
    "http://127.0.0.1:5000/record-callback?x=1",
    "http://127.0.0.1:5000/record-callback#f",
    "http://127.0.0.1:5000/record-callback/",
    "http://127.0.0.1:5000/other",
    "http://user@127.0.0.1:5000/record-callback",
    "http://127.0.0.1.evil.com:5000/record-callback",
  ]) {
    assert.equal(isAllowedRedirectUri(uri), false, String(uri));
  }
});

test("desktopAuth: challenge and verifier formats", () => {
  assert.equal(isValidChallenge(CHALLENGE), true);
  assert.equal(isValidChallenge(CHALLENGE.slice(1)), false);
  assert.equal(isValidChallenge(CHALLENGE + "A"), false);
  assert.equal(isValidChallenge(CHALLENGE.slice(1) + "="), false);
  assert.equal(isValidChallenge(undefined), false);
  assert.equal(isValidVerifier("a".repeat(43)), true);
  assert.equal(isValidVerifier("a".repeat(128)), true);
  assert.equal(isValidVerifier("a".repeat(42)), false);
  assert.equal(isValidVerifier("a".repeat(129)), false);
  assert.equal(isValidVerifier("a".repeat(42) + "+"), false);
});

test("desktopAuth: PKCE S256", () => {
  assert.equal(verifyPkce(VERIFIER, CHALLENGE), true);
  assert.equal(verifyPkce(VERIFIER + "x", CHALLENGE), false);
  // `plain` (verifier == challenge) never passes
  assert.equal(verifyPkce(CHALLENGE, CHALLENGE), false);
  assert.equal(verifyPkce(undefined, CHALLENGE), false);
});

test("desktopAuth: opaque tokens and hashes", () => {
  const token = newOpaqueToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(newOpaqueToken(), token);
  assert.match(hashToken(token), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken(token), token);
});

test("desktopAuth: successor refresh token is deterministic and keyed", () => {
  const token = newOpaqueToken();
  const next = successorRefreshToken(token);
  assert.match(next, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(successorRefreshToken(token), next);
  assert.notEqual(successorRefreshToken(newOpaqueToken()), next);
  assert.notEqual(next, token);
  // Keyed: a plain SHA-256 of the token does not predict it
  assert.notEqual(next, createHash("sha256").update(token).digest("base64url"));
});

test("desktopAuth: authorize state round trip", () => {
  const state = encodeAuthorizeState(REQUEST, NOW);
  assert.match(state, /^desktop\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(decodeAuthorizeState(state, NOW + 1000), REQUEST);
});

test("desktopAuth: expired, tampered, foreign or malformed states are refused", () => {
  const state = encodeAuthorizeState(REQUEST, NOW);
  assert.equal(decodeAuthorizeState(state, NOW + 10 * 60 * 1000), null);

  const [head, , sig] = state.split(".");
  const forged = Buffer.from(
    JSON.stringify({ ...REQUEST, redirectUri: "screendock-dev://record-auth", exp: NOW + 60_000 })
  ).toString("base64url");
  assert.equal(decodeAuthorizeState(`${head}.${forged}.${sig}`, NOW), null);

  // A Drive-connect state is signed for another purpose
  const drive = encodeDriveState("user-1", NOW).split(".");
  assert.equal(decodeAuthorizeState(`desktop.${drive[1]}.${drive[2]}`, NOW), null);

  for (const bad of [undefined, 42, "", "desktop", "desktop..", `${state}.x`, state.slice(0, -2)]) {
    assert.equal(decodeAuthorizeState(bad, NOW), null, String(bad));
  }
});
