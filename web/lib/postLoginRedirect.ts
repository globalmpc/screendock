// Where to send someone after they sign in — e.g. back to the workspace video
// that asked them to sign in. Kept in sessionStorage so it survives the
// Google OAuth round trip (same tab, same origin).

import { isSafeReturnTo } from "./returnTo";

const STORAGE_KEY = "screendock_post_login_redirect";
// "/" forwards signed-in users to /home
const DEFAULT_PATH = "/";
// A remembered path older than this is ignored (an abandoned sign-in)
const MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Only a share page path is allowed ("/share/abc"), the same rule as the
 * server's returnTo, so the login page can't be used as an open redirect.
 */
export function safeRedirectPath(value: string | null | undefined): string | null {
  return isSafeReturnTo(value) ? value : null;
}

/** Remember a path to return to after sign-in (ignored if unsafe). */
export function rememberPostLoginRedirect(path: string | null | undefined): void {
  const safe = safeRedirectPath(path);
  if (!safe) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ path: safe, ts: Date.now() }));
  } catch {
    // Storage blocked — the user just lands on their dashboard
  }
}

/** Where to go after sign-in; clears the remembered path. */
export function takePostLoginRedirect(): string {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    return readRemembered(raw, Date.now()) ?? DEFAULT_PATH;
  } catch {
    return DEFAULT_PATH;
  }
}

export function readRemembered(raw: string | null, now: number): string | null {
  if (!raw) return null;
  try {
    const { path, ts } = JSON.parse(raw) as { path?: unknown; ts?: unknown };
    if (typeof path !== "string" || typeof ts !== "number") return null;
    if (now - ts > MAX_AGE_MS || ts > now) return null;
    return safeRedirectPath(path);
  } catch {
    return null;
  }
}
