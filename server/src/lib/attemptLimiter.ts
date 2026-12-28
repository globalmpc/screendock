// Counts failed password attempts (sign-in, password change, share-page
// passwords) so they cannot be guessed at speed. In memory: ScreenDock runs
// one API process; a restart clears the counts, which only helps a guesser
// once per restart.
import type { FastifyReply } from "fastify";

export const TOO_MANY_ATTEMPTS = "TOO_MANY_ATTEMPTS";

const MAX_KEYS = 50_000;

export class AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  // Milliseconds until `key` may try again; 0 when it is not blocked
  retryAfterMs(key: string): number {
    const entry = this.hits.get(key);
    if (!entry) return 0;
    const left = entry.resetAt - this.now();
    if (left <= 0) {
      this.hits.delete(key);
      return 0;
    }
    return entry.count >= this.max ? left : 0;
  }

  // One failed attempt. The window starts at the first failure.
  fail(key: string): void {
    const now = this.now();
    const entry = this.hits.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    if (this.hits.size >= MAX_KEYS) this.prune(now);
    this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  // After a success: the person proved they know the password
  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
    // Still full (a flood of fresh keys): drop the oldest
    while (this.hits.size >= MAX_KEYS) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}

const MINUTE = 60 * 1000;

// Sign-in: 5 wrong passwords per account, 20 per address, per 15 minutes
export const loginByAccount = new AttemptLimiter(5, 15 * MINUTE);
export const loginByIp = new AttemptLimiter(20, 15 * MINUTE);
// Password change: 5 wrong current passwords per user per 15 minutes
export const passwordChangeByUser = new AttemptLimiter(5, 15 * MINUTE);
// Share pages: 10 wrong passwords per video and address, 100 per video,
// per 15 minutes
export const sharePasswordByIp = new AttemptLimiter(10, 15 * MINUTE);
export const sharePasswordByVideo = new AttemptLimiter(100, 15 * MINUTE);

// Sign-up page: 10 tries per address per hour, so accounts cannot be made
// (or existing emails looked up) in bulk
export const signUpByIp = new AttemptLimiter(10, 60 * MINUTE);

export function sendTooManyAttempts(reply: FastifyReply, retryAfterMs: number) {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  const minutes = Math.ceil(seconds / 60);
  return reply
    .status(429)
    .header("Retry-After", String(seconds))
    .send({
      success: false,
      data: null,
      error: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      code: TOO_MANY_ATTEMPTS,
    });
}
