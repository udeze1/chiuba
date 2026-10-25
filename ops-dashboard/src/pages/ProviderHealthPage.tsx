import { useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, ago, when } from "../lib/format";
import { Card, StatTile, Badge } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, StatusPill, th, td, btnCls, type CheckStatus } from "../components/ui";

type Op = { operation: string; calls: number; failed: number; errors: number; pending: number; errorRate: number; p50Ms: number; p95Ms: number; lastSuccessAt: string | null; lastFailureAt: string | null };
type Data = {
  provider: string; mode: "mock" | "live"; windowHours: number;
  verdict: { status: CheckStatus; reason: string };
  calls: { total: number; failed: number; errors: number; pending: number; errorRate: number; ops: Op[]; sampleCapped: boolean };
  telemetryEverRecorded: boolean;
  webhooks: { received: number; statusConflicts: number; creditFailures: number; suspenseStagingFailures: number; signatureFailures: number; lastReceivedAt: string | null };
  pending: { providerTransactionsOver30Min: number; paymentReferencesPending: number };
  notAvailable: string[];
};

export function ProviderHealthPage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Data>("/admin/ops/provider-health"), []);
  const [balance, setBalance] = useState<{ balance: number; asOf: string; mock: boolean; note?: string } | null>(null);
  const [balErr, setBalErr] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);

  async function fetchBalance() {
    setFetching(true); setBalErr(null);
    try { setBalance(await apiRequest(`/admin/ops/provider-balance`)); void reload(); }
    catch (e) { setBalErr(e instanceof ApiError ? e.message : "Could not fetch the provider balance."); }
    finally { setFetching(false); }
  }

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Could not load provider health."} /></div>;
  const w = data.webhooks;

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Payment provider" subtitle={`${data.provider.toUpperCase()} · ${data.mode === "mock" ? "MOCK MODE" : "LIVE"} · last ${data.windowHours} hours`} />
      <ErrorBanner error={error} />

      <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${data.verdict.status === "ok" ? "bg-chiuba-green-light border-chiuba-green-border" : data.verdict.status === "unknown" ? "bg-gray-50 border-gray-200" : "bg-chiuba-red-light border-red-200"}`}>
        <div className="flex items-center gap-2 font-bold"><StatusPill status={data.verdict.status} /></div>
        <div className="mt-1 text-chiuba-text">{data.verdict.reason}</div>
        {data.mode === "mock" && <div className="mt-1 text-xs text-chiuba-text-secondary">CHiUBA is running against a simulated provider. Real VFD health, latency, balance and settlement cannot be shown until live access exists.</div>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Calls" value={data.calls.total} hint={data.mode === "mock" ? "simulated" : undefined} />
        <StatTile label="Failed or errored" value={data.calls.failed + data.calls.errors} tone={data.calls.failed + data.calls.errors > 0 ? "yellow" : "default"} hint={data.calls.total ? `${Math.round(data.calls.errorRate * 100)}%` : undefined} />
        <StatTile label="Pending over 30 min" value={data.pending.providerTransactionsOver30Min} tone={data.pending.providerTransactionsOver30Min > 0 ? "red" : "green"} hint="provider-routed transactions" />
        <StatTile label="Unsettled references" value={data.pending.paymentReferencesPending} tone={data.pending.paymentReferencesPending > 0 ? "yellow" : "default"} />
      </div>

      <Card title="Outbound calls by operation">
        {data.calls.ops.length === 0 ? <Empty text={data.telemetryEverRecorded ? `No ${data.mode} calls in the last ${data.windowHours} hours.` : "No provider call has been recorded yet. Recording began with this release."} /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Operation</th><th className={th}>Calls</th><th className={th}>Failed</th><th className={th}>Errors / timeouts</th><th className={th}>Pending</th><th className={th}>Median</th><th className={th}>95th pct</th><th className={th}>Last failure</th></tr></thead>
            <tbody>
              {data.calls.ops.map((o) => (
                <tr key={o.operation} className="border-t border-gray-50">
                  <td className={`${td} font-semibold`}>{o.operation}</td><td className={td}>{o.calls}</td>
                  <td className={td}>{o.failed}</td><td className={td}>{o.errors}</td><td className={td}>{o.pending}</td>
                  <td className={td}>{o.p50Ms} ms</td><td className={td}>{o.p95Ms} ms</td><td className={td}>{o.lastFailureAt ? ago(o.lastFailureAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.calls.sampleCapped && <div className="mt-2 text-xs text-amber-700">Showing the most recent 5,000 calls only; figures are for that sample.</div>}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        <Card title="Webhooks received from the provider">
          <dl className="text-sm space-y-1.5">
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Received (24h)</dt><dd>{w.received}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Last received</dt><dd>{w.lastReceivedAt ? `${ago(w.lastReceivedAt)} (${when(w.lastReceivedAt)})` : "never recorded"}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Rejected: bad signature</dt><dd>{w.signatureFailures > 0 ? <Badge tone="red">{w.signatureFailures}</Badge> : 0}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Status conflicts (disagree with our record)</dt><dd>{w.statusConflicts > 0 ? <Badge tone="red">{w.statusConflicts}</Badge> : 0}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Credit failures</dt><dd>{w.creditFailures > 0 ? <Badge tone="red">{w.creditFailures}</Badge> : 0}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Suspense staging failures</dt><dd>{w.suspenseStagingFailures > 0 ? <Badge tone="red">{w.suspenseStagingFailures}</Badge> : 0}</dd></div>
          </dl>
          <div className="mt-3 text-xs text-chiuba-text-secondary">Zero webhooks can be normal when no money arrived. It is not a health signal on its own.</div>
        </Card>
        <Card title="Balance held at the provider">
          {balance ? (
            <div>
              <div className="text-2xl font-extrabold text-chiuba-text">{naira(balance.balance)}</div>
              <div className="text-xs text-chiuba-text-secondary mt-1">as of {when(balance.asOf)}</div>
              {balance.mock && <div className="mt-2 rounded-lg bg-chiuba-yellow-light border border-amber-200 px-3 py-2 text-xs text-amber-800">{balance.note}</div>}
            </div>
          ) : <Empty text="Not fetched. Fetching asks the provider directly." />}
          <ErrorBanner error={balErr} />
          {can("manage_system") ? <button className={`${btnCls} mt-3`} onClick={fetchBalance} disabled={fetching}>{fetching ? "Asking provider…" : "Fetch balance now"}</button> : <div className="mt-3 text-xs text-chiuba-text-secondary">Needs manage_system.</div>}
        </Card>
      </div>

      <div className="mt-6"><Card title="Not available yet">
        <ul className="list-disc pl-5 text-sm text-chiuba-text-secondary space-y-1">{data.notAvailable.map((n) => <li key={n}>{n}</li>)}</ul>
      </Card></div>
    </div>
  );
}
