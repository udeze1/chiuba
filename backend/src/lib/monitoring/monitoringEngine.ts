// Alert rules, thresholds, sustained-duration logic, deduplication, acknowledgement, ownership, escalation and incident history.
// PURE and deterministic (time and notifier are injected) so every rule can be tested without a clock, a database or a provider.
//
// HONEST LIMITS (also shown on the dashboard): incidents and threshold overrides live IN MEMORY in this process. A restart clears them. A durable store is
// proposed (supabase/proposed/monitoring_incidents_PROPOSED.sql, NOT applied). Until then the restart itself is detected from the database ("backend_started"
// events), every human action is written to the audit trail by the route, and the host's own restart notification is the second source.
// A signal that cannot be read (null) is UNKNOWN: it never opens, clears or resolves an incident and is never shown as healthy.

import { randomUUID } from "crypto";

export type Severity = "low" | "medium" | "high" | "critical";
export const SEVERITY_ORDER: Severity[] = ["low", "medium", "high", "critical"];
const rank = (s: Severity) => SEVERITY_ORDER.indexOf(s);
const bump = (s: Severity): Severity => SEVERITY_ORDER[Math.min(SEVERITY_ORDER.length - 1, rank(s) + 1)];

export type Rung = { severity: Severity; threshold: number; sustainedSec: number };
export type Rule = {
  id: string; title: string; layer: "infrastructure" | "application" | "monitoring";
  metric: string; op: "gte" | "lte";               // breach when value >= threshold (gte) or <= threshold (lte)
  unit: string; rungs: Rung[];                      // ascending severity; the highest rung that has been breached for its own sustainedSec decides the severity
  clearSec: number;                                 // must be continuously clear this long before auto-resolve (stops flapping)
  escalateAfterSec: number;                         // unacknowledged for this long: severity rises one level and the owner is re-notified (once per period)
  bounds: { min: number; max: number };             // an override may never leave this range
  guidance: string[];                               // what the on-call person does first
  enabled: boolean;
};

export type SignalValue = { value: number | null; reason?: string; expectedUnknown?: boolean };   // expectedUnknown: unknown BY DESIGN (scheduler off, provider in mock mode)
export type Signals = Record<string, SignalValue>;

export type IncidentStatus = "open" | "acknowledged" | "resolved";
export type TimelineEntry = { at: string; kind: string; actor: string; note: string };
export type Incident = {
  id: string; ruleId: string; title: string; layer: Rule["layer"]; metric: string; unit: string;
  severity: Severity; peakSeverity: Severity; status: IncidentStatus;
  openedAt: string; lastSeenAt: string; occurrences: number;       // occurrences = evaluations that confirmed the breach (deduplication: ONE incident, not one per tick)
  lastValue: number | null; peakValue: number | null; threshold: number;
  acknowledgedAt: string | null; acknowledgedBy: string | null; owner: string | null;
  escalations: number; lastNotifiedAt: string | null; notifyFailures: number;
  resolvedAt: string | null; resolvedBy: string | null; resolution: string | null;
  guidance: string[]; timeline: TimelineEntry[];
};
export type NotifyKind = "opened" | "severity_raised" | "escalated" | "resolved";
export type Notifier = (event: { kind: NotifyKind; incident: Incident }) => void | Promise<void>;

const r = (severity: Severity, threshold: number, sustainedSec: number): Rung => ({ severity, threshold, sustainedSec });

/**
 * SAFE INITIAL THRESHOLDS for a Render Starter staging service (512 MB, 0.5 CPU) and a quiet staging user base. They are starting points, not measured
 * capacity: tune from real staging evidence. Memory and CPU are percentages of the ALLOWANCE (MONITORING_MEMORY_LIMIT_MB, MONITORING_CPU_CORES), not of the laptop.
 */
export const DEFAULT_RULES: Rule[] = [
  { id: "proc_memory", title: "Backend memory is close to its limit", layer: "infrastructure", metric: "proc.memory_pct", op: "gte", unit: "% of allowance",
    rungs: [r("medium", 70, 900), r("high", 80, 300), r("critical", 90, 120)], clearSec: 300, escalateAfterSec: 1800, bounds: { min: 40, max: 98 },
    guidance: ["Open the service's Metrics page on the host and confirm memory against the plan limit.", "Check recent deploys and whether a PDF statement or bulk job is running.", "If sustained above 80%, move to the next instance size BEFORE it reaches 90%: an out-of-memory kill restarts the process and drops in-flight requests."], enabled: true },
  { id: "proc_cpu", title: "Backend CPU is saturated", layer: "infrastructure", metric: "proc.cpu_pct", op: "gte", unit: "% of allowance",
    rungs: [r("medium", 80, 900), r("high", 95, 600)], clearSec: 300, escalateAfterSec: 3600, bounds: { min: 50, max: 100 },
    guidance: ["Compare with the request rate on the dashboard: is it traffic or a runaway job?", "Check the scheduler page for a job running long.", "Sustained saturation raises response times for everyone: plan an upgrade."], enabled: true },
  { id: "event_loop_lag", title: "Backend is slow to respond internally (event-loop lag)", layer: "infrastructure", metric: "proc.event_loop_lag_p99_ms", op: "gte", unit: "ms",
    rungs: [r("medium", 200, 300), r("high", 1000, 120)], clearSec: 300, escalateAfterSec: 3600, bounds: { min: 50, max: 5000 },
    guidance: ["Something is blocking the single Node thread (a heavy loop, PDF or JSON work).", "Check what ran at the time (scheduler, statements) before the lag started."], enabled: true },
  { id: "restarts", title: "Backend restarted repeatedly", layer: "infrastructure", metric: "app.restarts_last_hour", op: "gte", unit: "restarts / hour",
    rungs: [r("medium", 2, 0), r("high", 4, 0)], clearSec: 3600, escalateAfterSec: 3600, bounds: { min: 1, max: 20 },
    guidance: ["Read the host's deploy and restart events and the last log lines before each restart.", "Memory exhaustion and a failing health check are the usual causes.", "A restart during a money operation can leave a payment pending: check the unresolved-payments page."], enabled: true },
  { id: "http_p95", title: "API responses are slow (p95)", layer: "application", metric: "http.p95_ms", op: "gte", unit: "ms (upper bound of the p95 bucket)",
    rungs: [r("medium", 1000, 600), r("high", 2500, 300)], clearSec: 300, escalateAfterSec: 3600, bounds: { min: 250, max: 10000 },
    guidance: ["Check database health and provider health first: most slowness is a slow dependency.", "Check CPU, memory and event-loop lag for a local cause."], enabled: true },
  { id: "http_5xx", title: "API error rate is elevated", layer: "application", metric: "http.error_rate_5xx_pct", op: "gte", unit: "% of requests",
    rungs: [r("medium", 2, 600), r("high", 5, 300), r("critical", 20, 120)], clearSec: 300, escalateAfterSec: 1800, bounds: { min: 1, max: 50 },
    guidance: ["Read the recent error logs by request id.", "If the database or a provider is down, the rate follows it: fix that, not the API.", "At critical, consider maintenance mode so customers see a clear message."], enabled: true },
  { id: "http_aborted", title: "Requests are being abandoned or timing out", layer: "application", metric: "http.aborted_5m", op: "gte", unit: "requests / 5 min",
    rungs: [r("medium", 10, 300), r("high", 50, 300)], clearSec: 300, escalateAfterSec: 3600, bounds: { min: 3, max: 500 },
    guidance: ["Clients are hanging up before an answer: usually slow responses or a flaky network path.", "Compare with p95 latency and the host's health-check events."], enabled: true },
  { id: "db_health", title: "Database is not answering", layer: "application", metric: "db.unhealthy", op: "gte", unit: "1 = down",
    rungs: [r("high", 1, 60), r("critical", 1, 180)], clearSec: 120, escalateAfterSec: 900, bounds: { min: 1, max: 1 },
    guidance: ["Check Supabase project status (a free project pauses after a week of inactivity).", "Customers cannot sign in or move money while the database is down: say so in the app status message.", "Do NOT restart the backend repeatedly: it will recover by itself when the database does."], enabled: true },
  { id: "db_latency", title: "Database responses are slow", layer: "application", metric: "db.latency_ms", op: "gte", unit: "ms",
    rungs: [r("medium", 800, 600), r("high", 2000, 300)], clearSec: 300, escalateAfterSec: 3600, bounds: { min: 200, max: 5000 },
    guidance: ["Check Supabase for load or a long-running query.", "Compare the region distance: the backend and database should be close."], enabled: true },
  { id: "scheduler", title: "Essential scheduled jobs are failing", layer: "application", metric: "sched.essential_unhealthy", op: "gte", unit: "jobs with a failed run in the last 30 min",
    rungs: [r("medium", 1, 900), r("high", 3, 600)], clearSec: 300, escalateAfterSec: 1800, bounds: { min: 1, max: 20 },
    guidance: ["Open the Jobs page: see which job and its last error.", "An essential job covers payouts, reconciliation or recovery: a failed run means money or checks are waiting. A job that has stopped running without failing is NOT detected here: read the Jobs page for late jobs.", "Unknown while the scheduler is switched off (staging): that is expected, not healthy."], enabled: true },
  { id: "failed_tx", title: "Transactions are failing", layer: "application", metric: "tx.failed_15m", op: "gte", unit: "failed / 15 min",
    rungs: [r("medium", 5, 0), r("high", 15, 0), r("critical", 40, 0)], clearSec: 600, escalateAfterSec: 1800, bounds: { min: 1, max: 500 },
    guidance: ["Open Money transactions filtered to failed and read the failure reasons.", "A single cause (provider outage, limits) usually explains a burst.", "Check that each failed debit was reversed: see the unresolved-payments page."], enabled: true },
  { id: "stuck_tx", title: "Provider payments waiting too long", layer: "application", metric: "tx.pending_over_30m", op: "gte", unit: "payments",
    rungs: [r("medium", 1, 600), r("high", 5, 300), r("critical", 20, 300)], clearSec: 600, escalateAfterSec: 1800, bounds: { min: 1, max: 200 },
    guidance: ["Open Payments awaiting provider.", "Each is a customer who was debited and has no answer: resolve with the provider's evidence, never by guessing."], enabled: true },
  { id: "provider", title: "Payment provider is failing", layer: "application", metric: "provider.failure_rate_pct", op: "gte", unit: "% of calls",
    rungs: [r("medium", 10, 600), r("high", 25, 300), r("critical", 50, 300)], clearSec: 600, escalateAfterSec: 1800, bounds: { min: 5, max: 100 },
    guidance: ["Open Provider health.", "Contact the provider with the request ids. Consider holding withdrawals until it recovers.", "Unknown while the provider is in mock mode: that is expected, not healthy."], enabled: true },
  { id: "recon_critical", title: "Reconciliation found critical discrepancies", layer: "application", metric: "recon.open_critical", op: "gte", unit: "open mismatches",
    rungs: [r("critical", 1, 0)], clearSec: 0, escalateAfterSec: 900, bounds: { min: 1, max: 1 },
    guidance: ["Open Reconciliation. A critical mismatch means ledger and reality disagree: stop and investigate before moving more money.", "Never edit the ledger: corrections are reversing entries."], enabled: true },
  { id: "recon_high", title: "Reconciliation found high-severity discrepancies", layer: "application", metric: "recon.open_high", op: "gte", unit: "open mismatches",
    rungs: [r("high", 1, 0)], clearSec: 0, escalateAfterSec: 3600, bounds: { min: 1, max: 50 },
    guidance: ["Open Reconciliation and assign each mismatch to an owner."], enabled: true },
  { id: "integrity_events", title: "Open critical integrity events", layer: "application", metric: "integrity.open_critical", op: "gte", unit: "open events",
    rungs: [r("critical", 1, 0)], clearSec: 0, escalateAfterSec: 900, bounds: { min: 1, max: 1 },
    guidance: ["Open System health: read the critical events (ledger invariants, audit gaps, evidence divergence).", "Treat as a stop-and-investigate condition."], enabled: true },
  { id: "monitoring_blind", title: "Monitoring cannot read some signals", layer: "monitoring", metric: "monitoring.unreadable_signals", op: "gte", unit: "signals",
    rungs: [r("low", 1, 900), r("medium", 4, 900)], clearSec: 300, escalateAfterSec: 7200, bounds: { min: 1, max: 20 },
    guidance: ["A rule that cannot read its signal is blind, not healthy. Open the monitoring page to see which signals and why.", "Signals that are unknown by design (scheduler off, provider in mock mode) are listed separately and do not count here."], enabled: true },
  { id: "monitoring_notify", title: "Alert notifications are failing", layer: "monitoring", metric: "monitoring.notify_failures_1h", op: "gte", unit: "failures / hour",
    rungs: [r("medium", 1, 0), r("high", 5, 0)], clearSec: 1800, escalateAfterSec: 3600, bounds: { min: 1, max: 50 },
    guidance: ["Alerts are being raised but not delivered. Check the dashboard directly until the channel is repaired.", "Do not assume silence means health."], enabled: true },
];

type RuleState = { breachSince: Record<string, number | null>; clearSince: number | null; unknownSince: number | null; incidentId: string | null; lastEscalationAt: number | null };
export type OverridePatch = { enabled?: boolean; rungs?: Partial<Record<Severity, { threshold?: number; sustainedSec?: number }>> };
export type ConfigChange = { at: string; actor: string; ruleId: string; before: unknown; after: unknown };

const cmp = (op: Rule["op"], v: number, t: number) => (op === "gte" ? v >= t : v <= t);
const iso = (ms: number) => new Date(ms).toISOString();

export class MonitoringEngine {
  readonly rules: Rule[];
  private readonly state = new Map<string, RuleState>();
  private readonly incidents = new Map<string, Incident>();
  private readonly configChanges: ConfigChange[] = [];
  private notifyFailureTimes: number[] = [];
  lastEvaluatedAt: number | null = null;

  constructor(private readonly notifier: Notifier, rules: Rule[] = DEFAULT_RULES, private readonly keepIncidents = 500) {
    this.rules = rules.map(x => ({ ...x, rungs: x.rungs.map(y => ({ ...y })), guidance: [...x.guidance] }));
    for (const x of this.rules) this.state.set(x.id, { breachSince: {}, clearSince: null, unknownSince: null, incidentId: null, lastEscalationAt: null });
  }

  // ── configuration ────────────────────────────────────────────────────────────
  /** Validated threshold / sustained-duration override. A rule that has a critical rung can never be disabled. Returns an error string or null. */
  setOverride(ruleId: string, patch: OverridePatch, actor: string, nowMs: number = Date.now()): string | null {
    const rule = this.rules.find(x => x.id === ruleId);
    if (!rule) return `unknown rule "${ruleId}"`;
    const before = JSON.parse(JSON.stringify({ enabled: rule.enabled, rungs: rule.rungs }));
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") return "enabled must be true or false";
    if (patch.enabled === false && rule.rungs.some(x => x.severity === "critical")) return "a rule with a critical level cannot be switched off";
    const next = rule.rungs.map(x => ({ ...x }));
    for (const [sev, v] of Object.entries(patch.rungs ?? {})) {
      const rung = next.find(x => x.severity === sev);
      if (!rung) return `rule "${ruleId}" has no ${sev} level`;
      if (v?.threshold !== undefined) {
        if (typeof v.threshold !== "number" || !Number.isFinite(v.threshold)) return "threshold must be a number";
        if (v.threshold < rule.bounds.min || v.threshold > rule.bounds.max) return `threshold must be between ${rule.bounds.min} and ${rule.bounds.max} for "${ruleId}"`;
        rung.threshold = v.threshold;
      }
      if (v?.sustainedSec !== undefined) {
        if (!Number.isInteger(v.sustainedSec) || v.sustainedSec < 0 || v.sustainedSec > 3600) return "sustainedSec must be a whole number between 0 and 3600";
        rung.sustainedSec = v.sustainedSec;
      }
    }
    for (let i = 1; i < next.length; i++) if (rule.op === "gte" ? next[i].threshold < next[i - 1].threshold : next[i].threshold > next[i - 1].threshold) return "a higher severity level must not have a lower threshold than a lower level";
    rule.rungs = next; if (patch.enabled !== undefined) rule.enabled = patch.enabled;
    this.state.get(ruleId)!.breachSince = {};
    this.configChanges.push({ at: iso(nowMs), actor, ruleId, before, after: { enabled: rule.enabled, rungs: next } });
    if (this.configChanges.length > 200) this.configChanges.shift();
    return null;
  }

  // ── evaluation ───────────────────────────────────────────────────────────────
  async evaluate(signals: Signals, nowMs: number = Date.now()): Promise<void> {
    this.lastEvaluatedAt = nowMs;
    const pending: Array<{ kind: NotifyKind; incident: Incident }> = [];
    for (const rule of this.rules) {
      const st = this.state.get(rule.id)!; const sig = signals[rule.metric];
      const value = sig && sig.value !== null && Number.isFinite(sig.value) ? sig.value : null;
      if (!rule.enabled) continue;
      if (value === null) { st.unknownSince ??= nowMs; continue; }       // unknown: never opens, clears or resolves
      st.unknownSince = null;
      let active: Rung | null = null;
      for (const rung of rule.rungs) {
        if (cmp(rule.op, value, rung.threshold)) {
          st.breachSince[rung.severity] ??= nowMs;
          if ((nowMs - (st.breachSince[rung.severity] as number)) / 1000 >= rung.sustainedSec) active = rung;
        } else st.breachSince[rung.severity] = null;
      }
      let inc = st.incidentId ? this.incidents.get(st.incidentId) ?? null : null;
      if (inc && inc.status === "resolved") { inc = null; st.incidentId = null; }
      const anyBreach = rule.rungs.some(x => cmp(rule.op, value, x.threshold));
      if (active) {
        st.clearSince = null;
        if (!inc) {
          inc = this.open(rule, active, value, nowMs); st.incidentId = inc.id; st.lastEscalationAt = nowMs; pending.push({ kind: "opened", incident: inc });
        } else {
          inc.occurrences++; inc.lastSeenAt = iso(nowMs); inc.lastValue = value; inc.peakValue = inc.peakValue === null ? value : (rule.op === "gte" ? Math.max(inc.peakValue, value) : Math.min(inc.peakValue, value));
          if (rank(active.severity) > rank(inc.peakSeverity)) {
            inc.peakSeverity = active.severity; if (rank(active.severity) > rank(inc.severity)) inc.severity = active.severity; inc.threshold = active.threshold;
            inc.timeline.push({ at: iso(nowMs), kind: "severity_raised", actor: "system", note: `Measured ${value} ${rule.unit}; severity is now ${inc.severity}.` });
            pending.push({ kind: "severity_raised", incident: inc });
          }
        }
      } else if (inc) {
        inc.lastValue = value; inc.lastSeenAt = iso(nowMs);
        if (!anyBreach) {
          st.clearSince ??= nowMs;
          if ((nowMs - st.clearSince) / 1000 >= rule.clearSec) { this.resolve(inc, "system", `Back within the threshold for ${rule.clearSec}s (${value} ${rule.unit}).`, nowMs); st.incidentId = null; st.clearSince = null; pending.push({ kind: "resolved", incident: inc }); }
        } else st.clearSince = null;     // below the sustained-duration bar but still not clear: hold the incident open
      }
      if (inc && inc.status === "open" && st.lastEscalationAt !== null && (nowMs - st.lastEscalationAt) / 1000 >= rule.escalateAfterSec) {
        st.lastEscalationAt = nowMs; inc.escalations++;
        const was = inc.severity; inc.severity = bump(inc.severity); if (rank(inc.severity) > rank(inc.peakSeverity)) inc.peakSeverity = inc.severity;
        inc.timeline.push({ at: iso(nowMs), kind: "escalated", actor: "system", note: `Not acknowledged after ${rule.escalateAfterSec}s: ${was === inc.severity ? "reminder sent (already at the highest level)" : `severity raised from ${was} to ${inc.severity}`}.` });
        pending.push({ kind: "escalated", incident: inc });
      }
    }
    this.trim();
    for (const ev of pending) await this.notify(ev.kind, ev.incident, nowMs);
  }

  private open(rule: Rule, rung: Rung, value: number, nowMs: number): Incident {
    const inc: Incident = {
      id: `INC-${new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, "")}-${randomUUID().slice(0, 6).toUpperCase()}`,
      ruleId: rule.id, title: rule.title, layer: rule.layer, metric: rule.metric, unit: rule.unit,
      severity: rung.severity, peakSeverity: rung.severity, status: "open", openedAt: iso(nowMs), lastSeenAt: iso(nowMs), occurrences: 1,
      lastValue: value, peakValue: value, threshold: rung.threshold, acknowledgedAt: null, acknowledgedBy: null, owner: null, escalations: 0, lastNotifiedAt: null, notifyFailures: 0,
      resolvedAt: null, resolvedBy: null, resolution: null, guidance: rule.guidance,
      timeline: [{ at: iso(nowMs), kind: "opened", actor: "system", note: `${value} ${rule.unit} against ${rung.threshold} for at least ${rung.sustainedSec}s.` }],
    };
    this.incidents.set(inc.id, inc); return inc;
  }
  private resolve(inc: Incident, actor: string, note: string, nowMs: number): void {
    inc.status = "resolved"; inc.resolvedAt = iso(nowMs); inc.resolvedBy = actor; inc.resolution = note;
    inc.timeline.push({ at: iso(nowMs), kind: "resolved", actor, note });
  }
  private async notify(kind: NotifyKind, inc: Incident, nowMs: number): Promise<void> {
    try { await this.notifier({ kind, incident: inc }); inc.lastNotifiedAt = iso(nowMs); }
    catch (err) {
      inc.notifyFailures++; this.notifyFailureTimes.push(nowMs);
      inc.timeline.push({ at: iso(nowMs), kind: "notify_failed", actor: "system", note: `Notification (${kind}) failed: ${(err as Error).message?.slice(0, 120) ?? "unknown"}. The incident is still on the dashboard.` });
    }
  }
  private trim(): void {
    if (this.incidents.size <= this.keepIncidents) return;
    for (const [id, inc] of this.incidents) { if (this.incidents.size <= this.keepIncidents) break; if (inc.status === "resolved") this.incidents.delete(id); }
  }
  notifyFailuresLastHour(nowMs: number = Date.now()): number {
    this.notifyFailureTimes = this.notifyFailureTimes.filter(t => nowMs - t < 3_600_000); return this.notifyFailureTimes.length;
  }

  // ── human actions (each returns an error string or null; the route audits them) ──
  acknowledge(id: string, actor: string, note: string | undefined, nowMs: number = Date.now()): string | null {
    const inc = this.incidents.get(id); if (!inc) return "incident not found"; if (inc.status === "resolved") return "incident is already resolved";
    if (inc.status === "acknowledged") return "incident is already acknowledged";
    inc.status = "acknowledged"; inc.acknowledgedAt = iso(nowMs); inc.acknowledgedBy = actor; inc.owner ??= actor;
    inc.timeline.push({ at: iso(nowMs), kind: "acknowledged", actor, note: note?.slice(0, 300) || "Acknowledged." }); return null;
  }
  assign(id: string, owner: string, actor: string, nowMs: number = Date.now()): string | null {
    const inc = this.incidents.get(id); if (!inc) return "incident not found"; if (inc.status === "resolved") return "incident is already resolved";
    if (!owner || owner.length > 80) return "owner is required (at most 80 characters)";
    inc.owner = owner; inc.timeline.push({ at: iso(nowMs), kind: "assigned", actor, note: `Owner set to ${owner}.` }); return null;
  }
  /** Manual resolution requires a note of what was found and done. If the condition is still breached it will open a NEW incident once the sustained bar is met again. */
  resolveManually(id: string, actor: string, note: string, nowMs: number = Date.now()): string | null {
    const inc = this.incidents.get(id); if (!inc) return "incident not found"; if (inc.status === "resolved") return "incident is already resolved";
    if (typeof note !== "string" || note.trim().length < 10) return "a resolution note of at least 10 characters (what was found and done) is required";
    this.resolve(inc, actor, note.trim().slice(0, 500), nowMs);
    for (const st of this.state.values()) if (st.incidentId === id) { st.incidentId = null; st.clearSince = null; st.breachSince = {}; }
    return null;
  }

  // ── read side ────────────────────────────────────────────────────────────────
  listIncidents(filter?: { status?: IncidentStatus }): Incident[] {
    return [...this.incidents.values()].filter(i => !filter?.status || i.status === filter.status).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }
  getIncident(id: string): Incident | undefined { return this.incidents.get(id); }
  history(): ConfigChange[] { return [...this.configChanges].reverse(); }
  /** Which rules cannot currently read their signal, and since when (for the "monitoring is blind" view). */
  unknownRules(nowMs: number = Date.now()): Array<{ ruleId: string; metric: string; sinceSec: number }> {
    return this.rules.filter(x => x.enabled && this.state.get(x.id)!.unknownSince !== null).map(x => ({ ruleId: x.id, metric: x.metric, sinceSec: Math.round((nowMs - this.state.get(x.id)!.unknownSince!) / 1000) }));
  }
}
