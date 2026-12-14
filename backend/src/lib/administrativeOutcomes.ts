// Stage 3B D7 (I-14, founder decision): an ADMINISTRATIVE outcome is not evidence about the member's behaviour, good or bad. A cleared AML case, a resolved fraud flag, a resolved dispute and
// a denied chargeback record what an operator decided, not what the member did. Their member-behaviour signals are WITHHELD at the source (signals.ts emitSignal); the operational events and the
// case/dispute/ticket records are untouched (security, AML and dispute controls are not weakened); signals already written are never deleted or edited, and are excluded from behavioural metric
// reads by rule id (metrics.ts). A member-attributed finding must come from independently evidenced conduct (the attribution process, FD-06), not from a case status.
// Leaf module (no imports) so signals.ts and metrics.ts can both use it without a cycle. The ids are pinned to signals.ts RULES by tests/intelligence/stage3b-d7.
export const ADMINISTRATIVE_OUTCOME_RULE_IDS: ReadonlySet<string> = new Set([
  "a1b2c3d4-0019-0000-0000-000000000019",   // ADMIN_AML_CASE_CLEARED   (+0.20)
  "a1b2c3d4-0020-0000-0000-000000000020",   // ADMIN_FRAUD_FLAG_RESOLVED (+0.15)
  "a1b2c3d4-0021-0000-0000-000000000021",   // ADMIN_DISPUTE_RESOLVED   (+0.10)
  "a1b2c3d4-0025-0000-0000-000000000025",   // CHARGEBACK_DENIED        (-0.30)
]);
export const isAdministrativeOutcomeRule = (ruleId: string | null | undefined): boolean => !!ruleId && ADMINISTRATIVE_OUTCOME_RULE_IDS.has(ruleId);

// Stage 3B F (F-DB-3): the negative signals that a CONFIRMED member finding produces (attributionAuthority.emitMemberSignal) are written against the ORIGINAL event with idempotency key
// "<subjectId>:<ruleId>:<userId>". If that finding is later withdrawn or corrected (failure_attribution_corrections), the signal row stays exactly as written but no longer counts as current
// member conduct in the behavioural metrics. Only transaction-subject findings carry the key; risk-flag and account-freeze findings do not, so they cannot be linked (documented limitation).
export const MEMBER_FINDING_SIGNAL_RULE_IDS: ReadonlySet<string> = new Set([
  "a1b2c3d4-0011-0000-0000-000000000011",   // TRANSFER_FAILED
  "a1b2c3d4-0012-0000-0000-000000000012",   // ADMIN_ACCOUNT_FROZEN
  "a1b2c3d4-0022-0000-0000-000000000022",   // ADMIN_RISK_FLAG_CREATED
]);
/** The transaction id a member-finding signal row refers to, or null if the row is not such a signal or carries no key. */
export function memberFindingSignalSubject(row: { rule_id?: string | null; idempotency_key?: string | null }): string | null {
  if (!row.rule_id || !MEMBER_FINDING_SIGNAL_RULE_IDS.has(row.rule_id) || !row.idempotency_key) return null;
  const subject = row.idempotency_key.split(":")[0];
  return subject || null;
}
