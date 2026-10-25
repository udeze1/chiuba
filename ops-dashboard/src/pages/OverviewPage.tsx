import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, StatTile, Badge, DataStatusBanner } from "../components/Card";
import { CommandCenter } from "../components/CommandCenter";
import { fmtScore, healthTone, fraudTone, describeUnknown, describeAge, type HealthDataStatus } from "../lib/health";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";

type SystemMetrics = {
  global_health_score: number | null;
  ledger_integrity_score: number | null;
  transaction_success_rate: number | null;
  fraud_risk_score: number | null;
  reconciliation_score: number | null;
  infrastructure_health_score: number | null;
  active_alerts_count: number;
  last_updated_at: string;
} | null;

type InvariantStatus = Record<string, { status: string; deviation?: number; created_at?: string }>;

type FinancialMetricRow = {
  date_bucket: string;
  transaction_count?: number;
  transaction_volume?: number;
  success_rate?: number;
  failed_count?: number;
};

type UserMetricRow = {
  date_bucket: string;
  new_users?: number;
  active_users?: number;
  churned_users?: number;
};

type IntelligenceRow = {
  insight?: string;
  driver_type?: string;
  insight_type?: string;
  confidence_score?: number;
  created_at: string;
};

function HealthChip({ label, status }: { label: string; status: string }) {
  const tone = status === "ok" ? "green" : status === "warning" ? "yellow" : "red";
  return (
    <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-100 bg-white">
      <span className={`h-2 w-2 rounded-full ${tone === "green" ? "bg-chiuba-green" : tone === "yellow" ? "bg-amber-400" : "bg-chiuba-red"}`} />
      <span className="text-xs font-semibold text-chiuba-text-secondary">{label}</span>
    </div>
  );
}

type AiFindingSummary = { id: string; severity: string; status: string };

export function OverviewPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [metrics, setMetrics] = useState<SystemMetrics>(null);
  const [dataStatus, setDataStatus] = useState<HealthDataStatus | null>(null);
  const [invariants, setInvariants] = useState<InvariantStatus>({});
  const [financialMetrics, setFinancialMetrics] = useState<FinancialMetricRow[]>([]);
  const [userMetrics, setUserMetrics] = useState<UserMetricRow[]>([]);
  const [recoveryRate, setRecoveryRate] = useState<{ failedUsers: number; recoveredUsers: number; recoveryRate: number } | null>(null);
  const [feed, setFeed] = useState<(IntelligenceRow & { domain: string })[]>([]);
  const [openAiFindings, setOpenAiFindings] = useState<AiFindingSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const stale = dataStatus ? dataStatus.stale || !dataStatus.hasSnapshot : false;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [metricsRes, invariantsRes, kpisRes, finRes, communityRes, usersRes, trustRes, aiFindingsRes] = await Promise.all([
        apiRequest<{ metrics: SystemMetrics; dataStatus?: HealthDataStatus }>("/system/metrics"),
        apiRequest<{ invariants: InvariantStatus }>("/analytics/invariants/status"),
        apiRequest<{ financialMetrics: FinancialMetricRow[]; userMetrics: UserMetricRow[]; recoveryRate: { failedUsers: number; recoveredUsers: number; recoveryRate: number } }>("/analytics/kpis?days=30"),
        apiRequest<{ intelligence: IntelligenceRow[] }>("/analytics/intelligence/financial"),
        apiRequest<{ intelligence: IntelligenceRow[] }>("/analytics/intelligence/community"),
        apiRequest<{ intelligence: IntelligenceRow[] }>("/analytics/intelligence/users"),
        apiRequest<{ intelligence: IntelligenceRow[] }>("/analytics/intelligence/trust"),
        apiRequest<{ findings: AiFindingSummary[] }>("/admin/ai-findings?status=open").catch(() => ({ findings: [] })),
      ]);

      setMetrics(metricsRes.metrics);
      setDataStatus(metricsRes.dataStatus ?? null);
      setInvariants(invariantsRes.invariants ?? {});
      setFinancialMetrics([...(kpisRes.financialMetrics ?? [])].reverse());
      setUserMetrics([...(kpisRes.userMetrics ?? [])].reverse());
      setRecoveryRate(kpisRes.recoveryRate ?? null);
      setOpenAiFindings(aiFindingsRes.findings ?? []);

      const merged = [
        ...(finRes.intelligence ?? []).map(r => ({ ...r, domain: "Financial" })),
        ...(communityRes.intelligence ?? []).map(r => ({ ...r, domain: "Community" })),
        ...(usersRes.intelligence ?? []).map(r => ({ ...r, domain: "Users" })),
        ...(trustRes.intelligence ?? []).map(r => ({ ...r, domain: "Trust" })),
      ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setFeed(merged.slice(0, 20));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load overview data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function runAnalyticsNow() {
    setRunning(true);
    try {
      await apiRequest("/analytics/run", { method: "POST" });
      await apiRequest("/system/intelligence/run", { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Analytics run failed.");
    } finally {
      setRunning(false);
    }
  }

  if (loading) {
    return <div className="p-8 text-chiuba-text-secondary">Loading overview…</div>;
  }

  return (
    <div className="p-8 max-w-6xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">Overview</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">System health, platform traction, and behavioral intelligence.</p>
        </div>
        <button
          onClick={runAnalyticsNow}
          disabled={running}
          className="rounded-xl bg-chiuba-green text-white text-sm font-bold px-4 py-2.5 hover:bg-green-600 transition-colors disabled:opacity-60"
        >
          {running ? "Running…" : "Run Analytics Now"}
        </button>
      </div>

      {error && (
        <div className="mb-6 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red font-medium">
          {error}
        </div>
      )}

      <div className="mb-6"><CommandCenter /></div>

      {/* System health strip */}
      <Card title="System Health">
        <DataStatusBanner status={dataStatus ? { hasSnapshot: dataStatus.hasSnapshot, stale: dataStatus.stale, unknown: describeUnknown(dataStatus.unknownComponents) } : null} age={describeAge(dataStatus?.ageSeconds ?? null)} />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          <StatTile label="Global Health" value={fmtScore(metrics?.global_health_score)} tone={healthTone(metrics?.global_health_score, stale)} />
          <StatTile label="Ledger Integrity" value={fmtScore(metrics?.ledger_integrity_score)} tone={healthTone(metrics?.ledger_integrity_score, stale)} />
          <StatTile label="Tx Success Rate" value={fmtScore(metrics?.transaction_success_rate, "%")} tone={healthTone(metrics?.transaction_success_rate, stale)} />
          <StatTile label="Fraud Risk" value={fmtScore(metrics?.fraud_risk_score)} tone={fraudTone(metrics?.fraud_risk_score, stale)} />
          <StatTile label="Reconciliation" value={fmtScore(metrics?.reconciliation_score)} tone={healthTone(metrics?.reconciliation_score, stale)} />
          <StatTile label="Active Alerts" value={metrics?.active_alerts_count ?? 0} tone={metrics && metrics.active_alerts_count > 0 ? "yellow" : "default"} />
        </div>
        <button
          onClick={() => navigate("/ai-findings")}
          className={`w-full text-left rounded-2xl border p-4 flex items-center justify-between transition-colors hover:opacity-90 ${
            openAiFindings.some(f => f.severity === "critical") ? "bg-chiuba-red-light border-red-200" : "bg-white border-gray-100"
          }`}
        >
          <div>
            <div className="text-xs font-semibold text-chiuba-text-secondary uppercase tracking-wide mb-1.5">Open AI Findings</div>
            <div className={`text-2xl font-extrabold ${openAiFindings.some(f => f.severity === "critical") ? "text-chiuba-red" : "text-chiuba-text"}`}>{openAiFindings.length}</div>
          </div>
          {openAiFindings.length > 0 && (
            <div className="flex gap-1.5">
              {["critical", "high", "notable", "informational"].map(sev => {
                const count = openAiFindings.filter(f => f.severity === sev).length;
                return count > 0 ? <Badge key={sev} tone={sev === "critical" || sev === "high" ? "red" : sev === "notable" ? "yellow" : "gray"}>{sev}: {count}</Badge> : null;
              })}
            </div>
          )}
        </button>
        <div className="flex flex-wrap gap-2">
          {Object.keys(invariants).length === 0 ? (
            <span className="text-xs text-chiuba-text-secondary">No ledger integrity checks recorded yet.</span>
          ) : (
            Object.entries(invariants).map(([type, v]) => (
              <HealthChip key={type} label={type.replace(/_/g, " ")} status={v.status} />
            ))
          )}
        </div>
      </Card>

      {/* Platform KPIs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mt-5">
        <Card title="Transaction Volume (30d)">
          {financialMetrics.length === 0 ? (
            <EmptyState text="No financial metrics yet. Run analytics to generate today's data." />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={financialMetrics}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis dataKey="date_bucket" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="transaction_count" stroke="#07b33b" strokeWidth={2} dot={false} name="Transactions" />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="User Growth (30d)">
          {userMetrics.length === 0 ? (
            <EmptyState text="No user metrics yet. Run analytics to generate today's data." />
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={userMetrics}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis dataKey="date_bucket" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="new_users" stroke="#07b33b" strokeWidth={2} dot={false} name="New" />
                <Line type="monotone" dataKey="active_users" stroke="#0b5d2a" strokeWidth={2} dot={false} name="Active" />
                <Line type="monotone" dataKey="churned_users" stroke="#dc2626" strokeWidth={2} dot={false} name="Churned" />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>
      </div>

      {recoveryRate && (
        <div className="grid grid-cols-3 gap-3 mt-5">
          <StatTile label="Users w/ failed tx" value={recoveryRate.failedUsers} />
          <StatTile label="Recovered" value={recoveryRate.recoveredUsers} tone="green" />
          <StatTile label="Recovery rate" value={`${Math.round(recoveryRate.recoveryRate * 100)}%`} />
        </div>
      )}

      {/* Behavioral intelligence feed */}
      <Card title="Behavioral Intelligence Feed" action={<span className="text-xs text-chiuba-text-secondary">Latest 20</span>}>
        {feed.length === 0 ? (
          <EmptyState text="No intelligence insights yet. Run analytics to generate them." />
        ) : (
          <div className="divide-y divide-gray-100">
            {feed.map((item, i) => (
              <div key={i} className="py-3 flex items-start gap-3">
                <Badge tone="green">{item.domain}</Badge>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-chiuba-text">{item.insight ?? "—"}</p>
                  <p className="text-xs text-chiuba-text-secondary mt-0.5">
                    {new Date(item.created_at).toLocaleString()}
                    {item.confidence_score !== undefined && ` · confidence ${Math.round(item.confidence_score * 100)}%`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="flex items-center justify-center h-[180px] text-sm text-chiuba-text-secondary text-center px-6">
      {text}
    </div>
  );
}
