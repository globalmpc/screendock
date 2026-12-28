import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

// Google sign-in hand-off to the web app. The session token never travels in
// a URL: the browser is sent back with a short-lived, one-time code, and
// trades it for the session by POST together with a secret ("verifier") that
// only the browser which started the sign-in holds. A link carrying someone
// else's code therefore signs nobody in.

const LOGIN_CODE_PURPOSE = "login-code-v1";
const LOGIN_CODE_TTL_SECONDS = 120;
// base64url of a SHA-256 digest
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9_-]{43,128}$/;

export function isLoginChallenge(value: unknown): value is string {
  return typeof value === "string" && CHALLENGE.test(value);
}

function signature(payload: string): string {
  const key = createHmac("sha256", env.JWT_SECRET)
    .update(LOGIN_CODE_PURPOSE)
    .digest();
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function mintLoginCode(
  userId: string,
  challenge: string,
  nowMs: number = Date.now()
): string {
  const payload = Buffer.from(
    JSON.stringify({
      u: userId,
      c: challenge,
      e: Math.floor(nowMs / 1000) + LOGIN_CODE_TTL_SECONDS,
      n: randomBytes(12).toString("base64url"),
    }),
    "utf8"
  ).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

// Codes already traded in, kept until they would have expired anyway
const usedCodes = new Map<string, number>();

function forgetExpired(nowSeconds: number): void {
  for (const [nonce, expiry] of usedCodes) {
    if (expiry <= nowSeconds) usedCodes.delete(nonce);
  }
}

/** The user id the code was minted for, or null when it must be refused. */
export function redeemLoginCode(
  code: unknown,
  verifier: unknown,
  nowMs: number = Date.now()
): string | null {
  if (typeof code !== "string" || typeof verifier !== "string") return null;
  if (!VERIFIER.test(verifier)) return null;

  const [payload, given, ...rest] = code.split(".");
  if (!payload || !given || rest.length > 0) return null;
  const expected = Buffer.from(signature(payload));
  const givenBytes = Buffer.from(given);
  if (givenBytes.length !== expected.length || !timingSafeEqual(givenBytes, expected)) {
    return null;
  }

  let data: { u?: unknown; c?: unknown; e?: unknown; n?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  if (
    typeof data.u !== "string" ||
    typeof data.c !== "string" ||
    typeof data.e !== "number" ||
    typeof data.n !== "string" ||
    data.e <= nowSeconds
  ) {
    return null;
  }

  // Only the browser that started this sign-in knows the verifier
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const want = Buffer.from(data.c);
  const got = Buffer.from(challenge);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;

  forgetExpired(nowSeconds);
  if (usedCodes.has(data.n)) return null;
  usedCodes.set(data.n, data.e);
  return data.u;
}
