import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";
import { StartMigrationModal } from "../components/StartMigrationModal";

type CheckpointRow = {
  id: string;
  name: string;
  status: string;
  total_members: number;
  external_cycle_count_completed: number;
  designated_leader_user_id: string | null;
  group_id: string | null;
  created_at: string;
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  draft: "gray",
  pending_member_confirmation: "yellow",
  confirmed: "yellow",
  activated: "green",
  rejected: "red",
  expired: "red",
};

export function MigrationsListPage() {
  const navigate = useNavigate();
  const [checkpoints, setCheckpoints] = useState<CheckpointRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showStartModal, setShowStartModal] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ checkpoints: CheckpointRow[] }>("/admin/groups/migrate/checkpoints");
      setCheckpoints(res.checkpoints);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load migrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="p-8 max-w-6xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">Existing-Group Migrations</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">
            Bring an already-running offline ROSCA group into CHiUBA. See docs/MIGRATION_OPERATOR_RUNBOOK.md.
          </p>
        </div>
        <button
          onClick={() => setShowStartModal(true)}
          className="rounded-xl bg-chiuba-green text-white text-sm font-bold px-4 py-2.5 hover:bg-green-600 transition-colors"
        >
          + Start New Migration
        </button>
      </div>

      <Card>
        {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : checkpoints.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No migrations started yet.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Group</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Members</th>
                <th className="pb-2 pr-3">Offline cycles completed</th>
                <th className="pb-2 pr-3">Leader</th>
                <th className="pb-2">Started</th>
              </tr>
            </thead>
            <tbody>
              {checkpoints.map((c) => (
                <tr
                  key={c.id}
                  onClick={() => navigate(`/migrations/${c.id}`)}
                  className="border-b border-gray-50 last:border-0 hover:bg-chiuba-green-light/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-3 font-semibold text-chiuba-text">{c.name}</td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[c.status] ?? "gray"}>{c.status.replace(/_/g, " ")}</Badge></td>
                  <td className="py-3 pr-3">{c.total_members}</td>
                  <td className="py-3 pr-3">{c.external_cycle_count_completed}</td>
                  <td className="py-3 pr-3">{c.designated_leader_user_id ? <Badge tone="green">Resolved</Badge> : <Badge tone="gray">Not yet</Badge>}</td>
                  <td className="py-3 text-chiuba-text-secondary">{new Date(c.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {showStartModal && (
        <StartMigrationModal
          onClose={() => setShowStartModal(false)}
          onCreated={(checkpointId) => navigate(`/migrations/${checkpointId}`)}
        />
      )}
    </div>
  );
}
