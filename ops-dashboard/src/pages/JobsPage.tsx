import { useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { ago, when } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Job = {
  name: string; schedule: string; timezone: string; description: string; expectedEveryMinutes: number | null;
  state: "ok" | "failed" | "stale" | "never_ran" | "running_long" | "unjudgeable";
  lastRun: { status: string; started_at: string; duration_ms: number | null; errors: unknown } | null;
};
type Data = { generatedAt: string; jobs: Job[]; recentFailures: { id: string; job_name: string; started_at: string; duration_ms: number | null; errors: unknown }[] };

const STATE: Record<Job["state"], { tone: "green" | "red" | "yellow" | "gray"; label: string }> = {
  ok: { tone: "green", label: "On schedule" }, failed: { tone: "red", label: "Last run failed" }, stale: { tone: "red", label: "Overdue" },
  running_long: { tone: "red", label: "Running too long" }, never_ran: { tone: "yellow", label: "No run in 7 days" }, unjudgeable: { tone: "gray", label: "Rare job (not judged)" },
};

export function JobsPage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Data>("/admin/ops/jobs"), []);
  const [msg, setMsg] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);

  async function trigger(name: string) {
    setRunning(name); setMsg(null);
    try { await apiRequest(`/scheduler/trigger/${name}`, { method: "POST" }); setMsg(`${name} triggered.`); await reload(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : "Trigger failed."); }
    finally { setRunning(null); }
  }

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Could not load jobs."} /></div>;
  const count = (s: Job["state"]) => data.jobs.filter((j) => j.state === s).length;
  const shown = onlyProblems ? data.jobs.filter((j) => ["failed", "stale", "running_long", "never_ran"].includes(j.state)) : data.jobs;

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Scheduled jobs" subtitle="Everything that runs on a timer: reconciliation, analytics, trust, notifications, recovery." />
      <ErrorBanner error={error} />
      {msg && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{msg}</div>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Jobs" value={data.jobs.length} />
        <StatTile label="On schedule" value={count("ok")} tone="green" />
        <StatTile label="Failed / overdue / stuck" value={count("failed") + count("stale") + count("running_long")} tone={count("failed") + count("stale") + count("running_long") > 0 ? "red" : "green"} />
        <StatTile label="No run in 7 days" value={count("never_ran")} tone={count("never_ran") > 0 ? "yellow" : "default"} hint="if the backend is not running, every job lands here" />
      </div>
      <Card title="Jobs" action={<label className="text-xs text-chiuba-text-secondary flex items-center gap-1.5"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Problems only</label>}>
        {shown.length === 0 ? <Empty text="No jobs to show." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Job</th><th className={th}>State</th><th className={th}>Last run</th><th className={th}>Took</th><th className={th}>Schedule</th><th className={th}></th></tr></thead>
            <tbody>
              {shown.map((j) => (
                <tr key={j.name} className="border-t border-gray-50">
                  <td className={td}><div className="font-semibold">{j.name}</div><div className="text-xs text-chiuba-text-secondary max-w-md">{j.description}</div></td>
                  <td className={td}><Badge tone={STATE[j.state].tone}>{STATE[j.state].label}</Badge></td>
                  <td className={td}>{j.lastRun ? <>{ago(j.lastRun.started_at)}<div className="text-xs text-chiuba-text-secondary">{when(j.lastRun.started_at)}</div></> : "—"}</td>
                  <td className={td}>{j.lastRun?.duration_ms != null ? `${Math.round(j.lastRun.duration_ms / 1000)}s` : "—"}</td>
                  <td className={`${td} font-mono text-xs`}>{j.schedule}</td>
                  <td className={td}>{can("manage_system") && <button className="text-chiuba-green-dark font-semibold disabled:opacity-50" disabled={running === j.name} onClick={() => trigger(j.name)}>{running === j.name ? "Running…" : "Run now"}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <div className="mt-6"><Card title="Recent failed runs">
        {data.recentFailures.length === 0 ? <Empty text="No failed runs recorded." /> : (
          <table className="w-full text-sm"><tbody>
            {data.recentFailures.map((f) => <tr key={f.id} className="border-t border-gray-50 first:border-0"><td className={`${td} font-semibold`}>{f.job_name}</td><td className={td}>{ago(f.started_at)}</td><td className={`${td} max-w-xl text-xs font-mono`}>{JSON.stringify(f.errors)?.slice(0, 240)}</td></tr>)}
          </tbody></table>
        )}
      </Card></div>
    </div>
  );
}
