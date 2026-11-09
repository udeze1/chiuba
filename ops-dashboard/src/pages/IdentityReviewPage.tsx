import { useState } from "react";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { when, ago } from "../lib/format";
import { Card } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type Row = { id: string; identifierType: "BVN" | "NIN"; kind: string; openedAt: string; customerRef: string; customerPhone: string };
type Evidence = {
  caseId: string; identifierType: string; kind: string; status: string; openedAt: string; identifierState: string; otherOpenCasesForSameIdentifier: number; provenanceHint: string; caution: string | null;
  claimant: { customerRef: string; customerPhone: string; accountCreatedAt: string | null; accountStatus: string | null; onboardingCompleted: boolean | null; pinSet: boolean | null; kycTier: number | null; lastLoginAt: string | null;
    verificationProvider: string | null; verifiedNameIsMockProviderOutput: boolean; providerMatchScorePresent: boolean; hasFinancialHistory: boolean; hasGroupMembership: boolean; hasDevice: boolean };
};
const KIND: Record<string, string> = { held_legacy_duplicate: "Old duplicate, held with no owner", already_claimed: "Already verified on another account", second_identifier_for_account: "Second identifier for one account" };
const yn = (v: boolean | null) => (v === null ? "—" : v ? "Yes" : "No");

// Staff review of BVN / NIN conflicts. Nothing is merged, moved or deleted from here. The only two decisions are: keep things as they are (the contested identifier stays with whoever holds it,
// or stays unassigned if it has no owner), or assign an UNOWNED held identifier to the reviewed customer. The page never shows an identity number, a hash, or who else holds it.
export function IdentityReviewPage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<{ cases: Row[] }>("/admin/review/identity-conflicts"), []);
  const [open, setOpen] = useState<Row | null>(null);
  const [ev, setEv] = useState<Evidence | null>(null);
  const [evError, setEvError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<"keep_existing" | "assign_held_to_claimant">("keep_existing");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const allowed = can("review_identity_conflicts");

  async function show(r: Row) {
    setOpen(r); setEv(null); setEvError(null); setReason(""); setOutcome("keep_existing");
    try { setEv((await apiRequest<{ evidence: Evidence }>(`/admin/review/identity-conflicts/${r.id}`)).evidence); } catch (e) { setEvError(e instanceof Error ? e.message : "Could not load the evidence."); }
  }
  async function resolve() {
    if (!open || reason.trim().length < 10) return;
    setBusy(true); setEvError(null);
    try {
      await apiRequest(`/admin/review/identity-conflicts/${open.id}/resolve`, { method: "POST", body: { outcome, reason: reason.trim() } });
      setNotice("Decision recorded."); setOpen(null); reload();
    } catch (e) { setEvError(e instanceof Error ? e.message : "Could not record the decision."); } finally { setBusy(false); }
  }

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Identity conflicts (BVN / NIN)" subtitle="One verified BVN or NIN may belong to only one account. Open each case, read the evidence, and leave it open if you are not sure." />
      <ErrorBanner error={error} />
      {notice && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{notice}</div>}
      <Card title={`Open cases (${data?.cases.length ?? 0})`}>
        {loading && !data ? <Loading /> : !data || data.cases.length === 0 ? <Empty text="No open identity conflicts." /> : (
          <table className="w-full text-sm">
            <thead><tr><th className={th}>Case</th><th className={th}>Identifier</th><th className={th}>Why it was opened</th><th className={th}>Customer</th><th className={th}>Opened</th><th className={th}></th></tr></thead>
            <tbody>{data.cases.map(c => (
              <tr key={c.id} className="border-t border-gray-50">
                <td className={`${td} font-mono text-xs`}>{c.id.slice(0, 8)}</td><td className={td}>{c.identifierType}</td><td className={td}>{KIND[c.kind] ?? c.kind}</td>
                <td className={td}>{c.customerPhone}<div className="text-xs text-chiuba-text-secondary">ref {c.customerRef}</div></td><td className={td}>{when(c.openedAt)}<div className="text-xs text-chiuba-text-secondary">{ago(c.openedAt)}</div></td>
                <td className={td}>{allowed && <button className="text-chiuba-green-dark font-semibold" onClick={() => show(c)}>Review</button>}</td>
              </tr>))}</tbody>
          </table>
        )}
        {!allowed && <div className="mt-3 text-xs text-chiuba-text-secondary">Your role cannot review identity conflicts (needs review_identity_conflicts).</div>}
      </Card>

      {open && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-chiuba-text mb-1">Case {open.id.slice(0, 8)} · {open.identifierType}</h2>
            {!ev && !evError && <Loading />}
            {ev && (<>
              <p className="text-sm text-chiuba-text-secondary mb-3">{KIND[ev.kind] ?? ev.kind}. The identifier is <strong>{ev.identifierState}</strong>; {ev.otherOpenCasesForSameIdentifier} other open case(s) share it.</p>
              <div className="rounded-xl border border-gray-100 p-4 text-sm grid grid-cols-2 gap-x-6 gap-y-1 mb-3">
                <div>Account opened</div><div>{ev.claimant.accountCreatedAt ? when(ev.claimant.accountCreatedAt) : "—"}</div>
                <div>Last sign-in</div><div>{ev.claimant.lastLoginAt ? when(ev.claimant.lastLoginAt) : "never"}</div>
                <div>Onboarding finished / PIN set</div><div>{yn(ev.claimant.onboardingCompleted)} / {yn(ev.claimant.pinSet)}</div>
                <div>Verification provider</div><div>{ev.claimant.verificationProvider ?? "—"} (match score {ev.claimant.providerMatchScorePresent ? "present" : "absent"})</div>
                <div>Verified name is the mock provider's placeholder</div><div className={ev.claimant.verifiedNameIsMockProviderOutput ? "font-semibold text-amber-700" : ""}>{yn(ev.claimant.verifiedNameIsMockProviderOutput)}</div>
                <div>Money history / group membership / device</div><div>{yn(ev.claimant.hasFinancialHistory)} / {yn(ev.claimant.hasGroupMembership)} / {yn(ev.claimant.hasDevice)}</div>
              </div>
              <div className="rounded-xl bg-chiuba-yellow-light border border-amber-200 px-4 py-3 text-sm mb-3"><strong>Hint, not a decision:</strong> {ev.provenanceHint}.</div>
              {ev.caution && <div className="rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm mb-3 text-chiuba-red font-medium">{ev.caution}</div>}
              <div className="mb-3">
                <label className="flex items-start gap-2 text-sm mb-1"><input type="radio" checked={outcome === "keep_existing"} onChange={() => setOutcome("keep_existing")} className="mt-1" /> <span><strong>Keep as it is.</strong> The identifier stays with its current holder (or stays unassigned). Nothing is moved.</span></label>
                <label className={`flex items-start gap-2 text-sm ${ev.identifierState === "held, no owner" ? "" : "opacity-50"}`}><input type="radio" disabled={ev.identifierState !== "held, no owner"} checked={outcome === "assign_held_to_claimant"} onChange={() => setOutcome("assign_held_to_claimant")} className="mt-1" /> <span><strong>Assign the unowned identifier to this customer.</strong> Only when you have verified, outside the app, that it really is theirs.</span></label>
              </div>
              <label className="block mb-3"><span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">Reason (at least 10 characters, recorded in the audit trail)</span>
                <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} className="w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm" /></label>
            </>)}
            {evError && <div className="mb-4 rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{evError}</div>}
            <div className="flex gap-2">
              <button onClick={() => setOpen(null)} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">Leave open</button>
              <button onClick={resolve} disabled={!ev || reason.trim().length < 10 || busy} className="flex-1 rounded-xl bg-chiuba-green text-white text-sm font-bold py-2.5 disabled:opacity-50">{busy ? "Working…" : "Record decision"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
