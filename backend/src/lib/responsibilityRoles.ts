// Ownership and independent-approval ABSTRACTION (founder instruction, 14 December 2026). PURE: no database, no clock beyond the argument, no person named.
// WHY: the founder currently runs Chiuba alone and is the accountable owner; later a co-founder, compliance officer, operations lead or reviewer must be addable by ASSIGNMENT, not by editing code.
// This sits ABOVE the existing admin roles and permissions (lib/security.ts, routes/adminStaff.ts): it does not replace them and grants nothing by itself. A permission still decides what a person MAY do;
// a RESPONSIBILITY says who is accountable for it and whether an independent approval can be satisfied at all.
//
// Four separate ideas, never merged:  OWNER (accountable, may be one person, interim solo allowed)  /  EXECUTOR (does the work)  /  REVIEWER (checks it)  /  APPROVER (releases it; independent of the requester).
// A person NEVER satisfies an independent-approval requirement by acting as both requester and approver, and a solo team does not satisfy a minimum of distinct holders: the control stays INACTIVE until a genuinely separate holder is assigned.
// Assignment history is append-only (assigned / revoked entries); the current holders are derived from it, so a revoked person stops counting immediately and the past stays explainable.

export type ResponsibilityKind = "owner" | "executor" | "reviewer" | "approver";
export type ResponsibilityDef = { kind: ResponsibilityKind; label: string; /** an owner role may be held by one person (interim) */ soloInterimAllowed: boolean; /** distinct active holders needed before the control can operate at all */ minimumDistinctHolders: number; /** an approver must be a different person from the requester */ approverIndependentOfRequester: boolean; /** the existing permission key that gates the action, when there is one (never invented) */ permission?: string };

export const RESPONSIBILITIES = {
  aml_compliance_owner:      { kind: "owner",    label: "Accountable AML and compliance owner (FG-16, FAD-10)", soloInterimAllowed: true,  minimumDistinctHolders: 1, approverIndependentOfRequester: false },
  alert_owner:               { kind: "owner",    label: "Accountable owner of operational and security alerts (FG-11, FG-39)", soloInterimAllowed: true,  minimumDistinctHolders: 1, approverIndependentOfRequester: false },
  data_protection_officer:   { kind: "owner",    label: "Data protection officer, if one is required (FG-31; the founder must state the fact)", soloInterimAllowed: true,  minimumDistinctHolders: 1, approverIndependentOfRequester: false },
  recovery_reviewer:         { kind: "reviewer", label: "Account-recovery reviewer (FG-37, FG-38): a lost-phone case needs two approvals", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true },
  confirmed_outflow_return:  { kind: "approver", label: "Confirmed-outflow return: request, then a different approver", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true, permission: "reconcile_confirmed_outflow" },
  sanctions_release:         { kind: "approver", label: "Release of a sanctions hold or false match (FG-06, FG-28)", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true },
  frozen_debit_approval:     { kind: "approver", label: "Authorised debit of a restricted account", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true },
  // W52 (founder decision D-W45-1): DEFINED, INACTIVE. Approval that a reviewed STR may be declared submitted, separate from drafting and from review (review_str). No permission key is created or granted, no route uses it, and the founder cannot satisfy it alone: it stays inactive until a genuinely separate second person is assigned (FG-15; counsel decides whether two people are required).
  str_filing_approval:       { kind: "approver", label: "Approval that a reviewed STR report may be declared submitted (FG-15): independent of whoever reviewed it", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true },
  erasure_approval:          { kind: "approver", label: "Personal-data erasure and legal-hold release", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true },
} as const satisfies Record<string, ResponsibilityDef>;
export type ResponsibilityKey = keyof typeof RESPONSIBILITIES;

export type AssignmentEntry = { responsibility: ResponsibilityKey; personId: string; action: "assigned" | "revoked"; at: string; recordedBy: string; reason: string };

const when = (iso: string): number => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };

/** The people who hold a responsibility at a moment, derived from an append-only history. A malformed entry (unknown responsibility, unparseable time, empty person) is ignored, never trusted. A later revoke removes the person; a later assign restores them. */
export function activeHolders(history: readonly AssignmentEntry[], responsibility: ResponsibilityKey, at: string = new Date().toISOString()): string[] {
  const now = when(at); if (Number.isNaN(now)) return [];
  const ordered = history.filter(e => e.responsibility === responsibility && e.personId && typeof e.personId === "string" && !Number.isNaN(when(e.at)) && when(e.at) <= now)
    .map((e, i) => ({ e, i })).sort((a, b) => (when(a.e.at) - when(b.e.at)) || (a.i - b.i));
  const held = new Set<string>();
  for (const { e } of ordered) { if (e.action === "assigned") held.add(e.personId); else if (e.action === "revoked") held.delete(e.personId); }
  return [...held].sort();
}

export type OperabilityVerdict = { operable: boolean; reason: "OK" | "NO_HOLDER" | "INSUFFICIENT_DISTINCT_HOLDERS"; holders: string[]; needed: number };
/** Can the control operate AT ALL with the people currently assigned? A solo team cannot operate a two-person control: it stays inactive. */
export function controlOperability(history: readonly AssignmentEntry[], responsibility: ResponsibilityKey, at?: string): OperabilityVerdict {
  const def = RESPONSIBILITIES[responsibility] as ResponsibilityDef; const holders = activeHolders(history, responsibility, at);
  if (holders.length === 0) return { operable: false, reason: "NO_HOLDER", holders, needed: def.minimumDistinctHolders };
  if (holders.length < def.minimumDistinctHolders) return { operable: false, reason: "INSUFFICIENT_DISTINCT_HOLDERS", holders, needed: def.minimumDistinctHolders };
  return { operable: true, reason: "OK", holders, needed: def.minimumDistinctHolders };
}

export type ApprovalVerdict = { allowed: boolean; reason: "OK" | "CONTROL_NOT_OPERABLE" | "APPROVER_NOT_ASSIGNED" | "SELF_APPROVAL" | "REQUESTER_NOT_ASSIGNED" | "NOT_AN_APPROVAL_RESPONSIBILITY" | "MISSING_PERSON" };
/** Is this approval independent and by an assigned holder? Never lets one person be both requester and approver; never lets a control with too few distinct holders operate. */
export function canApprove(p: { responsibility: ResponsibilityKey; requesterId: string; approverId: string; history: readonly AssignmentEntry[]; at?: string }): ApprovalVerdict {
  const def = RESPONSIBILITIES[p.responsibility] as ResponsibilityDef;
  if (def.kind === "owner") return { allowed: false, reason: "NOT_AN_APPROVAL_RESPONSIBILITY" };
  if (!p.requesterId || !p.approverId) return { allowed: false, reason: "MISSING_PERSON" };
  const op = controlOperability(p.history, p.responsibility, p.at); if (!op.operable) return { allowed: false, reason: "CONTROL_NOT_OPERABLE" };
  if (def.approverIndependentOfRequester && p.requesterId === p.approverId) return { allowed: false, reason: "SELF_APPROVAL" };
  if (!op.holders.includes(p.approverId)) return { allowed: false, reason: "APPROVER_NOT_ASSIGNED" };
  if (def.kind === "reviewer" && !op.holders.includes(p.requesterId)) return { allowed: false, reason: "REQUESTER_NOT_ASSIGNED" };
  return { allowed: true, reason: "OK" };
}

/** An accountable owner, if exactly the holders say so: used to show who is accountable now. A solo interim owner is allowed only for owner responsibilities that permit it. */
export function accountableOwner(history: readonly AssignmentEntry[], responsibility: ResponsibilityKey, at?: string): { holders: string[]; soloInterim: boolean } | null {
  const def = RESPONSIBILITIES[responsibility] as ResponsibilityDef; if (def.kind !== "owner") return null;
  const holders = activeHolders(history, responsibility, at); return { holders, soloInterim: holders.length === 1 && def.soloInterimAllowed };
}
