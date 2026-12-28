// Leaver revocation (DEP-8): a disabled user loses every credential.
// Web JWTs are stateless, so each auth path asks here; the answer is cached
// for 60 s per process to keep 7-day sessions cheap.
import { prisma } from "./prisma.js";

export const ACCOUNT_DISABLED = "ACCOUNT_DISABLED";
export const ACCOUNT_DISABLED_MESSAGE = "This account has been disabled";

export class AccountDisabledError extends Error {
  readonly code = ACCOUNT_DISABLED;

  constructor() {
    super(ACCOUNT_DISABLED_MESSAGE);
    this.name = "AccountDisabledError";
  }
}

export const USER_STATUS_TTL_MS = 60 * 1000;

const cache = new Map<
  string,
  {
    disabled: boolean;
    sessionsRevokedAtMs: number | null;
    mustChangePassword: boolean;
    expiresAt: number;
  }
>();

// Past this size, expired entries are pruned on the next write
const CACHE_PRUNE_SIZE = 1000;

async function userStatus(userId: string) {
  const now = Date.now();
  const hit = cache.get(userId);
  if (hit && hit.expiresAt > now) return hit;
  if (hit) cache.delete(userId);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { disabledAt: true, sessionsRevokedAt: true, mustChangePassword: true },
  });
  const entry = {
    disabled: !user || user.disabledAt != null,
    sessionsRevokedAtMs: user?.sessionsRevokedAt ? user.sessionsRevokedAt.getTime() : null,
    mustChangePassword: user?.mustChangePassword === true,
    expiresAt: now + USER_STATUS_TTL_MS,
  };
  if (cache.size >= CACHE_PRUNE_SIZE) pruneExpired(now);
  cache.set(userId, entry);
  return entry;
}

// A missing user counts as disabled. A DB error propagates (no fail-open).
export async function isUserDisabled(userId: string): Promise<boolean> {
  return (await userStatus(userId)).disabled;
}

export const PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";
export const PASSWORD_CHANGE_REQUIRED_MESSAGE =
  "Change your one-time password before using ScreenDock.";

// A member invited with a one-time password can do nothing until they have
// chosen their own. A cached "yes" is checked again in the database, so the
// block lifts the moment the password is changed, on every server process.
export async function mustChangePassword(userId: string): Promise<boolean> {
  if (!(await userStatus(userId)).mustChangePassword) return false;
  cache.delete(userId);
  return (await userStatus(userId)).mustChangePassword;
}

export const SESSION_REVOKED = "SESSION_REVOKED";
export const SESSION_REVOKED_MESSAGE = "Your session has ended. Please sign in again.";

// A web token issued (iat, in seconds) before the user's last "end all
// sessions" is dead. sessionsRevokedAt is stored on a whole second, so the
// token handed out in that same second stays valid; a token without iat is
// refused once anything was revoked.
export function isTokenRevoked(
  iatSeconds: unknown,
  sessionsRevokedAtMs: number | null
): boolean {
  if (sessionsRevokedAtMs === null) return false;
  if (typeof iatSeconds !== "number" || !Number.isFinite(iatSeconds)) return true;
  return iatSeconds * 1000 < sessionsRevokedAtMs;
}

export async function isWebSessionRevoked(
  userId: string,
  iatSeconds: unknown
): Promise<boolean> {
  return isTokenRevoked(iatSeconds, (await userStatus(userId)).sessionsRevokedAtMs);
}

// Straight from the database (and refreshes the cache entry): for a refusal
// whose reason must not wait out another process's 60 s
export async function isUserDisabledUncached(userId: string): Promise<boolean> {
  cache.delete(userId);
  return isUserDisabled(userId);
}

function pruneExpired(now: number): void {
  for (const [userId, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(userId);
  }
}

// After a disable or enable in this process; other processes catch up
// within the TTL
export function forgetUserStatus(userId: string): void {
  cache.delete(userId);
}

// Tests only
export function resetUserStatusCache(): void {
  cache.clear();
}

export function userStatusCacheSize(): number {
  return cache.size;
}
