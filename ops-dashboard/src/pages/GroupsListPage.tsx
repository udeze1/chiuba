import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";
import { SeedGroupModal } from "../components/SeedGroupModal";

type GroupRow = {
  id: string;
  name: string;
  status: string;
  current_member_count: number;
  contribution_amount: number;
  current_cycle: number;
  total_cycles_planned: number | null;
  group_health_score: number;
  total_defaults: number;
  created_at: string;
  band: string;
};

const BAND_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  resilient: "green",
  healthy: "green",
  stable: "yellow",
  fragile: "yellow",
  unhealthy: "red",
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  active: "green",
  forming: "gray",
  frozen: "yellow",
  dissolved: "red",
};

export function GroupsListPage() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [band, setBand] = useState("");
  const [hasDefaults, setHasDefaults] = useState(false);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [showSeedModal, setShowSeedModal] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sortBy: "health_score", sortDir, limit: "50" });
      if (status) params.set("status", status);
      if (band) params.set("band", band);
      if (hasDefaults) params.set("hasDefaults", "true");

      const res = await apiRequest<{ groups: GroupRow[]; total: number }>(`/admin/groups?${params.toString()}`);
      setGroups(res.groups);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load groups.");
    } finally {
      setLoading(false);
    }
  }, [status, band, hasDefaults, sortDir]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="p-8 max-w-6xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">Group Health Monitor</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">{total} group{total === 1 ? "" : "s"} platform-wide.</p>
        </div>
        <button
          onClick={() => setShowSeedModal(true)}
          className="rounded-xl bg-chiuba-green text-white text-sm font-bold px-4 py-2.5 hover:bg-green-600 transition-colors"
        >
          + Seed Group
        </button>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="forming">Forming</option>
            <option value="active">Active</option>
            <option value="frozen">Frozen</option>
            <option value="dissolved">Dissolved</option>
          </select>
          <select value={band} onChange={(e) => setBand(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All bands</option>
            <option value="resilient">Resilient</option>
            <option value="healthy">Healthy</option>
            <option value="stable">Stable</option>
            <option value="fragile">Fragile</option>
            <option value="unhealthy">Unhealthy</option>
          </select>
          <label className="flex items-center gap-2 text-sm font-medium text-chiuba-text-secondary">
            <input type="checkbox" checked={hasDefaults} onChange={(e) => setHasDefaults(e.target.checked)} />
            Has defaults only
          </label>
          <button
            onClick={() => setSortDir(d => d === "asc" ? "desc" : "asc")}
            className="text-sm font-semibold text-chiuba-green-dark hover:underline ml-auto"
          >
            Health score: {sortDir === "asc" ? "lowest first ↑" : "highest first ↓"}
          </button>
        </div>

        {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : groups.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No groups match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Group</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Band</th>
                <th className="pb-2 pr-3">Health</th>
                <th className="pb-2 pr-3">Members</th>
                <th className="pb-2 pr-3">Cycle</th>
                <th className="pb-2 pr-3">Defaults</th>
                <th className="pb-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr
                  key={g.id}
                  onClick={() => navigate(`/groups/${g.id}`)}
                  className="border-b border-gray-50 last:border-0 hover:bg-chiuba-green-light/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-3 font-semibold text-chiuba-text">{g.name}</td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[g.status] ?? "gray"}>{g.status}</Badge></td>
                  <td className="py-3 pr-3"><Badge tone={BAND_TONE[g.band] ?? "gray"}>{g.band}</Badge></td>
                  <td className="py-3 pr-3 font-semibold">{g.group_health_score}</td>
                  <td className="py-3 pr-3">{g.current_member_count}</td>
                  <td className="py-3 pr-3">{g.current_cycle}{g.total_cycles_planned ? ` / ${g.total_cycles_planned}` : ""}</td>
                  <td className="py-3 pr-3">
                    {g.total_defaults > 0 ? <Badge tone="red">{g.total_defaults}</Badge> : <span className="text-gray-300">0</span>}
                  </td>
                  <td className="py-3 text-chiuba-text-secondary">{new Date(g.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {showSeedModal && (
        <SeedGroupModal
          onClose={() => setShowSeedModal(false)}
          onCreated={() => { setShowSeedModal(false); load(); }}
        />
      )}
    </div>
  );
}
