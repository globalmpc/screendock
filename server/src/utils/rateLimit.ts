// In-memory fixed-window rate limiter for public, unauthenticated endpoints.
// Redis is optional in this app, so this keeps protection working without it.
// Counters live in this process only — fine for a single server instance.

interface Window {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: { max: number; windowMs: number }) {
  const windows = new Map<string, Window>();

  // Drop expired windows so the map can't grow without bound
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, window] of windows) {
      if (window.resetAt <= now) windows.delete(key);
    }
  }, options.windowMs);
  sweep.unref();

  return {
    /** Records a hit for `key`; returns false once the limit is exceeded. */
    hit(key: string): boolean {
      const now = Date.now();
      const window = windows.get(key);
      if (!window || window.resetAt <= now) {
        windows.set(key, { count: 1, resetAt: now + options.windowMs });
        return true;
      }
      window.count += 1;
      return window.count <= options.max;
    },
  };
}
