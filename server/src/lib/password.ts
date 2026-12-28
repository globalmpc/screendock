import { randomInt } from "node:crypto";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

// No look-alike characters (0/O, 1/l/I), so it can be read out or typed
const TEMP_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

// A fresh one-time password per invite (about 92 bits), shown to the admin
// once; the member must replace it at first sign-in
export function generateTempPassword(length = 16): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  }
  return out;
}

// Why a new password is refused, or null when it is fine
export function newPasswordProblem(
  next: string,
  context: { email: string; current?: string }
): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (next.length > MAX_PASSWORD_LENGTH) {
    return `Use at most ${MAX_PASSWORD_LENGTH} characters`;
  }
  if (context.current !== undefined && next === context.current) {
    return "Choose a password different from the current one";
  }
  const lower = next.toLowerCase();
  const email = context.email.toLowerCase();
  const localPart = email.split("@")[0] ?? "";
  if (lower === email || (localPart.length >= 4 && lower.includes(localPart))) {
    return "Do not use your email address in the password";
  }
  return null;
}
