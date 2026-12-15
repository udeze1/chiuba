import { Router } from "express";
import { hasPermission } from "../lib/security";
import { auditIntentFirst, auditCompletion, newAuditKey, type AuditParams } from "../lib/auditReliable";
import { getMonitoring } from "../lib/monitoring/monitoringService";
import { requestMetrics } from "../lib/monitoring/appMetrics";
import type { Incident, IncidentStatus, OverridePatch } from "../lib/monitoring/monitoringEngine";

// Operations monitoring: system health, alerts, incidents. Mounted at /admin/monitoring, so the admin guard in index.ts covers every route. Reading needs any
// signed-in admin. Changing anything (acknowledge, assign, resolve, thresholds) needs manage_system AND an audit record written FIRST: if the audit trail is
// unavailable the change is refused. Nothing here moves money or touches the ledger.
const router = Router();
const PERMISSION = "manage_system";
const deny = (res: import("express").Response) => res.status(403).json({ error: `Missing permission: ${PERMISSION}` });
const down = (res: import("express").Response) => res.status(503).json({ error: "Monitoring is not running in this process." });
const auditDown = (res: import("express").Response) => res.status(503).json({ error: "The audit trail is unavailable, so this change cannot be made right now.", code: "AUDIT_UNAVAILABLE" });

const LIMITS = [
  "Incidents and threshold changes are held in memory by this process and are lost on restart; every human action is also in the audit trail. A durable store is proposed and not applied.",
  "This view is the application's own view. It cannot see the host's CPU/memory graphs, platform failures or the host's restart events: use the host's dashboard for those.",
  "Percentiles are the upper bound of a latency bucket, not exact values.",
  "Unknown means unreadable, never healthy. Signals unknown by design (scheduler off, provider in mock mode, too little traffic) are listed separately.",
  "Alert notifications currently go to the service log only. An independently verified human channel (email, SMS or chat) is not configured.",
];

router.get("/status", async (_req, res) => {
  const m = getMonitoring(); if (!m) { down(res); return; }
  const now = Date.now(); const sig = m.lastSignals;
  const rules = m.engine.rules.map(rule => {
    const s = sig[rule.metric]; const v = s?.value ?? null;
    const state = !rule.enabled ? "disabled" : v === null ? (s?.expectedUnknown ? "unknown_by_design" : "unreadable") : rule.rungs.some(x => (rule.op === "gte" ? v >= x.threshold : v <= x.threshold)) ? "breaching" : "ok";
    return { id: rule.id, title: rule.title, layer: rule.layer, metric: rule.metric, unit: rule.unit, op: rule.op, enabled: rule.enabled, rungs: rule.rungs, clearSec: rule.clearSec, escalateAfterSec: rule.escalateAfterSec, bounds: rule.bounds, value: v, reason: s?.reason ?? null, state };
  });
  const incidents = m.engine.listIncidents();
  res.json({
    success: true, generatedAt: new Date(now).toISOString(), lastEvaluatedAt: m.engine.lastEvaluatedAt ? new Date(m.engine.lastEvaluatedAt).toISOString() : null, lastError: m.lastError,
    environment: { appEnv: process.env.APP_ENV ?? null, nodeEnv: process.env.NODE_ENV ?? null, schedulerEnabled: process.env.SCHEDULER_ENABLED !== "false" },
    allowances: { memoryLimitMb: m.cfg.memoryLimitMb, cpuCores: m.cfg.cpuCores, intervalSec: m.cfg.intervalSec },
    process: { latest: m.sampler.recent().slice(-1)[0] ?? null, recent: m.sampler.recent().slice(-60) },
    http: { last5Min: requestMetrics.snapshot(5, now), last60Min: requestMetrics.snapshot(60, now) },
    rules, openIncidents: incidents.filter(i => i.status !== "resolved"), recentIncidents: incidents.slice(0, 50),
    unknownSignals: m.engine.unknownRules(now), configChanges: m.engine.history().slice(0, 50),
    notification: { channel: "service log only", independentlyVerifiedChannel: false, failuresLastHour: m.engine.notifyFailuresLastHour(now) },
    limits: LIMITS,
  });
});

router.get("/incidents", (req, res) => {
  const m = getMonitoring(); if (!m) { down(res); return; }
  const status = typeof req.query.status === "string" && ["open", "acknowledged", "resolved"].includes(req.query.status) ? (req.query.status as IncidentStatus) : undefined;
  res.json({ success: true, incidents: m.engine.listIncidents({ status }).slice(0, 200) });
});

async function act(req: import("express").Request, res: import("express").Response, actionType: string, targetId: string, reason: string | undefined, change: (actor: string) => string | null, after: () => Record<string, unknown>): Promise<void> {
  if (!hasPermission(req.adminRole, PERMISSION)) { deny(res); return; }
  const p: AuditParams = { key: newAuditKey(), actorId: req.userId as string, actionType, targetEntityType: "monitoring_incident", targetEntityId: targetId, reason };
  const a = await auditIntentFirst(p); if (!a.ok) { auditDown(res); return; }
  const err = change(req.userId as string);
  if (err) { await auditCompletion(p, "failed", { error: err }).catch(() => undefined); res.status(409).json({ error: err }); return; }
  await auditCompletion(p, "completed", after()).catch(() => undefined);
  res.json({ success: true, incident: getMonitoring()?.engine.getIncident(targetId) as Incident });
}

router.post("/incidents/:id/acknowledge", async (req, res) => { const m = getMonitoring(); if (!m) { down(res); return; } const note = typeof req.body?.note === "string" ? req.body.note : undefined; await act(req, res, "monitoring_incident_acknowledge", req.params.id as string, note, a => m.engine.acknowledge(req.params.id as string, a, note), () => ({ status: "acknowledged" })); });
router.post("/incidents/:id/assign", async (req, res) => { const m = getMonitoring(); if (!m) { down(res); return; } const owner = typeof req.body?.owner === "string" ? req.body.owner.trim() : ""; await act(req, res, "monitoring_incident_assign", req.params.id as string, `owner: ${owner}`, a => m.engine.assign(req.params.id as string, owner, a), () => ({ owner })); });
router.post("/incidents/:id/resolve", async (req, res) => { const m = getMonitoring(); if (!m) { down(res); return; } const note = typeof req.body?.note === "string" ? req.body.note : ""; await act(req, res, "monitoring_incident_resolve", req.params.id as string, note, a => m.engine.resolveManually(req.params.id as string, a, note), () => ({ status: "resolved" })); });

router.put("/rules/:ruleId", async (req, res) => {
  const m = getMonitoring(); if (!m) { down(res); return; }
  if (!hasPermission(req.adminRole, PERMISSION)) { deny(res); return; }
  const patch = (req.body ?? {}) as OverridePatch; const ruleId = req.params.ruleId as string;
  const p: AuditParams = { key: newAuditKey(), actorId: req.userId as string, actionType: "monitoring_threshold_change", targetEntityType: "monitoring_rule", targetEntityId: ruleId, afterState: patch as Record<string, unknown> };
  const a = await auditIntentFirst(p); if (!a.ok) { auditDown(res); return; }
  const err = m.engine.setOverride(ruleId, patch, req.userId as string);
  if (err) { await auditCompletion(p, "failed", { error: err }).catch(() => undefined); res.status(400).json({ error: err }); return; }
  await auditCompletion(p, "completed", {}).catch(() => undefined);
  res.json({ success: true, rule: m.engine.rules.find(r => r.id === ruleId) });
});

export default router;
