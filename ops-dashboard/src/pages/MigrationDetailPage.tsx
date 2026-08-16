import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge, StatTile } from "../components/Card";
import { ReasonModal } from "../components/ReasonModal";
import { UserSearchPicker } from "../components/UserSearchPicker";

// docs/MIGRATION_ADMIN_WORKFLOW.md — the single page an operator uses for
// steps 2-16 of a migration (Step 1's group-basics form is StartMigrationModal;
// step 19 reuses the existing GroupDetailPage once activated, unmodified).
//
// The hard visual rule this page follows throughout: every "Historical /
// Claimed" section uses the amber/yellow token family (chiuba-yellow-light);
// every "Future / CHiUBA-computed" section uses the green token family
// (chiuba-green-light) — the same two tokens this app already uses for
// "needs attention" vs. "the real, trusted thing," repurposed here rather
// than inventing new colors. The two are never mixed in the same card.

type Checkpoint = {
  id: string; group_id: string | null; status: string; evidence_source: string;
  name: string; contribution_amount: number; contribution_frequency: string;
  external_start_date: string | null; external_cycle_count_completed: number;
  total_members: number; designated_leader_user_id: string | null;
  created_at: string; activated_at: string | null;
};
type MemberClaim = {
  id: string; user_id: string | null; phone: string; display_name: string | null;
  assigned_payout_position: number; claimed_contributions_made: number;
  claimed_contributions_missed: number; claimed_payout_received: boolean;
  claimed_payout_cycle: number | null; claimed_payout_amount: number | null;
  member_confirmed: boolean; dispute_flag: boolean; dispute_note: string | null;
  excluded: boolean;
};
type DetailResponse = { checkpoint: Checkpoint; members: MemberClaim[]; blockingReason: string | null };

export function MigrationDetailPage() {
  const { checkpointId } = useParams<{ checkpointId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddMember, setShowAddMember] = useState(false);
  const [showLeaderSearch, setShowLeaderSearch] = useState(false);
  const [linkingMemberId, setLinkingMemberId] = useState<string | null>(null);
  const [disputeModal, setDisputeModal] = useState<MemberClaim | null>(null);
  const [activateModal, setActivateModal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DetailResponse>(`/admin/groups/migrate/checkpoint/${checkpointId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this migration.");
    } finally {
      setLoading(false);
    }
  }, [checkpointId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="p-8 text-chiuba-text-secondary">Loading…</div>;
  if (error || !data) return <div className="p-8 text-chiuba-red">{error ?? "Migration not found."}</div>;

  const { checkpoint, members, blockingReason } = data;
  const isActivated = checkpoint.status === "activated";
  const remainingSlots = checkpoint.total_members - members.length;
  const unpaidCount = members.filter(m => !m.claimed_payout_received && !m.excluded).length;
  const paidCount = members.filter(m => m.claimed_payout_received && !m.excluded).length;

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed.");
    }
  }

  return (
    <div className="p-8 max-w-6xl">
      <button onClick={() => navigate("/migrations")} className="text-sm font-semibold text-chiuba-text-secondary hover:text-chiuba-text mb-4">
        ← Back to Migrations
      </button>

      <div className="flex items-center gap-3 mb-1">
        <h1 className="text-2xl font-extrabold text-chiuba-text">{checkpoint.name}</h1>
        <Badge tone={isActivated ? "green" : "yellow"}>{checkpoint.status.replace(/_/g, " ")}</Badge>
      </div>
      <p className="text-sm text-chiuba-text-secondary mb-6">
        ₦{checkpoint.contribution_amount.toLocaleString()}/{checkpoint.contribution_frequency} · {checkpoint.total_members} members ·{" "}
        {checkpoint.external_cycle_count_completed} offline cycle{checkpoint.external_cycle_count_completed === 1 ? "" : "s"} already completed
      </p>

      {isActivated && checkpoint.group_id && (
        <div className="mb-5 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm text-chiuba-green-dark flex items-center justify-between">
          <span>This migration is live. The group now behaves exactly like any other CHiUBA group.</span>
          <Link to={`/groups/${checkpoint.group_id}`} className="font-bold hover:underline">View group →</Link>
        </div>
      )}

      {actionError && <div className="mb-5 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{actionError}</div>}

      <div className="grid grid-cols-3 gap-3 mb-5">
        <StatTile label="Members claimed" value={`${members.filter(m => !m.excluded).length} / ${checkpoint.total_members}`} />
        <StatTile label="Already paid offline" value={paidCount} tone={paidCount > 0 ? "yellow" : "default"} />
        <StatTile label="Remaining unpaid" value={unpaidCount} tone="green" />
      </div>

      {/* Leader designation — never free text, only a real, searched user */}
      <Card title="Designated Group Leader">
        {checkpoint.designated_leader_user_id ? (
          <div className="text-sm">
            <Badge tone="green">Resolved</Badge>
            <span className="ml-2 font-mono text-xs text-chiuba-text-secondary">{checkpoint.designated_leader_user_id}</span>
          </div>
        ) : isActivated ? (
          <div className="text-sm text-chiuba-text-secondary">—</div>
        ) : (
          <div>
            <p className="text-xs text-chiuba-text-secondary mb-2">
              Search for the real-world leader by name or phone number. They must have already registered and completed KYC in the CHiUBA app —
              this cannot be typed in or bypassed.
            </p>
            {showLeaderSearch ? (
              <UserSearchPicker
                placeholder="Search leader by name or phone…"
                onPick={(u) => { setShowLeaderSearch(false); run(() => apiRequest(`/admin/groups/migrate/checkpoint/${checkpointId}/leader`, { method: "POST", body: { leaderUserId: u.user_id } })); }}
              />
            ) : (
              <button onClick={() => setShowLeaderSearch(true)} className="text-sm font-semibold text-chiuba-green-dark hover:underline">
                + Search for leader
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Historical / Claimed — amber, matches every claim-entry card */}
      <div className="mt-5">
        <Card
          title="Members — Before CHiUBA (claimed)"
          action={!isActivated && remainingSlots > 0 ? (
            <button onClick={() => setShowAddMember(true)} className="text-xs font-bold text-chiuba-green-dark hover:underline">+ Add member ({remainingSlots} slot{remainingSlots === 1 ? "" : "s"} left)</button>
          ) : undefined}
        >
          <div className="rounded-xl bg-chiuba-yellow-light border border-amber-200 -m-1 p-4">
            {members.length === 0 ? (
              <div className="py-6 text-center text-sm text-chiuba-text-secondary">No members added yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-bold uppercase tracking-wide text-amber-700/70 border-b border-amber-200">
                    <th className="pb-2 pr-3">Position</th>
                    <th className="pb-2 pr-3">Member</th>
                    <th className="pb-2 pr-3">Claimed payout</th>
                    <th className="pb-2 pr-3">Contributions claimed</th>
                    <th className="pb-2 pr-3">Linked</th>
                    <th className="pb-2 pr-3">Confirmed</th>
                    <th className="pb-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} className="border-b border-amber-100 last:border-0 align-top">
                      <td className="py-3 pr-3 font-bold text-chiuba-text">#{m.assigned_payout_position}</td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-chiuba-text">{m.display_name ?? "—"}</div>
                        <div className="text-xs text-chiuba-text-secondary">{m.phone}</div>
                        {m.excluded && <Badge tone="red">Excluded</Badge>}
                      </td>
                      <td className="py-3 pr-3">
                        {m.claimed_payout_received ? (
                          <span className="text-xs">
                            <Badge tone="yellow">Already paid</Badge>{" "}
                            {m.claimed_payout_amount != null && <>₦{m.claimed_payout_amount.toLocaleString()}</>}
                            {m.claimed_payout_cycle != null && <> · cycle {m.claimed_payout_cycle}</>}
                          </span>
                        ) : (
                          <span className="text-xs text-chiuba-text-secondary">Not yet paid</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-xs text-chiuba-text-secondary">
                        {m.claimed_contributions_made} made / {m.claimed_contributions_missed} missed
                      </td>
                      <td className="py-3 pr-3">
                        {m.user_id ? (
                          <Badge tone="green">Linked</Badge>
                        ) : m.excluded ? (
                          <span className="text-xs text-chiuba-text-secondary">—</span>
                        ) : linkingMemberId === m.id ? (
                          <UserSearchPicker
                            placeholder="Search by name or phone…"
                            onPick={(u) => { setLinkingMemberId(null); run(() => apiRequest(`/admin/groups/migrate/checkpoint/${checkpointId}/members/${m.id}/link`, { method: "POST", body: { userId: u.user_id } })); }}
                          />
                        ) : (
                          <button onClick={() => setLinkingMemberId(m.id)} disabled={!checkpoint.group_id} className="text-xs font-semibold text-chiuba-green-dark hover:underline disabled:opacity-40 disabled:no-underline" title={!checkpoint.group_id ? "Resolve the leader first" : ""}>
                            Link to CHiUBA account
                          </button>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        {m.dispute_flag ? (
                          <Badge tone="red">Disputed</Badge>
                        ) : m.member_confirmed ? (
                          <Badge tone="green">Confirmed</Badge>
                        ) : m.user_id ? (
                          <Badge tone="gray">Awaiting confirmation</Badge>
                        ) : (
                          <Badge tone="gray">Not registered</Badge>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        {m.dispute_flag && (
                          <button onClick={() => setDisputeModal(m)} className="text-xs font-semibold text-chiuba-green-dark hover:underline">
                            Resolve dispute
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      {/* Future / CHiUBA-computed — green, and deliberately never shows a
          concrete order before activation, since none exists yet — showing
          a fabricated preview order would be exactly the kind of "historical
          claim masquerading as CHiUBA state" this whole feature exists to prevent. */}
      <div className="mt-5">
        <Card title="Future — CHiUBA schedule (computed)">
          <div className="rounded-xl bg-chiuba-green-light border border-chiuba-green-border -m-1 p-4 text-sm text-chiuba-green-dark">
            {paidCount > 0 && (
              <p className="mb-1">
                <strong>{paidCount}</strong> member{paidCount === 1 ? "" : "s"} already received a payout offline — excluded from CHiUBA's ranking, can never be paid again for this rotation.
              </p>
            )}
            <p>
              <strong>{unpaidCount}</strong> member{unpaidCount === 1 ? "" : "s"} remain unpaid. Their order is <strong>not decided yet</strong> — CHiUBA's
              normal payout ranking (Trust, Group Behaviour, contribution history, then join order as the final tie-break) computes it the moment
              this migration is activated. This page will never show you a schedule to edit — only the real one, after it exists.
            </p>
          </div>
        </Card>
      </div>

      {/* Activation gate */}
      {!isActivated && (
        <div className="mt-5">
          <Card title="Final Review & Activation">
            {blockingReason ? (
              <div className="rounded-xl bg-gray-50 border border-gray-200 px-4 py-3 text-sm text-chiuba-text-secondary">
                Not ready to activate: <strong className="text-chiuba-text">{blockingReason}</strong>
              </div>
            ) : (
              <div className="rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm text-chiuba-green-dark mb-4">
                Every member is linked, confirmed, and free of open disputes. Ready to activate.
              </div>
            )}
            <button
              onClick={() => setActivateModal(true)}
              disabled={!!blockingReason}
              className="mt-3 rounded-xl bg-chiuba-green text-white text-sm font-bold px-5 py-3 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Activate Migration — this is a one-way action
            </button>
          </Card>
        </div>
      )}

      {showAddMember && (
        <AddMemberModal
          checkpointId={checkpointId!}
          onClose={() => setShowAddMember(false)}
          onAdded={async () => { setShowAddMember(false); await load(); }}
        />
      )}

      {disputeModal && (
        <ReasonModal
          title={`Resolve dispute — ${disputeModal.display_name ?? disputeModal.phone}`}
          description={`Their note: "${disputeModal.dispute_note ?? ""}"`}
          confirmLabel="Clear dispute (ask them to re-confirm)"
          onClose={() => setDisputeModal(null)}
          onConfirm={async (reason) => {
            await apiRequest(`/admin/groups/migrate/checkpoint/${checkpointId}/disputes/${disputeModal.id}/resolve`, { method: "POST", body: { action: "clear", reason } });
            setDisputeModal(null);
            await load();
          }}
        />
      )}

      {activateModal && (
        <ReasonModal
          title="Activate this migration"
          description="This creates the live CHiUBA schedule, starts real contributions from here forward, and cannot be undone."
          confirmLabel="Activate"
          danger
          onClose={() => setActivateModal(false)}
          onConfirm={async (reason) => {
            void reason;
            await apiRequest(`/admin/groups/migrate/checkpoint/${checkpointId}/activate`, { method: "POST" });
            setActivateModal(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

function AddMemberModal({ checkpointId, onClose, onAdded }: { checkpointId: string; onClose: () => void; onAdded: () => void }) {
  const [phone, setPhone] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [assignedPayoutPosition, setAssignedPayoutPosition] = useState("");
  const [claimedPayoutReceived, setClaimedPayoutReceived] = useState(false);
  const [claimedPayoutCycle, setClaimedPayoutCycle] = useState("");
  const [claimedPayoutAmount, setClaimedPayoutAmount] = useState("");
  const [claimedContributionsMade, setClaimedContributionsMade] = useState("");
  const [claimedContributionsMissed, setClaimedContributionsMissed] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/admin/groups/migrate/checkpoint/${checkpointId}/members`, {
        method: "POST",
        body: {
          phone: phone.trim(),
          displayName: displayName.trim() || undefined,
          assignedPayoutPosition: Number(assignedPayoutPosition),
          claimedPayoutReceived,
          claimedPayoutCycle: claimedPayoutReceived && claimedPayoutCycle ? Number(claimedPayoutCycle) : undefined,
          claimedPayoutAmount: claimedPayoutReceived && claimedPayoutAmount ? Number(claimedPayoutAmount) : undefined,
          claimedContributionsMade: claimedContributionsMade ? Number(claimedContributionsMade) : undefined,
          claimedContributionsMissed: claimedContributionsMissed ? Number(claimedContributionsMissed) : undefined,
        },
      });
      onAdded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't add this member.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-chiuba-text">Add a real-world member</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Phone number"><input required value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} placeholder="+234…" /></Field>
          <Field label="Display name (for your reference only)"><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={inputClass} /></Field>
          <Field label="Their real-world rotation position"><input required type="number" min={1} value={assignedPayoutPosition} onChange={(e) => setAssignedPayoutPosition(e.target.value)} className={inputClass} /></Field>

          <label className="flex items-center gap-2 text-sm font-semibold text-chiuba-text-secondary">
            <input type="checkbox" checked={claimedPayoutReceived} onChange={(e) => setClaimedPayoutReceived(e.target.checked)} />
            This person already received their payout offline
          </label>
          {claimedPayoutReceived && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Which cycle"><input type="number" min={1} value={claimedPayoutCycle} onChange={(e) => setClaimedPayoutCycle(e.target.value)} className={inputClass} /></Field>
              <Field label="Amount (₦)"><input type="number" min={0} value={claimedPayoutAmount} onChange={(e) => setClaimedPayoutAmount(e.target.value)} className={inputClass} /></Field>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Contributions made (claimed)"><input type="number" min={0} value={claimedContributionsMade} onChange={(e) => setClaimedContributionsMade(e.target.value)} className={inputClass} /></Field>
            <Field label="Contributions missed (claimed)"><input type="number" min={0} value={claimedContributionsMissed} onChange={(e) => setClaimedContributionsMissed(e.target.value)} className={inputClass} /></Field>
          </div>
          <p className="text-xs text-chiuba-text-secondary">These two fields are informational only — they never affect future ranking or balances.</p>

          {error && <div className="rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}

          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">Cancel</button>
            <button type="submit" disabled={submitting} className="flex-1 rounded-xl bg-chiuba-green text-white text-sm font-bold py-2.5 disabled:opacity-60">{submitting ? "Adding…" : "Add Member"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">{label}</span>
      {children}
    </label>
  );
}
