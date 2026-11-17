import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, when, shortId } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, inputCls, btnCls } from "../components/ui";

// Payments (withdrawals, airtime, data, bills) that were debited and whose provider outcome is still unknown. Nothing here resends a payment or picks an outcome:
//  step 1 - a person ATTACHES evidence (changes nothing, moves no money);
//  step 2 - a DIFFERENT person approves a resolution from that evidence (the server also refuses evidence that contradicts a definite provider answer).
// Every rule below is enforced by the server; this page only makes the workflow usable and explains it.

type Evidence = { id: string; outcome: "provider_paid" | "provider_not_paid"; source: string; reference: string; note?: string; attachedBy: string; attachedAt: string };
type Payment = {
  id: string; type: string; amount: number; reference: string | null; userId: string | null; createdAt: string; unknownSince: string | null; ageDays: number;
  reason: string | null; providerReference: string | null; escalatedAt: string | null; lastCheck: unknown; automatedChecks: string; checksMade: number; nextCheckAt: string | null;
  operatorEvidence: Evidence[];
};
type AuditRow = { id: string; action: string; outcome: string | null; actor_id: string | null; reason: string | null; created_at: string };
type History = { audit: AuditRow[]; attempts: number };

const SOURCES: [string, string][] = [["provider_statement", "Provider statement line"], ["provider_written_confirmation", "Provider written confirmation"], ["bank_statement", "Bank statement"]];
const OUTCOME_LABEL: Record<string, string> = { provider_paid: "Provider PAID the beneficiary", provider_not_paid: "Provider did NOT pay (customer should be refunded)" };
const isDormant = (p: Payment) => p.automatedChecks.startsWith("dormant");

function Detail({ p, meId, canAct, onChanged }: { p: Payment; meId: string | null; canAct: boolean; onChanged: (msg: string) => void }) {
  const trace = useLoad(() => apiRequest<History>(`/admin/ops/payments/${p.id}/history`), [p.id, p.operatorEvidence.length]);
  const [outcome, setOutcome] = useState<"provider_paid" | "provider_not_paid">("provider_not_paid");
  const [source, setSource] = useState(SOURCES[0][0]);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  async function attach() {
    setBusy(true); setErr(null);
    try {
      const r = await apiRequest<{ message: string }>(`/admin/ops/payments/${p.id}/evidence`, { method: "POST", body: { outcome, source, reference, note } });
      setReference(""); setNote("");
      onChanged(r.message);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not attach the evidence."); }
    finally { setBusy(false); void trace.reload(); }
  }
  async function approve(evidenceId: string) {
    setBusy(true); setErr(null);
    try {
      const r = await apiRequest<{ message: string; result: string }>(`/admin/ops/payments/${p.id}/resolve-with-evidence`, { method: "POST", body: { evidenceId, reason } });
      setApproving(null); setReason("");
      onChanged(r.message);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not approve."); }
    finally { setBusy(false); void trace.reload(); }      // a refusal is recorded too, so the history is re-read either way
  }

  const decisions = trace.data?.audit ?? [];
  return (
    <div data-testid="recovery-detail" className="mt-4 space-y-4">
      <Card title="This payment">
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 text-sm">
          <div><dt className="text-xs font-bold uppercase text-gray-400">Type</dt><dd>{p.type}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Amount (debited)</dt><dd>{naira(p.amount)}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Waiting</dt><dd>{p.ageDays} days since {when(p.unknownSince ?? p.createdAt)}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Automated checks</dt><dd>{p.automatedChecks} · {p.checksMade} made{p.nextCheckAt ? ` · next ${when(p.nextCheckAt)}` : ""}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">CHiUBA reference</dt><dd className="break-all">{p.reference ?? "—"}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Provider reference</dt><dd className="break-all">{p.providerReference ?? "none recorded"}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Customer</dt><dd className="break-all">{p.userId ? <Link className="font-semibold text-chiuba-green-dark" to={`/people/${p.userId}`}>{shortId(p.userId)}</Link> : "—"}</dd></div>
          <div><dt className="text-xs font-bold uppercase text-gray-400">Why unresolved</dt><dd>{p.reason ?? "—"}</dd></div>
        </dl>
        <div className="mt-3 text-sm"><Link className="font-semibold text-chiuba-green-dark" to={`/money/transactions/${p.id}`}>Open the full transaction, ledger and audit trace →</Link></div>
        {isDormant(p) && <div className="mt-3 rounded-lg bg-yellow-50 border border-yellow-200 px-3 py-2 text-sm font-semibold text-yellow-800">DORMANT: automated checks stopped after 30 days. The customer's money is still debited and this payment is still pending. It needs a person with evidence. Nothing will resend it.</div>}
      </Card>

      <Card title={`Evidence attached (${p.operatorEvidence.length})`}>
        <p className="text-sm text-chiuba-text-secondary mb-3">Attaching evidence does <b>not</b> resolve the payment and moves no money. A different authorised person must approve a resolution from it.</p>
        {p.operatorEvidence.length === 0 ? <Empty text="No evidence has been attached yet." /> : (
          <ul className="space-y-3">
            {p.operatorEvidence.map((e) => {
              const mine = !!meId && e.attachedBy === meId;
              return (
                <li key={e.id} data-testid="evidence-item" className="rounded-xl border border-gray-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone={e.outcome === "provider_paid" ? "green" : "red"}>{OUTCOME_LABEL[e.outcome] ?? e.outcome}</Badge><span className="text-gray-500">{e.source.replace(/_/g, " ")}</span></div>
                  <div className="mt-1">Reference <b className="break-all">{e.reference}</b></div>
                  {e.note && <div className="mt-1 text-chiuba-text-secondary">{e.note}</div>}
                  <div className="mt-1 text-xs text-gray-500">Attached by <span className="font-mono">{shortId(e.attachedBy)}</span>{mine ? " (you)" : ""} · {when(e.attachedAt)}</div>
                  {canAct && (mine
                    ? <div data-testid="same-person-note" className="mt-2 text-xs font-semibold text-yellow-800">You attached this evidence, so you cannot approve it. A second authorised person must.</div>
                    : approving === e.id
                      ? <div className="mt-2 space-y-2">
                          <textarea data-testid="approve-reason" className={`${inputCls} w-full`} rows={2} placeholder="Why this evidence is sufficient (at least 10 characters)" value={reason} onChange={(ev) => setReason(ev.target.value)} />
                          <div className="flex gap-2">
                            <button data-testid="approve-confirm" className="rounded-xl bg-chiuba-green text-white px-4 py-2 text-sm font-bold disabled:opacity-50" disabled={busy || reason.trim().length < 10} onClick={() => void approve(e.id)}>{busy ? "Working…" : e.outcome === "provider_paid" ? "Approve: complete the payment" : "Approve: refund the customer"}</button>
                            <button className={btnCls} onClick={() => { setApproving(null); setReason(""); }}>Cancel</button>
                          </div>
                        </div>
                      : <button data-testid="approve-open" className={`${btnCls} mt-2`} onClick={() => setApproving(e.id)}>Review and approve…</button>)}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {canAct && (
        <Card title="Attach evidence">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <label className="block"><span className="text-xs font-bold uppercase text-gray-400">What the evidence shows</span>
              <select data-testid="ev-outcome" className={`${inputCls} w-full`} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
                <option value="provider_not_paid">{OUTCOME_LABEL.provider_not_paid}</option><option value="provider_paid">{OUTCOME_LABEL.provider_paid}</option>
              </select></label>
            <label className="block"><span className="text-xs font-bold uppercase text-gray-400">Source</span>
              <select data-testid="ev-source" className={`${inputCls} w-full`} value={source} onChange={(e) => setSource(e.target.value)}>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="block md:col-span-2"><span className="text-xs font-bold uppercase text-gray-400">Evidence reference (statement line, ticket or document id, at least 6 characters)</span>
              <input data-testid="ev-reference" className={`${inputCls} w-full`} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
            <label className="block md:col-span-2"><span className="text-xs font-bold uppercase text-gray-400">What it shows (at least 10 characters)</span>
              <textarea data-testid="ev-note" className={`${inputCls} w-full`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </div>
          <button data-testid="ev-submit" className={`${btnCls} mt-3`} disabled={busy || reference.trim().length < 6 || note.trim().length < 10} onClick={() => void attach()}>{busy ? "Working…" : "Attach evidence (does not resolve the payment)"}</button>
        </Card>
      )}
      {err && <div data-testid="recovery-error" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-semibold text-red-800">{err}</div>}

      <Card title="Decision and audit history">
        {trace.loading && !trace.data ? <Loading /> : trace.error ? <ErrorBanner error={trace.error} /> : decisions.length === 0 ? <Empty text="No recovery decisions have been recorded for this payment." /> : (
          <table className="w-full text-sm"><thead><tr><th className={th}>When</th><th className={th}>Action</th><th className={th}>Outcome</th><th className={th}>By</th><th className={th}>Reason</th></tr></thead>
            <tbody>
              {decisions.map((a) => <tr key={a.id} data-testid="audit-row" className="border-t border-gray-50"><td className={td}>{when(a.created_at)}</td><td className={td}>{a.action.replace(/_/g, " ")}</td><td className={td}>{a.outcome ?? ""}</td><td className={`${td} font-mono`}>{shortId(a.actor_id)}</td><td className={td}>{a.reason ?? ""}</td></tr>)}
            </tbody></table>
        )}
        <div className="mt-3 text-xs text-gray-500">Provider attempts on record: {trace.data?.attempts ?? 0}</div>
      </Card>
    </div>
  );
}

export function PaymentsAwaitingProviderPage() {
  const { me, can } = usePermissions();
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const [filter, setFilter] = useState<"all" | "dormant" | "active" | "evidence">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, loading, error, reload } = useLoad(() => apiRequest<{ payments: Payment[] }>(`/admin/ops/payments/unresolved?limit=200${applied ? `&q=${encodeURIComponent(applied)}` : ""}`), [applied]);

  const rows = (data?.payments ?? []).filter((p) => filter === "all" || (filter === "dormant" && isDormant(p)) || (filter === "active" && !isDormant(p)) || (filter === "evidence" && p.operatorEvidence.length > 0));
  const open = rows.find((p) => p.id === openId) ?? null;
  const canAct = can("reverse_transactions");

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Payments waiting for the provider" subtitle="Debited payments whose provider outcome is still unknown, including those older than 30 days. Nothing here resends a payment." action={<button className={btnCls} onClick={() => void reload()}>Refresh</button>} />
      {!canAct && !loading && <div className="mb-4 rounded-xl bg-gray-50 border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-700">Your role cannot list or act on these payments (needs reverse_transactions).</div>}
      <ErrorBanner error={error} />
      {notice && <div data-testid="recovery-notice" className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{notice}</div>}
      <div className="mb-4 flex flex-wrap gap-2">
        <input data-testid="recovery-search" className={`${inputCls} w-80`} placeholder="Search reference, provider reference, user id, account number or id" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setApplied(q.trim()); }} />
        <button className={btnCls} onClick={() => setApplied(q.trim())}>Search</button>
        <select data-testid="recovery-filter" className={inputCls} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All unresolved</option><option value="dormant">Dormant (older than 30 days)</option><option value="active">Still being checked</option><option value="evidence">With evidence attached</option>
        </select>
      </div>
      {loading && !data ? <Loading /> : rows.length === 0 ? <Empty text={applied || filter !== "all" ? "No unresolved payment matches." : "No payment is waiting for a provider answer."} /> : (
        <Card title={`${rows.length} payment${rows.length === 1 ? "" : "s"}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Waiting</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Reference</th><th className={th}>Status</th><th className={th}>Evidence</th><th className={th} /></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} data-testid="recovery-row" className={`border-t border-gray-50 ${openId === p.id ? "bg-chiuba-green-light" : ""}`}>
                    <td className={td}>{p.ageDays} d</td><td className={td}>{p.type}</td><td className={td}>{naira(p.amount)}</td><td className={`${td} break-all`}>{p.reference ?? shortId(p.id)}</td>
                    <td className={td}>{isDormant(p) ? <Badge tone="red">DORMANT</Badge> : <Badge tone="yellow">checking</Badge>}</td>
                    <td className={td}>{p.operatorEvidence.length}</td>
                    <td className={td}><button data-testid="recovery-open" className={btnCls} onClick={() => setOpenId(openId === p.id ? null : p.id)}>{openId === p.id ? "Close" : "Open"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {open && <Detail key={open.id} p={open} meId={me?.userId ?? null} canAct={canAct} onChanged={(m) => { setNotice(m); void reload(); }} />}
    </div>
  );
}
