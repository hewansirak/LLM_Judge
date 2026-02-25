/**
 * Sliding-window limiter kept in memory. On a serverless host each instance
 * has its own window, so treat the limit as approximate there.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now
  ) {}

  /** Record `cost` hits if they fit, or say how long to wait. */
  take(
    key: string,
    cost = 1
  ): { ok: true } | { ok: false; retryAfterMs: number } {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter(
      at => now - at < this.windowMs
    );
    if (recent.length + cost > this.limit) {
      this.hits.set(key, recent);
      // Waiting until the oldest hit expires frees at least one slot.
      const oldest = recent[0];
      return {
        ok: false,
        retryAfterMs:
          oldest === undefined ? this.windowMs : this.windowMs - (now - oldest),
      };
    }
    for (let i = 0; i < cost; i++) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(now);
    return { ok: true };
  }

  private prune(now: number) {
    for (const [key, times] of this.hits) {
      if (times.every(at => now - at >= this.windowMs)) this.hits.delete(key);
    }
  }
}

/** Best-effort client address. Behind a proxy, the first forwarded entry. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0];
  return (
    forwarded?.trim() || request.headers.get("x-real-ip")?.trim() || "local"
  );
}

/** A positive integer from the environment, or the default. */
export function envLimit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}
