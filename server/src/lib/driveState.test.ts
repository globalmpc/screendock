import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { decodeDriveState, encodeDriveState } from "./driveState.js";
import { encodeLoginState } from "./returnTo.js";
import { env } from "../config/env.js";

const USER = "3f1c2a9e-1111-4222-8333-944455556666";
const OTHER = "9a8b7c6d-1111-4222-8333-944455556666";
const NOW = 1_800_000_000_000;

function reencode(state: string, payload: object): string {
  const [head, , sig] = state.split(".");
  return `${head}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${sig}`;
}

test("driveState: round trip", () => {
  assert.equal(decodeDriveState(encodeDriveState(USER, NOW), NOW + 1000), USER);
  assert.match(encodeDriveState(USER, NOW), /^drive\.[\w-]+\.[\w-]+$/);
});

test("driveState: bare user id (old format) is refused", () => {
  assert.equal(decodeDriveState(USER, NOW), null);
  assert.equal(decodeDriveState(`drive.${USER}`, NOW), null);
});

test("driveState: tampered payload is refused", () => {
  const state = encodeDriveState(USER, NOW);
  assert.equal(reencode(state, { u: OTHER, exp: NOW + 60_000 }) === state, false);
  assert.equal(decodeDriveState(reencode(state, { u: OTHER, exp: NOW + 60_000 }), NOW), null);
  // Extending the expiry is a tamper too
  assert.equal(decodeDriveState(reencode(state, { u: USER, exp: NOW + 9e9 }), NOW), null);
});

test("driveState: signature from another state is refused", () => {
  const a = encodeDriveState(USER, NOW).split(".");
  const b = encodeDriveState(OTHER, NOW).split(".");
  assert.equal(decodeDriveState(`drive.${a[1]}.${b[2]}`, NOW), null);
});

test("driveState: wrong key and wrong purpose are refused", () => {
  const encoded = Buffer.from(JSON.stringify({ u: USER, exp: NOW + 60_000 })).toString(
    "base64url"
  );
  const wrongSecret = createHmac("sha256", "not-the-secret").update(encoded).digest("base64url");
  assert.equal(decodeDriveState(`drive.${encoded}.${wrongSecret}`, NOW), null);

  // Same secret, but the login-state purpose key
  const loginKey = createHmac("sha256", env.JWT_SECRET).update("login-state-v1").digest();
  const loginSig = createHmac("sha256", loginKey).update(encoded).digest("base64url");
  assert.equal(decodeDriveState(`drive.${encoded}.${loginSig}`, NOW), null);

  // A genuine login state is not a drive state
  assert.equal(decodeDriveState(encodeLoginState("/share/abc"), NOW), null);
  assert.equal(decodeDriveState("login", NOW), null);
});

test("driveState: expired is refused, still valid just before expiry", () => {
  const state = encodeDriveState(USER, NOW);
  const ttl = 10 * 60 * 1000;
  assert.equal(decodeDriveState(state, NOW + ttl - 1), USER);
  assert.equal(decodeDriveState(state, NOW + ttl), null);
  assert.equal(decodeDriveState(state, NOW + ttl + 1), null);
});

test("driveState: malformed parts and non-strings are refused", () => {
  const state = encodeDriveState(USER, NOW);
  for (const bad of ["", "drive", "drive.", "drive..", "drive.a.b", `${state}.x`, `x${state}`]) {
    assert.equal(decodeDriveState(bad, NOW), null, bad);
  }
  for (const bad of [undefined, null, 42, {}, [], true]) {
    assert.equal(decodeDriveState(bad, NOW), null, String(bad));
  }
  // Correctly signed but not the expected JSON shape
  const sign = (encoded: string) =>
    createHmac("sha256", createHmac("sha256", env.JWT_SECRET).update("drive-state-v1").digest())
      .update(encoded)
      .digest("base64url");
  for (const payload of ['"str"', "null", "{}", '{"u":1,"exp":9e99}', `{"u":"${USER}"}`, "not json"]) {
    const enc = Buffer.from(payload).toString("base64url");
    assert.equal(decodeDriveState(`drive.${enc}.${sign(enc)}`, NOW), null, payload);
  }
});
