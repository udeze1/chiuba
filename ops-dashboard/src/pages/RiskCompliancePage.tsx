import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiRequest, openProtectedFile } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { ago, when, shortId } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { PageHeader, ErrorBanner, Empty, Loading, Tabs, th, td } from "../components/ui";

type Person = { user_id: string; full_name: string | null; phone_number: string | null };
type Row = Record<string, any>;

// Names for a set of user ids, fetched in one call.
function usePeople(ids: (string | null | undefined)[]) {
  const key = [...new Set(ids.filter(Boolean) as string[])].sort().join(",");
  return useLoad(async () => (key ? (await apiRequest<{ people: Record<string, Person> }>(`/admin/ops/people-lookup?ids=${key}`)).people : {}), [key]);
}

function PersonCell({ id, people }: { id: string | null | undefined; people: Record<string, Person> | null }) {
  if (!id) return <span className="text-gray-400">—</span>;
  const p = people?.[id];
  return <Link className="text-chiuba-green-dark font-semibold" to={`/people/${id}`}>{p?.full_name ?? shortId(id)}<div className="text-xs font-normal text-chiuba-text-secondary">{p?.phone_number ?? ""}</div></Link>;
}

const TABS = [
  { key: "kyc", label: "KYC review" },
  { key: "aml", label: "AML cases" },
  { key: "str", label: "STR reports" },
  { key: "fraud", label: "Fraud flags" },
  { key: "disputes", label: "Disputes" },
  { key: "flags", label: "Risk flags" },
];

export function RiskCompliancePage() {
  const { tab = "kyc" } = useParams();
  const navigate = useNavigate();
  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Risk, compliance & KYC" subtitle="Queues that need a human decision. Anything touching AML or STR is restricted to the roles that hold those permissions." />
      <Tabs tabs={TABS} active={tab} onChange={(k) => navigate(`/risk/${k}`)} />
      {tab === "kyc" && <KycTab />}
      {tab === "aml" && <AmlTab />}
      {tab === "str" && <StrTab />}
      {tab === "fraud" && <FraudTab />}
      {tab === "disputes" && <DisputesTab />}
      {tab === "flags" && <FlagsTab />}
    </div>
  );
}

// ── KYC ─────────────────────────────────────────────────────────────────────
function KycTab() {
  const { can } = usePermissions();
  const q = useLoad(() => apiRequest<{ submissions: Row[] }>("/admin/kyc/pending"), []);
  const people = usePeople((q.data?.submissions ?? []).map((s) => s.user_id));
  const [docsFor, setDocsFor] = useState<string | null>(null);
  const docs = useLoad(async () => (docsFor ? (await apiRequest<{ documents: Row[] }>(`/admin/kyc/${docsFor}/documents`)).documents : []), [docsFor]);
  const [act, setAct] = useState<null | { kind: "approve" | "reject"; userId: string }>(null);
  const [tier, setTier] = useState("1");

  return (
    <Card title={`Awaiting review (${q.data?.submissions.length ?? 0})`}>
      <ErrorBanner error={q.error} />
      {!can("review_kyc") && <div className="mb-3 text-xs text-chiuba-text-secondary">Your role cannot review KYC (needs review_kyc); you can only see this queue.</div>}
      {q.loading && !q.data ? <Loading /> : (q.data?.submissions.length ?? 0) === 0 ? <Empty text="No KYC submissions are waiting." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Person</th><th className={th}>Submitted</th><th className={th}>Tier</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.submissions.map((s) => (
              <tr key={s.user_id} className="border-t border-gray-50">
                <td className={td}><PersonCell id={s.user_id} people={people.data} /></td>
                <td className={td}>{ago(s.submitted_at)}</td><td className={td}>{s.kyc_tier}</td>
                <td className={`${td} space-x-3 whitespace-nowrap`}>
                  {can("review_kyc") && <>
                    <button className="text-chiuba-green-dark font-semibold" onClick={() => setDocsFor(docsFor === s.user_id ? null : s.user_id)}>{docsFor === s.user_id ? "Hide documents" : "Documents"}</button>
                    <button className="text-chiuba-green-dark font-semibold" onClick={() => setAct({ kind: "approve", userId: s.user_id })}>Approve</button>
                    <button className="text-chiuba-red font-semibold" onClick={() => setAct({ kind: "reject", userId: s.user_id })}>Reject</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {docsFor && (
        <div className="mt-4 rounded-xl border border-gray-100 p-4">
          <div className="text-sm font-bold mb-2">Documents</div>
          {docs.loading ? <Loading /> : (docs.data ?? []).length === 0 ? <Empty text="No documents uploaded." /> : (
            <table className="w-full text-sm"><tbody>
              {docs.data!.map((d) => (
                <tr key={d.id} className="border-t border-gray-50 first:border-0">
                  <td className={td}>{d.document_type}</td><td className={td}>{d.document_number_masked ?? "—"}</td>
                  <td className={td}><Badge tone={d.status === "approved" ? "green" : d.status === "rejected" ? "red" : "yellow"}>{d.status}</Badge></td>
                  <td className={td}>{d.has_file ? <button className="text-chiuba-green-dark font-semibold" onClick={async () => { const reason = window.prompt("Why do you need to open this identity document? (10 to 500 characters; it is recorded)"); if (!reason) return; try { await openProtectedFile(`/admin/kyc/documents/${d.id}/content`, reason); } catch (e) { window.alert(e instanceof Error ? e.message : "The document could not be opened."); } }}>Open file</button> : "—"}</td>
                  <td className={`${td} space-x-3`}>
                    {d.status === "pending" || d.status === "uploaded" ? <>
                      <button className="text-chiuba-green-dark font-semibold" onClick={async () => { await apiRequest(`/admin/kyc/documents/${d.id}/review`, { method: "PATCH", body: { status: "approved" } }); void docs.reload(); }}>Approve</button>
                      <button className="text-chiuba-red font-semibold" onClick={async () => { await apiRequest(`/admin/kyc/documents/${d.id}/review`, { method: "PATCH", body: { status: "rejected", notes: "Rejected by reviewer" } }); void docs.reload(); }}>Reject</button>
                    </> : null}
                  </td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
      {act?.kind === "approve" && (
        <ReasonModal title="Approve KYC" description={`Choose the tier to grant (1, 2 or 3), then record why. Currently selected: tier ${tier}.`} confirmLabel={`Approve as tier ${tier}`}
          onConfirm={async (notes) => { await apiRequest(`/admin/kyc/${act.userId}/approve`, { method: "POST", body: { newTier: Number(tier), notes } }); setAct(null); await q.reload(); }} onClose={() => setAct(null)} />
      )}
      {act?.kind === "approve" && (
        <div className="fixed bottom-6 right-6 z-[60] rounded-xl bg-white border border-gray-200 shadow-lg px-4 py-3 text-sm">
          Tier <select className="ml-2 border rounded px-2 py-1" value={tier} onChange={(e) => setTier(e.target.value)}><option>1</option><option>2</option><option>3</option></select>
        </div>
      )}
      {act?.kind === "reject" && (
        <ReasonModal title="Reject KYC" description="The customer will be told their verification was not accepted." confirmLabel="Reject" danger
          onConfirm={async (reason) => { await apiRequest(`/admin/kyc/${act.userId}/reject`, { method: "POST", body: { reason } }); setAct(null); await q.reload(); }} onClose={() => setAct(null)} />
      )}
    </Card>
  );
}

// ── AML ─────────────────────────────────────────────────────────────────────
function AmlTab() {
  const { can, me } = usePermissions();
  const [status, setStatus] = useState("open");
  const q = useLoad(() => apiRequest<{ cases: Row[] }>(`/admin/aml/cases${status ? `?status=${status}` : ""}`), [status]);
  const people = usePeople((q.data?.cases ?? []).map((c) => c.user_id));
  const [resolving, setResolving] = useState<Row | null>(null);
  const [resolution, setResolution] = useState("cleared");
  const allowed = can("manage_aml_cases");

  return (
    <Card title={`AML cases (${q.data?.cases.length ?? 0})`} action={
      <select className="rounded-lg border border-gray-200 text-sm px-2 py-1" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All</option><option value="open">Open</option><option value="investigating">Investigating</option><option value="escalated">Escalated</option><option value="cleared">Cleared</option><option value="closed">Closed</option>
      </select>}>
      <ErrorBanner error={q.error} />
      {q.loading && !q.data ? <Loading /> : (q.data?.cases.length ?? 0) === 0 ? <Empty text="No AML cases match." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Priority</th><th className={th}>Person</th><th className={th}>Reason</th><th className={th}>Status</th><th className={th}>Opened</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.cases.map((c) => (
              <tr key={c.id} className="border-t border-gray-50">
                <td className={td}><Badge tone={c.priority >= 4 ? "red" : "yellow"}>P{c.priority}</Badge></td>
                <td className={td}><PersonCell id={c.user_id} people={people.data} /></td>
                <td className={`${td} max-w-sm`}>{c.reason}</td>
                <td className={td}><Badge tone={c.case_status === "open" ? "red" : c.case_status === "investigating" ? "yellow" : "gray"}>{c.case_status}</Badge></td>
                <td className={td}>{ago(c.created_at)}</td>
                <td className={`${td} space-x-3 whitespace-nowrap`}>
                  {allowed && c.case_status === "open" && me && <button className="text-chiuba-green-dark font-semibold" onClick={async () => { await apiRequest(`/admin/aml/cases/${c.id}/assign`, { method: "POST", body: { assignTo: me.userId } }); void q.reload(); }}>Take case</button>}
                  {allowed && ["open", "investigating"].includes(c.case_status) && <button className="text-chiuba-green-dark font-semibold" onClick={() => setResolving(c)}>Resolve</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {resolving && (
        <ReasonModal title="Resolve AML case" description={`Outcome: ${resolution}. Choose below, then record the reasoning for the audit trail.`} confirmLabel={`Mark ${resolution}`}
          onConfirm={async (reason) => { await apiRequest(`/admin/aml/cases/${resolving.id}/resolve`, { method: "POST", body: { resolution, reason } }); setResolving(null); await q.reload(); }} onClose={() => setResolving(null)} />
      )}
      {resolving && (
        <div className="fixed bottom-6 right-6 z-[60] rounded-xl bg-white border border-gray-200 shadow-lg px-4 py-3 text-sm">
          Outcome <select className="ml-2 border rounded px-2 py-1" value={resolution} onChange={(e) => setResolution(e.target.value)}><option>cleared</option><option>escalated</option><option>closed</option></select>
        </div>
      )}
    </Card>
  );
}

// ── STR ─────────────────────────────────────────────────────────────────────
function StrTab() {
  const { can } = usePermissions();
  const q = useLoad(() => apiRequest<{ reports: Row[] }>("/admin/str-reports"), []);
  const people = usePeople((q.data?.reports ?? []).map((r) => r.user_id));
  const [act, setAct] = useState<null | { kind: "escalate" | "dismiss" | "submit"; r: Row }>(null);

  if (!can("review_str") && q.error) return <Card><Empty text="STR reports are restricted. Your role does not hold review_str." /></Card>;
  return (
    <Card title={`STR reports (${q.data?.reports.length ?? 0})`}>
      <ErrorBanner error={q.error} />
      {q.loading && !q.data ? <Loading /> : (q.data?.reports.length ?? 0) === 0 ? <Empty text="No STR reports." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Person</th><th className={th}>Reason</th><th className={th}>Status</th><th className={th}>Drafted</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.reports.map((r) => (
              <tr key={r.id} className="border-t border-gray-50">
                <td className={td}><PersonCell id={r.user_id} people={people.data} /></td>
                <td className={`${td} max-w-sm`}>{r.reason}</td>
                <td className={td}><Badge tone={r.status === "draft" ? "yellow" : r.status === "submitted" ? "green" : "gray"}>{r.status}</Badge></td>
                <td className={td}>{when(r.created_at)}</td>
                <td className={`${td} space-x-3 whitespace-nowrap`}>
                  {r.status === "draft" && <><button className="text-chiuba-green-dark font-semibold" onClick={() => setAct({ kind: "escalate", r })}>Escalate</button><button className="text-chiuba-red font-semibold" onClick={() => setAct({ kind: "dismiss", r })}>Dismiss</button></>}
                  {r.status === "escalated" && <button className="text-chiuba-green-dark font-semibold" onClick={() => setAct({ kind: "submit", r })}>Mark submitted to CBN</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {act && (
        <ReasonModal
          title={act.kind === "submit" ? "Mark STR submitted" : act.kind === "escalate" ? "Escalate STR for submission" : "Dismiss STR"}
          description={act.kind === "submit" ? "Enter the CBN confirmation details. Submission is a deliberate, human-only step." : "Record your decision notes."}
          confirmLabel={act.kind === "submit" ? "Mark submitted" : act.kind === "escalate" ? "Escalate" : "Dismiss"} danger={act.kind === "dismiss"}
          onConfirm={async (notes) => {
            if (act.kind === "submit") await apiRequest(`/admin/str-reports/${act.r.id}/mark-submitted`, { method: "POST", body: { notes } });
            else await apiRequest(`/admin/str-reports/${act.r.id}/review`, { method: "POST", body: { decision: act.kind, notes } });
            setAct(null); await q.reload();
          }}
          onClose={() => setAct(null)} />
      )}
    </Card>
  );
}

// ── Fraud ───────────────────────────────────────────────────────────────────
function FraudTab() {
  const { can } = usePermissions();
  const [status, setStatus] = useState("open");
  const q = useLoad(() => apiRequest<{ flags: Row[] }>(`/admin/fraud/flags${status ? `?status=${status}` : ""}`), [status]);
  const people = usePeople((q.data?.flags ?? []).map((f) => f.user_id));
  const [resolving, setResolving] = useState<Row | null>(null);
  return (
    <Card title={`Fraud flags (${q.data?.flags.length ?? 0})`} action={<select className="rounded-lg border border-gray-200 text-sm px-2 py-1" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="">All</option></select>}>
      <ErrorBanner error={q.error} />
      {q.loading && !q.data ? <Loading /> : (q.data?.flags.length ?? 0) === 0 ? <Empty text="No fraud flags match." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Severity</th><th className={th}>Type</th><th className={th}>Person</th><th className={th}>Risk score</th><th className={th}>Status</th><th className={th}>Raised</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.flags.map((f) => (
              <tr key={f.id} className="border-t border-gray-50">
                <td className={td}><Badge tone={f.severity >= 4 ? "red" : "yellow"}>{f.severity}</Badge></td>
                <td className={td}>{f.flag_type}</td>
                <td className={td}><PersonCell id={f.user_id} people={people.data} /></td>
                <td className={td}>{f.linked_risk_score ?? "—"}</td>
                <td className={td}><Badge tone={f.status === "open" ? "red" : "green"}>{f.status}</Badge></td>
                <td className={td}>{ago(f.created_at)}</td>
                <td className={td}>{can("resolve_fraud") && f.status === "open" && <button className="text-chiuba-green-dark font-semibold" onClick={() => setResolving(f)}>Resolve</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {resolving && <ReasonModal title="Resolve fraud flag" description={`${resolving.flag_type}`} confirmLabel="Resolve" onConfirm={async (reason) => { await apiRequest(`/admin/fraud/flags/${resolving.id}/resolve`, { method: "POST", body: { reason } }); setResolving(null); await q.reload(); }} onClose={() => setResolving(null)} />}
    </Card>
  );
}

// ── Disputes ────────────────────────────────────────────────────────────────
function DisputesTab() {
  const { can, me } = usePermissions();
  const q = useLoad(() => apiRequest<{ disputes: Row[] }>("/admin/disputes"), []);
  const people = usePeople((q.data?.disputes ?? []).map((d) => d.user_id));
  const [act, setAct] = useState<null | { kind: "resolve"; d: Row }>(null);
  const allowed = can("manage_disputes");
  return (
    <Card title={`Disputes (${q.data?.disputes.length ?? 0})`}>
      <ErrorBanner error={q.error} />
      {q.loading && !q.data ? <Loading /> : (q.data?.disputes.length ?? 0) === 0 ? <Empty text="No disputes." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Priority</th><th className={th}>Person</th><th className={th}>Description</th><th className={th}>Status</th><th className={th}>Opened</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.disputes.map((d) => (
              <tr key={d.id} className="border-t border-gray-50">
                <td className={td}>{d.priority ?? "—"}</td>
                <td className={td}><PersonCell id={d.user_id} people={people.data} />{d.transaction_id && <Link className="text-xs text-chiuba-green-dark" to={`/money/transactions/${d.transaction_id}`}>transaction →</Link>}</td>
                <td className={`${td} max-w-sm`}>{d.description}</td>
                <td className={td}><Badge tone={d.status === "open" ? "red" : d.status === "resolved" ? "green" : "yellow"}>{d.status}</Badge></td>
                <td className={td}>{ago(d.created_at)}</td>
                <td className={`${td} space-x-3 whitespace-nowrap`}>
                  {allowed && d.status === "open" && me && <button className="text-chiuba-green-dark font-semibold" onClick={async () => { await apiRequest(`/admin/disputes/${d.id}/assign`, { method: "POST", body: { assignTo: me.userId } }); void q.reload(); }}>Take</button>}
                  {allowed && ["open", "assigned", "investigating", "in_progress"].includes(d.status) && <button className="text-chiuba-green-dark font-semibold" onClick={() => setAct({ kind: "resolve", d })}>Resolve</button>}
                  {allowed && d.status === "resolved" && <button className="text-chiuba-green-dark font-semibold" onClick={async () => { await apiRequest(`/admin/disputes/${d.id}/close`, { method: "POST" }); void q.reload(); }}>Close</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {act && <ReasonModal title="Resolve dispute" description="Write the resolution. It is recorded with the dispute." confirmLabel="Resolve" onConfirm={async (resolution) => { await apiRequest(`/admin/disputes/${act.d.id}/resolve`, { method: "POST", body: { resolution } }); setAct(null); await q.reload(); }} onClose={() => setAct(null)} />}
    </Card>
  );
}

// ── Risk flags ──────────────────────────────────────────────────────────────
function FlagsTab() {
  const { can } = usePermissions();
  const [status, setStatus] = useState("open");
  const q = useLoad(() => apiRequest<{ flags: Row[] }>(`/admin/risk-flags${status ? `?status=${status}` : ""}`), [status]);
  const [resolving, setResolving] = useState<Row | null>(null);
  return (
    <Card title={`Risk flags (${q.data?.flags.length ?? 0})`} action={<select className="rounded-lg border border-gray-200 text-sm px-2 py-1" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="">All</option></select>}>
      <ErrorBanner error={q.error} />
      {q.loading && !q.data ? <Loading /> : (q.data?.flags.length ?? 0) === 0 ? <Empty text="No risk flags match." /> : (
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Entity</th><th className={th}>Type</th><th className={th}>Score</th><th className={th}>Notes</th><th className={th}>Status</th><th className={th}>Raised</th><th className={th}></th></tr></thead>
          <tbody>
            {q.data!.flags.map((f) => (
              <tr key={f.id} className="border-t border-gray-50">
                <td className={td}>{f.entity_type} <span className="font-mono text-xs">{shortId(f.entity_id)}</span></td>
                <td className={td}>{f.risk_type}</td><td className={td}>{f.risk_score ?? "—"}</td><td className={`${td} max-w-sm`}>{f.notes ?? "—"}</td>
                <td className={td}><Badge tone={f.status === "open" ? "red" : "green"}>{f.status}</Badge></td>
                <td className={td}>{ago(f.created_at)}</td>
                <td className={td}>{can("manage_risk_flags") && f.status === "open" && <button className="text-chiuba-green-dark font-semibold" onClick={() => setResolving(f)}>Resolve</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {resolving && <ReasonModal title="Resolve risk flag" confirmLabel="Resolve" onConfirm={async (reason) => { await apiRequest(`/admin/risk-flags/${resolving.id}/resolve`, { method: "POST", body: { reason } }); setResolving(null); await q.reload(); }} onClose={() => setResolving(null)} />}
    </Card>
  );
}
