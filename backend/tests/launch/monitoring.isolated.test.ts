import { describe, it, expect, vi, beforeEach } from "vitest";
import http from "node:http";
import express from "express";
import type { AddressInfo } from "node:net";

// Evidence class: LOCAL, NO DATABASE, NO PROVIDER. The REAL rule engine, request metrics, collectors (against a stub database) and admin route run with a fake clock.
// Proves rule logic: sustained-duration, deduplication, severity ladder, auto-resolve, unknown-is-not-healthy, acknowledgement, ownership, escalation, threshold
// validation, notification failure handling, route permission and audit-first refusal. NOT proven: any host metric, real traffic, a durable store, or delivery of a notification to a person.

const audit = vi.hoisted(() => ({ intentOk: true, calls: [] as string[] }));
vi.mock("../../src/lib/auditReliable", () => ({
  newAuditKey: () => "k", auditIntentFirst: async (p: { actionType: string }) => { audit.calls.push("intent:" + p.actionType); return audit.intentOk ? { ok: true } : { ok: false, error: "down" }; },
  auditCompletion: async (p: { actionType: string }, o: string) => { audit.calls.push(o + ":" + p.actionType); },
}));

import { RequestMetrics, MIN_REQUESTS_FOR_RATES } from "../../src/lib/monitoring/appMetrics";
import { MonitoringEngine, DEFAULT_RULES, type Notifier, type Signals } from "../../src/lib/monitoring/monitoringEngine";
import { collectDbSignals } from "../../src/lib/monitoring/collectors";
import { MonitoringService } from "../../src/lib/monitoring/monitoringService";

const T0 = 1_800_000_000_000; const S = (n: number) => T0 + n * 1000;
const sig = (o: Record<string, number | null>): Signals => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));

describe("request metrics", () => {
  it("reports unknown (null), not healthy, below the minimum request count", () => {
    const m = new RequestMetrics(); for (let i = 0; i < MIN_REQUESTS_FOR_RATES - 1; i++) m.record(200, 30, false, T0);
    const s = m.snapshot(5, T0); expect(s.requests).toBe(MIN_REQUESTS_FOR_RATES - 1); expect(s.p95Ms).toBeNull(); expect(s.errorRate5xxPct).toBeNull();
  });
  it("computes error rate and the p95 bucket upper bound, counts aborted separately, and ages out old minutes", () => {
    const m = new RequestMetrics(); for (let i = 0; i < 90; i++) m.record(200, 40, false, T0); for (let i = 0; i < 6; i++) m.record(500, 3000, false, T0); for (let i = 0; i < 4; i++) m.record(200, 200, true, T0);
    const s = m.snapshot(5, T0); expect(s.requests).toBe(100); expect(s.s5xx).toBe(6); expect(s.aborted).toBe(4); expect(s.errorRate5xxPct).toBe(6); expect(s.p50Ms).toBe(50); expect(s.p95Ms).toBe(5000); expect(s.slow).toBe(0);
    expect(m.snapshot(5, T0 + 10 * 60_000).requests).toBe(0);
  });
  it("middleware ignores health probes and records the rest", async () => {
    const { requestMetricsMiddleware } = await import("../../src/lib/monitoring/appMetrics"); const m = new RequestMetrics();
    const app = express(); app.use(requestMetricsMiddleware(m)); app.get("/health/live", (_q, r) => { r.send("ok"); }); app.get("/x", (_q, r) => { r.status(503).send("no"); });
    const srv = http.createServer(app); await new Promise<void>(r => srv.listen(0, "127.0.0.1", () => r())); const port = (srv.address() as AddressInfo).port;
    for (const p of ["/health/live", "/x", "/x"]) await new Promise<void>(r => http.get({ host: "127.0.0.1", port, path: p }, x => { x.resume(); x.on("end", () => r()); }));
    await new Promise(r => setTimeout(r, 30)); srv.close();
    const s = m.snapshot(5); expect(s.requests).toBe(2); expect(s.s5xx).toBe(2);
  });
});

describe("rule engine", () => {
  let notes: Array<{ kind: string; id: string; sev: string }>; let notifier: Notifier; let e: MonitoringEngine;
  beforeEach(() => { notes = []; notifier = ({ kind, incident }) => { notes.push({ kind, id: incident.id, sev: incident.severity }); }; e = new MonitoringEngine(notifier); });

  it("does not alert before the sustained duration, then opens ONE incident and does not duplicate it", async () => {
    await e.evaluate(sig({ "proc.memory_pct": 85 }), S(0)); await e.evaluate(sig({ "proc.memory_pct": 85 }), S(200));
    expect(e.listIncidents()).toHaveLength(0);                                                           // high needs 300 s
    await e.evaluate(sig({ "proc.memory_pct": 85 }), S(320)); expect(e.listIncidents()).toHaveLength(1); expect(e.listIncidents()[0].severity).toBe("high");
    for (let t = 340; t < 700; t += 20) await e.evaluate(sig({ "proc.memory_pct": 85 }), S(t));
    expect(e.listIncidents()).toHaveLength(1); expect(e.listIncidents()[0].occurrences).toBeGreaterThan(10); expect(notes.filter(n => n.kind === "opened")).toHaveLength(1);
  });
  it("a short spike never alerts, and the sustained timer restarts after it clears", async () => {
    await e.evaluate(sig({ "proc.memory_pct": 95 }), S(0)); await e.evaluate(sig({ "proc.memory_pct": 50 }), S(60)); await e.evaluate(sig({ "proc.memory_pct": 95 }), S(100)); await e.evaluate(sig({ "proc.memory_pct": 95 }), S(200));
    expect(e.listIncidents()).toHaveLength(0);
  });
  it("raises severity up the ladder inside the same incident", async () => {
    await e.evaluate(sig({ "proc.memory_pct": 75 }), S(0)); await e.evaluate(sig({ "proc.memory_pct": 75 }), S(901)); expect(e.listIncidents()[0].severity).toBe("medium");
    await e.evaluate(sig({ "proc.memory_pct": 92 }), S(920)); await e.evaluate(sig({ "proc.memory_pct": 92 }), S(1050));
    const inc = e.listIncidents(); expect(inc).toHaveLength(1); expect(inc[0].severity).toBe("critical"); expect(notes.map(n => n.kind)).toEqual(["opened", "severity_raised"]);
  });
  it("auto-resolves only after being clear for the clear duration, and holds open while still above the clear line", async () => {
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 25 }), S(0)); await e.evaluate(sig({ "http.error_rate_5xx_pct": 25 }), S(130)); expect(e.listIncidents()[0].severity).toBe("critical");
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 1 }), S(200)); expect(e.listIncidents()[0].status).toBe("open");
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 1 }), S(400)); expect(e.listIncidents()[0].status).toBe("open");
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 1 }), S(520)); expect(e.listIncidents()[0].status).toBe("resolved"); expect(notes.at(-1)?.kind).toBe("resolved");
  });
  it("UNKNOWN is never healthy: an unreadable signal neither opens, clears nor resolves", async () => {
    await e.evaluate(sig({ "db.unhealthy": 1 }), S(0)); await e.evaluate(sig({ "db.unhealthy": 1 }), S(70)); expect(e.listIncidents()[0].status).toBe("open");
    await e.evaluate(sig({ "db.unhealthy": null }), S(5000)); expect(e.listIncidents()[0].status).toBe("open");
    expect(e.unknownRules(S(5000)).some(u => u.ruleId === "db_health")).toBe(true);
    const f = new MonitoringEngine(notifier); await f.evaluate(sig({ "tx.failed_15m": null }), S(0)); expect(f.listIncidents()).toHaveLength(0);
  });
  it("acknowledgement, ownership and manual resolution (note required) are recorded on the timeline; acknowledged incidents are not escalated", async () => {
    await e.evaluate(sig({ "recon.open_critical": 2 }), S(0)); const id = e.listIncidents()[0].id;
    expect(e.acknowledge(id, "admin-1", "looking")).toBeNull(); expect(e.acknowledge(id, "admin-2", "again")).toMatch(/already/);
    expect(e.assign(id, "Ngozi (finance)", "admin-1")).toBeNull(); expect(e.getIncident(id)?.owner).toBe("Ngozi (finance)");
    await e.evaluate(sig({ "recon.open_critical": 2 }), S(5000)); expect(e.getIncident(id)?.escalations).toBe(0);
    expect(e.resolveManually(id, "admin-1", "short")).toMatch(/note/); expect(e.resolveManually(id, "admin-1", "Mismatch traced to a duplicate settlement line and reversed.")).toBeNull();
    expect(e.getIncident(id)?.status).toBe("resolved"); expect(e.getIncident(id)?.timeline.map(t => t.kind)).toEqual(["opened", "acknowledged", "assigned", "resolved"]);
  });
  it("escalates an unacknowledged incident one level, once per period, and reminds at the top", async () => {
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 3 }), S(0)); await e.evaluate(sig({ "http.error_rate_5xx_pct": 3 }), S(601)); expect(e.listIncidents()[0].severity).toBe("medium");
    await e.evaluate(sig({ "http.error_rate_5xx_pct": 3 }), S(601 + 1801)); const i = e.listIncidents()[0]; expect(i.severity).toBe("high"); expect(i.escalations).toBe(1); expect(notes.at(-1)?.kind).toBe("escalated");
  });
  it("a failing notifier never breaks evaluation, is recorded, and raises the monitoring-health signal", async () => {
    const bad = new MonitoringEngine(() => { throw new Error("channel down"); });
    await bad.evaluate(sig({ "recon.open_critical": 1 }), S(0)); const i = bad.listIncidents()[0];
    expect(i.status).toBe("open"); expect(i.notifyFailures).toBe(1); expect(i.timeline.some(t => t.kind === "notify_failed")).toBe(true); expect(bad.notifyFailuresLastHour(S(1))).toBe(1);
  });
  it("threshold overrides are validated: bounds, ordering, unknown rule, critical rules cannot be disabled; every change is recorded", () => {
    expect(e.setOverride("nope", {}, "a")).toMatch(/unknown/);
    expect(e.setOverride("proc_memory", { rungs: { high: { threshold: 120 } } }, "a")).toMatch(/between/);
    expect(e.setOverride("proc_memory", { rungs: { high: { threshold: 95 } } }, "a")).toMatch(/must not have a lower/);
    expect(e.setOverride("proc_memory", { rungs: { high: { sustainedSec: -1 } } }, "a")).toMatch(/sustainedSec/);
    expect(e.setOverride("proc_memory", { enabled: false }, "a")).toMatch(/critical/);
    expect(e.setOverride("proc_memory", { rungs: { high: { threshold: 78, sustainedSec: 240 } } }, "admin-9")).toBeNull();
    expect(e.rules.find(r => r.id === "proc_memory")!.rungs.find(r => r.severity === "high")).toMatchObject({ threshold: 78, sustainedSec: 240 });
    expect(e.history()[0]).toMatchObject({ actor: "admin-9", ruleId: "proc_memory" });
    expect(DEFAULT_RULES.find(r => r.id === "proc_memory")!.rungs.find(r => r.severity === "high")!.threshold).toBe(80);   // defaults are not mutated by an override
  });
});

describe("database signals and the service", () => {
  const stub = (counts: Record<string, number>, fail?: string) => ({ from: (table: string) => { const f: Record<string, unknown> = {}; const q: any = { select: () => q, eq: (c: string, v: unknown) => { f[c] = v; return q; }, gte: () => q, lt: () => q, in: () => q, limit: () => q,
    then: (res: (v: unknown) => void) => res(fail ? { count: null, data: null, error: { message: fail } } : { count: counts[`${table}:${f.severity ?? f.status ?? f.event_type ?? ""}`] ?? 0, data: [{ job_name: "group_automatic_payouts" }, { job_name: "group_automatic_payouts" }], error: null }) }; return q; } });
  it("reads the signals; scheduler off and provider mock are unknown BY DESIGN, not healthy", async () => {
    const s = await collectDbSignals(stub({ "reconciliation_mismatches:critical": 2, "transactions:failed": 7 }), { schedulerEnabled: false, providerMode: "mock" }, T0);
    expect(s["recon.open_critical"].value).toBe(2); expect(s["tx.failed_15m"].value).toBe(7);
    expect(s["sched.essential_unhealthy"]).toMatchObject({ value: null, expectedUnknown: true }); expect(s["provider.failure_rate_pct"]).toMatchObject({ value: null, expectedUnknown: true });
    const on = await collectDbSignals(stub({}), { schedulerEnabled: true, providerMode: "mock" }, T0); expect(on["sched.essential_unhealthy"].value).toBe(1);   // distinct jobs
  });
  it("a failed read is unknown with a reason (and NOT expected), never zero", async () => {
    const s = await collectDbSignals(stub({}, "permission denied"), { schedulerEnabled: true, providerMode: "mock" }, T0);
    expect(s["tx.failed_15m"]).toMatchObject({ value: null, expectedUnknown: false }); expect(s["tx.failed_15m"].reason).toMatch(/permission denied/);
  });
  it("service tick: healthy database -> no incidents; database down -> critical after the sustained duration; unreadable signals are counted, expected unknowns are not", async () => {
    let dbOk = true; const svc = new MonitoringService({ db: stub({}), dbCheck: async () => ({ error: dbOk ? null : { message: "x" } }), collector: () => ({ schedulerEnabled: false, providerMode: "mock" }), notifier: () => undefined, config: { memoryLimitMb: 512, cpuCores: 0.5, intervalSec: 30, dbCacheSec: 60 } });
    await svc.tick(S(0)); expect(svc.engine.listIncidents()).toHaveLength(0); expect(svc.lastSignals["monitoring.unreadable_signals"].value).toBe(0);
    dbOk = false; await svc.tick(S(30)); await svc.tick(S(100)); await svc.tick(S(220)); await svc.tick(S(260));
    const inc = svc.engine.listIncidents().find(i => i.ruleId === "db_health"); expect(inc?.severity).toBe("critical"); svc.stop();
  });
});

describe("admin route", () => {
  async function serve(role: unknown) {
    const { getMonitoring } = await import("../../src/lib/monitoring/monitoringService"); void getMonitoring;
    const mod = await import("../../src/lib/monitoring/monitoringService"); const svc = new MonitoringService({ db: { from: () => ({}) }, dbCheck: async () => ({ error: null }), collector: () => ({ schedulerEnabled: false, providerMode: "mock" }), notifier: () => undefined });
    (mod as unknown as { __svc: MonitoringService }).__svc = svc;
    vi.spyOn(mod, "getMonitoring").mockReturnValue(svc);
    const router = (await import("../../src/routes/adminMonitoring")).default;
    const app = express(); app.use(express.json()); app.use((req, _r, n) => { (req as any).adminRole = role; (req as any).userId = "00000000-0000-4000-8000-000000000001"; n(); }); app.use("/m", router);
    const srv = http.createServer(app); await new Promise<void>(r => srv.listen(0, "127.0.0.1", () => r())); return { svc, srv, port: (srv.address() as AddressInfo).port };
  }
  const call = (port: number, method: string, path: string, body?: unknown) => new Promise<{ status: number; json: any }>(r => { const q = http.request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json" } }, x => { let b = ""; x.on("data", d => b += d); x.on("end", () => r({ status: x.statusCode!, json: b ? JSON.parse(b) : null })); }); if (body) q.write(JSON.stringify(body)); q.end(); });

  it("status is readable by any admin and states its own limits; changes need manage_system and an audit record first", async () => {
    audit.calls.length = 0; audit.intentOk = true;
    const { svc, srv, port } = await serve({ permissions: {} });
    await svc.engine.evaluate(sig({ "recon.open_critical": 1 }), Date.now()); const id = svc.engine.listIncidents()[0].id;
    await svc.tick();
    const st = await call(port, "GET", "/m/status"); expect(st.status).toBe(200); expect(st.json.limits.length).toBeGreaterThan(3); expect(st.json.notification.independentlyVerifiedChannel).toBe(false); expect(st.json.openIncidents.length).toBeGreaterThan(0);
    expect((await call(port, "POST", `/m/incidents/${id}/acknowledge`, {})).status).toBe(403); expect(audit.calls).toHaveLength(0);
    srv.close(); svc.stop();
    const b = await serve({ permissions: { manage_system: true } }); await b.svc.engine.evaluate(sig({ "recon.open_critical": 1 }), Date.now()); const id2 = b.svc.engine.listIncidents()[0].id;
    const ok = await call(b.port, "POST", `/m/incidents/${id2}/acknowledge`, { note: "on it" }); expect(ok.status).toBe(200); expect(ok.json.incident.status).toBe("acknowledged"); expect(audit.calls).toEqual(["intent:monitoring_incident_acknowledge", "completed:monitoring_incident_acknowledge"]);
    audit.calls.length = 0; audit.intentOk = false;
    const refused = await call(b.port, "POST", `/m/incidents/${id2}/assign`, { owner: "X" }); expect(refused.status).toBe(503); expect(b.svc.engine.getIncident(id2)?.owner).not.toBe("X");   // audit unavailable => change refused
    audit.intentOk = true; const bad = await call(b.port, "PUT", "/m/rules/proc_memory", { rungs: { high: { threshold: 500 } } }); expect(bad.status).toBe(400);
    b.srv.close(); b.svc.stop();
  });
});
