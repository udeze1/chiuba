import { useCallback, useEffect, useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, StatTile, Badge, DataStatusBanner } from "../components/Card";
import { fmtScore, healthTone, fraudTone, describeUnknown, describeAge, type HealthDataStatus } from "../lib/health";

type SystemMetrics = {
  global_health_score: number | null;
  fraud_risk_score: number | null;
  ledger_integrity_score: number | null;
  reconciliation_score: number | null;
  transaction_success_rate: number | null;
  infrastructure_health_score: number | null;
  active_alerts_count: number;
  last_updated_at: string;
};

type SystemEvent = {
  id: string;
  event_type: string;
  source_layer: number;
  source_table: string | null;
  entity_type: string | null;
  entity_id: string | null;
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "investigating" | "resolved";
  metadata: Record<string, unknown>;
  created_at: string;
};

type RiskCluster = {
  id: string;
  cluster_type: string;
  risk_level: "low" | "medium" | "high" | "critical";
  confidence_score: number | null;
  affected_entities: unknown;
  detection_reason: string | null;
  status: "open" | "monitoring" | "resolved";
  resolved_by: string | null;
  resolution_note: string | null;
  first_detected_at: string;
  resolved_at: string | null;
};

const SEVERITY_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  low: "gray",
  medium: "yellow",
  high: "red",
  critical: "red",
};


function ResolveClusterModal({ cluster, onClose, onResolved }: { cluster: RiskCluster; onClose: () => void; onResolved: () => void }) {
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/system/risk-clusters/${cluster.id}/resolve`, {
        method: "PATCH",
        body: { note: note.trim() || undefined },
      });
      onResolved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Resolution failed.");
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-sm p-6">
        <h2 className="text-lg font-bold text-chiuba-text mb-1">Resolve Risk Cluster</h2>
        <p className="text-sm text-chiuba-text-secondary mb-4">{cluster.cluster_type} — {cluster.detection_reason}</p>

        <label className="block mb-4">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Resolution note (optional)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green resize-none"
            placeholder="What was investigated / why this is resolved…"
          />
        </label>

        {error && <div className="mb-4 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={submitting}
            className="flex-1 rounded-xl text-white text-sm font-bold py-2.5 disabled:opacity-60 bg-chiuba-green hover:bg-green-600"
          >
            {submitting ? "Working…" : "Resolve"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SystemHealthPage() {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [dataStatus, setDataStatus] = useState<HealthDataStatus | null>(null);
  const [events, setEvents] = useState<SystemEvent[]>([]);
  const [clusters, setClusters] = useState<RiskCluster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventStatus, setEventStatus] = useState("open");
  const [eventSeverity, setEventSeverity] = useState("");
  const [clusterStatus, setClusterStatus] = useState("open");
  const [resolving, setResolving] = useState<RiskCluster | null>(null);
  const [scanning, setScanning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const eventParams = new URLSearchParams();
      if (eventStatus) eventParams.set("status", eventStatus);
      if (eventSeverity) eventParams.set("severity", eventSeverity);
      const clusterParams = new URLSearchParams();
      if (clusterStatus) clusterParams.set("status", clusterStatus);

      const [metricsRes, eventsRes, clustersRes] = await Promise.all([
        apiRequest<{ metrics: SystemMetrics; dataStatus?: HealthDataStatus }>("/system/metrics"),
        apiRequest<{ events: SystemEvent[] }>(`/system/events?${eventParams.toString()}`),
        apiRequest<{ clusters: RiskCluster[] }>(`/system/risk-clusters?${clusterParams.toString()}`),
      ]);
      setMetrics(metricsRes.metrics);
      setDataStatus(metricsRes.dataStatus ?? null);
      setEvents(eventsRes.events);
      setClusters(clustersRes.clusters);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load system health.");
    } finally {
      setLoading(false);
    }
  }, [eventStatus, eventSeverity, clusterStatus]);

  useEffect(() => {
    load();
  }, [load]);

  async function markInvestigating(eventId: string) {
    try {
      await apiRequest(`/system/events/${eventId}/status`, { method: "PATCH", body: { status: "investigating" } });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't update event.");
    }
  }

  async function markResolved(eventId: string) {
    try {
      await apiRequest(`/system/events/${eventId}/status`, { method: "PATCH", body: { status: "resolved" } });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't update event.");
    }
  }

  async function runScan() {
    setScanning(true);
    try {
      await apiRequest("/system/risk-clusters/detect", { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Scan failed.");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="p-8 max-w-6xl">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">System Health</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">
            Layer 20 — cross-layer event stream and risk-cluster detection aggregated from Ledger, Transactions, Fraud &amp; AML, Reconciliation, Events, and Infrastructure.
          </p>
        </div>
        <button
          onClick={runScan}
          disabled={scanning}
          className="rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-2 text-sm font-semibold text-chiuba-green-dark disabled:opacity-60"
        >
          {scanning ? "Scanning…" : "Run risk-cluster scan"}
        </button>
      </div>

      {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

      <DataStatusBanner status={dataStatus ? { hasSnapshot: dataStatus.hasSnapshot, stale: dataStatus.stale, unknown: describeUnknown(dataStatus.unknownComponents) } : null} age={describeAge(dataStatus?.ageSeconds ?? null)} />
      {metrics && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <StatTile label="Global Health" value={fmtScore(metrics.global_health_score)} tone={healthTone(metrics.global_health_score, dataStatus?.stale)} />
          <StatTile label="Fraud Risk" value={fmtScore(metrics.fraud_risk_score)} tone={fraudTone(metrics.fraud_risk_score, dataStatus?.stale)} />
          <StatTile label="Ledger Integrity" value={fmtScore(metrics.ledger_integrity_score)} tone={healthTone(metrics.ledger_integrity_score, dataStatus?.stale)} />
          <StatTile label="Reconciliation" value={fmtScore(metrics.reconciliation_score)} tone={healthTone(metrics.reconciliation_score, dataStatus?.stale)} />
          <StatTile label="Tx Success Rate" value={fmtScore(metrics.transaction_success_rate, "%")} tone={healthTone(metrics.transaction_success_rate, dataStatus?.stale)} />
          <StatTile label="Infrastructure" value={fmtScore(metrics.infrastructure_health_score)} tone={healthTone(metrics.infrastructure_health_score, dataStatus?.stale)} />
          <StatTile label="Active Alerts" value={metrics.active_alerts_count} tone={metrics.active_alerts_count === 0 ? "green" : "red"} />
          <StatTile label="Last Updated" value={new Date(metrics.last_updated_at).toLocaleTimeString()} hint={new Date(metrics.last_updated_at).toLocaleDateString()} />
        </div>
      )}

      <Card title="System Events">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={eventStatus} onChange={(e) => setEventStatus(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="resolved">Resolved</option>
          </select>
          <select value={eventSeverity} onChange={(e) => setEventSeverity(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All severities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : events.length === 0 ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">No events match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Event</th>
                <th className="pb-2 pr-3">Layer</th>
                <th className="pb-2 pr-3">Severity</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Detected</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3 font-medium text-chiuba-text">{e.event_type}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">L{e.source_layer}</td>
                  <td className="py-3 pr-3"><Badge tone={SEVERITY_TONE[e.severity] ?? "gray"}>{e.severity}</Badge></td>
                  <td className="py-3 pr-3"><Badge tone={e.status === "resolved" ? "green" : e.status === "investigating" ? "yellow" : "gray"}>{e.status}</Badge></td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(e.created_at).toLocaleString()}</td>
                  <td className="py-3 whitespace-nowrap">
                    {e.status === "open" && (
                      <button onClick={() => markInvestigating(e.id)} className="text-xs font-semibold text-chiuba-green-dark hover:underline mr-3">
                        Investigate
                      </button>
                    )}
                    {e.status !== "resolved" && (
                      <button onClick={() => markResolved(e.id)} className="text-xs font-semibold text-chiuba-green-dark hover:underline">
                        Resolve
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="h-6" />

      <Card title="Risk Clusters">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={clusterStatus} onChange={(e) => setClusterStatus(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="monitoring">Monitoring</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : clusters.length === 0 ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">No risk clusters match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Cluster</th>
                <th className="pb-2 pr-3">Risk</th>
                <th className="pb-2 pr-3">Confidence</th>
                <th className="pb-2 pr-3">Reason</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Detected</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {clusters.map((c) => (
                <tr key={c.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3 font-medium text-chiuba-text">{c.cluster_type}</td>
                  <td className="py-3 pr-3"><Badge tone={SEVERITY_TONE[c.risk_level] ?? "gray"}>{c.risk_level}</Badge></td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{c.confidence_score != null ? `${c.confidence_score}%` : "—"}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary max-w-xs truncate" title={c.detection_reason ?? undefined}>{c.detection_reason ?? "—"}</td>
                  <td className="py-3 pr-3"><Badge tone={c.status === "resolved" ? "green" : c.status === "monitoring" ? "yellow" : "gray"}>{c.status}</Badge></td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(c.first_detected_at).toLocaleString()}</td>
                  <td className="py-3 whitespace-nowrap">
                    {c.status !== "resolved" && (
                      <button onClick={() => setResolving(c)} className="text-xs font-semibold text-chiuba-green-dark hover:underline">
                        Resolve
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {resolving && (
        <ResolveClusterModal
          cluster={resolving}
          onClose={() => setResolving(null)}
          onResolved={() => { setResolving(null); load(); }}
        />
      )}
    </div>
  );
}
