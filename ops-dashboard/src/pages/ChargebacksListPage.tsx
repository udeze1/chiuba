import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";
import { Pager } from "../components/Pager";

const PAGE_SIZE = 50;

type Chargeback = {
  id: string;
  transaction_id: string;
  ticket_id: string | null;
  amount: number | null;
  status: string;
  resolution_notes: string | null;
  created_at: string;
  resolved_at: string | null;
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  open: "yellow",
  refunded: "green",
  denied: "red",
  closed: "gray",
};

function ResolveModal({ caseItem, onClose, onResolved }: { caseItem: Chargeback; onClose: () => void; onResolved: () => void }) {
  const [resolution, setResolution] = useState<"refunded" | "denied" | "closed">("refunded");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    if (!notes.trim()) {
      setError("Resolution notes are required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/support/admin/chargebacks/${caseItem.id}/resolve`, {
        method: "PATCH",
        body: { resolution, notes: notes.trim() },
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
        <h2 className="text-lg font-bold text-chiuba-text mb-1">Resolve Chargeback</h2>
        <p className="text-sm text-chiuba-text-secondary mb-4">
          {caseItem.amount != null ? `₦${caseItem.amount.toLocaleString()}` : ""} — transaction {caseItem.transaction_id.slice(0, 8)}…
        </p>

        <label className="block mb-3">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Resolution</span>
          <select value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)} className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            <option value="refunded">Refunded — claim was legitimate</option>
            <option value="denied">Denied — claim was unfounded</option>
            <option value="closed">Closed — withdrawn / ambiguous</option>
          </select>
        </label>

        <label className="block mb-4">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Notes (required)</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green resize-none"
            placeholder="Explain the resolution…"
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

export function ChargebacksListPage() {
  const [searchParams] = useSearchParams();
  const highlightCaseId = searchParams.get("caseId");
  const [cases, setCases] = useState<Chargeback[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [resolving, setResolving] = useState<Chargeback | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
      if (status) params.set("status", status);
      const res = await apiRequest<{ chargebacks: Chargeback[]; total: number }>(`/support/admin/chargebacks?${params.toString()}`);
      setCases(res.chargebacks);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load chargebacks.");
    } finally {
      setLoading(false);
    }
  }, [status, page]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="p-8 max-w-5xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-chiuba-text">Chargebacks</h1>
        <p className="text-sm text-chiuba-text-secondary mt-0.5">Financial dispute cases linked to support tickets.</p>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="refunded">Refunded</option>
            <option value="denied">Denied</option>
            <option value="closed">Closed</option>
          </select>
        </div>

        {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : cases.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No chargebacks match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Transaction</th>
                <th className="pb-2 pr-3">Amount</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Opened</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {cases.map((c) => (
                <tr key={c.id} className={`border-b border-gray-50 last:border-0 ${c.id === highlightCaseId ? "bg-chiuba-green-light/40" : ""}`}>
                  <td className="py-3 pr-3 font-mono text-xs text-chiuba-text">{c.transaction_id.slice(0, 12)}…</td>
                  <td className="py-3 pr-3 font-semibold text-chiuba-text">{c.amount != null ? `₦${c.amount.toLocaleString()}` : "—"}</td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[c.status] ?? "gray"}>{c.status}</Badge></td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(c.created_at).toLocaleDateString()}</td>
                  <td className="py-3">
                    {c.status === "open" && (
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
        <Pager page={page} limit={PAGE_SIZE} total={total} onChange={setPage} />
      </Card>

      {resolving && (
        <ResolveModal
          caseItem={resolving}
          onClose={() => setResolving(null)}
          onResolved={() => { setResolving(null); load(); }}
        />
      )}
    </div>
  );
}
