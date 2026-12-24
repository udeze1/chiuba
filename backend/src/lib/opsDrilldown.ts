import { supabase } from "./supabase";
import { getSharedIntegrityReport } from "./integrityReportShare";
import { buildMoneyControlCheck, MONEY_CHECK_KEYS } from "./opsMoneyChecks";
import { runPendingTransactionEscalation } from "./pendingEscalation";
import { getOperatingFundsReport } from "./operatingFunds";
import { findMirrorGaps, getMirrorReport } from "./mirrorControls";
import { isHeldForAmountReview } from "./heldDepositReview";
import { findWithdrawalFeeExceptions, findMissingLiquidityEvents } from "./withdrawalControls";
import type { OpsCheck } from "./opsOverview";

// READ-ONLY drill-down behind every money-control check in the Command Center (docs/launch gap register section 17). For one check it returns:
//   * the ten plain-language answers a founder needs: what happened, why it matters, whether customer money is affected, the amount, the current status, what has been done, the evidence, what action is
//     required, who may take it, and whether it is resolved;
//   * the underlying rows, so nothing has to be queried by hand.
// Nothing here writes, releases, refunds or retries anything. A check that could not be measured says so ("unknown"): it is never shown as healthy.

export type Drilldown = {
  key: string; label: string; status: OpsCheck["status"]; asOf: string | null;
  answers: { whatHappened: string; whyItMatters: string; customerMoneyAffected: string; amount: string; currentStatus: string; alreadyDone: string; evidence: string; actionRequired: string; whoCanAct: string; resolved: string };
  columns: string[]; items: Array<Record<string, string | number | null>>; note?: string;
};

const money = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const hours = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000 * 10) / 10);
type D = Record<string, unknown>;
const WHO: Record<string, string> = {
  held_deposits: "Staff with the reverse_transactions permission (finance / operations), on the existing Suspense screen; a release needs the settlement-statement source recorded. This page cannot release anything.",
  payout_recovery: "Engineering or operations. Recovery runs by itself every 10 minutes; a person is needed only if a payout stays here after several runs.",
  uncertain_outcomes: "Operations, with the provider's answer: resolve from the existing operational-outcomes screen (permission manage_system or the operations role).",
  pending_thresholds: "Operations: open the oldest of each type and ask the provider. Nothing is failed, refunded or retried by this alert.",
  webhook_evidence: "Engineering (database health) then operations to acknowledge the alert.",
  operating_funds: "The founder / finance: decide and fund the operating buffer (decision D-MF-05).",
  bank_mirror: "The founder / finance: provide the verified opening balance when the real provider balance is known (decision D-MF-04).",
  money_integrity: "Finance and engineering, working down the list from the top.",
  reconciliation_findings: "The founder decides closures; each needs evidence and, for the historical ones, a fresh backup first.",
  notification_queue: "Engineering: the notification worker and provider status.",
  backup_readiness: "The founder with the hosting provider (Supabase): enable backups and point-in-time recovery, then run the restore drill.",
  audit_activity: "Engineering: the audit trail must always be writable.",
  withdrawal_fees: "Finance and engineering. A missing fee needs a founder decision; a double fee is refunded through the existing reversal route by a staff member with reverse_transactions. This page changes nothing.",
  liquidity_events: "Engineering with finance. Nothing is posted automatically; any correction is a reviewed, audited compensating action.",
};

async function items(key: string, now: Date): Promise<{ columns: string[]; items: Drilldown["items"]; amount: string; evidence: string; note?: string }> {
  switch (key) {
    case "held_deposits": {
      const { data } = await supabase.from("transactions").select("id, reference, status, total_amount, created_at, initiated_by, metadata").eq("transaction_type", "deposit").contains("metadata", { amountVerification: { status: "quarantined" } }).order("created_at", { ascending: true }).limit(200);
      const rows = (data ?? []).filter(t => isHeldForAmountReview(t as { status: string; metadata: unknown }));
      const its = rows.map(t => { const v = ((t.metadata as D)?.amountVerification ?? {}) as D; return { deposit: t.reference as string, customer: String(t.initiated_by ?? "").slice(0, 8), requestedAmount: Number(v.requestedAmount ?? t.total_amount), confirmedByBank: Number(v.confirmedAmount ?? 0), waitingHours: hours(t.created_at as string), providerReference: (v.providerReference as string) ?? "-", heldInSuspense: v.suspenseTransactionId ? "yes" : "no" }; });
      return { columns: ["deposit", "customer", "requestedAmount", "confirmedByBank", "waitingHours", "providerReference", "heldInSuspense"], items: its, amount: money(its.reduce((n, r) => n + Number(r.confirmedByBank), 0)) + " confirmed by the bank", evidence: "the provider's first message is kept on each deposit; the confirmed amount is staged in Suspense under a key tied to the deposit" };
    }
    case "payout_recovery": {
      const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
      const { data } = await supabase.from("transactions").select("id, reference, total_amount, created_at, metadata").eq("transaction_type", "payout").eq("status", "pending").lt("created_at", cutoff).order("created_at", { ascending: true }).limit(100);
      const rows = (data ?? []) as Array<{ id: string; reference: string; total_amount: number; created_at: string; metadata: D | null }>;
      const { data: led } = rows.length ? await supabase.from("ledger_entries").select("transaction_id").in("transaction_id", rows.map(r => r.id)) : { data: [] };
      const moved = new Set((led ?? []).map(l => (l as { transaction_id: string }).transaction_id));
      const its = rows.map(r => ({ payout: r.reference, group: String(r.metadata?.group_name ?? "-"), amount: Number(r.total_amount), waitingHours: hours(r.created_at), moneyMoved: moved.has(r.id) ? "yes: the member was paid, only the record is incomplete" : "no", held: r.metadata?.requiresManualReview === true ? "yes (the system could not tell if money moved)" : "no" }));
      return { columns: ["payout", "group", "amount", "waitingHours", "moneyMoved", "held"], items: its, amount: money(its.reduce((n, r) => n + Number(r.amount), 0)), evidence: "the immutable ledger decides: a payout is recorded complete only from its ledger entries" };
    }
    case "uncertain_outcomes": {
      const { data } = await supabase.from("transactions").select("reference, transaction_type, total_amount, created_at, metadata").eq("status", "pending").contains("metadata", { providerOutcome: "unknown" }).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(200);
      const its = (data ?? []).map(t => { const m = (t.metadata ?? {}) as D; const ev = Array.isArray(m.operatorEvidence) ? (m.operatorEvidence as D[]) : []; return { payment: t.reference as string, type: t.transaction_type as string, amount: Number(t.total_amount), waitingDays: Math.round(hours(t.created_at as string) / 24 * 10) / 10, automatedChecks: m.providerOutcomeAutomatedChecks === "dormant" ? "DORMANT: awaiting human evidence" : "active", checksMade: Number(m.providerOutcomeChecks ?? 0), why: String(m.providerOutcomeReason ?? "-").slice(0, 100), providerReference: String(m.providerReference ?? "-"), lastCheck: String(m.providerOutcomeLastCheck ?? "-").slice(0, 80), escalated: m.providerOutcomeEscalatedAt ? "yes" : "no", evidenceAttached: ev.length ? `${ev.length} (${ev.map(e => e.outcome).join(", ")}) awaiting a second person` : "none" }; });
      return { columns: ["payment", "type", "amount", "waitingDays", "automatedChecks", "checksMade", "why", "providerReference", "lastCheck", "escalated", "evidenceAttached"], items: its, amount: money(its.reduce((n, r) => n + Number(r.amount), 0)) + " debited and held (first 200 listed; the count above is exact)", evidence: "the attempt record, the provider's own status answers (transaction_attempts, payment_references), and any evidence an operator attached (audit trail)", note: "There is no age limit: a payment stays here until a properly evidenced terminal resolution. Resolve from /admin/ops/payments/:id/resolve (provider asked) or /evidence then /resolve-with-evidence (a different person approves)." };
    }
    case "pending_thresholds": {
      const r = await runPendingTransactionEscalation({ now, record: false });
      const its = r.byType.map(t => ({ type: t.transactionType, overdue: t.overdue, pastEscalation: t.escalated, oldestHours: Math.round(t.oldestMinutes / 6) / 10, alreadyDebited: t.withLedgerEntries, alertAfterMinutes: t.alertMinutes, escalateAfterMinutes: t.escalateMinutes, sample: t.sample.map(s => s.slice(0, 8)).join(", ") }));
      return { columns: ["type", "overdue", "pastEscalation", "oldestHours", "alreadyDebited", "alertAfterMinutes", "escalateAfterMinutes", "sample"], items: its, amount: "see the transactions", evidence: "transaction ages measured against the provisional thresholds (alert only; they never fail, refund or retry anything)", note: "Thresholds are provisional and configurable (PENDING_ALERT_THRESHOLDS_JSON)." };
    }
    case "webhook_evidence": {
      const [{ data: ev }, { data: out }] = await Promise.all([
        supabase.from("provider_webhook_events").select("id, received_at, provider, provider_event_type, provider_reference, signature_verified, duplicate_of").order("received_at", { ascending: false }).limit(30),
        supabase.from("provider_webhook_event_outcomes").select("event_id, status, http_status").order("recorded_at", { ascending: false }).limit(100),
      ]);
      const outcome = new Map((out ?? []).map(o => [(o as { event_id: string }).event_id, `${(o as { status: string }).status} (${(o as { http_status: number }).http_status})`]));
      const its = (ev ?? []).map(e => ({ received: String(e.received_at).slice(0, 19).replace("T", " "), provider: e.provider as string, event: String(e.provider_event_type ?? "-"), providerReference: String(e.provider_reference ?? "-"), signature: e.signature_verified ? "verified" : "FAILED", duplicate: e.duplicate_of ? "yes (recorded, not suppressed)" : "no", outcome: outcome.get((e as { id: string }).id) ?? "-" }));
      return { columns: ["received", "provider", "event", "providerReference", "signature", "duplicate", "outcome"], items: its, amount: "-", evidence: "append-only provider_webhook_events and provider_webhook_event_outcomes (secrets removed; nothing is deleted)" };
    }
    case "operating_funds": {
      const r = await getOperatingFundsReport({ now });
      const its = Object.entries(r.last30Days.byPurpose).map(([purpose, v]) => ({ purpose, movements: v.count, receivedByCompany: v.in, paidByCompany: v.out }));
      return { columns: ["purpose", "movements", "receivedByCompany", "paidByCompany"], items: its, amount: r.balance === null ? "unknown" : `balance ${money(r.balance)}; pending company-funded payments ${money(r.pendingObligations.amount)}`, evidence: "the company operating account's ledger entries over the last 30 days, grouped by what they were for", note: r.bufferConfigured ? undefined : "No operating buffer has been set (decision D-MF-05): a positive balance does not show there is enough." };
    }
    case "bank_mirror": {
      const [rep, gaps] = await Promise.all([getMirrorReport(), findMirrorGaps({ windowDays: 90 })]);
      const its = gaps.slice(0, 100).map(g => ({ movement: g.movementKey.replace("mfb_mirror:", ""), direction: g.direction, amount: g.amount, recorded: g.recordedAt.slice(0, 10) }));
      return { columns: ["movement", "direction", "amount", "recorded"], items: its, amount: `${money(rep.unposted.credits)} in and ${money(rep.unposted.debits)} out not reflected in the mirror`, evidence: "liquidity events with no matching mirror ledger entry (derived; nothing is stored or netted)", note: rep.plain.join(" ") };
    }
    case "reconciliation_findings": {
      const { data } = await supabase.from("reconciliation_mismatches").select("id, issue_type, severity, description, created_at").eq("resolved", false).order("created_at", { ascending: true }).limit(200);
      const its = (data ?? []).map(f => ({ finding: String(f.id).slice(0, 8), kind: f.issue_type as string, severity: f.severity as string, raised: String(f.created_at).slice(0, 10), what: String(f.description).slice(0, 160) }));
      return { columns: ["finding", "kind", "severity", "raised", "what"], items: its, amount: "see each finding", evidence: "reconciliation_mismatches; per-finding reviews are in docs/evidence/", note: "A finding is shown here until it is resolved with evidence. 'Explained' is not 'resolved'." };
    }
    case "notification_queue": {
      const since = new Date(now.getTime() - 48 * 3_600_000).toISOString(); const stuck = new Date(now.getTime() - 30 * 60_000).toISOString();
      const [q, dl, fl] = await Promise.all([
        supabase.from("notifications").select("id", { count: "exact", head: true }).eq("status", "queued").lt("created_at", stuck),
        supabase.from("notifications").select("id", { count: "exact", head: true }).eq("status", "dead_letter").gte("created_at", since),
        supabase.from("notification_deliveries").select("id", { count: "exact", head: true }).eq("status", "failed").gte("created_at", since),
      ]);
      return { columns: ["measure", "count"], items: [{ measure: "queued more than 30 minutes", count: q.count ?? null }, { measure: "dead-lettered in the last 48 hours", count: dl.count ?? null }, { measure: "failed delivery attempts in the last 48 hours", count: fl.count ?? null }], amount: "-", evidence: "notifications and notification_deliveries" };
    }
    case "withdrawal_fees": {
      const r = await findWithdrawalFeeExceptions({ now }); if (!r.measured) throw new Error(r.reason);
      const its = r.exceptions.slice(0, 200).map(e => ({ withdrawal: e.withdrawal, amount: e.amount, feeExpected: e.feeExpected, problem: e.problem === "fee_missing" ? "fee never charged" : e.problem === "fee_charged_twice" ? "fee charged twice" : "fee recorded but not posted to the ledger", when: e.at.slice(0, 16).replace("T", " ") }));
      return { columns: ["withdrawal", "amount", "feeExpected", "problem", "when"], items: its, amount: `${money(r.exceptions.reduce((n, e) => n + e.feeExpected, 0))} of fees affected`, evidence: "successful withdrawals compared with their fee transactions and ledger entries over the last 14 days", note: r.withoutFeeFacts ? `${r.withoutFeeFacts} older withdrawal(s) never recorded their fee facts and cannot be judged.` : undefined };
    }
    case "liquidity_events": {
      const r = await findMissingLiquidityEvents({ now }); if (!r.measured) throw new Error(r.reason);
      const its = r.exceptions.slice(0, 200).map(e => ({ payment: e.payment, type: e.type, amount: e.amount, expectedEvent: e.expectedEvent, problem: e.problem === "liquidity_event_missing" ? "no liquidity event" : "more than one liquidity event", when: e.at.slice(0, 16).replace("T", " ") }));
      return { columns: ["payment", "type", "amount", "expectedEvent", "problem", "when"], items: its, amount: `${money(r.missingTotal)} not reflected`, evidence: "successful outward payments compared with liquidity_events over the last 14 days" };
    }
    case "backup_readiness": return { columns: [], items: [], amount: "-", evidence: "none available to the application", note: "The application cannot see the hosting provider's backup or point-in-time-recovery settings. This is deliberately shown as unknown, never as healthy." };
    case "audit_activity": {
      const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
      const { data } = await supabase.from("audit_logs").select("created_at, action, actor_type, outcome, entity_type").gte("created_at", since).in("actor_type", ["staff"]).order("created_at", { ascending: false }).limit(40);
      const its = (data ?? []).map(a => ({ when: String(a.created_at).slice(0, 19).replace("T", " "), action: a.action as string, by: String(a.actor_type ?? "-"), outcome: String(a.outcome ?? "-"), about: String(a.entity_type ?? "-") }));
      return { columns: ["when", "action", "by", "outcome", "about"], items: its, amount: "-", evidence: "audit_logs (append-only); failed audit writes are kept in evidence_capture_failures" };
    }
    case "money_integrity": {
      const { data } = await getSharedIntegrityReport();
      const WHAT: Record<string, string> = {
        balance_differs_from_ledger: "an account's stored balance is not what its ledger history adds up to (on dev: old test fixtures and a 2026-07-16 correction batch; the new ledger guard makes new ones impossible)",
        balance_differs_from_last_entry: "an account's balance does not equal the balance recorded on its latest ledger entry (historical test fixtures)",
        entry_arithmetic_broken: "a ledger entry's before/after balances do not add up (historical test fixtures written directly; the guard now refuses these)",
        hash_chain_broken: "the tamper-evident chain between ledger entries has a break (historical test fixtures)",
        duplicate_ledger_postings: "the same movement appears twice in the ledger (three historical test rows; a unique index now prevents new ones)",
        success_without_ledger: "a transaction is marked successful but has no ledger entry (mostly the Emergency Fund test-fixture leak and one mock deposit)",
        reversed_without_full_compensation: "a reversed transaction was not fully compensated in the ledger",
        failed_transaction_with_net_movement: "a transaction marked failed has money moving on it",
        overdue_pending_with_ledger_entries: "pending transactions already have money moved (customer was debited; the final status is not recorded)",
        overdue_pending_transactions: "transactions have been pending past the alert time",
        unknown_provider_outcomes: "payments are waiting on the provider's answer",
        duplicate_idempotency_keys: "two transactions share a request key (duplicate protection should make this impossible)",
        duplicate_provider_references: "two transactions share a provider reference",
        ledger_entry_without_transaction: "a ledger entry exists with no transaction behind it",
        ef_debt_without_proven_disbursement: "Emergency Fund debts exist without a proven disbursement (historical test data; new ones are refused)",
        ef_repaid_amount_differs_from_repayments: "an Emergency Fund debt's repaid amount differs from its repayment records",
        ef_repayment_without_ledger: "an Emergency Fund repayment has no ledger entry",
        suspense_balance_held: "money is held in Suspense awaiting a decision (historical mock deposits)",
        reconciliation_not_run_in_36h: "reconciliation has not completed in the last 36 hours",
        open_reconciliation_findings: "reconciliation findings are still open (see the Reconciliation findings control)",
      };
      const its = (data?.needs_attention ?? []).map(b => ({ measure: b, meaning: WHAT[b] ?? "see the money-integrity report" }));
      return { columns: ["measure", "meaning"], items: its, amount: "see the report", evidence: "money_integrity_report(): conservation, accounting and ageing invariants over the whole ledger" };
    }
    default: return { columns: [], items: [], amount: "-", evidence: "-" };
  }
}

export async function buildDrilldown(key: string, now: Date = new Date()): Promise<Drilldown | null> {
  if (!MONEY_CHECK_KEYS.includes(key)) return null;
  const c = await buildMoneyControlCheck(key, now); if (!c) return null;
  const d = (c.details ?? {}) as D;
  let body; try { body = await items(key, now); } catch (e) { body = { columns: [], items: [], amount: "unknown", evidence: "the underlying rows could not be read: " + (e as Error).message.slice(0, 120) }; }
  const resolved = c.status === "ok" ? "Yes: measured and clean." : c.status === "unknown" ? "Unknown: this could not be measured, so it must not be assumed fine." : "No.";
  return {
    key, label: c.label, status: c.status, asOf: c.asOf,
    answers: {
      whatHappened: c.summary, whyItMatters: String(d.whyItMatters ?? "-"), customerMoneyAffected: String(d.customerMoney ?? (c.status === "unknown" ? "unknown" : "-")), amount: body.amount,
      currentStatus: c.status === "ok" ? "Healthy" : c.status === "warn" ? "Needs a look" : c.status === "critical" ? "Act now" : "Unknown (not measured)", alreadyDone: String(d.alreadyDone ?? "-"), evidence: body.evidence,
      actionRequired: String(d.needsAttention ?? "-"), whoCanAct: WHO[key] ?? "-", resolved,
    },
    columns: body.columns, items: body.items, note: body.note,
  };
}
