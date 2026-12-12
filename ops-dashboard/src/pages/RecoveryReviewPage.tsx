import { useState } from "react";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { when, ago } from "../lib/format";
import { Card } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Case = {
  id: string; kind: "forgot_pin" | "forgot_transaction_pin" | "lost_number"; status: string; openedAt: string; expiresAt: string; deviceEstablishedInSession: boolean;
  approvals: number; requiredApprovals: number; approvalValidUntil: string | null; customerRef: string; customerPhone: string;
  numberChangeApplied: boolean; completionState: string | null; appliedAt: string | null; replacementPhone: string; identityNumberMatches: boolean;
  requestingDevice: Device | null; competingRequests: { device: Device | null; at: string }[]; approvalBlocks: { code: string; message: string }[];
  evidence: Record<string, string> | null; decidedAt: string | null; decisionReason: string | null;
};
type Device = { deviceId: string; type: string | null; osVersion: string | null; activatedAt: string | null; activationKind: string | null; currentlySignedIn: boolean };
type Policy = { identityMethods: string[]; contactChannels: string[] };
const describeDevice = (d: Device | null) => (d ? `${d.type ?? "unknown phone"} ${d.osVersion ?? ""} · ref ${d.deviceId.slice(0, 8)}` : "phone not identified");
const NO_EVIDENCE = { identityMethod: "", identityNotes: "", contactChannel: "", contactNotes: "", contactedAt: "", contactCode: "" };
const field = "w-full mb-2 rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm";

// Which checks a reviewer must have really performed before approving (the server refuses an approval without them).
const CHECKS: Record<Case["kind"], { key: string; label: string }[]> = {
  forgot_pin: [{ key: "identity_details_match", label: "The person's details match the verified identity on file" }],
  forgot_transaction_pin: [{ key: "identity_details_match", label: "The person's details match the verified identity on file" }],
  lost_number: [
    { key: "identity_details_match", label: "The person's details match the verified identity on file" },
    { key: "ownership_proof", label: "I saw additional proof that the account is theirs, held BEFORE this request" },
  ],
};
const KIND_LABEL: Record<Case["kind"], string> = { forgot_pin: "Forgot PIN on a new phone", forgot_transaction_pin: "Forgot Transaction PIN", lost_number: "Lost phone number" };
const STATUSES = ["pending", "approved", "completed", "rejected", "expired"] as const;

// Staff review of account-recovery cases. Two people must approve a lost-number case; the server refuses self-review, repeat review and the person who opened the case, so the buttons
// here only mirror rules the server enforces. Approval alone does NOT change a phone number: the customer finishes it themselves (the "Number changed" column says whether that happened).
export function RecoveryReviewPage() {
  const { can } = usePermissions();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("pending");
  const { data, loading, error, reload } = useLoad(() => apiRequest<{ cases: Case[]; policy: Policy }>(`/admin/review/recovery-cases?status=${status}`), [status]);
  const [acting, setActing] = useState<null | { c: Case; decision: "approve" | "reject" }>(null);
  const [reason, setReason] = useState("");
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [evidence, setEvidence] = useState(NO_EVIDENCE);
  const [deviceConfirmed, setDeviceConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const allowed = can("review_account_recovery");

  function open(c: Case, decision: "approve" | "reject") { setActing({ c, decision }); setReason(""); setChecks({}); setEvidence(NO_EVIDENCE); setDeviceConfirmed(false); setFormError(null); setEmailDraft(null); }
  const needed = acting && acting.decision === "approve" ? CHECKS[acting.c.kind] : [];
  const approving = acting?.decision === "approve";
  const blocked = approving && acting!.c.approvalBlocks.length > 0;
  const evidenceComplete = !approving || (Object.entries(evidence).every(([k, v]) => v.trim() !== "" || (k === "contactCode" && evidence.contactChannel !== "verified_email")) && deviceConfirmed);
  const [emailDraft, setEmailDraft] = useState<null | { email: string; subject: string; message: string }>(null);
  async function prepareEmail() {
    if (!acting) return;
    setFormError(null);
    try { setEmailDraft(await apiRequest<{ email: string; subject: string; message: string }>(`/admin/review/recovery-cases/${acting.c.id}/contact-code`, { method: "POST", body: {} })); }
    catch (e) { setFormError(e instanceof Error ? e.message : "Could not prepare the email."); }
  }
  const ready = !!acting && !blocked && reason.trim().length >= 10 && needed.every(k => checks[k.key]) && evidenceComplete;

  async function submit() {
    if (!acting || !ready) return;
    setBusy(true); setFormError(null);
    try {
      const r = await apiRequest<{ outcome: string }>(`/admin/review/recovery-cases/${acting.c.id}/decision`, { method: "POST", body: { decision: acting.decision, reason: reason.trim(), checks, ...(approving ? { evidence: { ...evidence, contactedAt: new Date(evidence.contactedAt).toISOString(), receivingDeviceId: acting.c.requestingDevice?.deviceId } } : {}) } });
      setNotice(r.outcome === "approved_partial" ? "Your approval is recorded. A second, different reviewer must also approve." : r.outcome === "approved" ? "Approved. The customer can now finish." : "Rejected.");
      setActing(null); reload();
    } catch (e) { setFormError(e instanceof Error ? e.message : "Could not record the decision."); } finally { setBusy(false); }
  }

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Account recovery" subtitle="Customers who could not use a phone code to reach their account. Verify the person outside the app first; never use contact details supplied in the request." />
      <ErrorBanner error={error} />
      {notice && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{notice}</div>}
      <div className="flex gap-2 mb-4">
        {STATUSES.map(s => <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-4 py-1.5 text-xs font-bold border ${status === s ? "bg-chiuba-green text-white border-chiuba-green" : "bg-white text-chiuba-text-secondary border-gray-200"}`}>{s[0].toUpperCase() + s.slice(1)}</button>)}
      </div>
      <Card title={`${status[0].toUpperCase() + status.slice(1)} cases (${data?.cases.length ?? 0})`}>
        {loading && !data ? <Loading /> : !data || data.cases.length === 0 ? <Empty text={`No ${status} cases.`} /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Case</th><th className={th}>Type</th><th className={th}>Customer</th><th className={th}>Phone that asked and would get access</th><th className={th}>Opened</th><th className={th}>Approvals</th><th className={th}>Number changed</th><th className={th}></th></tr></thead>
            <tbody>
              {data.cases.map(c => (
                <tr key={c.id} className="border-t border-gray-50 align-top">
                  <td className={`${td} font-mono text-xs`}>{c.id.slice(0, 8)}</td>
                  <td className={td}>{KIND_LABEL[c.kind]}{c.kind === "forgot_pin" && c.deviceEstablishedInSession && <div className="text-xs text-chiuba-text-secondary">Phone set up with this same code</div>}</td>
                  <td className={td}>{c.customerPhone}<div className="text-xs text-chiuba-text-secondary">ref {c.customerRef}</div>{c.kind === "lost_number" && <div className="text-xs text-chiuba-text-secondary">new number {c.replacementPhone} · BVN/NIN {c.identityNumberMatches ? "matched" : "not checked"}</div>}</td>
                  <td className={td}>{describeDevice(c.requestingDevice)}
                    {c.requestingDevice && <div className="text-xs text-chiuba-text-secondary">{c.requestingDevice.currentlySignedIn ? "signed in now" : "not the signed-in phone"}{c.requestingDevice.activatedAt ? ` · set up ${when(c.requestingDevice.activatedAt)}` : ""}</div>}
                    {c.competingRequests.map((x, i) => <div key={i} className="text-xs font-semibold text-chiuba-red">Also asked: {describeDevice(x.device)} · {when(x.at)}</div>)}
                    {c.decisionReason && <div className="text-xs text-chiuba-text-secondary">Decision: {c.decisionReason}{c.decidedAt ? ` (${when(c.decidedAt)})` : ""}</div>}
                    {c.evidence && <div className="text-xs text-chiuba-text-secondary">Identity: {c.evidence.identityNotes} · Confirmed via {c.evidence.contactChannel}: {c.evidence.contactNotes}</div>}
                  </td>
                  <td className={td}>{when(c.openedAt)}<div className="text-xs text-chiuba-text-secondary">{ago(c.openedAt)}</div></td>
                  <td className={td}>{c.approvals} of {c.requiredApprovals}{c.approvalValidUntil && c.status === "approved" && <div className="text-xs text-chiuba-text-secondary">valid until {when(c.approvalValidUntil)}</div>}</td>
                  <td className={td}>{c.kind === "lost_number" ? (c.numberChangeApplied ? <span className="font-semibold text-chiuba-green-dark">Yes · {c.appliedAt ? when(c.appliedAt) : ""}</span> : c.completionState === "completing" ? "In progress" : "No") : "n/a"}</td>
                  <td className={`${td} space-x-3`}>
                    {allowed && c.status === "pending" && <>
                      <button className="text-chiuba-green-dark font-semibold" onClick={() => open(c, "approve")}>Approve</button>
                      <button className="text-chiuba-red font-semibold" onClick={() => open(c, "reject")}>Reject</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!allowed && <div className="mt-3 text-xs text-chiuba-text-secondary">Your role cannot decide recovery cases (needs review_account_recovery).</div>}
      </Card>

      {acting && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6">
            <h2 className="text-lg font-bold text-chiuba-text mb-1">{acting.decision === "approve" ? "Approve" : "Reject"} · {KIND_LABEL[acting.c.kind]}</h2>
            <p className="text-sm text-chiuba-text-secondary mb-4">Case {acting.c.id.slice(0, 8)} · {acting.c.customerPhone}. {acting.decision === "approve" && acting.c.kind === "lost_number" ? "This is approval " + (acting.c.approvals + 1) + " of " + acting.c.requiredApprovals + ". It does not change the number by itself." : ""}</p>
            {approving && (
              <div className="mb-3 text-sm text-chiuba-text">
                <div className="mb-2 font-semibold">Access would go to: {describeDevice(acting.c.requestingDevice)}</div>
                {acting.c.approvalBlocks.map((b, i) => <div key={i} className="mb-2 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{b.message}</div>)}
                {!blocked && <>
                  <select className={field} value={evidence.identityMethod} onChange={e => setEvidence({ ...evidence, identityMethod: e.target.value })}><option value="">How was identity verified?</option>{data?.policy.identityMethods.map(m => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}</select>
                  <textarea className={field} rows={2} placeholder="What was checked (no identity or phone numbers)" value={evidence.identityNotes} onChange={e => setEvidence({ ...evidence, identityNotes: e.target.value })} />
                  <select className={field} value={evidence.contactChannel} onChange={e => setEvidence({ ...evidence, contactChannel: e.target.value })}><option value="">Separate contact channel used</option>{data?.policy.contactChannels.map(m => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}</select>
                  {evidence.contactChannel === "verified_email" && <>
                    <button type="button" className="mb-2 text-chiuba-green-dark font-semibold" onClick={prepareEmail}>Prepare the email to send</button>
                    {emailDraft && <div className="mb-2 rounded-lg border border-chiuba-green-border bg-chiuba-green-light p-3 text-xs select-all"><div>To: {emailDraft.email}</div><div>Subject: {emailDraft.subject}</div><div className="mt-1">{emailDraft.message}</div></div>}
                    <input className={field} placeholder="Code the customer told you in person" value={evidence.contactCode} onChange={e => setEvidence({ ...evidence, contactCode: e.target.value })} />
                  </>}
                  <textarea className={field} rows={2} placeholder="How the customer confirmed they started this request" value={evidence.contactNotes} onChange={e => setEvidence({ ...evidence, contactNotes: e.target.value })} />
                  <input className={field} type="datetime-local" value={evidence.contactedAt} onChange={e => setEvidence({ ...evidence, contactedAt: e.target.value })} />
                  <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={deviceConfirmed} onChange={e => setDeviceConfirmed(e.target.checked)} /> <span>The customer confirmed that this is the phone that should get access</span></label>
                </>}
              </div>
            )}
            {!blocked && needed.map(k => (
              <label key={k.key} className="flex items-start gap-2 mb-2 text-sm text-chiuba-text">
                <input type="checkbox" className="mt-1" checked={!!checks[k.key]} onChange={e => setChecks({ ...checks, [k.key]: e.target.checked })} /> <span>{k.label}</span>
              </label>
            ))}
            <label className="block my-4">
              <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Reason (at least 10 characters, recorded in the audit trail)</span>
              <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm" />
            </label>
            {formError && <div className="mb-4 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{formError}</div>}
            <div className="flex gap-2">
              <button onClick={() => setActing(null)} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">Cancel</button>
              <button onClick={submit} disabled={!ready || busy} className={`flex-1 rounded-xl text-white text-sm font-bold py-2.5 disabled:opacity-50 ${acting.decision === "reject" ? "bg-chiuba-red" : "bg-chiuba-green"}`}>{busy ? "Working…" : acting.decision === "approve" ? "Approve" : "Reject"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
