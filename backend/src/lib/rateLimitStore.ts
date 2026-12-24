import crypto from "node:crypto";
import { MemoryStore, type Store, type Options, type IncrementResponse } from "express-rate-limit";
import { supabase } from "./supabase";

// A rate-limit store whose counters live in the database (rate_limit_hit(), migration 20261107110000), so they survive a backend restart and are shared by every backend
// instance. Each hit is one atomic statement in Postgres: concurrent requests are counted once each, in order.
//
// Failure behaviour (a deliberate trade-off, documented in docs/launch/ONBOARDING_STAGE_LEDGER.md): if the database cannot be reached, this store falls back to a per-process
// in-memory count and logs it. That keeps the limit ON (degraded to the old behaviour) instead of either failing open (no protection) or failing closed (no customer could
// log in during a database blip, and the app is down anyway when the database is). Bucket names are hashed, so no phone number or IP is written to the counters table.
export class PostgresRateLimitStore implements Store {
  localKeys = false;                       // counters are shared across instances
  prefix: string;
  private windowMs = 60_000;
  private readonly fallback = new MemoryStore();
  private lastWarn = 0;
  constructor(prefix: string) { this.prefix = prefix; }

  init(options: Options): void { this.windowMs = options.windowMs; this.fallback.init(options); }

  private bucket(key: string): string { return this.prefix + crypto.createHash("sha256").update(key).digest("hex").slice(0, 32); }

  async increment(key: string): Promise<IncrementResponse> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("rate_limit_hit", { p_bucket: this.bucket(key), p_window_ms: this.windowMs });
      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row || row.total_hits === undefined || !row.reset_at) throw new Error(error?.message ?? "no counter returned");
      return { totalHits: Number(row.total_hits), resetTime: new Date(row.reset_at) };
    } catch (err) {
      if (Date.now() - this.lastWarn > 60_000) { this.lastWarn = Date.now(); console.error(`[RATE_LIMIT] shared counter unavailable (${(err as Error).message}); this instance is counting in memory until it recovers`); }
      return this.fallback.increment(key);
    }
  }

  async decrement(key: string): Promise<void> {
    await this.fallback.decrement(key);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc("rate_limit_release", { p_bucket: this.bucket(key) }).then(() => undefined, () => undefined);
  }

  async resetKey(key: string): Promise<void> {
    await this.fallback.resetKey(key);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc("rate_limit_reset", { p_bucket: this.bucket(key) }).then(() => undefined, () => undefined);
  }
}

/** The shared store for security-critical limiters; undefined (= express-rate-limit's in-memory default) in tests or when RATE_LIMIT_STORE=memory. */
export function sharedStore(prefix: string): Store | undefined {
  if (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.RATE_LIMIT_STORE === "memory") return undefined;
  return new PostgresRateLimitStore(prefix);
}
