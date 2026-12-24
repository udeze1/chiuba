import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, when, ago } from "../lib/format";
import { Card } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { UserSearchPicker } from "../components/UserSearchPicker";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Item = { id: string; reference: string | null; total_amount: number; created_at: string; metadata: Record<string, unknown> | null };
type Picked = { user_id: string; full_name: string; phone_number: string };

// Inbound money CHiUBA received but could not match to a customer. Each item
// leaves suspense in exactly one of two ways: it is assigned to the customer it
// belongs to (the only action available now), or it is refunded out. Refund-out is PAUSED for a financial-safety upgrade (F5/F3, Day 76):
// the page makes no refund request at all, and the server also answers 503 if one is sent by other means.
export function SuspensePage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<{ items: Item[] }>("/admin/suspense"), []);
  const [acting, setActing] = useState<null | { kind: "resolve"; item: Item }>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const total = (data?.items ?? []).reduce((s, i) => s + Number(i.total_amount ?? 0), 0);
  const allowed = can("reverse_transactions");

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Suspense" subtitle="Inbound money that could not be matched to a customer. Nothing here is lost, but every item needs a decision." />
      <ErrorBanner error={error} />
      <div role="status" data-testid="refund-paused-banner" className="mb-4 rounded-xl bg-yellow-50 border border-yellow-300 px-4 py-3 text-sm font-semibold text-yellow-900">Refunding suspense money out to a bank is temporarily paused for a financial-safety upgrade. No refund has been submitted or completed. You can still assign an item to a Chiuba customer.</div>
      {notice && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{notice}</div>}
      <Card title={`Unresolved items (${data?.items.length ?? 0}) · ${naira(total)}`}>
        {loading && !data ? <Loading /> : !data || data.items.length === 0 ? <Empty text="No unresolved suspense items." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Received</th><th className={th}>Amount</th><th className={th}>Reference</th><th className={th}>Waiting</th><th className={th}></th></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} className="border-t border-gray-50">
                  <td className={td}>{when(i.created_at)}</td>
                  <td className={`${td} font-semibold`}>{naira(i.total_amount)}</td>
                  <td className={`${td} font-mono text-xs`}>{i.reference ?? "—"}</td>
                  <td className={td}>{ago(i.created_at)}</td>
                  <td className={`${td} space-x-3`}>
                    <Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${i.id}`}>Trace</Link>
                    {allowed && <button className="text-chiuba-green-dark font-semibold" onClick={() => { setPicked(null); setActing({ kind: "resolve", item: i }); }}>Assign to customer</button>}
                    <span data-testid="refund-paused" title="Paused for a financial-safety upgrade" className="text-chiuba-text-secondary font-semibold cursor-not-allowed">Refund out (paused)</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!allowed && data && <div className="mt-3 text-xs text-chiuba-text-secondary">Your role cannot resolve suspense items (needs reverse_transactions).</div>}
      </Card>

      {acting?.kind === "resolve" && !picked && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6">
            <h2 className="text-lg font-bold text-chiuba-text mb-1">Who does this money belong to?</h2>
            <p className="text-sm text-chiuba-text-secondary mb-4">{naira(acting.item.total_amount)} · pick the customer from search results.</p>
            <UserSearchPicker placeholder="Name or phone number" onPick={(u) => setPicked(u)} />
            <button className="mt-4 text-sm font-semibold text-chiuba-text-secondary" onClick={() => setActing(null)}>Cancel</button>
          </div>
        </div>
      )}
      {acting?.kind === "resolve" && picked && (
        <ReasonModal title={`Assign to ${picked.full_name}`} description={`Moves ${naira(acting.item.total_amount)} from suspense to ${picked.full_name} (${picked.phone_number}).`} confirmLabel="Assign"
          onConfirm={async (reason) => { await apiRequest(`/admin/suspense/${acting.item.id}/resolve`, { method: "POST", body: { userId: picked.user_id, reason } }); setActing(null); setPicked(null); setNotice("Item assigned."); await reload(); }}
          onClose={() => { setActing(null); setPicked(null); }} />
      )}
    </div>
  );
}
