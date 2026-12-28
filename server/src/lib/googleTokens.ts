// Google tokens at rest (DEP-7): AES-256-GCM under GOOGLE_TOKEN_KEY.
// Every read and write of User.googleAccessToken / googleRefreshToken goes
// through this module; it is the only place that knows the stored format.
//
//   v1:<iv>:<tag>:<ciphertext>   (base64url, random 12-byte IV per write)
//
// The AAD is "<userId>:<column>", so a value copied to another user or column
// fails to decrypt. Google tokens never start with "v1:" (ya29. / 1//), so any
// other non-null value is a legacy plain-text row, used as is until the
// `tokens:encrypt` backfill has run. Never log a token or its ciphertext.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

export type GoogleTokenColumn = "googleAccessToken" | "googleRefreshToken";

export interface StoredGoogleTokens {
  googleAccessToken: string | null;
  googleRefreshToken: string | null;
}

export interface GoogleTokenPair {
  accessToken: string;
  refreshToken: string | null;
}

const PREFIX = "v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Read per call (cheap), so the key in env is the single source of truth
function tokenKey(): Buffer {
  const key = Buffer.from(env.GOOGLE_TOKEN_KEY, "base64");
  if (key.length !== 32) {
    throw new Error("GOOGLE_TOKEN_KEY must be base64 of exactly 32 bytes");
  }
  return key;
}

function aad(userId: string, column: GoogleTokenColumn): Buffer {
  return Buffer.from(`${userId}:${column}`, "utf8");
}

export function isEncryptedGoogleToken(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptGoogleToken(
  userId: string,
  column: GoogleTokenColumn,
  value: string
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", tokenKey(), iv);
  cipher.setAAD(aad(userId, column));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

// Throws on a malformed value, a wrong key, tampering, or the wrong user/column
function decryptGoogleToken(
  userId: string,
  column: GoogleTokenColumn,
  stored: string
): string {
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) throw new Error("malformed");
  const [iv, tag, ciphertext] = parts.map((p) => Buffer.from(p!, "base64url"));
  if (iv!.length !== IV_BYTES || tag!.length !== TAG_BYTES) throw new Error("malformed");
  const decipher = createDecipheriv("aes-256-gcm", tokenKey(), iv!);
  decipher.setAAD(aad(userId, column));
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(ciphertext!), decipher.final()]).toString("utf8");
}

function readColumn(
  userId: string,
  column: GoogleTokenColumn,
  stored: string | null
): string | null {
  if (stored === null) return null;
  if (!isEncryptedGoogleToken(stored)) return stored;
  return decryptGoogleToken(userId, column, stored);
}

function logUndecryptable(userId: string, column: GoogleTokenColumn): void {
  // The error may describe the value; name the row and column only
  console.error(
    `Google token for user ${userId} (${column}) could not be decrypted; treating as not connected`
  );
}

// One column: its value (null when empty), or `undecryptable` (logged)
export function readGoogleTokenColumn(
  userId: string,
  column: GoogleTokenColumn,
  stored: string | null
): { value: string | null } | "undecryptable" {
  try {
    return { value: readColumn(userId, column, stored) };
  } catch {
    logUndecryptable(userId, column);
    return "undecryptable";
  }
}

// Backfill key check: does a stored value read under the current key? No log.
export function isReadableGoogleToken(
  userId: string,
  column: GoogleTokenColumn,
  stored: string | null
): boolean {
  try {
    readColumn(userId, column, stored);
    return true;
  } catch {
    return false;
  }
}

// null = not connected: no stored access token (today's rule), or a value
// that doesn't decrypt (wrong key, tampering, copied from another row)
export function readGoogleTokens(
  userId: string,
  row: StoredGoogleTokens | null | undefined
): GoogleTokenPair | null {
  if (!row?.googleAccessToken) return null;
  let column: GoogleTokenColumn = "googleAccessToken";
  try {
    const accessToken = readColumn(userId, column, row.googleAccessToken);
    column = "googleRefreshToken";
    const refreshToken = readColumn(userId, column, row.googleRefreshToken);
    if (!accessToken) return null;
    return { accessToken, refreshToken };
  } catch {
    logUndecryptable(userId, column);
    return null;
  }
}

// The Prisma `data` fragment for a token write; null stays null
export function googleTokenData(
  userId: string,
  tokens: { accessToken: string | null; refreshToken: string | null }
): StoredGoogleTokens {
  return {
    googleAccessToken: tokens.accessToken
      ? encryptGoogleToken(userId, "googleAccessToken", tokens.accessToken)
      : null,
    googleRefreshToken: tokens.refreshToken
      ? encryptGoogleToken(userId, "googleRefreshToken", tokens.refreshToken)
      : null,
  };
}

// Backfill (`tokens:encrypt`): the columns of a row still in plain text,
// encrypted; null when nothing is left to encrypt
export function encryptLegacyGoogleTokens(
  userId: string,
  row: StoredGoogleTokens
): Partial<StoredGoogleTokens> | null {
  const data: Partial<StoredGoogleTokens> = {};
  for (const column of ["googleAccessToken", "googleRefreshToken"] as const) {
    const value = row[column];
    if (value && !isEncryptedGoogleToken(value)) {
      data[column] = encryptGoogleToken(userId, column, value);
    }
  }
  return Object.keys(data).length > 0 ? data : null;
}
