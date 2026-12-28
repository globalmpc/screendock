import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";

// Desktop sign-in rules (contract v1 §3). Pure so every rule is unit-tested.

// The desktop app that may sign in. Defaults fit the bundled ScreenDock desktop
// app; set DESKTOP_CLIENT_ID / DESKTOP_REDIRECT_URIS to register another one
export const DEFAULT_DESKTOP_CLIENT_ID = "screendock-desktop";
export const DEFAULT_DESKTOP_REDIRECT_URIS = "screendock://record-auth";

export const DESKTOP_CLIENT_ID =
  process.env.DESKTOP_CLIENT_ID?.trim() || DEFAULT_DESKTOP_CLIENT_ID;

/** Comma-separated deep links → exact-match set (blank entries dropped). */
export function parseRedirectUris(raw: string | undefined): Set<string> {
  const list = (raw?.trim() ? raw : DEFAULT_DESKTOP_REDIRECT_URIS)
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return new Set(list);
}

// §3.2: exact match only; the loopback entry varies by port alone
const DEEP_LINK_REDIRECTS = parseRedirectUris(process.env.DESKTOP_REDIRECT_URIS);
const LOOPBACK_REDIRECT = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/record-callback$/;

export function isAllowedRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== "string") return false;
  if (DEEP_LINK_REDIRECTS.has(uri)) return true;
  const match = LOOPBACK_REDIRECT.exec(uri);
  return match !== null && Number(match[1]) <= 65535;
}

// BASE64URL-NOPAD(SHA-256(verifier)) is always 43 characters
export function isValidChallenge(challenge: unknown): challenge is string {
  return typeof challenge === "string" && /^[A-Za-z0-9_-]{43}$/.test(challenge);
}

// RFC 7636 §4.1: 43–128 unreserved characters
export function isValidVerifier(verifier: unknown): verifier is string {
  return typeof verifier === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(verifier);
}

// S256 only; `plain` is never accepted
export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (!isValidVerifier(verifier)) return false;
  const given = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const expected = Buffer.from(challenge);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Codes and refresh tokens are stored only as this hash
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

const REFRESH_ROTATE_PURPOSE = "desktop-refresh-rotate-v1";

// The refresh token that replaces `token` on rotation. Deterministic, so a
// grace retry rebuilds the same successor without storing it; only a holder
// of `token` (and the server key) can derive it.
export function successorRefreshToken(token: string): string {
  const key = createHmac("sha256", env.JWT_SECRET)
    .update(REFRESH_ROTATE_PURPOSE)
    .digest();
  return createHmac("sha256", key).update(token).digest("base64url");
}

// ─── Signed authorize state (the desktop request rides through Google) ──────

const AUTHORIZE_STATE = "desktop";
const AUTHORIZE_STATE_PURPOSE = "desktop-authorize-v1";
const AUTHORIZE_STATE_TTL_MS = 10 * 60 * 1000;

export interface DesktopAuthorizeRequest {
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

function stateSignature(encodedPayload: string): string {
  const key = createHmac("sha256", env.JWT_SECRET)
    .update(AUTHORIZE_STATE_PURPOSE)
    .digest();
  return createHmac("sha256", key).update(encodedPayload).digest("base64url");
}

// "desktop.<b64url(JSON {redirectUri, state, codeChallenge, exp})>.<hmac>"
export function encodeAuthorizeState(
  request: DesktopAuthorizeRequest,
  now: number = Date.now()
): string {
  const payload = JSON.stringify({
    redirectUri: request.redirectUri,
    state: request.state,
    codeChallenge: request.codeChallenge,
    exp: now + AUTHORIZE_STATE_TTL_MS,
  });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  return `${AUTHORIZE_STATE}.${encoded}.${stateSignature(encoded)}`;
}

// The desktop request for a genuine, unexpired state; null for anything else
export function decodeAuthorizeState(
  value: unknown,
  now: number = Date.now()
): DesktopAuthorizeRequest | null {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== AUTHORIZE_STATE) return null;
  const encoded = parts[1] ?? "";
  const given = Buffer.from(parts[2] ?? "");
  const expected = Buffer.from(stateSignature(encoded));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );
    if (typeof payload !== "object" || payload === null) return null;
    const { redirectUri, state, codeChallenge, exp } = payload as Record<string, unknown>;
    if (!isAllowedRedirectUri(redirectUri)) return null;
    if (typeof state !== "string") return null;
    if (!isValidChallenge(codeChallenge)) return null;
    if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= now) return null;
    return { redirectUri, state, codeChallenge };
  } catch {
    return null;
  }
}
