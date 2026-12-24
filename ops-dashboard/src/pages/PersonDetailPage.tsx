import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira, when, ago, shortId } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { PageHeader, ErrorBanner, Empty, Loading, Tabs, th, td, btnCls } from "../components/ui";

type Row = Record<string, any>;
type Person = {
  profile: Row; wallet: Row | null; accounts: Row[]; kyc: Row | null; adminState: Row | null;
  transactions: { recent: Row[]; total: number | null };
  trust: { current: Row | null; history: Row[]; scale: string };
  financialIdentity: { current: Row | null; history: Row[]; evidence: Row[]; traits: Row[]; snapshots: Row[] };
  behaviour: Row | null; capacity: Row | null; risk: Row | null;
  fraudFlags: Row[]; aml: Row[] | { restricted?: true; withheld?: true; reason?: string }; disputes: Row[]; groups: Row[]; emergencyFundDebts: Row[]; adminActions: Row[];
};


export function PersonDetailPage() {
  const { userId } = useParams();
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Person>(`/admin/ops/people/${userId}`), [userId]);
  const [tab, setTab] = useState("overview");
  const [freeze, setFreeze] = useState<null | "freeze" | "unfreeze">(null);

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "User not found."} /><Link to="/people" className="text-chiuba-green-dark font-semibold">← People</Link></div>;

  const p = data.profile;
  const t = data.trust.current;
  const fi = data.financialIdentity.current;
  const frozen = data.adminState?.status === "frozen" || p.account_status === "frozen";

  return (
    <div className="p-8 max-w-6xl">
      <Link to="/people" className="text-sm font-semibold text-chiuba-green-dark">← People</Link>
      <PageHeader title={p.full_name ?? "Unnamed user"} subtitle={`${p.phone_number ?? ""} · ${data.profile.user_id}`}
        action={can("freeze_user") ? <button className={frozen ? btnCls : "rounded-xl bg-chiuba-red text-white px-4 py-2 text-sm font-bold"} onClick={() => setFreeze(frozen ? "unfreeze" : "freeze")}>{frozen ? "Unfreeze account" : "Freeze account"}</button> : undefined} />
      <ErrorBanner error={error} />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <StatTile label="Wallet" value={data.wallet ? naira(data.wallet.balance) : "No wallet"} tone={data.wallet ? "green" : "default"} />
        <StatTile label="Account" value={frozen ? "Frozen" : p.account_status ?? "—"} tone={frozen ? "red" : "default"} hint={data.adminState?.freeze_reason ?? undefined} />
        <StatTile label="KYC" value={`Tier ${data.kyc?.kyc_tier ?? p.kyc_tier ?? 0}`} hint={data.kyc?.kyc_status} />
        <StatTile label="Trust" value={t ? (t.display_band ?? t.trust_band ?? "—") : "No record"} hint={t ? `score ${Number(t.chiuba_trust_score).toFixed(3)} (0-1)` : undefined} />
        <StatTile label="Financial Identity" value={fi?.identity_class ?? "None yet"} hint={fi?.trajectory ?? undefined} />
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[
        { key: "overview", label: "Overview" }, { key: "money", label: "Money" }, { key: "trust", label: "Trust" },
        { key: "identity", label: "Financial Identity" }, { key: "groups", label: "Groups" }, { key: "risk", label: "Risk & admin" },
      ]} />

      {tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Profile">
            <dl className="text-sm space-y-1.5">
              {[["Joined", when(p.created_at)], ["Onboarding complete", p.onboarding_completed ? "Yes" : "No"], ["KYC submitted", data.kyc?.submitted_at ? when(data.kyc.submitted_at) : "—"], ["KYC approved", data.kyc?.approved_at ? when(data.kyc.approved_at) : "—"], ["Transactions (all time)", data.transactions.total ?? "—"]].map(([k, v]) => (
                <div key={String(k)} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{String(v)}</dd></div>
              ))}
            </dl>
          </Card>
          <Card title="Behaviour and capacity">
            {!data.behaviour && !data.capacity ? <Empty text="No behaviour or capacity metrics computed yet." /> : (
              <dl className="text-sm space-y-1.5">
                {data.behaviour && Object.entries({ Consistency: data.behaviour.consistency_score, Recovery: data.behaviour.recovery_score, Predictability: data.behaviour.predictability_score, Stability: data.behaviour.stability_score }).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{v ?? "—"}</dd></div>)}
                {data.capacity && Object.entries({ "Capacity score": data.capacity.capacity_score, "Capacity band": data.capacity.capacity_band, "Capacity trend": data.capacity.capacity_trend }).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{v ?? "—"}</dd></div>)}
              </dl>
            )}
          </Card>
        </div>
      )}

      {tab === "money" && (
        <>
          <Card title="Accounts">
            {data.accounts.length === 0 ? <Empty text="No accounts." /> : <table className="w-full text-sm"><tbody>{data.accounts.map((a) => <tr key={a.id} className="border-t border-gray-50 first:border-0"><td className={td}>{a.account_type}</td><td className={`${td} font-mono text-xs`}>{a.account_number}</td><td className={`${td} font-semibold`}>{naira(a.balance)}</td><td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/accounts/${a.id}`}>Ledger →</Link></td></tr>)}</tbody></table>}
          </Card>
          <div className="mt-6"><Card title="Recent transactions" action={<Link className="text-sm font-semibold text-chiuba-green-dark" to={`/money/transactions?user=${p.user_id}`}>All transactions →</Link>}>
            {data.transactions.recent.length === 0 ? <Empty text="No transactions." /> : (
              <table className="w-full text-sm"><thead><tr><th className={th}>When</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Status</th><th className={th}></th></tr></thead><tbody>
                {data.transactions.recent.map((x) => <tr key={x.id} className="border-t border-gray-50"><td className={td}>{when(x.created_at)}</td><td className={td}>{x.transaction_type}</td><td className={`${td} font-semibold`}>{naira(x.total_amount)}</td><td className={td}><Badge tone={x.status === "success" ? "green" : x.status === "failed" ? "red" : "yellow"}>{x.status}</Badge></td><td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${x.id}`}>Open →</Link></td></tr>)}
              </tbody></table>
            )}
          </Card></div>
        </>
      )}

      {tab === "trust" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Live trust record (Trust Engine)">
            {!t ? <Empty text="No trust record yet." /> : (
              <dl className="text-sm space-y-1.5">
                {Object.entries({ "Score (0-1)": Number(t.chiuba_trust_score).toFixed(3), Band: t.trust_band, "Shown to the user": `${t.display_band ?? "—"} (${t.display_score ?? "—"})`, "Risk state": t.risk_state, Trend: `${t.score_trend ?? "—"} (${t.score_delta ?? 0})`, Maturity: t.maturity_stage, "Cold start": t.is_cold_start ? "Yes" : "No", "Recovery mode": t.in_recovery_mode ? "Yes" : "No", "Severe violation": t.severe_violation ? "YES" : "No", "Circles completed": t.total_circles_completed, Confidence: t.confidence_band, "Behavioural score": t.behavioral_score, "Capacity score": t.capacity_score, Updated: ago(t.updated_at) }).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{String(v ?? "—")}</dd></div>)}
              </dl>
            )}
          </Card>
          <Card title="Trust progression (newest first)">
            {data.trust.history.length === 0 ? <Empty text="No earlier trust records. History begins at the first recomputation." /> : (
              <table className="w-full text-sm"><thead><tr><th className={th}>Until</th><th className={th}>Score</th><th className={th}>Band</th><th className={th}>Change</th></tr></thead><tbody>
                {data.trust.history.map((h, i) => <tr key={i} className="border-t border-gray-50"><td className={td}>{ago(h.valid_to)}</td><td className={td}>{Number(h.chiuba_trust_score).toFixed(3)}</td><td className={td}>{h.trust_band}</td><td className={td}>{h.change_reason ?? "—"}</td></tr>)}
              </tbody></table>
            )}
          </Card>
        </div>
      )}

      {tab === "identity" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Current Financial Identity">
            {!fi ? <Empty text="No Financial Identity computed yet." /> : (
              <dl className="text-sm space-y-1.5">{Object.entries({ Class: fi.identity_class, Confidence: fi.confidence_level, Trajectory: fi.trajectory, "Reputation strength": fi.reputation_strength, "Circles completed": fi.circles_completed }).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{String(v ?? "—")}</dd></div>)}</dl>
            )}
            {data.financialIdentity.traits.length > 0 && <div className="mt-4 text-sm">{data.financialIdentity.traits.map((x) => <div key={x.trait_name} className="flex justify-between border-t border-gray-50 py-1"><span className="text-chiuba-text-secondary">{x.trait_name}</span><span>{x.trait_value} <span className="text-xs text-gray-400">({x.confidence}% sure)</span></span></div>)}</div>}
          </Card>
          <Card title="Daily snapshots">
            {data.financialIdentity.snapshots.length === 0 ? <Empty text="No snapshots." /> : <table className="w-full text-sm"><tbody>{data.financialIdentity.snapshots.map((s) => <tr key={s.snapshot_date} className="border-t border-gray-50 first:border-0"><td className={td}>{s.snapshot_date}</td><td className={td}>{s.identity_class}</td><td className={td}>{Number(s.trust_score).toFixed(1)}</td><td className={td}>{s.trajectory}</td></tr>)}</tbody></table>}
          </Card>
          <div className="lg:col-span-2"><Card title="Evidence behind the identity (explainability)">
            {data.financialIdentity.evidence.length === 0 ? <Empty text="No evidence recorded." /> : (
              <table className="w-full text-sm"><tbody>{data.financialIdentity.evidence.map((e, i) => <tr key={i} className="border-t border-gray-50 first:border-0"><td className={`${td} whitespace-nowrap`}>{ago(e.recorded_at)}</td><td className={td}>{e.evidence_type ?? e.source_layer ?? ""}</td><td className={`${td} max-w-xl`}>{typeof e.description === "string" ? e.description : JSON.stringify(e).slice(0, 220)}</td></tr>)}</tbody></table>
            )}
          </Card></div>
        </div>
      )}

      {tab === "groups" && (
        <>
          <Card title="Group memberships">
            {data.groups.length === 0 ? <Empty text="Not in any group." /> : (
              <table className="w-full text-sm"><thead><tr><th className={th}>Group</th><th className={th}>Role</th><th className={th}>Status</th><th className={th}>Paid</th><th className={th}>Missed</th><th className={th}>On-time streak</th><th className={th}></th></tr></thead><tbody>
                {data.groups.map((g) => <tr key={g.group_id} className="border-t border-gray-50"><td className={td}>{g.groups?.name ?? shortId(g.group_id)}</td><td className={td}>{g.role}</td><td className={td}>{g.status}</td><td className={td}>{g.total_contributions_made} ({naira(g.total_amount_contributed)})</td><td className={td}>{g.total_contributions_missed}</td><td className={td}>{g.consecutive_on_time}</td><td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/groups/${g.group_id}`}>Open →</Link></td></tr>)}
              </tbody></table>
            )}
          </Card>
          {data.emergencyFundDebts.length > 0 && <div className="mt-6"><Card title="Emergency Fund debts"><pre className="text-xs overflow-auto">{JSON.stringify(data.emergencyFundDebts, null, 2)}</pre></Card></div>}
        </>
      )}

      {tab === "risk" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Risk profile and fraud flags">
            {data.risk && <dl className="text-sm space-y-1.5 mb-3">{Object.entries(data.risk).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-chiuba-text-secondary">{k}</dt><dd>{String(v)}</dd></div>)}</dl>}
            {data.fraudFlags.length === 0 ? <Empty text="No fraud flags." /> : <table className="w-full text-sm"><tbody>{data.fraudFlags.map((f) => <tr key={f.id} className="border-t border-gray-50"><td className={td}>{f.flag_type}</td><td className={td}>sev {f.severity}</td><td className={td}><Badge tone={f.status === "open" ? "red" : "green"}>{f.status}</Badge></td><td className={td}>{ago(f.created_at)}</td></tr>)}</tbody></table>}
          </Card>
          <Card title="AML">
            {Array.isArray(data.aml) ? (data.aml.length === 0 ? <Empty text="No AML cases." /> : <table className="w-full text-sm"><tbody>{data.aml.map((c) => <tr key={c.id} className="border-t border-gray-50"><td className={td}>P{c.priority}</td><td className={td}>{c.case_status}</td><td className={td}>{c.reason}</td></tr>)}</tbody></table>) : <Empty text={data.aml.withheld ? data.aml.reason ?? "AML cases are withheld because this view could not be logged." : "Restricted. AML information is only visible to roles that manage AML cases."} />}
          </Card>
          <Card title="Disputes">
            {data.disputes.length === 0 ? <Empty text="No disputes." /> : <table className="w-full text-sm"><tbody>{data.disputes.map((d) => <tr key={d.id} className="border-t border-gray-50"><td className={td}>{d.status}</td><td className={td}>{d.description}</td><td className={td}>{ago(d.created_at)}</td></tr>)}</tbody></table>}
          </Card>
          <Card title="Admin actions on this user">
            {data.adminActions.length === 0 ? <Empty text="No admin has acted on this user." /> : <table className="w-full text-sm"><tbody>{data.adminActions.map((a) => <tr key={a.id} className="border-t border-gray-50"><td className={td}>{ago(a.created_at)}</td><td className={td}>{a.action_type}</td><td className={td}>{a.reason ?? ""}</td></tr>)}</tbody></table>}
          </Card>
        </div>
      )}

      {freeze && (
        <ReasonModal title={freeze === "freeze" ? "Freeze this account" : "Unfreeze this account"} description={freeze === "freeze" ? "The customer will not be able to move money until it is unfrozen." : "Restores normal access."} confirmLabel={freeze === "freeze" ? "Freeze" : "Unfreeze"} danger={freeze === "freeze"}
          onConfirm={async (reason) => { await apiRequest(`/admin/users/${p.user_id}/${freeze}`, { method: "POST", body: { reason } }); setFreeze(null); await reload(); }} onClose={() => setFreeze(null)} />
      )}
    </div>
  );
}
