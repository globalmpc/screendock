import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeLoginState,
  encodeLoginState,
  isSafeReturnTo,
} from "./returnTo.js";

test("isSafeReturnTo: only /share/<id>", () => {
  assert.equal(isSafeReturnTo("/share/abc"), true);
  assert.equal(isSafeReturnTo("/share/1b2c-3d4e-5f60"), true);
  assert.equal(isSafeReturnTo(`/share/${"a".repeat(64)}`), true);
});

test("isSafeReturnTo: rejects open-redirect and traversal tricks", () => {
  const unsafe = [
    undefined,
    null,
    "",
    "/",
    "/share/",
    `/share/${"a".repeat(65)}`,
    "//evil.com",
    "//evil.com/share/abc",
    "https://evil.com/share/abc",
    "/share/../x",
    "/share/abc/../../x",
    "/share/abc?x=1",
    "/share/abc#x",
    "/share/abc/",
    "/share/%2e%2e",
    "/share/abc%2F..",
    "/\\evil.com",
    "/share/abc\n",
    " /share/abc",
    "/videos/abc",
    "/share/ab c",
  ];
  for (const value of unsafe) {
    assert.equal(isSafeReturnTo(value), false, JSON.stringify(value));
  }
});

const PLAIN_LOGIN = { isLogin: true, returnTo: null, challenge: null };
const NOT_LOGIN = { isLogin: false, returnTo: null, challenge: null };
// base64url of a SHA-256 digest: 43 characters
const CHALLENGE = "c".repeat(43);

test("encode/decode round trip for a safe returnTo", () => {
  const state = encodeLoginState("/share/abc");
  assert.match(state, /^login\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeLoginState(state), {
    isLogin: true,
    returnTo: "/share/abc",
    challenge: null,
  });
});

test("unsafe or missing returnTo encodes as plain login", () => {
  assert.equal(encodeLoginState(undefined), "login");
  assert.equal(encodeLoginState("//evil.com"), "login");
  assert.equal(encodeLoginState("https://evil.com"), "login");
  assert.deepEqual(decodeLoginState("login"), PLAIN_LOGIN);
});

test("tampered state is still a login but loses its returnTo", () => {
  const state = encodeLoginState("/share/abc");
  const [, , sig] = state.split(".");
  const forged = `login.${Buffer.from("/share/other").toString("base64url")}.${sig}`;
  assert.deepEqual(decodeLoginState(forged), PLAIN_LOGIN);

  const unsafeEncoded = Buffer.from("//evil.com").toString("base64url");
  assert.deepEqual(decodeLoginState(`login.${unsafeEncoded}.${sig}`), PLAIN_LOGIN);
  assert.deepEqual(decodeLoginState(`${state}.extra`), PLAIN_LOGIN);
  assert.deepEqual(decodeLoginState("login."), PLAIN_LOGIN);
});

test("Drive-connect state (a user id) is not a login", () => {
  assert.deepEqual(decodeLoginState("3f1c2a9e-1111-4222-8333-944455556666"), NOT_LOGIN);
  assert.deepEqual(decodeLoginState(undefined), NOT_LOGIN);
  assert.deepEqual(decodeLoginState("loginx"), NOT_LOGIN);
});

test("a sign-in challenge rides in the signed state, with or without a returnTo", () => {
  const withBoth = encodeLoginState("/share/abc", CHALLENGE);
  assert.deepEqual(decodeLoginState(withBoth), {
    isLogin: true,
    returnTo: "/share/abc",
    challenge: CHALLENGE,
  });
  const alone = encodeLoginState(null, CHALLENGE);
  assert.deepEqual(decodeLoginState(alone), {
    isLogin: true,
    returnTo: null,
    challenge: CHALLENGE,
  });
  // An unsafe returnTo is dropped, the challenge stays
  assert.equal(encodeLoginState("//evil.com", CHALLENGE), alone);
  // Not a challenge: encoded as if none was given
  assert.equal(encodeLoginState("/share/abc", "short"), encodeLoginState("/share/abc"));
});

test("a swapped challenge or returnTo breaks the state", () => {
  const state = encodeLoginState("/share/abc", CHALLENGE);
  const [, encoded, , sig] = state.split(".");
  const other = "d".repeat(43);
  assert.deepEqual(decodeLoginState(`login.${encoded}.${other}.${sig}`), PLAIN_LOGIN);
  const otherPath = Buffer.from("/share/other").toString("base64url");
  assert.deepEqual(decodeLoginState(`login.${otherPath}.${CHALLENGE}.${sig}`), PLAIN_LOGIN);
  // A three-part signature cannot be reused for a four-part state
  const three = encodeLoginState("/share/abc");
  assert.deepEqual(
    decodeLoginState(`login.${encoded}.${CHALLENGE}.${three.split(".")[2]}`),
    PLAIN_LOGIN
  );
});
