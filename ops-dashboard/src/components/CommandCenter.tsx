import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { ago } from "../lib/format";
import { Card } from "./Card";
import { StatusCard, StatusPill, ErrorBanner, Loading, type CheckStatus } from "./ui";

type Check = {
  key: string; group: "money" | "compliance" | "operations" | "provider"; label: string;
  status: CheckStatus; summary: string; asOf: string | null; link: string | null;
};
type Overview = { generatedAt: string; overall: CheckStatus; checks: Check[]; attention: Check[] };

const GROUPS: { key: Check["group"]; title: string }[] = [
  { key: "money", title: "Is customer money safe?" },
  { key: "compliance", title: "Risk & compliance queues" },
  { key: "operations", title: "Is the platform running?" },
  { key: "provider", title: "Is the provider reachable?" },
];

// The 2 AM view. Every check is READ-ONLY and says what it measured, when, and
// where to look next. A check that cannot be measured says Unknown; it is never
// shown as OK.
export function CommandCenter() {
  const { data, loading, error, reload } = useLoad(() => apiRequest<Overview>("/admin/ops/overview"), []);

  return (
    <Card
      title="Command Center"
      action={
        <button onClick={() => void reload()} disabled={loading} className="text-xs font-semibold text-chiuba-green-dark disabled:opacity-50">
          {loading ? "Refreshing…" : "↻ Refresh"}
        </button>
      }
    >
      <ErrorBanner error={error} />
      {!data && loading && <Loading />}
      {data && (
        <>
          <div className="flex items-center gap-3 mb-4 text-sm">
            <span className="font-bold text-chiuba-text">Overall:</span>
            <StatusPill status={data.overall} />
            <span className="text-chiuba-text-secondary">· checked {ago(data.generatedAt)}</span>
            {data.overall === "unknown" && <span className="text-chiuba-text-secondary">(some checks cannot be measured right now; see below)</span>}
          </div>

          {data.attention.length > 0 ? (
            <div className="mb-6">
              <div className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-2">Needs attention now ({data.attention.length})</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.attention.map((c) => (
                  <StatusCard key={c.key} status={c.status} label={c.label} summary={c.summary} footer={c.asOf ? `Data from ${ago(c.asOf)}` : undefined} to={c.link} />
                ))}
              </div>
            </div>
          ) : (
            <div className="mb-6 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">
              Every check was measured and passed.
            </div>
          )}

          {GROUPS.map((g) => {
            const items = data.checks.filter((c) => c.group === g.key);
            if (items.length === 0) return null;
            return (
              <div key={g.key} className="mb-5 last:mb-0">
                <div className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-2">{g.title}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {items.map((c) => (
                    <StatusCard key={c.key} status={c.status} label={c.label} summary={c.summary} footer={c.asOf ? `Data from ${ago(c.asOf)}` : undefined} to={c.link} />
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}
    </Card>
  );
}
