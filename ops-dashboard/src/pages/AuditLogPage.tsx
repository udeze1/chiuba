import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { when, shortId } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { Pager } from "../components/Pager";
import { PageHeader, ErrorBanner, Empty, Loading, Tabs, th, td, inputCls, btnCls } from "../components/ui";

type Action = { id: string; actor_id: string; action_type: string; target_entity_type: string; target_entity_id: string | null; before_state: unknown; after_state: unknown; reason: string | null; metadata: unknown; created_at: string };
type SysLog = { id: string; action: string; user_id: string | null; entity_type: string | null; entity_id: string | null; metadata: unknown; created_at: string };
type Person = { full_name: string | null; phone_number: string | null };

const TARGET_LINK: Record<string, (id: string) => string> = {
  transaction: (id) => `/money/transactions/${id}`, user: (id) => `/people/${id}`, group: (id) => `/groups/${id}`,
};

export function AuditLogPage() {
  const [tab, setTab] = useState("admin");
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [applied, setApplied] = useState({ action: "", entityType: "" });
  const [open, setOpen] = useState<string | null>(null);

  const admin = useLoad(async () => {
    if (tab !== "admin") return null;
    const qs = new URLSearchParams({ page: String(page), limit: "50" });
    if (applied.action) qs.set("action", applied.action);
    if (applied.entityType) qs.set("entity_type", applied.entityType);
    return apiRequest<{ actions: Action[]; total: number; page: number; limit: number }>(`/admin/audit?${qs.toString()}`);
  }, [tab, page, applied.action, applied.entityType]);
  const system = useLoad(async () => {
    if (tab !== "system") return null;
    const qs = new URLSearchParams({ page: String(page), limit: "50" });
    if (applied.entityType) qs.set("entity_type", applied.entityType);
    return apiRequest<{ logs: SysLog[]; total: number; page: number; limit: number }>(`/admin/audit/system?${qs.toString()}`);
  }, [tab, page, applied.entityType]);

  const ids = [...new Set((admin.data?.actions ?? []).map((a) => a.actor_id))].join(",");
  const people = useLoad(async () => (ids ? (await apiRequest<{ people: Record<string, Person> }>(`/admin/ops/people-lookup?ids=${ids}`)).people : {}), [ids]);

  const err = tab === "admin" ? admin.error : system.error;
  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Audit trail" subtitle="Who did what, when, and why. Every sensitive admin action is recorded here and cannot be edited." />
      <Tabs active={tab} onChange={(k) => { setTab(k); setPage(1); setOpen(null); }} tabs={[{ key: "admin", label: "Admin actions" }, { key: "system", label: "System audit log" }]} />
      <Card>
        <form className="flex flex-wrap gap-3 mb-4" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied({ action: action.trim(), entityType: entityType.trim() }); }}>
          {tab === "admin" && <input className={inputCls} placeholder="Action, e.g. reverse_transaction" value={action} onChange={(e) => setAction(e.target.value)} />}
          <input className={inputCls} placeholder="Entity type, e.g. transaction" value={entityType} onChange={(e) => setEntityType(e.target.value)} />
          <button className={btnCls} type="submit">Filter</button>
        </form>
        <ErrorBanner error={err ? (/log_actions/.test(err) ? "The audit trail is restricted to roles with the log_actions permission." : err) : null} />
        {tab === "admin" && (admin.loading && !admin.data ? <Loading /> : !admin.data || admin.data.actions.length === 0 ? <Empty text="No admin actions match." /> : (
          <>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>When</th><th className={th}>Admin</th><th className={th}>Action</th><th className={th}>Target</th><th className={th}>Reason</th><th className={th}></th></tr></thead>
              <tbody>
                {admin.data.actions.map((a) => (
                  <>
                    <tr key={a.id} className="border-t border-gray-50">
                      <td className={`${td} whitespace-nowrap`}>{when(a.created_at)}</td>
                      <td className={td}>{people.data?.[a.actor_id]?.full_name ?? shortId(a.actor_id)}</td>
                      <td className={td}><Badge tone={/denied/.test(a.action_type) ? "red" : "default"}>{a.action_type}</Badge></td>
                      <td className={td}>{a.target_entity_type}{" "}{a.target_entity_id && (TARGET_LINK[a.target_entity_type] ? <Link className="text-chiuba-green-dark font-semibold" to={TARGET_LINK[a.target_entity_type](a.target_entity_id)}>{shortId(a.target_entity_id)}</Link> : <span className="font-mono text-xs">{shortId(a.target_entity_id)}</span>)}</td>
                      <td className={`${td} max-w-sm`}>{a.reason ?? "—"}</td>
                      <td className={td}><button className="text-chiuba-green-dark font-semibold" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "Hide" : "Detail"}</button></td>
                    </tr>
                    {open === a.id && <tr key={`${a.id}-d`}><td colSpan={6} className="pb-3"><pre className="max-h-64 overflow-auto rounded-lg bg-gray-50 p-3 text-xs">{JSON.stringify({ before: a.before_state, after: a.after_state, metadata: a.metadata }, null, 2)}</pre></td></tr>}
                  </>
                ))}
              </tbody>
            </table>
            <Pager page={admin.data.page} limit={admin.data.limit} total={admin.data.total} onChange={setPage} />
          </>
        ))}
        {tab === "system" && (system.loading && !system.data ? <Loading /> : !system.data || system.data.logs.length === 0 ? <Empty text="No system audit entries match." /> : (
          <>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>When</th><th className={th}>Action</th><th className={th}>Entity</th><th className={th}>Detail</th></tr></thead>
              <tbody>
                {system.data.logs.map((l) => (
                  <tr key={l.id} className="border-t border-gray-50">
                    <td className={`${td} whitespace-nowrap`}>{when(l.created_at)}</td><td className={td}>{l.action}</td>
                    <td className={td}>{l.entity_type ?? "—"} <span className="font-mono text-xs">{shortId(l.entity_id)}</span></td>
                    <td className={`${td} max-w-xl font-mono text-xs`}>{JSON.stringify(l.metadata)?.slice(0, 200)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={system.data.page} limit={system.data.limit} total={system.data.total} onChange={setPage} />
          </>
        ))}
      </Card>
    </div>
  );
}
