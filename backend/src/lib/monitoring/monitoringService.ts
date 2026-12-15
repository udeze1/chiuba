// Wires the pieces together for the running backend: request metrics + process sampler + database probe + database signals -> engine -> incidents.
// Read-only apart from the audit entries the route writes for human actions. Default notification = one structured log line per event (the host keeps logs;
// a log is NOT an independently verified human channel: see docs/CHIUBA_CAPACITY_AND_PERFORMANCE_MONITORING.md section 8). Failure of any part of
// monitoring never affects request handling: every step is caught, and a failed step is reported as an unknown signal.

import { MonitoringEngine, type Notifier, type Signals, type SignalValue } from "./monitoringEngine";
import { requestMetrics, ProcessSampler, type RequestMetrics } from "./appMetrics";
import { collectDbSignals, type Db, type CollectorOptions } from "./collectors";
import { probeDatabase, type DbProbeResult } from "../healthProbe";

export type MonitoringConfig = { memoryLimitMb: number; cpuCores: number; intervalSec: number; dbCacheSec: number };

export function monitoringConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MonitoringConfig {
  const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== "" && n >= lo && n <= hi ? n : d; };
  return { memoryLimitMb: num(env.MONITORING_MEMORY_LIMIT_MB, 512, 128, 65536), cpuCores: num(env.MONITORING_CPU_CORES, 0.5, 0.1, 64), intervalSec: num(env.MONITORING_INTERVAL_SEC, 30, 10, 300), dbCacheSec: num(env.MONITORING_DB_CACHE_SEC, 60, 15, 600) };
}

export const logNotifier: Notifier = ({ kind, incident }) => {
  console.error(`[MONITORING_ALERT] ${kind} ${incident.id} severity=${incident.severity} rule=${incident.ruleId} value=${incident.lastValue} ${incident.unit} status=${incident.status}`);
};

export class MonitoringService {
  readonly engine: MonitoringEngine; readonly sampler: ProcessSampler; private timer: NodeJS.Timeout | null = null;
  private dbSignals: Signals = {}; private dbReadAt = 0; private probe: DbProbeResult | null = null;
  lastSignals: Signals = {}; lastError: string | null = null;

  constructor(private readonly deps: { db: Db; dbCheck: () => PromiseLike<{ error: { message: string } | null }>; collector: () => CollectorOptions; metrics?: RequestMetrics; notifier?: Notifier; config?: MonitoringConfig }) {
    this.cfg = deps.config ?? monitoringConfigFromEnv();
    this.engine = new MonitoringEngine(deps.notifier ?? logNotifier);
    this.sampler = new ProcessSampler(this.cfg.cpuCores);
  }
  readonly cfg: MonitoringConfig;

  /** One cycle: sample, probe, (cached) database signals, evaluate. Never throws. */
  async tick(nowMs: number = Date.now()): Promise<Signals> {
    const sigs: Signals = {};
    try {
      const s = this.sampler.sample(nowMs); const m = (this.deps.metrics ?? requestMetrics).snapshot(5, nowMs);
      sigs["proc.memory_pct"] = { value: Math.round((s.rssMb / this.cfg.memoryLimitMb) * 1000) / 10 };
      sigs["proc.cpu_pct"] = { value: s.cpuPctOfAllowance }; sigs["proc.event_loop_lag_p99_ms"] = s.eventLoopLagP99Ms === null ? { value: null, reason: "no event-loop samples yet (first seconds after start)", expectedUnknown: true } : { value: s.eventLoopLagP99Ms };
      sigs["http.p95_ms"] = m.p95Ms === null ? { value: null, reason: "fewer than 20 requests in the last 5 minutes: not enough to judge", expectedUnknown: true } : { value: m.p95Ms };
      sigs["http.error_rate_5xx_pct"] = m.errorRate5xxPct === null ? { value: null, reason: "fewer than 20 requests in the last 5 minutes: not enough to judge", expectedUnknown: true } : { value: m.errorRate5xxPct };
      sigs["http.aborted_5m"] = { value: m.aborted };
    } catch (err) { this.lastError = `local sampling failed: ${(err as Error).message}`; }
    try {
      this.probe = await probeDatabase(this.deps.dbCheck, 5000);
      sigs["db.unhealthy"] = { value: this.probe.ok ? 0 : 1 }; sigs["db.latency_ms"] = this.probe.ok ? { value: this.probe.latencyMs } : { value: null, reason: "the database did not answer", expectedUnknown: true };
    } catch (err) { sigs["db.unhealthy"] = { value: null, reason: (err as Error).message }; }
    try {
      if (nowMs - this.dbReadAt >= this.cfg.dbCacheSec * 1000) { this.dbSignals = await collectDbSignals(this.deps.db, this.deps.collector(), nowMs); this.dbReadAt = nowMs; }
      Object.assign(sigs, this.dbSignals);
    } catch (err) { this.lastError = `database signals failed: ${(err as Error).message}`; }
    sigs["monitoring.unreadable_signals"] = { value: Object.entries(sigs).filter(([k, v]) => v.value === null && !v.expectedUnknown && !k.startsWith("monitoring.")).length };
    sigs["monitoring.notify_failures_1h"] = { value: this.engine.notifyFailuresLastHour(nowMs) };
    this.lastSignals = sigs;
    try { await this.engine.evaluate(sigs, nowMs); } catch (err) { this.lastError = `evaluation failed: ${(err as Error).message}`; }
    return sigs;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick().catch(() => undefined); }, this.cfg.intervalSec * 1000); this.timer.unref();
    this.tick().catch(() => undefined);
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; this.sampler.stop(); }
}

let instance: MonitoringService | null = null;
export const getMonitoring = (): MonitoringService | null => instance;
export function startMonitoring(deps: ConstructorParameters<typeof MonitoringService>[0]): MonitoringService {
  if (!instance) { instance = new MonitoringService(deps); instance.start(); }
  return instance;
}
export type { SignalValue };
