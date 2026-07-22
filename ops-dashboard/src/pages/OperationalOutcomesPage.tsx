import { useCallback, useEffect, useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, StatTile, Badge } from "../components/Card";

type OperationalOutcome = {
  id: string;
  transaction_id: string | null;
  status: string;
  operation_type: string | null;
  product: string | null;
  total_amount: number;
  happy_path: boolean;
  friction_type: string | null;
  recovery_type: string | null;
  suspense_flagged: boolean;
  manual_review_reason: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  is_final: boolean;
  created_at: string;
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  success: "green",
  failed: "red",
  reversed: "yellow",
  recovered: "green",
  pending_review: "yellow",
  pending: "gray",
};

function RejectModal({ outcome, onClose, onDone }: { outcome: OperationalOutcome; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    if (!reason.trim()) {
      setError("A reason is required.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/admin/withdrawals/${outcome.transaction_id}/reject`, { method: "POST", body: { reason: reason.trim() } });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Reject failed.");
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-sm p-6">
        <h2 className="text-lg font-bold text-chiuba-text mb-1">Reject Held Withdrawal</h2>
        <p className="text-sm text-chiuba-text-secondary mb-4">₦{outcome.total_amount.toLocaleString()} — {outcome.transaction_id?.slice(0, 12)}…</p>
        <label className="block mb-4">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Reason (required)</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green resize-none"
            placeholder="Why is this withdrawal being rejected?"
          />
        </label>
        {error && <div className="mb-4 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">Cancel</button>
          <button onClick={handleConfirm} disabled={submitting} className="flex-1 rounded-xl text-white text-sm font-bold py-2.5 disabled:opacity-60 bg-chiuba-red hover:opacity-90">
            {submitting ? "Working…" : "Reject"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function OperationalOutcomesPage() {
  const [outcomes, setOutcomes] = useState<OperationalOutcome[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [operationType, setOperationType] = useState("");
  const [suspenseOnly, setSuspenseOnly] = useState(false);
  const [releasing, setReleasing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<OperationalOutcome | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (operationType) params.set("operation_type", operationType);
      if (suspenseOnly) params.set("suspense_flagged", "true");
      const res = await apiRequest<{ outcomes: OperationalOutcome[]; count: number }>(`/admin/operational-outcomes?${params.toString()}`);
      setOutcomes(res.outcomes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load operational outcomes.");
    } finally {
      setLoading(false);
    }
  }, [status, operationType, suspenseOnly]);

  useEffect(() => {
    load();
  }, [load]);

  async function releaseWithdrawal(transactionId: string) {
    setReleasing(transactionId);
    try {
      await apiRequest(`/admin/withdrawals/${transactionId}/release`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Release failed.");
    } finally {
      setReleasing(null);
    }
  }

  const pendingReviewCount = outcomes.filter((o) => o.suspense_flagged && o.status === "pending_review").length;

  return (
    <div className="p-8 max-w-6xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-chiuba-text">Operational Outcomes</h1>
        <p className="text-sm text-chiuba-text-secondary mt-0.5">
          The resolved (or still-pending) state of every financial operation — friction, recovery, and manual-review suspense in one place.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Shown" value={outcomes.length} />
        <StatTile label="Needs Review" value={pendingReviewCount} tone={pendingReviewCount === 0 ? "green" : "red"} />
        <StatTile label="Not Happy Path" value={outcomes.filter((o) => !o.happy_path).length} tone="yellow" />
        <StatTile label="Reversed" value={outcomes.filter((o) => o.status === "reversed").length} tone="yellow" />
      </div>

      {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
            <option value="reversed">Reversed</option>
            <option value="recovered">Recovered</option>
            <option value="pending_review">Pending Review</option>
            <option value="pending">Pending</option>
          </select>
          <select value={operationType} onChange={(e) => setOperationType(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All operations</option>
            <option value="deposit">Deposit</option>
            <option value="withdrawal">Withdrawal</option>
            <option value="transfer">Transfer</option>
            <option value="contribution">Contribution</option>
            <option value="payout">Payout</option>
            <option value="airtime">Airtime</option>
            <option value="data">Data</option>
            <option value="bill">Bill</option>
          </select>
          <label className="flex items-center gap-2 text-sm font-medium text-chiuba-text-secondary">
            <input type="checkbox" checked={suspenseOnly} onChange={(e) => setSuspenseOnly(e.target.checked)} />
            Needs review only
          </label>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : outcomes.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No outcomes match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Transaction</th>
                <th className="pb-2 pr-3">Operation</th>
                <th className="pb-2 pr-3">Amount</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Friction / Recovery</th>
                <th className="pb-2 pr-3">Created</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {outcomes.map((o) => (
                <tr key={o.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3 font-mono text-xs text-chiuba-text">{o.transaction_id ? `${o.transaction_id.slice(0, 12)}…` : "—"}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{o.operation_type ?? "—"} <span className="text-gray-300">·</span> {o.product ?? "—"}</td>
                  <td className="py-3 pr-3 font-semibold text-chiuba-text">₦{o.total_amount.toLocaleString()}</td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[o.status] ?? "gray"}>{o.status}</Badge></td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">
                    {o.friction_type && <div>{o.friction_type}</div>}
                    {o.recovery_type && <div className="text-xs">via {o.recovery_type}</div>}
                    {!o.friction_type && !o.recovery_type && "—"}
                  </td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(o.created_at).toLocaleString()}</td>
                  <td className="py-3 whitespace-nowrap">
                    {o.suspense_flagged && o.status === "pending_review" && o.operation_type === "withdrawal" && o.transaction_id && (
                      <>
                        <button
                          onClick={() => releaseWithdrawal(o.transaction_id!)}
                          disabled={releasing === o.transaction_id}
                          className="text-xs font-semibold text-chiuba-green-dark hover:underline mr-3 disabled:opacity-60"
                        >
                          {releasing === o.transaction_id ? "Releasing…" : "Release"}
                        </button>
                        <button onClick={() => setRejecting(o)} className="text-xs font-semibold text-chiuba-red hover:underline">
                          Reject
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {rejecting && (
        <RejectModal
          outcome={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => { setRejecting(null); load(); }}
        />
      )}
    </div>
  );
}
