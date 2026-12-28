import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

// Drive-connect OAuth `state` (NFR-2): a short-lived signed token that names
// the user who started the flow, so a callback can't be pointed at someone else.

const DRIVE_STATE = "drive";
const DRIVE_STATE_PURPOSE = "drive-state-v1";
const DRIVE_STATE_TTL_MS = 10 * 60 * 1000;

function stateSignature(encodedPayload: string): string {
  const key = createHmac("sha256", env.JWT_SECRET)
    .update(DRIVE_STATE_PURPOSE)
    .digest();
  return createHmac("sha256", key).update(encodedPayload).digest("base64url");
}

// "drive.<b64url(JSON {u, exp})>.<hmac>"
export function encodeDriveState(userId: string, now: number = Date.now()): string {
  const payload = JSON.stringify({ u: userId, exp: now + DRIVE_STATE_TTL_MS });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  return `${DRIVE_STATE}.${encoded}.${stateSignature(encoded)}`;
}

// The user id for a genuine, unexpired state; null for anything else
export function decodeDriveState(
  state: unknown,
  now: number = Date.now()
): string | null {
  if (typeof state !== "string") return null;
  const parts = state.split(".");
  if (parts.length !== 3 || parts[0] !== DRIVE_STATE) return null;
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
    const { u, exp } = payload as { u?: unknown; exp?: unknown };
    if (typeof u !== "string" || u.length === 0) return null;
    if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= now) return null;
    return u;
  } catch {
    return null;
  }
}
