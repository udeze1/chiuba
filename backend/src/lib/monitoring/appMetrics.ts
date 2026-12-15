// Application-level request metrics and process samples for the operations dashboard (monitoring layer 2 and the in-process half of layer 1).
//
// WHAT THIS IS: counts and latency histograms kept IN MEMORY by this process, one bucket per minute for the last 60 minutes, plus a ring of
// process samples (memory, CPU, event-loop lag). WHAT IT IS NOT: host-native monitoring. It cannot see the host's own view (Render's CPU/memory graphs,
// restarts, platform failures), and it is lost when the process restarts. Percentiles come from a fixed histogram, so a reported p95 is the UPPER BOUND of
// the bucket that holds it (for example "500" means "at most 500 ms"), never an exact value. Nothing here touches money, the database or a provider, and no
// request content, user id or IP is stored: only a status class, a duration and whether the client hung up.

import type { NextFunction, Request, Response } from "express";
import { monitorEventLoopDelay } from "perf_hooks";

export const LATENCY_BOUNDS_MS = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000] as const;   // last bound = overflow bucket (everything slower)
export const SLOW_REQUEST_MS = 5000;
export const MIN_REQUESTS_FOR_RATES = 20;   // below this a rate or percentile is not meaningful and is reported as unknown (null), never as healthy

type Bucket = { n: number; s2: number; s4: number; s5: number; aborted: number; slow: number; hist: number[] };
const emptyBucket = (): Bucket => ({ n: 0, s2: 0, s4: 0, s5: 0, aborted: 0, slow: 0, hist: new Array(LATENCY_BOUNDS_MS.length).fill(0) });

export type RequestSnapshot = {
  windowMinutes: number; requests: number; s4xx: number; s5xx: number; aborted: number; slow: number;
  errorRate5xxPct: number | null; p50Ms: number | null; p95Ms: number | null; p99Ms: number | null;
};

export class RequestMetrics {
  private readonly buckets = new Map<number, Bucket>();
  constructor(private readonly keepMinutes = 60) {}

  record(statusCode: number, durationMs: number, aborted: boolean, nowMs: number = Date.now()): void {
    const minute = Math.floor(nowMs / 60_000);
    let b = this.buckets.get(minute);
    if (!b) { b = emptyBucket(); this.buckets.set(minute, b); for (const k of this.buckets.keys()) if (k <= minute - this.keepMinutes) this.buckets.delete(k); }
    b.n++;
    if (aborted) b.aborted++;
    else if (statusCode >= 500) b.s5++; else if (statusCode >= 400) b.s4++; else b.s2++;
    if (durationMs >= SLOW_REQUEST_MS) b.slow++;
    let i = LATENCY_BOUNDS_MS.findIndex(bound => durationMs <= bound);
    if (i < 0) i = LATENCY_BOUNDS_MS.length - 1;
    b.hist[i]++;
  }

  snapshot(windowMinutes: number, nowMs: number = Date.now()): RequestSnapshot {
    const now = Math.floor(nowMs / 60_000);
    const hist = new Array(LATENCY_BOUNDS_MS.length).fill(0);
    const t = { n: 0, s4: 0, s5: 0, aborted: 0, slow: 0 };
    for (const [minute, b] of this.buckets) {
      if (minute <= now - windowMinutes || minute > now) continue;
      t.n += b.n; t.s4 += b.s4; t.s5 += b.s5; t.aborted += b.aborted; t.slow += b.slow;
      b.hist.forEach((c, i) => { hist[i] += c; });
    }
    const pct = (p: number): number | null => {
      if (t.n < MIN_REQUESTS_FOR_RATES) return null;
      const want = Math.ceil(t.n * p); let run = 0;
      for (let i = 0; i < hist.length; i++) { run += hist[i]; if (run >= want) return LATENCY_BOUNDS_MS[i]; }
      return LATENCY_BOUNDS_MS[LATENCY_BOUNDS_MS.length - 1];
    };
    return {
      windowMinutes, requests: t.n, s4xx: t.s4, s5xx: t.s5, aborted: t.aborted, slow: t.slow,
      errorRate5xxPct: t.n >= MIN_REQUESTS_FOR_RATES ? Math.round((t.s5 / t.n) * 1000) / 10 : null,
      p50Ms: pct(0.5), p95Ms: pct(0.95), p99Ms: pct(0.99),
    };
  }
}

export const requestMetrics = new RequestMetrics();

/** Express middleware. Health probes are excluded so a monitor polling /health cannot dilute or distort the customer-facing numbers. */
export function requestMetricsMiddleware(metrics: RequestMetrics = requestMetrics) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.path === "/health" || req.path === "/health/live") { next(); return; }
    const start = Date.now(); let done = false;
    res.on("finish", () => { done = true; metrics.record(res.statusCode, Date.now() - start, false); });
    res.on("close", () => { if (!done) { done = true; metrics.record(res.statusCode, Date.now() - start, true); } });   // client left (or timed out) before a response finished
    next();
  };
}

// ── process samples ────────────────────────────────────────────────────────────

export type ProcessSample = { at: number; rssMb: number; heapMb: number; cpuPctOfAllowance: number | null; eventLoopLagP99Ms: number | null; uptimeSeconds: number };

export class ProcessSampler {
  private readonly ring: ProcessSample[] = [];
  private lastCpu = process.cpuUsage(); private lastAt = Date.now();
  private readonly loop = monitorEventLoopDelay({ resolution: 20 });
  constructor(private readonly cpuCoresAllowance: number, private readonly keep = 240) { this.loop.enable(); }

  sample(nowMs: number = Date.now()): ProcessSample {
    const m = process.memoryUsage();
    const cpu = process.cpuUsage(this.lastCpu); const wallUs = Math.max(1, (nowMs - this.lastAt) * 1000);
    this.lastCpu = process.cpuUsage(); this.lastAt = nowMs;
    const lag = this.loop.count > 0 ? this.loop.percentile(99) / 1e6 : null;   // ns -> ms
    this.loop.reset();
    const s: ProcessSample = {
      at: nowMs, rssMb: Math.round(m.rss / 1048576), heapMb: Math.round(m.heapUsed / 1048576),
      cpuPctOfAllowance: Math.round(((cpu.user + cpu.system) / wallUs / this.cpuCoresAllowance) * 1000) / 10,
      eventLoopLagP99Ms: lag === null ? null : Math.round(lag), uptimeSeconds: Math.round(process.uptime()),
    };
    this.ring.push(s); if (this.ring.length > this.keep) this.ring.shift();
    return s;
  }
  recent(): ProcessSample[] { return [...this.ring]; }
  stop(): void { this.loop.disable(); }
}
