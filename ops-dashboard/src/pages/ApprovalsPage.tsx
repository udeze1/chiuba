import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, ago, shortId } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Pending = { requestId: string; action: string; targetType: string; targetId: string; requestedBy: string; requestedByName: string | null; requestedAt: string; amount: number | null; reason: string | null; canDecide: boolean };
type Data = { enabled: boolean; thresholdNgn: number; me: string; pending: Pending[] };

const LABEL: Record<string, string> = { reverse_transaction: "Reverse a transaction", suspense_refund: "Refund out of suspense" };

// Large reversals and suspense refunds need a second admin. The first admin asks
// by trying the action; the request shows up here for someone else to decide.
export function ApprovalsPage() {
  const { data, loading, error, reload } = useLoad(() => apiRequest<Data>("/admin/ops/approvals"), []);
  const [act, setAct] = useState<null | { kind: "approve" | "reject"; p: Pending }>(null);

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={/reverse_transactions/.test(error ?? "") ? "Approvals are restricted to admins who can reverse transactions." : error} /></div>;

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Approvals" subtitle="Large reversals and refunds need a second admin. You cannot decide your own request." />
      <div className={`mb-6 rounded-xl border px-4 py-3 text-sm font-semibold ${data.enabled ? "bg-chiuba-green-light border-chiuba-green-border text-chiuba-green-dark" : "bg-chiuba-yellow-light border-amber-200 text-amber-800"}`}>
        {data.enabled ? `Second-admin approval is required at ${naira(data.thresholdNgn)} and above.` : "Second-admin approval is OFF in this environment (it defaults to ON in production)."}
      </div>
      <Card title={`Waiting for a decision (${data.pending.length})`}>
        {data.pending.length === 0 ? <Empty text="Nothing is waiting for approval." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Action</th><th className={th}>Amount</th><th className={th}>Requested by</th><th className={th}>Why</th><th className={th}>Asked</th><th className={th}></th></tr></thead>
            <tbody>
              {data.pending.map((p) => (
                <tr key={p.requestId} className="border-t border-gray-50">
                  <td className={td}><Badge tone="yellow">{LABEL[p.action] ?? p.action}</Badge><div className="mt-1"><Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${p.targetId}`}>{shortId(p.targetId)}</Link></div></td>
                  <td className={`${td} font-semibold`}>{naira(p.amount)}</td>
                  <td className={td}>{p.requestedByName ?? shortId(p.requestedBy)}{p.requestedBy === data.me && <span className="text-xs text-chiuba-text-secondary"> (you)</span>}</td>
                  <td className={`${td} max-w-sm`}>{p.reason ?? "—"}</td>
                  <td className={td}>{ago(p.requestedAt)}</td>
                  <td className={`${td} space-x-3 whitespace-nowrap`}>
                    {p.canDecide ? <>
                      <button className="text-chiuba-green-dark font-semibold" onClick={() => setAct({ kind: "approve", p })}>Approve</button>
                      <button className="text-chiuba-red font-semibold" onClick={() => setAct({ kind: "reject", p })}>Reject</button>
                    </> : <span className="text-xs text-chiuba-text-secondary">Another admin must decide</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {act && (
        <ReasonModal title={act.kind === "approve" ? "Approve this request" : "Reject this request"} description={`${LABEL[act.p.action] ?? act.p.action}, ${naira(act.p.amount)}. Approving lets ${act.p.requestedByName ?? "the requester"} carry out the action once, within 24 hours. Check the transaction first.`}
          confirmLabel={act.kind === "approve" ? "Approve" : "Reject"} danger={act.kind === "reject"}
          onConfirm={async (reason) => { await apiRequest(`/admin/ops/approvals/${act.p.requestId}/${act.kind}`, { method: "POST", body: { reason } }); setAct(null); await reload(); }}
          onClose={() => setAct(null)} />
      )}
    </div>
  );
}
