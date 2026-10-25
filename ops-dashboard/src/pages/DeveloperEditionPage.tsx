import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, ago } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, btnCls } from "../components/ui";

type Group = { id: string; name: string; status: string; current_cycle: number; total_cycles_planned: number | null; current_member_count: number; contribution_amount: number; contribution_frequency: string; total_contributions_made: number; total_contributions_missed: number; invite_code: string | null; created_at: string };
type Status = {
  environment: { edition: string; databaseProject: string; databaseIsDeveloperProject: boolean; paymentProvider: string; developerTools: boolean };
  groups: Group[]; simulatedUsers: number; presets: string[];
};
type Job = { id: string; kind: string; status: "running" | "done" | "failed"; error?: string; result?: any };

const PRESET_TEXT: Record<string, string> = {
  starter: "Starter: 6 members, group just opened, nobody has paid yet",
  "mid-rotation": "Mid-rotation: 6 members, 3 cycles played, one member missed cycle 2",
  defaults: "Defaults and Emergency Fund: 3 cycles, two members miss, the fund covers",
  "full-rotation": "Full rotation: 5 members, every cycle played, the group completes",
};

// The Developer Edition control room. Only reachable when the backend reports developer tools are on
// (the backend does not even mount these routes anywhere else).
export function DeveloperEditionPage() {
  const status = useLoad(() => apiRequest<Status>("/dev/status"), []);
  const [job, setJob] = useState<{ label: string; job: Job } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  async function startJob(label: string, path: string, body?: unknown) {
    setError(null); setBusy(true);
    try {
      const { jobId } = await apiRequest<{ jobId: string }>(path, { method: "POST", body: body ?? {} });
      setJob({ label, job: { id: jobId, kind: label, status: "running" } });
      const poll = async () => {
        try {
          const { job: j } = await apiRequest<{ job: Job }>(`/dev/jobs/${jobId}`);
          setJob({ label, job: j });
          if (j.status === "running") timer.current = window.setTimeout(poll, 3000);
          else { setBusy(false); void status.reload(); }
        } catch (e) { setError(e instanceof ApiError ? e.message : "Lost track of the job."); setBusy(false); }
      };
      timer.current = window.setTimeout(poll, 2000);
    } catch (e) { setError(e instanceof ApiError ? e.message : "Could not start."); setBusy(false); }
  }

  async function reset() {
    if (!window.confirm("Archive every simulated group? Their history stays (the ledger cannot be deleted), but they stop appearing as live groups.")) return;
    setError(null);
    try { await apiRequest("/dev/reset", { method: "POST" }); await status.reload(); } catch (e) { setError(e instanceof ApiError ? e.message : "Reset failed."); }
  }
  async function addUser() {
    setError(null);
    try {
      const r = await apiRequest<{ user: { name: string; email: string; password: string } }>("/dev/users", { method: "POST", body: { name: "Test User", startingBalance: 10000 } });
      window.alert(`Created ${r.user.name}\nEmail: ${r.user.email}\nPassword: ${r.user.password}\nWallet: ₦10,000 of test money`);
      await status.reload();
    } catch (e) { setError(e instanceof ApiError ? e.message : "Could not create the user."); }
  }

  if (status.loading && !status.data) return <div className="p-8"><Loading /></div>;
  if (!status.data) return <div className="p-8"><ErrorBanner error={status.error ?? "Developer tools are not available here."} /></div>;
  const s = status.data;
  const result = job?.job.status === "done" ? job.job.result : null;

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Developer Edition" subtitle="Simulate the whole group-savings experience with test users and test money. Nothing here can move real money."
        action={<button className="rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-chiuba-red" onClick={reset}>Archive all simulated groups</button>} />
      <ErrorBanner error={error} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Edition" value={s.environment.edition} tone="yellow" />
        <StatTile label="Database" value={s.environment.databaseIsDeveloperProject ? "Developer project" : s.environment.databaseProject} hint={s.environment.databaseProject} />
        <StatTile label="Payments" value={s.environment.paymentProvider === "mock" ? "Mock: no real money" : s.environment.paymentProvider} tone="green" />
        <StatTile label="Simulated users" value={s.simulatedUsers} />
      </div>

      <Card title="Run a scenario">
        <p className="text-xs text-chiuba-text-secondary mb-3">Each scenario creates labelled test users with test money, a group, and plays cycles through the real engine: contributions, the missed-contribution detector, automatic payouts and Emergency Fund cover. It takes a minute or two.</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {s.presets.map((p) => (
            <div key={p} className="rounded-xl border border-gray-100 p-4 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-chiuba-text">{PRESET_TEXT[p] ?? p}</div>
              <button className={btnCls} disabled={busy} onClick={() => startJob(p, "/dev/scenarios", { preset: p })}>Run</button>
            </div>
          ))}
        </div>
        <div className="mt-3"><button className="text-sm font-semibold text-chiuba-green-dark" onClick={addUser}>+ Create one test user</button></div>
      </Card>

      {job && (
        <div className="mt-6"><Card title={`Job: ${job.label}`}>
          <div className="flex items-center gap-2 text-sm">
            <Badge tone={job.job.status === "done" ? "green" : job.job.status === "failed" ? "red" : "yellow"}>{job.job.status}</Badge>
            {job.job.status === "running" && <span className="text-chiuba-text-secondary">Playing through the real engine…</span>}
            {job.job.status === "failed" && <span className="text-chiuba-red">{job.job.error}</span>}
          </div>
          {result?.name && (
            <div className="mt-3 text-sm space-y-2">
              <div><span className="font-bold">{result.name}</span> · {result.status}, cycle {result.currentCycle} · invite code <span className="font-mono font-bold">{result.inviteCode}</span></div>
              <div className="text-chiuba-text-secondary">{result.note}</div>
              {result.users && <table className="w-full text-xs"><thead><tr><th className={th}>Test user</th><th className={th}>Email</th><th className={th}>Password</th></tr></thead><tbody>{result.users.map((u: any) => <tr key={u.userId} className="border-t border-gray-50"><td className="py-1 pr-3"><Link className="text-chiuba-green-dark font-semibold" to={`/people/${u.userId}`}>{u.name}</Link></td><td className="py-1 pr-3 font-mono">{u.email}</td><td className="py-1 pr-3 font-mono">{u.password}</td></tr>)}</tbody></table>}
            </div>
          )}
          {result?.cycle !== undefined && <div className="mt-3 text-sm">Cycle {result.cycle}: {result.contributed.length} paid, {result.missed.length} missed. Group is now {result.groupAfter.status}, on cycle {result.groupAfter.currentCycle}. Payouts executed: {result.payouts.executed}.</div>}
        </Card></div>
      )}

      <div className="mt-6"><Card title={`Simulated groups (${s.groups.length})`}>
        {s.groups.length === 0 ? <Empty text="No simulated groups yet. Run a scenario above." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Group</th><th className={th}>Status</th><th className={th}>Cycle</th><th className={th}>Members</th><th className={th}>Contribution</th><th className={th}>Paid / missed</th><th className={th}>Created</th><th className={th}></th></tr></thead>
            <tbody>
              {s.groups.map((g) => (
                <tr key={g.id} className="border-t border-gray-50">
                  <td className={`${td} font-semibold`}>{g.name}<div className="text-xs font-mono font-normal text-chiuba-text-secondary">invite {g.invite_code ?? "—"}</div></td>
                  <td className={td}><Badge tone={g.status === "active" ? "green" : g.status === "completed" ? "gray" : "yellow"}>{g.status}</Badge></td>
                  <td className={td}>{g.current_cycle}{g.total_cycles_planned ? ` / ${g.total_cycles_planned}` : ""}</td>
                  <td className={td}>{g.current_member_count}</td>
                  <td className={td}>{naira(g.contribution_amount)} {g.contribution_frequency}</td>
                  <td className={td}>{g.total_contributions_made} / {g.total_contributions_missed}</td>
                  <td className={td}>{ago(g.created_at)}</td>
                  <td className={`${td} space-x-3 whitespace-nowrap`}>
                    {g.status === "active" && <button className="text-chiuba-green-dark font-semibold disabled:opacity-50" disabled={busy} onClick={() => startJob("play a cycle", `/dev/groups/${g.id}/run-cycle`, {})}>Play next cycle</button>}
                    <button className="text-chiuba-green-dark font-semibold disabled:opacity-50" disabled={busy} onClick={() => startJob("refresh statistics", `/dev/groups/${g.id}/refresh-intelligence`, {})}>Refresh stats</button>
                    <Link className="text-chiuba-green-dark font-semibold" to={`/business/groups/${g.id}`}>Economics</Link>
                    <Link className="text-chiuba-green-dark font-semibold" to={`/groups/${g.id}`}>Operate</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card></div>
    </div>
  );
}
