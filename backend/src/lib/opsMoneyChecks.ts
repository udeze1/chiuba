import { supabase } from "./supabase";
import { getSharedIntegrityReport } from "./integrityReportShare";
import { runPendingTransactionEscalation } from "./pendingEscalation";
import { getOperatingFundsReport } from "./operatingFunds";
import { getMirrorReport } from "./mirrorControls";
import { isHeldForAmountReview } from "./heldDepositReview";
import { findWithdrawalFeeExceptions, findMissingLiquidityEvents } from "./withdrawalControls";
import type { OpsCheck, CheckStatus } from "./opsOverview";

// Command Center checks for the money-movement controls (docs/launch gap register section 15 and 16). Same rules as every other check:
//   * READ-ONLY. Nothing here writes or moves anything.
//   * Honest: ok only when measured and clean; a failed read is "unknown", never ok.
//   * Each one answers, in plain words: what happened, whether customer money is affected, what needs attention. `details` carries the same as structured fields
//     (whyItMatters, customerMoney, needsAttention, alreadyDone) for a richer screen later; the summary alone is enough for the Command Center card.
// An ALERT is not a FAILURE: a check that is "warn" means a person should look, not that money was lost. `customerMoney` says which it is.

const money = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const hoursSince = (iso: string, now: Date) => (now.getTime() - new Date(iso).getTime()) / 3_600_000;
const age = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 72 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
export const MONEY_CHECK_KEYS = ["money_integrity", "held_deposits", "payout_recovery", "uncertain_outcomes", "pending_thresholds", "webhook_evidence", "operating_funds", "bank_mirror", "reconciliation_findings", "notification_queue", "backup_readiness", "audit_activity", "withdrawal_fees", "liquidity_events"];
// every money-control check links to its own read-only drill-down page in the dashboard
const unknown = (key: string, label: string, why: string, _link: string | null): OpsCheck => ({ key, group: "money", label, status: "unknown", summary: why, asOf: null, link: `/money/controls/${key}` });
type Plain = { whyItMatters: string; customerMoney: string; needsAttention: string; alreadyDone: string; resolved: boolean };
const mk = (key: string, label: string, status: CheckStatus, summary: string, now: Date, link: string | null, plain: Plain, extra: Record<string, unknown> = {}): OpsCheck =>
  ({ key, group: "money", label, status, summary, asOf: now.toISOString(), link: `/money/controls/${key}`, details: { ...plain, ...extra } });

async function checkHeldDeposits(now: Date): Promise<OpsCheck> {
  const label = "Deposits held for review (different amount confirmed)";
  const { data, error } = await supabase.from("transactions").select("id, status, total_amount, created_at, metadata").eq("transaction_type", "deposit").contains("metadata", { amountVerification: { status: "quarantined" } }).order("created_at", { ascending: true }).limit(500);
  if (error) return unknown("held_deposits", label, "Could not read held deposits.", "/money/suspense");
  const held = (data ?? []).filter(t => isHeldForAmountReview(t as { status: string; metadata: unknown }));
  if (held.length === 0) return mk("held_deposits", label, "ok", "No deposit is waiting because the bank confirmed a different amount.", now, "/money/suspense", { whyItMatters: "A deposit confirmed for a different amount is never credited automatically.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  const confirmed = held.reduce((n, t) => n + Number(((t.metadata as { amountVerification?: { confirmedAmount?: number } })?.amountVerification?.confirmedAmount) ?? 0), 0);
  const oldestH = hoursSince(held[0].created_at as string, now);
  return mk("held_deposits", label, oldestH > 24 ? "critical" : "warn",
    `${held.length} deposit(s) held for review, ${money(confirmed)} confirmed by the bank and kept safe in Suspense, oldest ${age(oldestH)}. The customer has NOT been credited and is told it is held for review. A staff member must confirm the funds arrived and release only the confirmed amount.`,
    now, "/money/suspense", { whyItMatters: "Real money may have arrived but the customer cannot use it until staff release it.", customerMoney: "arrived at the provider, held in Suspense, not yet credited to the customer", needsAttention: "confirm each against the settlement statement, then release the confirmed amount or refund it", alreadyDone: "the confirmed amount is staged in Suspense and the provider's evidence is kept", resolved: false },
    { count: held.length, confirmedAmount: confirmed, oldestHours: Math.round(oldestH) });
}

async function checkPayoutsAwaitingRecovery(now: Date): Promise<OpsCheck> {
  const label = "Group payouts awaiting recovery";
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  const { data, error } = await supabase.from("transactions").select("id, total_amount, created_at, metadata").eq("transaction_type", "payout").eq("status", "pending").lt("created_at", cutoff).order("created_at", { ascending: true }).limit(200);
  if (error) return unknown("payout_recovery", label, "Could not read pending payouts.", "/money/transactions?status=pending");
  const rows = (data ?? []) as Array<{ id: string; total_amount: number; created_at: string; metadata: Record<string, unknown> | null }>;
  if (rows.length === 0) return mk("payout_recovery", label, "ok", "No group payout has been pending for more than 30 minutes.", now, "/money/transactions?status=pending", { whyItMatters: "A payout that stays pending can leave a member unsure whether they were paid.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  const { data: led, error: lErr } = await supabase.from("ledger_entries").select("transaction_id").in("transaction_id", rows.map(r => r.id));
  if (lErr) return unknown("payout_recovery", label, "Could not read the ledger to judge pending payouts.", "/money/transactions?status=pending");
  const moved = new Set((led ?? []).map(l => (l as { transaction_id: string }).transaction_id));
  const paidNotRecorded = rows.filter(r => moved.has(r.id)), held = rows.filter(r => !moved.has(r.id) && r.metadata?.requiresManualReview === true), waiting = rows.length - paidNotRecorded.length - held.length;
  const oldestH = hoursSince(rows[0].created_at, now);
  const parts: string[] = [];
  if (paidNotRecorded.length) parts.push(`${paidNotRecorded.length} already paid to the member (the money moved) but not yet recorded as complete`);
  if (held.length) parts.push(`${held.length} held because the system could not tell whether the money moved; nothing was sent twice`);
  if (waiting > 0) parts.push(`${waiting} waiting to be retried`);
  return mk("payout_recovery", label, held.length > 0 && oldestH > 2 ? "critical" : "warn",
    `${rows.length} group payout(s) pending over 30 min, oldest ${age(oldestH)}: ${parts.join("; ")}. The recovery job settles these from the ledger and never pays twice.`,
    now, "/money/transactions?status=pending", { whyItMatters: "Members expect to be paid exactly once and to see it.", customerMoney: paidNotRecorded.length ? "the member WAS paid; only the record is incomplete" : "no member has been paid yet for the held or waiting ones", needsAttention: "none unless it stays here after the next recovery runs (every 10 minutes); then investigate the oldest", alreadyDone: "recovery re-checks the ledger every 10 minutes", resolved: false },
    { count: rows.length, paidNotRecorded: paidNotRecorded.length, held: held.length, waiting, oldestHours: Math.round(oldestH) });
}

async function checkUncertainProviderOutcomes(now: Date): Promise<OpsCheck> {
  const label = "Provider outcomes still uncertain";
  // NO age limit anywhere: an uncertain payment stays counted until a properly evidenced terminal resolution. The count is exact (not capped at the rows listed).
  const [list, totalQ, dormantQ] = await Promise.all([
    supabase.from("transactions").select("id, transaction_type, total_amount, created_at, metadata").eq("status", "pending").contains("metadata", { providerOutcome: "unknown" }).order("created_at", { ascending: true }).limit(500),
    supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "pending").contains("metadata", { providerOutcome: "unknown" }),
    supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "pending").contains("metadata", { providerOutcome: "unknown", providerOutcomeAutomatedChecks: "dormant" }),
  ]);
  if (list.error || totalQ.error || dormantQ.error) return unknown("uncertain_outcomes", label, "Could not read uncertain provider outcomes.", "/system/operational-outcomes");
  const rows = list.data ?? []; const count = totalQ.count ?? rows.length; const dormant = dormantQ.count ?? 0;
  if (count === 0) return mk("uncertain_outcomes", label, "ok", "No payment is waiting on the provider's answer.", now, "/system/operational-outcomes", { whyItMatters: "An unknown outcome means the provider may or may not have delivered.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  const total = rows.reduce((n, r) => n + Number(r.total_amount ?? 0), 0); const oldestH = hoursSince(rows[0].created_at as string, now);
  const withEvidence = rows.filter(r => Array.isArray((r.metadata as Record<string, unknown> | null)?.operatorEvidence) && ((r.metadata as Record<string, unknown>).operatorEvidence as unknown[]).length > 0).length;
  const capNote = count > rows.length ? ` (the first ${rows.length} are listed)` : "";
  return mk("uncertain_outcomes", label, dormant > 0 || oldestH > 24 ? "critical" : "warn",
    `${count} payment(s)${capNote} worth about ${money(total)} were debited and the provider has not confirmed them, oldest ${age(oldestH)}. ${dormant > 0 ? `${dormant} of them are DORMANT: the system has stopped asking the provider after 30 days and they now need a person with the provider's evidence. ` : ""}${withEvidence > 0 ? `${withEvidence} already have evidence attached awaiting a second person's approval. ` : ""}None is refunded, completed or re-sent without the provider's answer or approved evidence.`,
    now, "/system/operational-outcomes", { whyItMatters: "Refunding or re-sending too early could pay twice or lose the customer's money; leaving it unresolved for ever leaves the customer without their money or their payment.", customerMoney: "debited and held; refunded only if the provider confirms it failed, or a second authorised person approves evidence that it did", needsAttention: dormant > 0 ? "for each dormant payment: get the provider's statement line or written confirmation, attach it as evidence, and have a DIFFERENT authorised person approve the resolution" : "if one stays here for over a day, ask the provider and resolve it from the dashboard", alreadyDone: "the provider is asked on a back-off schedule (2 minutes up to daily) for 30 days; the payment stays visible at any age", resolved: false }, { count, dormant, withEvidence, oldestHours: Math.round(oldestH) });
}

async function checkWebhookEvidence(now: Date): Promise<OpsCheck> {
  const label = "Provider notification evidence";
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const { data, error } = await supabase.from("system_events_aggregated").select("event_type, severity, created_at").in("event_type", ["webhook_evidence_not_recorded", "webhook_evidence_fallback_used", "webhook_refused_no_evidence"]).eq("status", "open").gte("created_at", since);
  if (error) return unknown("webhook_evidence", label, "Could not read evidence alerts.", "/system/health");
  const rows = data ?? [];
  const refused = rows.filter(r => r.event_type === "webhook_refused_no_evidence").length;
  if (rows.length === 0) {
    // "Nothing went wrong" is only a real finding if something arrived. Count the notifications in the window so an empty window is not presented as proof that evidence capture works.
    const seen = await supabase.from("provider_webhook_events").select("id", { count: "exact", head: true }).gte("received_at", since);
    if (seen.error) return unknown("webhook_evidence", label, "Could not count provider notifications, so evidence capture could not be judged.", "/system/health");
    const n = seen.count ?? 0;
    const plain = { whyItMatters: "If the provider later disputes what it sent, the original is kept.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true };
    if (n === 0) return mk("webhook_evidence", label, "ok", "No provider notification arrived in the last 7 days, so there was nothing to check. This is not evidence that evidence capture works under load: it only says no failure was recorded.", now, "/system/health", plain, { notificationsSeen: 0 });
    return mk("webhook_evidence", label, "ok", `All ${n} provider notification(s) in the last 7 days were recorded before being processed; no evidence failure was raised.`, now, "/system/health", plain, { notificationsSeen: n });
  }
  return mk("webhook_evidence", label, refused > 0 ? "critical" : "warn",
    refused > 0 ? `${refused} provider notification(s) were REFUSED because no evidence could be recorded. The provider may re-send them; if it does not, the money shows up later as a provider-only inflow in reconciliation. ${rows.length - refused} other evidence problem(s).` : `${rows.length} notification(s) could not be saved in the evidence table; the audit trail holds the evidence instead. Nothing was processed without evidence.`,
    now, "/system/health", { whyItMatters: "Evidence is what lets us answer a provider dispute.", customerMoney: refused > 0 ? "possibly delayed: a refused deposit notice is not credited until re-sent or reconciled" : "not affected", needsAttention: "find out why the evidence table was unwritable (database health), then acknowledge the alert", alreadyDone: refused > 0 ? "the callback was answered 503 so the provider can retry" : "the audit trail holds the same evidence", resolved: false }, { refused, total: rows.length });
}

async function checkOperatingFunds(now: Date): Promise<OpsCheck> {
  const label = "Company operating funds";
  let r; try { r = await getOperatingFundsReport({ now }); } catch { return unknown("operating_funds", label, "Could not read company operating funds.", "/money/settlement"); }
  if (!r.accountFound) return unknown("operating_funds", label, "The company operating account cannot be read: operating liquidity is not being monitored.", "/money/settlement");
  const status: CheckStatus = r.negative ? "critical" : r.below || r.obligationsExceedBalance ? "warn" : r.bufferConfigured ? "ok" : "warn";
  return mk("operating_funds", label, status, r.plain.join(" "), now, "/money/settlement", { whyItMatters: "Fees, refunds, rewards and administrative reversals are paid from the company's own account, never from customer money.", customerMoney: "separate; not part of this balance", needsAttention: r.bufferConfigured ? (r.below ? "top up the operating account through the two-approver funding route" : "nothing") : "decide the operating floor and the monthly optional-spending budget (founder decision D-MF-29); optional spending stays blocked until then", alreadyDone: "monitored every 30 minutes", resolved: status === "ok" }, { balance: r.balance, floor: r.floor, bufferConfigured: r.bufferConfigured, pendingObligations: r.pendingObligations, coverDays: r.coverDays, obligationsExceedBalance: r.obligationsExceedBalance, optionalSpending: { allowed: r.spend.discretionary.allowed, reason: r.spend.discretionary.reason, floorConfigured: r.spend.context?.floor_configured ?? false, budgetConfigured: r.spend.context?.budget_configured ?? false, budgetRemaining: r.spend.context?.budget_remaining ?? null, reservedOptional: r.spend.context?.reserved_discretionary ?? null } });
}

async function checkBankMirror(now: Date): Promise<OpsCheck> {
  const label = "Bank mirror (cash held at the provider)";
  let r; try { r = await getMirrorReport(); } catch { return unknown("bank_mirror", label, "Could not read the bank mirror.", "/reconciliation"); }
  const clean = r.unposted.count === 0 && r.openingBalance.established;
  return mk("bank_mirror", label, clean ? "ok" : "warn", r.plain.join(" "), now, "/reconciliation", { whyItMatters: "The mirror is how we will compare our books with the provider's real cash. It cannot be trusted without a verified opening balance.", customerMoney: "not affected: customer balances come from the customer ledger", needsAttention: r.openingBalance.established ? (r.unposted.count ? "none unless gaps persist; a debit the mirror cannot cover waits for the verified opening balance" : "nothing") : "record the verified opening balance once the real provider balance is known (D-MF-04)", alreadyDone: "missing mirror postings are retried every 30 minutes, never forced", resolved: clean }, { unposted: r.unposted, openingBalanceEstablished: r.openingBalance.established });
}

async function checkPendingThresholds(now: Date): Promise<OpsCheck> {
  const label = "Transactions past their alert time";
  let r; try { r = await runPendingTransactionEscalation({ now, record: false }); } catch { return unknown("pending_thresholds", label, "Could not measure pending ages.", "/money/transactions?status=pending"); }
  if (r.errors.length && r.overdue === 0) return unknown("pending_thresholds", label, `Could not measure pending ages: ${r.errors[0]}`, "/money/transactions?status=pending");
  if (r.overdue === 0) return mk("pending_thresholds", label, "ok", "No transaction has been pending past its alert time (transfers and withdrawals 24h, bills 4h, payouts 30 min, deposits 2h; provisional).", now, "/money/transactions?status=pending", { whyItMatters: "A payment pending too long may be stuck.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  const withLedger = r.byType.reduce((n, t) => n + t.withLedgerEntries, 0);
  return mk("pending_thresholds", label, r.escalated > 0 ? "critical" : "warn", `${r.overdue} transaction(s) are past their alert time (${r.byType.map(t => `${t.overdue} ${t.transactionType}`).join(", ")})${withLedger ? `; ${withLedger} already have money moved` : ""}. This is an alert only: nothing is failed, refunded or retried automatically.`,
    now, "/money/transactions?status=pending", { whyItMatters: "A payment pending too long may be stuck and the customer waiting.", customerMoney: withLedger ? "debited on some; see the transaction" : "not debited on the ones measured", needsAttention: "open the oldest of each type and decide with the provider's answer", alreadyDone: "staff are paged every 15 minutes while any remain", resolved: false }, { byType: r.byType, escalated: r.escalated });
}

async function checkIntegrityVerdict(now: Date): Promise<OpsCheck> {
  const label = "Money integrity (conservation, accounting, ageing)";
  // One shared computation per 30 s for simultaneous callers (see integrityReportShare.ts); the age shown is the report's own computation time, and a failure is never remembered.
  const shared = await getSharedIntegrityReport();
  const { data, error } = shared;
  now = shared.computedAt;
  if (error || !data) return unknown("money_integrity", label, "The money-integrity report could not be produced.", "/reconciliation");
  // The report's list is named needs_attention. If it is missing or not a list the report is NOT understood, and the answer is "unknown", never "clean": a missing key must not read as a healthy ledger.
  if (!Array.isArray(data.needs_attention)) return unknown("money_integrity", label, "The money-integrity report did not have the expected shape, so its result is not being trusted.", "/reconciliation");
  const blocking = data.needs_attention;
  if (blocking.length === 0) return mk("money_integrity", label, "ok", "Every money-integrity measure is clean: nothing created or lost, every success has its ledger entries, nothing overdue.", now, "/reconciliation", { whyItMatters: "This is the single check that every naira is accounted for.", customerMoney: "accounted for", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  return mk("money_integrity", label, "warn", `${blocking.length} integrity measure(s) need attention: ${blocking.slice(0, 6).join(", ")}${blocking.length > 6 ? ", ..." : ""}. Open the money-integrity report for the exact transactions; each is explained there.`, now, "/reconciliation", { whyItMatters: "A listed measure means a record disagrees with the ledger or something is overdue; it is not by itself proof of lost money.", customerMoney: "see the report: some entries are historical test data", needsAttention: "work through the report from the top", alreadyDone: "detection only; nothing is changed automatically", resolved: false }, { blocking, verdict: data.verdict });
}

async function checkReconciliationFindings(now: Date): Promise<OpsCheck> {
  const label = "Reconciliation findings";
  const { data, error } = await supabase.from("reconciliation_mismatches").select("issue_type, created_at").eq("resolved", false).limit(5000);
  if (error) return unknown("reconciliation_findings", label, "Could not read reconciliation findings.", null);
  const rows = (data ?? []) as Array<{ issue_type: string; created_at: string }>;
  if (rows.length === 0) return mk("reconciliation_findings", label, "ok", "No reconciliation finding is open.", now, null, { whyItMatters: "Open findings are differences between our records and another record that nobody has resolved.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  const by: Record<string, number> = {}; for (const r of rows) by[r.issue_type] = (by[r.issue_type] ?? 0) + 1;
  const oldest = rows.reduce((m, r) => (r.created_at < m ? r.created_at : m), rows[0].created_at);
  return mk("reconciliation_findings", label, "warn", `${rows.length} reconciliation finding(s) are still open (${Object.entries(by).map(([k, v]) => `${v} ${k.split("_").join(" ")}`).join(", ")}), the oldest from ${oldest.slice(0, 10)}. Each is individually reviewed; open means NOT resolved, even where the cause is understood.`, now, null,
    { whyItMatters: "A difference between our books and the provider or the mirror must never be hidden or netted away.", customerMoney: "not affected where the cause is the mock provider or the bank mirror; see each finding", needsAttention: "resolve each with evidence; the bank-mirror ones need a verified opening balance and the external-partner ones need the real provider balance", alreadyDone: "each open finding has been traced to its cause (docs/evidence)", resolved: false }, { open: rows.length, byKind: by });
}

async function checkNotificationQueue(now: Date): Promise<OpsCheck> {
  const label = "Notification queue";
  const stuckBefore = new Date(now.getTime() - 30 * 60_000).toISOString(); const since = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  const [q, dl] = await Promise.all([
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("status", "queued").lt("created_at", stuckBefore),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("status", "dead_letter").gte("created_at", since),
  ]);
  if (q.error || dl.error) return unknown("notification_queue", label, "Could not read the notification queue.", null);
  const stuck = q.count ?? 0, dead = dl.count ?? 0;
  if (stuck === 0 && dead === 0) return mk("notification_queue", label, "ok", "No notification has been queued for more than 30 minutes and none was dead-lettered in the last 48 hours.", now, null, { whyItMatters: "Customers are told about money movements by notification.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  return mk("notification_queue", label, stuck > 50 ? "critical" : "warn", `${stuck} notification(s) have been queued for more than 30 minutes and ${dead} were dead-lettered in the last 48 hours. Customers may not have been told about a money movement; the money itself is unaffected.`, now, null,
    { whyItMatters: "A customer who is not told about a payment may think it failed and retry.", customerMoney: "not affected", needsAttention: "check the notification worker and the push/SMS provider", alreadyDone: "the worker retries and escalates; a stuck money notification raises an alert", resolved: false }, { stuck, deadLettered48h: dead });
}

async function checkWithdrawalFees(now: Date): Promise<OpsCheck> {
  const label = "Withdrawal fees";
  let r; try { r = await findWithdrawalFeeExceptions({ now }); } catch { return unknown("withdrawal_fees", label, "Could not check withdrawal fees.", null); }
  if (!r.measured) return unknown("withdrawal_fees", label, `Could not check withdrawal fees: ${r.reason}`, null);
  const twice = r.exceptions.filter(e => e.problem === "fee_charged_twice").length; const owed = r.exceptions.filter(e => e.problem !== "fee_charged_twice").reduce((n, e) => n + e.feeExpected, 0);
  const plain = { whyItMatters: "A successful withdrawal must carry its fee exactly once: a missing fee is lost revenue, a double fee is money wrongly taken from a customer.", customerMoney: twice ? "a customer may have been charged the fee twice" : "not affected (a missing fee means the customer was charged less, not more)", needsAttention: r.exceptions.length ? "open each row; a missing fee needs a founder decision before any customer is charged (nothing is charged automatically); a double fee needs a refund through the normal reversal route" : "nothing for the measured ones", alreadyDone: "the fee is posted once, keyed to the withdrawal, and recovery never repeats it; this check only looks for the exceptions", resolved: false };
  const facts = { examined: r.examined, withFeeFacts: r.withFeeFacts, withoutFeeFacts: r.withoutFeeFacts, exceptions: r.exceptions.length };
  if (r.exceptions.length > 0) return mk("withdrawal_fees", label, twice ? "critical" : "warn", `${r.exceptions.length} successful withdrawal(s) in the last 14 days have a fee problem: ${r.exceptions.filter(e => e.problem === "fee_missing").length} fee missing, ${twice} charged twice, ${r.exceptions.filter(e => e.problem === "fee_not_posted").length} recorded but not posted to the ledger. Fees owed and not collected: ${money(owed)}. Nothing was charged or corrected automatically.`, now, null, plain, facts);
  if (r.withoutFeeFacts > 0) return mk("withdrawal_fees", label, "warn", `No fee problem among the ${r.withFeeFacts} withdrawal(s) that recorded their fee, but ${r.withoutFeeFacts} older withdrawal(s) in the window never recorded their fee facts, so they cannot be judged.`, now, null, plain, facts);
  if (r.examined === 0) return mk("withdrawal_fees", label, "ok", "No successful withdrawal in the last 14 days, so there was nothing to check. This is not evidence that fees work: it only says no withdrawal needed judging.", now, null, { ...plain, needsAttention: "nothing", resolved: true }, facts);
  return mk("withdrawal_fees", label, "ok", `All ${r.examined} successful withdrawal(s) in the last 14 days carry their fee exactly once (or had no fee due).`, now, null, { ...plain, needsAttention: "nothing", resolved: true }, facts);
}

async function checkLiquidityEvents(now: Date): Promise<OpsCheck> {
  const label = "Liquidity events for payments sent";
  let r; try { r = await findMissingLiquidityEvents({ now }); } catch { return unknown("liquidity_events", label, "Could not check liquidity events.", null); }
  if (!r.measured) return unknown("liquidity_events", label, `Could not check liquidity events: ${r.reason}`, null);
  const plain = { whyItMatters: "Every payment that leaves the provider account must be reflected in the liquidity record and the bank mirror, or the company cannot tell how much cash it really has.", customerMoney: "not affected: customer balances come from the customer ledger", needsAttention: r.exceptions.length ? "open each row and confirm with the engineering owner before any liquidity record is added; nothing is posted automatically" : "nothing", alreadyDone: "the event is written when a payment is confirmed; this check only looks for gaps", resolved: false };
  if (r.examined === 0) return mk("liquidity_events", label, "ok", "No successful payment was sent in the last 14 days, so there was nothing to check. This is not evidence that liquidity events are recorded.", now, null, { ...plain, needsAttention: "nothing", resolved: true }, { examined: 0 });
  if (r.exceptions.length === 0) return mk("liquidity_events", label, "ok", `All ${r.examined} successful payment(s) sent in the last 14 days have exactly one liquidity event.`, now, null, { ...plain, needsAttention: "nothing", resolved: true }, { examined: r.examined });
  const dup = r.exceptions.filter(e => e.problem === "liquidity_event_duplicated").length;
  return mk("liquidity_events", label, "warn", `${r.exceptions.length} successful payment(s) in the last 14 days have a liquidity-event problem: ${r.exceptions.length - dup} missing (${money(r.missingTotal)} not reflected in the provider-cash record), ${dup} duplicated. Nothing was posted or corrected automatically.`, now, null, plain, { examined: r.examined, exceptions: r.exceptions.length, missingTotal: r.missingTotal });
}

async function checkBackupReadiness(now: Date): Promise<OpsCheck> {
  return { key: "backup_readiness", group: "money", label: "Backups and restore readiness", status: "unknown", summary: "Cannot be measured from inside the application: the hosting provider's backup and point-in-time-recovery settings are not visible here, so this is NOT shown as healthy. A restore drill has been rehearsed on a local copy; the hosted configuration is unverified (decision D-S1-01).", asOf: now.toISOString(), link: "/money/controls/backup_readiness",
    details: { whyItMatters: "Without a restorable backup a database failure could lose financial records.", customerMoney: "unknown until a hosted backup is verified", needsAttention: "enable backups and point-in-time recovery on the production plan, then run and record a restore drill", alreadyDone: "the restore procedure was rehearsed against a throwaway database", resolved: false } };
}

async function checkAuditActivity(now: Date): Promise<OpsCheck> {
  const label = "Audit trail health";
  const { count, error } = await supabase.from("evidence_capture_failures").select("id", { count: "exact", head: true });
  if (error) return unknown("audit_activity", label, "Could not read the audit failure record.", null);
  const failures = count ?? 0;
  if (failures === 0) return mk("audit_activity", label, "ok", "No audit record has failed to be written.", now, null, { whyItMatters: "Every money action must have a permanent record of who did what.", customerMoney: "not affected", needsAttention: "nothing", alreadyDone: "-", resolved: true });
  return mk("audit_activity", label, "warn", `${failures} audit write failure(s) are on record. Money actions that REQUIRE an audit record are refused when it cannot be written; the others are kept here for review.`, now, null, { whyItMatters: "A gap in the audit trail weakens the explanation of what happened.", customerMoney: "not affected", needsAttention: "review the recorded failures and the database health", alreadyDone: "required-audit actions are blocked while the trail is unavailable", resolved: false }, { failures });
}

/** One check only (the drill-down uses this so it never computes the other eleven). */
export async function buildMoneyControlCheck(key: string, now: Date = new Date()): Promise<OpsCheck | null> {
  const fns: Record<string, [string, () => Promise<OpsCheck>]> = {
    money_integrity: ["Money integrity", () => checkIntegrityVerdict(now)], held_deposits: ["Deposits held for review", () => checkHeldDeposits(now)], payout_recovery: ["Group payouts awaiting recovery", () => checkPayoutsAwaitingRecovery(now)],
    uncertain_outcomes: ["Provider outcomes uncertain", () => checkUncertainProviderOutcomes(now)], pending_thresholds: ["Transactions past their alert time", () => checkPendingThresholds(now)], webhook_evidence: ["Provider notification evidence", () => checkWebhookEvidence(now)],
    operating_funds: ["Company operating funds", () => checkOperatingFunds(now)], bank_mirror: ["Bank mirror", () => checkBankMirror(now)], reconciliation_findings: ["Reconciliation findings", () => checkReconciliationFindings(now)],
    notification_queue: ["Notification queue", () => checkNotificationQueue(now)], backup_readiness: ["Backups and restore readiness", () => checkBackupReadiness(now)], audit_activity: ["Audit trail health", () => checkAuditActivity(now)],
    withdrawal_fees: ["Withdrawal fees", () => checkWithdrawalFees(now)], liquidity_events: ["Liquidity events for payments sent", () => checkLiquidityEvents(now)],
  };
  const entry = fns[key]; if (!entry) return null;
  try { return await entry[1](); } catch { return unknown(key, entry[0], "This check failed to run, so its state is unknown.", null); }
}

export async function buildMoneyControlChecks(now: Date = new Date()): Promise<OpsCheck[]> {
  const run = async (f: () => Promise<OpsCheck>, key: string, label: string): Promise<OpsCheck> => { try { return await f(); } catch { return unknown(key, label, "This check failed to run, so its state is unknown.", null); } };
  return Promise.all([
    run(() => checkIntegrityVerdict(now), "money_integrity", "Money integrity"), run(() => checkHeldDeposits(now), "held_deposits", "Deposits held for review"),
    run(() => checkPayoutsAwaitingRecovery(now), "payout_recovery", "Group payouts awaiting recovery"), run(() => checkUncertainProviderOutcomes(now), "uncertain_outcomes", "Provider outcomes uncertain"),
    run(() => checkPendingThresholds(now), "pending_thresholds", "Transactions past their alert time"), run(() => checkWebhookEvidence(now), "webhook_evidence", "Provider notification evidence"),
    run(() => checkOperatingFunds(now), "operating_funds", "Company operating funds"), run(() => checkBankMirror(now), "bank_mirror", "Bank mirror"),
    run(() => checkReconciliationFindings(now), "reconciliation_findings", "Reconciliation findings"), run(() => checkNotificationQueue(now), "notification_queue", "Notification queue"),
    run(() => checkBackupReadiness(now), "backup_readiness", "Backups and restore readiness"), run(() => checkAuditActivity(now), "audit_activity", "Audit trail health"),
    run(() => checkWithdrawalFees(now), "withdrawal_fees", "Withdrawal fees"), run(() => checkLiquidityEvents(now), "liquidity_events", "Liquidity events for payments sent"),
  ]);
}
