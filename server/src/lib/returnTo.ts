import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { isLoginChallenge } from "./loginCode.js";

// Post-sign-in return path (DEP-2): only a share page may be the target,
// and it travels through Google inside a signed OAuth `state`, so neither an
// open redirect nor a forged state can send the user anywhere else.

const SAFE_RETURN_TO = /^\/share\/[A-Za-z0-9-]{1,64}$/;
const LOGIN_STATE = "login";
const LOGIN_STATE_PURPOSE = "login-state-v1";

export function isSafeReturnTo(value: unknown): value is string {
  return typeof value === "string" && SAFE_RETURN_TO.test(value);
}

function stateSignature(encodedReturnTo: string): string {
  const key = createHmac("sha256", env.JWT_SECRET)
    .update(LOGIN_STATE_PURPOSE)
    .digest();
  return createHmac("sha256", key).update(encodedReturnTo).digest("base64url");
}

// "login" alone, or "login.<b64url(returnTo)>.<hmac>" for a safe returnTo.
// With a sign-in challenge (see loginCode.ts) there is a fourth part:
// "login.<b64url(returnTo) or empty>.<challenge>.<hmac>"
export function encodeLoginState(
  returnTo?: string | null,
  challenge?: string | null
): string {
  const encoded = isSafeReturnTo(returnTo)
    ? Buffer.from(returnTo, "utf8").toString("base64url")
    : "";
  if (isLoginChallenge(challenge)) {
    const body = `${encoded}.${challenge}`;
    return `${LOGIN_STATE}.${body}.${stateSignature(body)}`;
  }
  if (!encoded) return LOGIN_STATE;
  return `${LOGIN_STATE}.${encoded}.${stateSignature(encoded)}`;
}

export interface LoginState {
  isLogin: boolean;
  returnTo: string | null;
  // Set only when the state is intact and carried one
  challenge: string | null;
}

function signedBy(body: string, given: string | undefined): boolean {
  const givenBytes = Buffer.from(given ?? "");
  const expected = Buffer.from(stateSignature(body));
  return givenBytes.length === expected.length && timingSafeEqual(givenBytes, expected);
}

function decodeReturnTo(encoded: string): string | null {
  if (!encoded) return null;
  const returnTo = Buffer.from(encoded, "base64url").toString("utf8");
  return isSafeReturnTo(returnTo) ? returnTo : null;
}

// Drive-connect uses the user id as state, which never starts with "login".
// A tampered login state is still a login, just without a returnTo or a
// challenge (and a sign-in without a challenge is not completed).
export function decodeLoginState(state: string | undefined): LoginState {
  const plain: LoginState = { isLogin: true, returnTo: null, challenge: null };
  if (state === LOGIN_STATE) return plain;
  if (!state?.startsWith(`${LOGIN_STATE}.`)) {
    return { isLogin: false, returnTo: null, challenge: null };
  }

  const parts = state.split(".");
  if (parts.length === 3) {
    const encoded = parts[1] ?? "";
    if (!signedBy(encoded, parts[2])) return plain;
    return { ...plain, returnTo: decodeReturnTo(encoded) };
  }
  if (parts.length === 4) {
    const encoded = parts[1] ?? "";
    const challenge = parts[2] ?? "";
    if (!signedBy(`${encoded}.${challenge}`, parts[3])) return plain;
    if (!isLoginChallenge(challenge)) return plain;
    return { isLogin: true, returnTo: decodeReturnTo(encoded), challenge };
  }
  return plain;
}
