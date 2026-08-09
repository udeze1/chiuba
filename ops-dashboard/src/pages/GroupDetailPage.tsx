import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, StatTile, Badge } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";

type GroupDetail = {
  group: {
    id: string; name: string; location: string | null; status: string; band: string;
    contribution_amount: number; contribution_frequency: string; max_members: number;
    current_member_count: number; current_cycle: number; total_cycles_planned: number | null;
    group_health_score: number; total_defaults: number; total_contributions_made: number;
    total_contributions_missed: number; total_payouts_completed: number; poolBalance: number;
    invite_code: string | null; created_at: string;
  };
  members: {
    id: string; user_id: string; role: string; status: string;
    total_amount_contributed: number; total_contributions_made: number; total_contributions_missed: number;
    payout_collected: boolean; payout_amount: number; joined_at: string;
    behavior: { group_behavior_score: number; group_trust_band: string; payout_seeking_flag: boolean; circles_completed: number } | null;
  }[];
  composition: { lowCount: number; mediumCount: number; highCount: number; total: number } | null;
  healthTrend: { score: number; band: string; created_at: string }[];
  adminState: { status: string } | null;
  adminHistory: { action_type: string; actor_id: string; reason: string | null; created_at: string }[];
};

const BAND_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  resilient: "green", healthy: "green", stable: "yellow", fragile: "yellow", unhealthy: "red",
};
const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  active: "green", forming: "gray", frozen: "yellow", dissolved: "red",
};

export function GroupDetailPage() {
  const { groupId } = useParams<{ groupId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<GroupDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "freeze" | "unfreeze" | "dissolve" | { removeMemberId: string }>(null);
  const [refundResult, setRefundResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<GroupDetail>(`/admin/groups/${groupId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this group.");
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <div className="p-8 text-chiuba-text-secondary">Loading…</div>;
  if (error || !data) return <div className="p-8 text-chiuba-red">{error ?? "Group not found."}</div>;

  const { group, members, composition, healthTrend, adminHistory } = data;
  const isFrozen = group.status === "frozen";

  return (
    <div className="p-8 max-w-6xl">
      <button onClick={() => navigate("/groups")} className="text-sm font-semibold text-chiuba-text-secondary hover:text-chiuba-text mb-4">
        ← Back to Group Health Monitor
      </button>

      <div className="flex items-center gap-3 mb-1">
        <h1 className="text-2xl font-extrabold text-chiuba-text">{group.name}</h1>
        <Badge tone={STATUS_TONE[group.status] ?? "gray"}>{group.status}</Badge>
        <Badge tone={BAND_TONE[group.band] ?? "gray"}>{group.band}</Badge>
      </div>
      <p className="text-sm text-chiuba-text-secondary mb-6">
        {group.location ?? "No location set"} · ₦{group.contribution_amount.toLocaleString()}/{group.contribution_frequency} · invite code {group.invite_code ?? "—"}
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <StatTile label="Health Score" value={group.group_health_score} tone="green" />
        <StatTile label="Pool Balance" value={`₦${group.poolBalance.toLocaleString()}`} />
        <StatTile label="Members" value={`${group.current_member_count}/${group.max_members}`} />
        <StatTile label="Cycle" value={`${group.current_cycle}${group.total_cycles_planned ? ` / ${group.total_cycles_planned}` : ""}`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
        <Card title="Health Trend">
          {healthTrend.length < 2 ? (
            <div className="h-[160px] flex items-center justify-center text-sm text-chiuba-text-secondary">Not enough history yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={160}>
              <LineChart data={healthTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis dataKey="created_at" tick={{ fontSize: 10 }} tickFormatter={(v) => new Date(v).toLocaleDateString()} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip labelFormatter={(v) => new Date(v).toLocaleString()} />
                <Line type="monotone" dataKey="score" stroke="#07b33b" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="Member Composition">
          {!composition ? (
            <div className="h-[160px] flex items-center justify-center text-sm text-chiuba-text-secondary">No active members.</div>
          ) : (
            <div className="space-y-3">
              <CompositionBar label="Low risk" count={composition.lowCount} total={composition.total} tone="green" />
              <CompositionBar label="Medium risk" count={composition.mediumCount} total={composition.total} tone="yellow" />
              <CompositionBar label="High risk" count={composition.highCount} total={composition.total} tone="red" />
            </div>
          )}
        </Card>
      </div>

      <Card title="Members" action={<span className="text-xs text-chiuba-text-secondary">{members.length} active</span>}>
        {members.length === 0 ? (
          <div className="py-6 text-center text-sm text-chiuba-text-secondary">No active members.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Member</th>
                <th className="pb-2 pr-3">Role</th>
                <th className="pb-2 pr-3">Contributed</th>
                <th className="pb-2 pr-3">Missed</th>
                <th className="pb-2 pr-3">Behavior</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="border-b border-gray-50 last:border-0">
                  <td className="py-3 pr-3 font-mono text-xs text-chiuba-text-secondary">{m.user_id.slice(0, 8)}…</td>
                  <td className="py-3 pr-3"><Badge tone={m.role === "leader" ? "green" : "gray"}>{m.role}</Badge></td>
                  <td className="py-3 pr-3">₦{m.total_amount_contributed.toLocaleString()}</td>
                  <td className="py-3 pr-3">{m.total_contributions_missed > 0 ? <Badge tone="red">{m.total_contributions_missed}</Badge> : "0"}</td>
                  <td className="py-3 pr-3 text-xs text-chiuba-text-secondary">
                    {m.behavior ? `${m.behavior.group_trust_band} · ${m.behavior.circles_completed} circles${m.behavior.payout_seeking_flag ? " · payout-seeking" : ""}` : "No data yet"}
                  </td>
                  <td className="py-3 text-right">
                    {m.role !== "leader" && (
                      <button
                        onClick={() => setModal({ removeMemberId: m.id })}
                        className="text-xs font-semibold text-chiuba-red hover:underline"
                      >
                        Remove for default
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Interventions" action={<span className="text-xs text-chiuba-text-secondary">Actions are permanently audited</span>}>
        {refundResult && (
          <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm text-chiuba-green-dark">
            {refundResult}
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          {isFrozen ? (
            <button onClick={() => setModal("unfreeze")} className="rounded-xl bg-chiuba-green text-white text-sm font-bold px-4 py-2.5">
              Unfreeze Group
            </button>
          ) : (
            <button onClick={() => setModal("freeze")} className="rounded-xl border border-amber-300 bg-chiuba-yellow-light text-amber-800 text-sm font-bold px-4 py-2.5">
              Freeze Group
            </button>
          )}
          {group.status !== "dissolved" && (
            <button onClick={() => setModal("dissolve")} className="rounded-xl border border-red-300 bg-chiuba-red-light text-chiuba-red text-sm font-bold px-4 py-2.5">
              Dissolve Group (refunds pool)
            </button>
          )}
        </div>
      </Card>

      {adminHistory.length > 0 && (
        <Card title="Admin Action History">
          <div className="divide-y divide-gray-100">
            {adminHistory.map((a, i) => (
              <div key={i} className="py-2.5 text-sm">
                <span className="font-semibold text-chiuba-text">{a.action_type.replace(/_/g, " ")}</span>
                <span className="text-chiuba-text-secondary"> — {a.reason ?? "no reason given"} · {new Date(a.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {modal === "freeze" && (
        <ReasonModal
          title="Freeze this group"
          description="Blocks contributions and payouts until unfrozen."
          confirmLabel="Freeze"
          danger
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            await apiRequest(`/admin/groups/${groupId}/freeze`, { method: "POST", body: { reason } });
            setModal(null);
            await load();
          }}
        />
      )}
      {modal === "unfreeze" && (
        <ReasonModal
          title="Unfreeze this group"
          confirmLabel="Unfreeze"
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            await apiRequest(`/admin/groups/${groupId}/unfreeze`, { method: "POST", body: { reason } });
            setModal(null);
            await load();
          }}
        />
      )}
      {modal === "dissolve" && (
        <ReasonModal
          title="Dissolve this group"
          description="Refunds each active member's net contribution back to their wallet, then permanently dissolves the group. This cannot be undone."
          confirmLabel="Dissolve & Refund"
          danger
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            const res = await apiRequest<{ message: string }>(`/admin/groups/${groupId}/dissolve`, { method: "POST", body: { reason } });
            setModal(null);
            setRefundResult(res.message);
            await load();
          }}
        />
      )}
      {modal && typeof modal === "object" && (
        <ReasonModal
          title="Remove member for default"
          description="Manually removes this member — the automated version of this doesn't exist yet, since overdue-cycle detection isn't built."
          confirmLabel="Remove Member"
          danger
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            await apiRequest(`/admin/groups/${groupId}/members/${modal.removeMemberId}/remove-for-default`, { method: "POST", body: { reason } });
            setModal(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function CompositionBar({ label, count, total, tone }: { label: string; count: number; total: number; tone: "green" | "yellow" | "red" }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const barColor = tone === "green" ? "bg-chiuba-green" : tone === "yellow" ? "bg-amber-400" : "bg-chiuba-red";
  return (
    <div>
      <div className="flex justify-between text-xs font-semibold text-chiuba-text-secondary mb-1">
        <span>{label}</span>
        <span>{count} ({pct}%)</span>
      </div>
      <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
        <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
