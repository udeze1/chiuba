import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, when, shortId } from "../lib/format";
import { operatorStatusLabel, investigationNote } from "../lib/transactionLabels";
import { Card, Badge } from "../components/Card";
import { Pager } from "../components/Pager";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, inputCls, btnCls } from "../components/ui";

type Tx = {
  id: string; transaction_type: string; status: string; total_amount: number; reference: string | null;
  initiated_by: string | null; created_at: string; metadata?: Record<string, unknown> | null; initiator: { full_name: string | null; phone_number: string | null } | null;
};
type Result = { transactions: Tx[]; total: number; page: number; limit: number; note?: string };

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = { success: "green", failed: "red", reversed: "yellow", pending: "yellow" };
const TYPES = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill", "fee", "fee_reversal", "reversal", "refund", "reward", "suspense_credit", "emergency_fund_disbursement", "emergency_fund_repayment"];
const FIELDS = ["q", "type", "status", "user", "min", "max", "from", "to"] as const;

// Search every transaction by id, reference, type, status, person, amount and
// date. The filters live in the URL, so a search can be bookmarked or shared
// and the Command Center can link straight to, for example, ?status=pending.
export function MoneyTransactionsPage() {
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])));
  const page = Number(params.get("page") ?? "1") || 1;

  const { data, loading, error } = useLoad(() => {
    const qs = new URLSearchParams();
    for (const f of FIELDS) if (params.get(f)) qs.set(f, params.get(f)!);
    qs.set("page", String(page));
    return apiRequest<Result>(`/admin/ops/transactions?${qs.toString()}`);
  }, [params.toString()]);

  function apply(e: React.FormEvent) {
    e.preventDefault();
    const next = new URLSearchParams();
    for (const f of FIELDS) if (draft[f]) next.set(f, draft[f]);
    setParams(next);
  }

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Transactions" subtitle="Find any transaction, then open it to follow the money through the ledger." />
      <Card>
        <form onSubmit={apply} className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <input className={`${inputCls} md:col-span-2`} placeholder="Transaction id or reference" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
          <input className={inputCls} placeholder="User id, name or phone" value={draft.user} onChange={(e) => setDraft({ ...draft, user: e.target.value })} />
          <select className={inputCls} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className={inputCls} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
            <option value="">All statuses</option>
            {["success", "pending", "failed", "reversed"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <input className={inputCls} placeholder="Min ₦" value={draft.min} onChange={(e) => setDraft({ ...draft, min: e.target.value })} />
          <input className={inputCls} placeholder="Max ₦" value={draft.max} onChange={(e) => setDraft({ ...draft, max: e.target.value })} />
          <label className="text-xs text-chiuba-text-secondary">From <input type="date" className={`${inputCls} w-full`} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
          <label className="text-xs text-chiuba-text-secondary">To <input type="date" className={`${inputCls} w-full`} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
          <div className="flex items-end gap-2">
            <button className={btnCls} type="submit">Search</button>
            <button type="button" className="text-sm font-semibold text-chiuba-text-secondary" onClick={() => { setDraft(Object.fromEntries(FIELDS.map((f) => [f, ""]))); setParams(new URLSearchParams()); }}>Clear</button>
          </div>
        </form>
        <ErrorBanner error={error} />
        {loading && !data ? <Loading /> : !data || data.transactions.length === 0 ? <Empty text={data?.note ?? "No transactions match."} /> : (
          <>
            <div className="text-xs text-chiuba-text-secondary mb-2">{data.total.toLocaleString()} match{data.total === 1 ? "" : "es"}</div>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>When</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Status</th><th className={th}>Person</th><th className={th}>Reference</th><th className={th}></th></tr></thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr key={t.id} className="border-t border-gray-50">
                    <td className={`${td} text-chiuba-text-secondary`}>{when(t.created_at)}</td>
                    <td className={td}>{t.transaction_type}</td>
                    <td className={`${td} font-semibold`}>{naira(t.total_amount)}</td>
                    <td className={td}><Badge tone={STATUS_TONE[t.status] ?? "gray"}>{operatorStatusLabel(t.transaction_type, t.status)}</Badge>{investigationNote(t.metadata) && <span className="ml-1"><Badge tone="red">under investigation</Badge></span>}</td>
                    <td className={td}>{t.initiator?.full_name ?? (t.initiated_by ? shortId(t.initiated_by) : <span className="text-gray-400">system</span>)}<div className="text-xs text-chiuba-text-secondary">{t.initiator?.phone_number ?? ""}</div></td>
                    <td className={`${td} font-mono text-xs`}>{t.reference ?? "—"}</td>
                    <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${t.id}`}>Open →</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onChange={(p) => { const n = new URLSearchParams(params); n.set("page", String(p)); setParams(n); }} />
          </>
        )}
      </Card>
    </div>
  );
}
