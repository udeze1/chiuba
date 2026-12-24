import { supabase } from "./supabase";

// ── Additional explainable signals for the existing fraud engine (lib/fraud.ts) ───────────────────────────────────────────────────────────────────────
// Each rule is a plain, inspectable query over records the platform already keeps, returns a reason in words, the evidence it rests on (ids that can be opened), and never acts on its own: a signal is
// an INVESTIGATION LEAD for authorised staff (fraud_flags / risk_signals / aml_cases triage), not a finding about the customer and not a reason to freeze or block anything.
// Thresholds are constants here so compliance can tune them in one place. They are deliberately conservative starting points, not claims about regulatory sufficiency.
export type SignalEvidence = {
  pattern: string;
  severity: 1 | 2 | 3 | 4;
  confidence: number;
  evidence: string[];
  metadata: Record<string, unknown>;
};

export const SIGNAL_RULES = {
  authFailures: { windowMs: 24 * 3600_000, lockoutsForSignal: 2 },
  failures: { windowMs: 24 * 3600_000, countForSignal: 5 },
  afterAccountChange: { windowMs: 24 * 3600_000, outflowCountForSignal: 3, outflowAmountForSignal: 20_000 },    // 20,000 = the CBN first-24-hours cap on a replacement device
} as const;

const MONEY_TYPES = ["transfer", "withdrawal", "airtime", "data", "bill"];
const ACCOUNT_CHANGE_ACTIONS = ["account_recovery_completed", "lost_number_recovery_completed", "transaction_pin_reset", "pin_reset", "phone_change_requested", "phone_changed"];

/** Repeated Transaction PIN / Login PIN lockouts: someone is guessing, or a customer is struggling; either way staff should know. */
export async function checkRepeatedAuthorisationFailures(userId: string): Promise<SignalEvidence | null> {
  const since = new Date(Date.now() - SIGNAL_RULES.authFailures.windowMs).toISOString();
  const { data } = await supabase.from("audit_logs").select("id, action, created_at").eq("user_id", userId).in("action", ["transaction_pin_locked", "pin_locked"]).gte("created_at", since);
  const rows = (data ?? []) as { id: string; action: string; created_at: string }[];
  if (rows.length < SIGNAL_RULES.authFailures.lockoutsForSignal) return null;
  return {
    pattern: "repeated_authorisation_failures", severity: rows.length >= 4 ? 3 : 2, confidence: Math.min(100, rows.length * 25),
    evidence: [`${rows.length} PIN lockouts in the last 24 hours (${rows.filter(r => r.action === "transaction_pin_locked").length} Transaction PIN, ${rows.filter(r => r.action === "pin_locked").length} Login PIN)`, "Repeated wrong-PIN lockouts can mean guessing of a customer's PIN or a customer who needs help; review before drawing any conclusion"],
    metadata: { lockouts: rows.length, window: "24h", evidence_refs: { audit_log_ids: rows.map(r => r.id) } },
  };
}

/** Many failed or reversed payments in a day: a provider fault hitting this customer, a customer trying a stolen instrument, or probing. */
export async function checkRepeatedFailuresOrReversals(userId: string): Promise<SignalEvidence | null> {
  const since = new Date(Date.now() - SIGNAL_RULES.failures.windowMs).toISOString();
  const { data } = await supabase.from("transactions").select("id, status, transaction_type").eq("initiated_by", userId).in("status", ["failed", "reversed"]).in("transaction_type", MONEY_TYPES).gte("created_at", since);
  const rows = (data ?? []) as { id: string; status: string; transaction_type: string }[];
  if (rows.length < SIGNAL_RULES.failures.countForSignal) return null;
  const reversed = rows.filter(r => r.status === "reversed").length;
  return {
    pattern: "repeated_failures_or_reversals", severity: rows.length >= 10 ? 3 : 2, confidence: Math.min(100, rows.length * 10),
    evidence: [`${rows.length} failed or reversed payments in 24 hours (${reversed} reversed, ${rows.length - reversed} failed)`, "A cluster of failures can be a provider outage, a customer in difficulty, or someone testing payment details"],
    metadata: { failed_or_reversed: rows.length, reversed, window: "24h", evidence_refs: { transaction_ids: rows.map(r => r.id) } },
  };
}

/** Money leaving soon after a recovery, PIN reset or phone-number change: the classic account-takeover shape. A lead only: genuine customers recover accounts and then pay. */
export async function checkOutflowAfterAccountChange(userId: string): Promise<SignalEvidence | null> {
  const since = new Date(Date.now() - SIGNAL_RULES.afterAccountChange.windowMs).toISOString();
  const { data: changes } = await supabase.from("audit_logs").select("id, action, created_at").eq("user_id", userId).in("action", ACCOUNT_CHANGE_ACTIONS).gte("created_at", since).order("created_at", { ascending: true });
  const ch = (changes ?? []) as { id: string; action: string; created_at: string }[];
  if (ch.length === 0) return null;
  const { data: out } = await supabase.from("transactions").select("id, total_amount, created_at").eq("initiated_by", userId).eq("status", "success").in("transaction_type", MONEY_TYPES).gte("created_at", ch[0].created_at);
  const tx = (out ?? []) as { id: string; total_amount: number | null }[];
  const total = tx.reduce((s, t) => s + Number(t.total_amount ?? 0), 0);
  const r = SIGNAL_RULES.afterAccountChange;
  if (tx.length < r.outflowCountForSignal && total < r.outflowAmountForSignal) return null;
  return {
    pattern: "outflow_after_account_change", severity: 3, confidence: 60,
    evidence: [`${tx.length} outgoing payment(s) totalling ₦${total.toLocaleString()} since ${ch[0].action} at ${ch[0].created_at}`, "Recovery, PIN reset and phone-number change are recorded in the audit trail; outflow shortly afterwards is worth a second look"],
    metadata: { account_changes: ch.map(c => c.action), outflow_count: tx.length, outflow_total: total, window: "24h", evidence_refs: { audit_log_ids: ch.map(c => c.id), transaction_ids: tx.map(t => t.id) } },
  };
}
