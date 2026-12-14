import { Link, useParams } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, when, shortId } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Money = { value: number | null; status: string; definition?: string; reason?: string };
type Data = {
  group: { id: string; name: string; status: string; location: string | null; contributionAmount: number; frequency: string; createdAt: string; currentCycle: number; members: number; healthScore: number; emergencyFundBalance: number };
  members: { user_id: string; name: string | null; role: string; status: string; total_contributions_made: number; total_contributions_missed: number; total_amount_contributed: number; consecutive_on_time: number; trust: { chiuba_trust_score: number; trust_band: string } | null }[];
  cycles: { cycle_number: number; status: string; due_date: string }[];
  contributions: { total: number; onTime: number; late: number; missed: number; open: number; volume: number; onTimeRate: number | null; missedRate: number | null };
  behaviour: Record<string, any> | null; community: Record<string, any> | null;
  trust: { members: number; average: number | null; scale: string };
  economics: { revenue: Money; cost: Money; profit: Money };
};

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

// One group, from the people in it to what it earns CHiUBA.
// Members → Contributions → Cycles → Money → Reliability → Behaviour → Trust → Revenue → Cost → Profitability.
export function GroupEconomicsPage() {
  const { groupId } = useParams();
  const { data, loading, error } = useLoad(() => apiRequest<Data>(`/admin/ops/business/groups/${groupId}`), [groupId]);
  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Group not found."} /></div>;
  const { group: g, contributions: c, economics: e } = data;
  const money = (m: Money) => (m.value === null ? <span className="text-gray-400">Unavailable</span> : naira(m.value));

  return (
    <div className="p-8 max-w-6xl">
      <Link to="/business/groups" className="text-sm font-semibold text-chiuba-green-dark">← Group economics</Link>
      <PageHeader title={g.name} subtitle={`${g.status} · ${g.location ?? "location not stated"} · ${naira(g.contributionAmount)} ${g.frequency} · ${g.members} members · cycle ${g.currentCycle}`}
        action={<Link className="text-sm font-semibold text-chiuba-green-dark" to={`/groups/${g.id}`}>Operate this group →</Link>} />
      <ErrorBanner error={error} />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <StatTile label="Contribution volume" value={naira(c.volume)} tone="green" hint={`${c.total} contributions`} />
        <StatTile label="On time" value={pct(c.onTimeRate)} tone={c.onTimeRate !== null && c.onTimeRate < 0.7 ? "red" : "default"} hint={`${c.onTime} on time · ${c.late} late`} />
        <StatTile label="Missed" value={pct(c.missedRate)} tone={c.missed > 0 ? "yellow" : "default"} hint={`${c.missed} missed · ${c.open} open`} />
        <StatTile label="Emergency Fund" value={naira(g.emergencyFundBalance)} />
        <StatTile label="Group health" value={String(g.healthScore ?? "—")} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        {(["revenue", "cost", "profit"] as const).map((k) => (
          <div key={k} className={`rounded-2xl border p-4 ${e[k].value === null ? "bg-gray-50 border-gray-200" : "bg-white border-gray-100"}`}>
            <div className="flex items-center justify-between"><div className="text-xs font-semibold uppercase tracking-wide text-chiuba-text-secondary">{k === "profit" ? "Profitability" : k}</div><Badge tone={e[k].status === "verified" ? "green" : e[k].status === "provisional" ? "yellow" : "gray"}>{e[k].status}</Badge></div>
            <div className="text-2xl font-extrabold mt-1">{money(e[k])}</div>
            <div className="text-xs text-chiuba-text-secondary mt-1.5">{e[k].definition ?? e[k].reason}</div>
          </div>
        ))}
      </div>

      <Card title={`Members (${data.members.length}) · average trust ${data.trust.average === null ? "—" : data.trust.average.toFixed(3)} (0-1)`}>
        {data.members.length === 0 ? <Empty text="No members." /> : (
          <table className="w-full text-sm"><thead><tr><th className={th}>Member</th><th className={th}>Role</th><th className={th}>Status</th><th className={th}>Paid</th><th className={th}>Missed</th><th className={th}>On-time streak</th><th className={th}>Trust</th></tr></thead><tbody>
            {data.members.map((m) => (
              <tr key={m.user_id} className="border-t border-gray-50">
                <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/people/${m.user_id}`}>{m.name ?? shortId(m.user_id)}</Link></td>
                <td className={td}>{m.role}</td><td className={td}>{m.status}</td>
                <td className={td}>{m.total_contributions_made} ({naira(m.total_amount_contributed)})</td><td className={td}>{m.total_contributions_missed}</td><td className={td}>{m.consecutive_on_time}</td>
                <td className={td}>{m.trust ? `${m.trust.trust_band} (${Number(m.trust.chiuba_trust_score).toFixed(2)})` : "—"}</td>
              </tr>
            ))}
          </tbody></table>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        <Card title={`Cycles (${data.cycles.length})`}>
          {data.cycles.length === 0 ? <Empty text="No cycles yet." /> : (
            <table className="w-full text-sm"><tbody>{data.cycles.map((cy) => <tr key={cy.cycle_number} className="border-t border-gray-50 first:border-0"><td className={td}>Cycle {cy.cycle_number}</td><td className={td}><Badge tone={cy.status === "completed" ? "green" : cy.status === "collecting" ? "yellow" : "gray"}>{cy.status}</Badge></td><td className={td}>{when(cy.due_date)}</td></tr>)}</tbody></table>
          )}
        </Card>
        <Card title="Behaviour and community metrics">
          {!data.behaviour && !data.community ? <Empty text="No group behaviour metrics computed yet." /> : (
            <dl className="text-sm space-y-1.5">{Object.entries({ ...(data.behaviour ?? {}), ...(data.community ?? {}) }).filter(([k, v]) => typeof v === "number" && !k.endsWith("_id")).slice(0, 14).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k.replace(/_/g, " ")}</dt><dd>{String(v)}</dd></div>)}</dl>
          )}
        </Card>
      </div>
    </div>
  );
}
