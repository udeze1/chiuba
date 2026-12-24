import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, when, ago } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { PageHeader, ErrorBanner, Empty, Loading, Tabs, th, td } from "../components/ui";

type Mismatch = { id: string; run_id: string; transaction_id: string | null; issue_type: string; severity: string; description: string; created_at: string; mockMode: boolean };
type Run = { id: string; run_type: string; status: string; started_at: string; completed_at: string | null; metadata: Record<string, unknown> | null };
type Data = {
  runs: Run[];
  openMismatchCounts: { critical: number; high: number; medium: number; low: number };
  mismatches: Mismatch[];
  treasury: {
    health: { total_float: number; total_reserves: number; pending_outflows: number; pending_inflows: number; liquidity_ratio: number; available_liquidity: number; status: string; created_at: string } | null;
    reserves: { id: string; purpose: string; amount: number; expires_at: string | null }[];
    totalReserved: number;
    forecasts: { id: string; source: string; expected_amount: number; expected_time: string; status: string }[];
    accounts: { id: string; account_type: string; balance: number }[];
    recentEvents: { id: string; event_type: string; amount: number; created_at: string }[];
  };
  settlement: { unreconciled: number; disputed: number };
  externalReconciliation: { available: boolean; provider: string; note: string };
};

const SEV_TONE: Record<string, "red" | "yellow" | "gray"> = { critical: "red", high: "red", medium: "yellow", low: "gray" };

export function ReconciliationPage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Data>("/admin/ops/reconciliation"), []);
  const [tab, setTab] = useState("mismatches");
  const [resolving, setResolving] = useState<Mismatch | null>(null);
  const [showMock, setShowMock] = useState(false);

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Could not load reconciliation."} /></div>;

  const h = data.treasury.health;
  const real = data.mismatches.filter((m) => !m.mockMode);
  const mock = data.mismatches.filter((m) => m.mockMode);
  const shown = showMock ? data.mismatches : real;
  const latest = data.runs[0];
  const c = data.openMismatchCounts;

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Reconciliation & treasury" subtitle="Does the internal ledger agree with itself, and is there enough liquidity to meet what is owed?" />
      <ErrorBanner error={error} />

      <div className={`mb-6 rounded-xl border px-4 py-3 text-sm font-semibold ${data.externalReconciliation.available ? "bg-chiuba-green-light border-chiuba-green-border text-chiuba-green-dark" : "bg-chiuba-yellow-light border-amber-200 text-amber-800"}`}>
        {data.externalReconciliation.available ? "External check: live provider." : "External check NOT AVAILABLE."} {data.externalReconciliation.note}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Critical mismatches" value={c.critical} tone={c.critical > 0 ? "red" : "green"} hint="unresolved" />
        <StatTile label="High / medium / low" value={`${c.high} / ${c.medium} / ${c.low}`} tone={c.high > 0 ? "red" : "default"} hint="unresolved" />
        <StatTile label="Last run" value={latest ? ago(latest.started_at) : "never"} tone={latest && latest.status === "completed" ? "default" : "red"} hint={latest ? `${latest.run_type} · ${latest.status}` : undefined} />
        <StatTile label="Unreconciled / disputed txs" value={`${data.settlement.unreconciled} / ${data.settlement.disputed}`} tone={data.settlement.disputed > 0 ? "red" : "default"} />
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[{ key: "mismatches", label: `Mismatches (${data.mismatches.length})` }, { key: "treasury", label: "Treasury" }, { key: "runs", label: "Runs" }]} />

      {tab === "mismatches" && (
        <Card title="Open mismatches, most severe first" action={mock.length > 0 ? <label className="text-xs text-chiuba-text-secondary flex items-center gap-1.5"><input type="checkbox" checked={showMock} onChange={(e) => setShowMock(e.target.checked)} /> Show {mock.length} mock-mode structural check(s)</label> : undefined}>
          {shown.length === 0 ? <Empty text={mock.length > 0 && !showMock ? "No live mismatches. (Mock-mode structural checks are hidden.)" : "No open mismatches."} /> : (
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Severity</th><th className={th}>Issue</th><th className={th}>Detail</th><th className={th}>Found</th><th className={th}></th></tr></thead>
              <tbody>
                {shown.map((m) => (
                  <tr key={m.id} className="border-t border-gray-50">
                    <td className={td}><Badge tone={SEV_TONE[m.severity] ?? "gray"}>{m.severity}</Badge>{m.mockMode && <div className="text-xs text-gray-400 mt-1">mock mode</div>}</td>
                    <td className={`${td} font-mono text-xs`}>{m.issue_type}</td>
                    <td className={`${td} max-w-md`}>{m.description}</td>
                    <td className={`${td} text-chiuba-text-secondary`}>{ago(m.created_at)}</td>
                    <td className={`${td} space-x-3 whitespace-nowrap`}>
                      {m.transaction_id && <Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${m.transaction_id}`}>Trace</Link>}
                      {can("manage_system") && <button className="text-chiuba-green-dark font-semibold" onClick={() => setResolving(m)}>Resolve</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-3 text-xs text-chiuba-text-secondary">Resolving marks a mismatch as understood. It does not move money. Fix the underlying cause first.</div>
        </Card>
      )}

      {tab === "treasury" && (
        <>
          {!h ? <Card><Empty text="No treasury snapshot has been recorded." /></Card> : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
                <StatTile label="Customer float" value={naira(h.total_float)} hint="wallets + group pools + emergency funds + suspense" />
                <StatTile label="Locked reserves" value={naira(h.total_reserves)} />
                <StatTile label="Pending outflows" value={naira(h.pending_outflows)} tone="yellow" />
                <StatTile label="Available liquidity" value={naira(h.available_liquidity)} tone={h.status === "healthy" ? "green" : h.status === "moderate" ? "yellow" : "red"} hint={`${h.status} · ratio ${h.liquidity_ratio}`} />
              </div>
              <div className="text-xs text-chiuba-text-secondary mb-4">Snapshot taken {ago(h.created_at)} ({when(h.created_at)}). Customer float is what CHiUBA owes; it is not company cash and not a bank balance.</div>
            </>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title={`Locked reserves (${data.treasury.reserves.length}) · ${naira(data.treasury.totalReserved)}`}>
              {data.treasury.reserves.length === 0 ? <Empty text="No locked reserves." /> : <table className="w-full text-sm"><tbody>{data.treasury.reserves.map((r) => <tr key={r.id} className="border-t border-gray-50 first:border-0"><td className={td}>{r.purpose}</td><td className={td}>{naira(r.amount)}</td><td className={`${td} text-chiuba-text-secondary`}>{r.expires_at ? `expires ${when(r.expires_at)}` : ""}</td></tr>)}</tbody></table>}
            </Card>
            <Card title={`Expected settlements (${data.treasury.forecasts.length})`}>
              {data.treasury.forecasts.length === 0 ? <Empty text="No pending settlement forecasts." /> : <table className="w-full text-sm"><tbody>{data.treasury.forecasts.map((f) => <tr key={f.id} className="border-t border-gray-50 first:border-0"><td className={td}>{f.source}</td><td className={td}>{naira(f.expected_amount)}</td><td className={td}><Badge tone={f.status === "delayed" ? "red" : "yellow"}>{f.status}</Badge></td><td className={`${td} text-chiuba-text-secondary`}>{when(f.expected_time)}</td></tr>)}</tbody></table>}
            </Card>
            <Card title="Treasury accounts">
              {data.treasury.accounts.length === 0 ? <Empty text="No treasury accounts." /> : <table className="w-full text-sm"><tbody>{data.treasury.accounts.map((a) => <tr key={a.id} className="border-t border-gray-50 first:border-0"><td className={td}>{a.account_type}</td><td className={`${td} font-semibold`}>{naira(a.balance)}</td></tr>)}</tbody></table>}
            </Card>
            <Card title="Recent liquidity events">
              {data.treasury.recentEvents.length === 0 ? <Empty text="No liquidity events." /> : <table className="w-full text-sm"><tbody>{data.treasury.recentEvents.map((e) => <tr key={e.id} className="border-t border-gray-50 first:border-0"><td className={td}>{e.event_type}</td><td className={td}>{naira(e.amount)}</td><td className={`${td} text-chiuba-text-secondary`}>{ago(e.created_at)}</td></tr>)}</tbody></table>}
            </Card>
          </div>
        </>
      )}

      {tab === "runs" && (
        <Card title="Recent reconciliation runs">
          {data.runs.length === 0 ? <Empty text="No reconciliation run has ever been recorded." /> : (
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Started</th><th className={th}>Type</th><th className={th}>Status</th><th className={th}>Items</th><th className={th}>Mismatches</th><th className={th}>Critical</th><th className={th}>Duration</th></tr></thead>
              <tbody>
                {data.runs.map((r) => {
                  const m = (r.metadata ?? {}) as Record<string, unknown>;
                  return <tr key={r.id} className="border-t border-gray-50">
                    <td className={td}>{when(r.started_at)}</td><td className={td}>{r.run_type}</td>
                    <td className={td}><Badge tone={r.status === "completed" ? "green" : r.status === "running" ? "yellow" : "red"}>{r.status}</Badge></td>
                    <td className={td}>{String(m.items_checked ?? "—")}</td><td className={td}>{String(m.mismatch_count ?? "—")}</td>
                    <td className={td}>{String(m.critical_count ?? "—")}</td><td className={td}>{m.duration_ms ? `${Math.round(Number(m.duration_ms) / 1000)}s` : "—"}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          )}
          <div className="mt-3 text-xs text-chiuba-text-secondary">Runs are started by the nightly scheduler job; trigger one manually from System, Jobs.</div>
        </Card>
      )}

      {resolving && (
        <ReasonModal title="Mark mismatch resolved" description={resolving.description.slice(0, 160)} confirmLabel="Mark resolved"
          onConfirm={async (reason) => { await apiRequest(`/reconciliation/mismatches/${resolving.id}/resolve`, { method: "POST", body: { reason } }); setResolving(null); await reload(); }}
          onClose={() => setResolving(null)} />
      )}
    </div>
  );
}
