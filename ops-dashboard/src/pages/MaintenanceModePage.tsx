import { useCallback, useEffect, useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, StatTile, Badge } from "../components/Card";

type SystemStatus = {
  state: string;
  reason: string | null;
  changedBy: string | null;
  since: string | null;
  recentEvents: StateEvent[];
};

type StateEvent = {
  id: string;
  event_type: string;
  from_state: string | null;
  to_state: string | null;
  triggered_by: string | null;
  message: string | null;
  created_at: string;
};

type StateHistoryRow = {
  id: string;
  from_state: string | null;
  to_state: string;
  changed_by: string | null;
  reason: string | null;
  duration_seconds: number | null;
  created_at: string;
};

const VALID_TRANSITIONS: Record<string, string[]> = {
  NORMAL: ["MAINTENANCE", "DEGRADED", "EMERGENCY"],
  MAINTENANCE: ["NORMAL", "EMERGENCY"],
  DEGRADED: ["NORMAL", "MAINTENANCE", "EMERGENCY"],
  EMERGENCY: ["MAINTENANCE", "NORMAL"],
};

const STATE_TONE: Record<string, "green" | "yellow" | "red"> = {
  NORMAL: "green",
  MAINTENANCE: "yellow",
  DEGRADED: "yellow",
  EMERGENCY: "red",
};

function formatDuration(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

function TransitionModal({ current, onClose, onDone }: { current: string; onClose: () => void; onDone: () => void }) {
  const options = VALID_TRANSITIONS[current] ?? [];
  const [to, setTo] = useState(options[0] ?? "");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    if (!reason.trim()) {
      setError("A reason is required for any state transition.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest("/maintenance/transition", { method: "POST", body: { to, reason: reason.trim() } });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Transition failed.");
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-sm p-6">
        <h2 className="text-lg font-bold text-chiuba-text mb-1">Change System State</h2>
        <p className="text-sm text-chiuba-text-secondary mb-4">
          This affects every deposit, withdrawal, transfer, contribution, payout, airtime, data, and bill payment platform-wide.
        </p>

        <label className="block mb-3">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">New state</span>
          <select value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            {options.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>

        <label className="block mb-4">
          <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Reason (required)</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green resize-none"
            placeholder="Why is the platform changing state?"
          />
        </label>

        {error && <div className="mb-4 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">Cancel</button>
          <button
            onClick={handleConfirm}
            disabled={submitting || !to}
            className="flex-1 rounded-xl text-white text-sm font-bold py-2.5 disabled:opacity-60 bg-chiuba-green hover:bg-green-600"
          >
            {submitting ? "Working…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MaintenanceModePage() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [history, setHistory] = useState<StateHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [transitioning, setTransitioning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, historyRes] = await Promise.all([
        apiRequest<{ success: boolean } & SystemStatus>("/maintenance/status"),
        apiRequest<{ history: StateHistoryRow[] }>("/maintenance/history?limit=50"),
      ]);
      setStatus(statusRes);
      setHistory(historyRes.history);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load system state.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const currentState = status?.state ?? "NORMAL";

  return (
    <div className="p-8 max-w-5xl">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">Maintenance Mode</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">
            Platform-wide operational state — gates every real money-movement route when not NORMAL.
          </p>
        </div>
        <button
          onClick={() => setTransitioning(true)}
          disabled={loading}
          className="rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-2 text-sm font-semibold text-chiuba-green-dark disabled:opacity-60"
        >
          Change State
        </button>
      </div>

      {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Current State" value={currentState} tone={STATE_TONE[currentState] ?? "default"} />
        <StatTile label="Reason" value={status?.reason ?? "—"} />
        <StatTile label="Since" value={status?.since ? new Date(status.since).toLocaleString() : "—"} />
        <StatTile label="Transitions Logged" value={history.length} />
      </div>

      <Card title="Recent State Events">
        {loading ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : !status?.recentEvents?.length ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">No state events yet.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Event</th>
                <th className="pb-2 pr-3">Transition</th>
                <th className="pb-2 pr-3">Message</th>
                <th className="pb-2 pr-3">When</th>
              </tr>
            </thead>
            <tbody>
              {status.recentEvents.map((e) => (
                <tr key={e.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3 font-medium text-chiuba-text">{e.event_type}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">
                    {e.from_state && e.to_state ? `${e.from_state} → ${e.to_state}` : "—"}
                  </td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary max-w-xs truncate" title={e.message ?? undefined}>{e.message ?? "—"}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(e.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="h-6" />

      <Card title="State Transition History (immutable)">
        {loading ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : history.length === 0 ? (
          <div className="py-8 text-center text-sm text-chiuba-text-secondary">No state transitions have ever been recorded.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Transition</th>
                <th className="pb-2 pr-3">Reason</th>
                <th className="pb-2 pr-3">Duration in Prior State</th>
                <th className="pb-2 pr-3">When</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3">
                    <Badge tone={STATE_TONE[h.from_state ?? ""] ?? "gray"}>{h.from_state ?? "—"}</Badge>
                    <span className="mx-1.5 text-gray-300">→</span>
                    <Badge tone={STATE_TONE[h.to_state] ?? "gray"}>{h.to_state}</Badge>
                  </td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary max-w-xs truncate" title={h.reason ?? undefined}>{h.reason ?? "—"}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{formatDuration(h.duration_seconds)}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{new Date(h.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {transitioning && (
        <TransitionModal
          current={currentState}
          onClose={() => setTransitioning(false)}
          onDone={() => { setTransitioning(false); load(); }}
        />
      )}
    </div>
  );
}
