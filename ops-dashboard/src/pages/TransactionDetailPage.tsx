import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, when, shortId } from "../lib/format";
import { operatorStatusLabel, relationLabel, investigationNote, isRefundRow, providerOutcomeLabel, feeExceptionNote } from "../lib/transactionLabels";
import { Card, Badge, StatTile } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, btnCls } from "../components/ui";

type Entry = {
  id: string; account_id: string; entry_type: "debit" | "credit"; amount: number; balance_before: number; balance_after: number;
  description: string | null; created_at: string;
  account: { id: string; account_type: string; owner_type: string; account_number: string | null } | null;
};
type Tx = { id: string; transaction_type: string; status: string; total_amount: number; reference: string | null; idempotency_key: string | null; created_at: string; updated_at: string; metadata: Record<string, unknown> | null; origin?: string | null; actor_id?: string | null };
type Trace = {
  transaction: Tx;
  initiator: { user_id: string; full_name: string | null; phone_number: string | null; kyc_tier: number | null; account_status: string | null } | null;
  ledger: { entries: Entry[]; totalDebits: number; totalCredits: number; balanced: boolean | null };
  attempts: Record<string, unknown>[];
  reversal: Record<string, unknown> | null;
  paymentReference: Record<string, unknown> | null;
  settlementState: Record<string, unknown> | null;
  related: { original: Tx | null; children: Tx[] };
  adminAudit: Record<string, unknown>[];
  adminActions: { id: string; actor_id: string; action_type: string; reason: string | null; created_at: string }[];
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = { success: "green", failed: "red", reversed: "yellow", pending: "yellow" };

export function TransactionDetailPage() {
  const { id } = useParams();
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Trace>(`/admin/ops/transactions/${id}/trace`), [id]);
  const [modal, setModal] = useState<null | { kind: "reverse" } | { kind: "flag" } | { kind: "feeReverse"; entryId: string } | { kind: "feeWriteOff" }>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8 max-w-4xl"><ErrorBanner error={error ?? "Transaction not found."} /><Link to="/money/transactions" className="text-chiuba-green-dark font-semibold">← Back to search</Link></div>;

  const { transaction: tx, ledger } = data;
  const canReverse = can("reverse_transactions") && tx.status === "success" && !data.reversal && !isRefundRow(tx.transaction_type);   // Day 101: a refund credit is not a payment, so there is nothing to reverse on it

  // DR-OW3 Stage C: a fee that could not be collected after a CONFIRMED withdrawal is a fee exception; an authorised finance user can write it off (status only: no money moves)
  const feeNote = feeExceptionNote(tx.metadata);
  const canWriteOff = can("manage_finance_inputs") && tx.status === "success" && ((tx.metadata ?? {}) as { feeCollection?: { status?: string } }).feeCollection?.status === "failed";

  return (
    <div className="p-8 max-w-6xl">
      <Link to="/money/transactions" className="text-sm font-semibold text-chiuba-green-dark">← Transactions</Link>
      <PageHeader
        title={`${tx.transaction_type} · ${naira(tx.total_amount)}`}
        subtitle={`${tx.id}`}
        action={<div className="flex gap-2">
          {can("flag_transactions") && <button className={btnCls} onClick={() => setModal({ kind: "flag" })}>Flag for review</button>}
          {canWriteOff && <button className={btnCls} onClick={() => setModal({ kind: "feeWriteOff" })}>Write off fee</button>}
          {canReverse && <button className="rounded-xl bg-chiuba-red text-white px-4 py-2 text-sm font-bold" onClick={() => setModal({ kind: "reverse" })}>Reverse</button>}
        </div>}
      />
      <ErrorBanner error={error} />
      {notice && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{notice}</div>}

      {feeNote && <div className="mb-4 rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 text-sm font-semibold text-sky-900">{feeNote}</div>}
      {investigationNote(tx.metadata) && <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm font-semibold text-amber-900">{investigationNote(tx.metadata)}{typeof (tx.metadata as Record<string, unknown>)?.providerOutcome === "string" && <span className="font-normal"> Provider outcome: {String((tx.metadata as Record<string, unknown>).providerOutcome)}.</span>}</div>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Status" value={operatorStatusLabel(tx.transaction_type, tx.status)} tone={tx.status === "success" ? "green" : tx.status === "failed" ? "red" : "yellow"} />
        <StatTile label="Created" value={when(tx.created_at)} />
        <StatTile label="Ledger entries" value={ledger.entries.length} tone={ledger.entries.length === 0 && tx.status === "success" ? "red" : "default"} hint={ledger.entries.length === 0 && tx.status === "success" ? "A successful transaction with no ledger entry" : undefined} />
        <StatTile label="Ledger balanced" value={ledger.balanced === null ? "No entries" : ledger.balanced ? "Yes" : "NO"} tone={ledger.balanced === false ? "red" : "default"} hint={`Debits ${naira(ledger.totalDebits)} · Credits ${naira(ledger.totalCredits)}`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card title="Who and what">
          <dl className="text-sm space-y-1.5">
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Person</dt><dd>{data.initiator ? <Link className="text-chiuba-green-dark font-semibold" to={`/people/${data.initiator.user_id}`}>{data.initiator.full_name ?? shortId(data.initiator.user_id)}</Link> : <span className="text-gray-400">system / none</span>}</dd></div>
            {data.initiator && <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Phone</dt><dd>{data.initiator.phone_number}</dd></div>}
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Origin</dt><dd>{tx.origin ? `${tx.origin}${tx.actor_id ? ` · actor ${shortId(tx.actor_id)}` : ""}` : <span className="text-gray-400">not recorded (created before origin was tracked)</span>}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Reference</dt><dd className="font-mono text-xs">{tx.reference ?? "—"}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Idempotency key</dt><dd className="font-mono text-xs">{tx.idempotency_key ?? "—"}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Updated</dt><dd>{when(tx.updated_at)}</dd></div>
          </dl>
          {tx.metadata && Object.keys(tx.metadata).length > 0 && (
            <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-gray-50 p-3 text-xs text-chiuba-text">{JSON.stringify(tx.metadata, null, 2)}</pre>
          )}
        </Card>

        <Card title="Reconciliation and provider">
          <dl className="text-sm space-y-1.5">
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Settlement state</dt><dd>{data.settlementState ? <Badge tone={(data.settlementState as any).final_state === "reconciled" ? "green" : "yellow"}>{String((data.settlementState as any).final_state)}</Badge> : <span className="text-gray-400">not checked yet</span>}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Provider reference</dt><dd className="font-mono text-xs">{data.paymentReference ? String((data.paymentReference as any).provider_reference ?? (data.paymentReference as any).reference ?? "—") : "none"}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Provider outcome</dt><dd>{providerOutcomeLabel(tx.metadata)}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Provider attempts</dt><dd>{data.attempts.length}</dd></div>
            <div className="flex justify-between"><dt className="text-chiuba-text-secondary">Reversal record</dt><dd>{data.reversal ? <Badge tone="yellow">reversed</Badge> : "none"}</dd></div>
          </dl>
          {data.attempts.length > 0 && <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-gray-50 p-3 text-xs">{JSON.stringify(data.attempts, null, 2)}</pre>}
        </Card>
      </div>

      <Card title="Ledger entries (where the money moved)">
        {ledger.entries.length === 0 ? <Empty text="No ledger entries for this transaction." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>When</th><th className={th}>Account</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Balance before → after</th><th className={th}>Description</th><th className={th}></th></tr></thead>
            <tbody>
              {ledger.entries.map((e) => (
                <tr key={e.id} className="border-t border-gray-50">
                  <td className={`${td} text-chiuba-text-secondary`}>{when(e.created_at)}</td>
                  <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/accounts/${e.account_id}`}>{e.account?.account_type ?? shortId(e.account_id)}</Link><div className="text-xs text-chiuba-text-secondary">{e.account?.account_number ?? ""}</div></td>
                  <td className={td}><Badge tone={e.entry_type === "credit" ? "green" : "gray"}>{e.entry_type}</Badge></td>
                  <td className={`${td} font-semibold`}>{naira(e.amount)}</td>
                  <td className={`${td} text-chiuba-text-secondary`}>{naira(e.balance_before)} → {naira(e.balance_after)}</td>
                  <td className={td}>{e.description ?? "—"}</td>
                  <td className={td}>{tx.transaction_type === "fee" && e.entry_type === "debit" && can("reverse_transactions") && tx.status === "success" ? <button className="text-chiuba-red font-semibold" onClick={() => setModal({ kind: "feeReverse", entryId: e.id })}>Refund this fee</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {(data.related.original || data.related.children.length > 0) && (
        <div className="mt-6"><Card title="Related transactions">
          <table className="w-full text-sm"><tbody>
            {[...(data.related.original ? [{ ...data.related.original, rel: relationLabel("original", data.related.original.transaction_type) }] : []), ...data.related.children.map((c) => ({ ...c, rel: relationLabel("follow-on", c.transaction_type) }))].map((r) => (
              <tr key={r.id} className="border-t border-gray-50 first:border-0">
                <td className={td}>{r.rel}</td><td className={td}>{r.transaction_type}</td><td className={td}>{naira(r.total_amount)}</td>
                <td className={td}><Badge tone={STATUS_TONE[r.status] ?? "gray"}>{operatorStatusLabel(r.transaction_type, r.status)}</Badge>{investigationNote(r.metadata) && <Badge tone="red">under investigation</Badge>}</td>
                <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${r.id}`}>Open →</Link></td>
              </tr>
            ))}
          </tbody></table>
        </Card></div>
      )}

      <div className="mt-6"><Card title="Admin actions on this transaction">
        {data.adminActions.length === 0 && data.adminAudit.length === 0 ? <Empty text="No admin has acted on this transaction." /> : (
          <table className="w-full text-sm"><tbody>
            {data.adminActions.map((a) => <tr key={a.id} className="border-t border-gray-50 first:border-0"><td className={td}>{when(a.created_at)}</td><td className={td}>{a.action_type}</td><td className={td}>{shortId(a.actor_id)}</td><td className={td}>{a.reason ?? ""}</td></tr>)}
            {data.adminAudit.map((a, i) => <tr key={`aud-${i}`} className="border-t border-gray-50"><td className={td}>{when((a as any).created_at)}</td><td className={td}>flagged</td><td className={td} colSpan={2}>{String((a as any).metadata?.reason ?? "")}</td></tr>)}
          </tbody></table>
        )}
      </Card></div>

      {modal?.kind === "reverse" && (
        <ReasonModal title="Reverse this transaction" description={`Refunds ${naira(tx.total_amount)} through the ledger. This moves real money and cannot be undone.`} confirmLabel="Reverse" danger
          onConfirm={async (reason) => { await apiRequest(`/admin/transactions/${tx.id}/reverse`, { method: "POST", body: { reason } }); setModal(null); setNotice("Reversal completed."); await reload(); }} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "feeWriteOff" && (
        <ReasonModal title="Write off this fee" description="Records that this fee will not be collected. No money moves and no ledger entry is created. Every write-off needs a reason and is audited." confirmLabel="Write off"
          onConfirm={async (reason) => { await apiRequest(`/admin/ops/payments/${tx.id}/fee-write-off`, { method: "POST", body: { reason } }); setModal(null); setNotice("Fee exception written off. No money moved."); await reload(); }} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "flag" && (
        <ReasonModal title="Flag for review" description="Marks the transaction for compliance review. No money moves." confirmLabel="Flag"
          onConfirm={async (reason) => { await apiRequest(`/admin/transactions/${tx.id}/flag`, { method: "POST", body: { reason } }); setModal(null); setNotice("Transaction flagged."); await reload(); }} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "feeReverse" && (
        <ReasonModal title="Refund this fee" description="Credits the fee back to the customer from CHiUBA operating revenue." confirmLabel="Refund fee" danger
          onConfirm={async (reason) => { await apiRequest(`/admin/ledger/${modal.entryId}/reverse-fee`, { method: "POST", body: { reason } }); setModal(null); setNotice("Fee refunded."); await reload(); }} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
