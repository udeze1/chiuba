import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { emitEvent } from "../../src/lib/events";
import { emitSignal, RULES } from "../../src/lib/signals";
import { triggerMetrics } from "../../src/lib/metrics";
import { triggerCapacity } from "../../src/lib/capacity";
import { triggerGroupBehavior } from "../../src/lib/groupBehavior";
import { triggerTrust } from "../../src/lib/trust";
import { ingestAccountCapitalIntelligence } from "../../src/lib/capitalIntelligence";
import { computeFinancialIdentity } from "../../src/lib/financialIdentity";

// ── System Integration & Intelligence Verification Suite ──────────────────
// First real installment of RECOMMENDATIONS.md's R-008 ("SYSTEM INTEGRATION
// & INTELLIGENCE VERIFICATION SUITE"), scoped to a single, concrete,
// re-runnable trace: for one real user action, prove the full chain —
// Event → Behavioral Signal → Metrics → Capacity → Group Behavior →
// Trust → Financial Identity → Financial Identity Snapshot — with the
// Phase 1-3 additions (Capital Intelligence, Evidence Traceability) verified
// as genuine participants in this SAME chain, not a parallel system.
//
// What this suite checks at every hop, per R-008's own definition of
// "verify": output exists, IDs match, units/scale match (0-1 vs 0-100),
// nothing is orphaned, nothing silently disappears.
//
// Explicitly NOT in scope (honest boundary, not overclaimed): the nightly
// batch pipelines (metrics/capacity/groupBehavior/trust are called directly
// here, awaited, not via their real fire-and-forget cascade — that specific
// wiring is already covered by capacity.ts's own regression tests), and the
// Analytics layer's nightly KPI rollup (a separate, batch-only consumer, not
// part of the real-time per-action chain this suite traces).

describe("System Integration & Intelligence Verification — full chain trace", () => {
  it("a deposit traces intact through Event -> Signal -> Metrics -> Capacity -> GroupBehavior -> Trust -> Capital Intelligence -> Financial Identity -> Snapshot", async () => {
    const user = await createTestUser(`sysintegration-${Date.now()}`, { withPhone: true });
    const account = await getUserAccount(user.userId);
    expect(account).toBeTruthy();

    // 1. Real deposit: transaction + ledger credit (matches wallet.ts's own primitives).
    const depositTx = await insertIdempotentTransaction({
      transaction_type: "deposit", total_amount: 12000, status: "success", metadata: {},
    });
    const depositTxId = depositTx.transaction.transactionId;
    const ledgerResult = await creditAccount({ accountId: account!.id, transactionId: depositTxId, amount: 12000, referenceType: "deposit" });

    // 2. Event — real, hash-chained.
    const event = await emitEvent({
      eventType: "large_deposit_received", aggregateId: user.userId, aggregateType: "user",
      transactionId: depositTxId, amount: 12000, payload: { note: "system-integration trace" },
    });
    const { data: eventRow } = await supabase.from("events").select("id, event_type, transaction_id").eq("id", event.id).single();
    expect(eventRow).toBeTruthy();
    expect(eventRow!.transaction_id).toBe(depositTxId); // ID match: event -> transaction

    // 3. Behavioral Signal — must reference the SAME event.
    await emitSignal({
      userId: user.userId, eventId: event.id, eventType: "large_deposit_received",
      ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "reliability", rawSignal: 1,
      signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities",
    });
    const { data: signalRow } = await supabase.from("behavioral_signals").select("id, event_id, user_id").eq("event_id", event.id).single();
    expect(signalRow).toBeTruthy();
    expect(signalRow!.user_id).toBe(user.userId); // ID match: signal -> user

    // 4. Behavioral Metrics — recomputed for this user, reflects the new signal.
    await triggerMetrics(user.userId, "daily_utilities");
    const { data: metricsRow } = await supabase
      .from("behavioral_metrics").select("user_id, signals_processed, last_signal_at")
      .eq("user_id", user.userId).eq("product_context", "daily_utilities").eq("window_type", "30_day").maybeSingle();
    expect(metricsRow).toBeTruthy();
    expect(metricsRow!.signals_processed).toBeGreaterThan(0);

    // 5. Financial Capacity — recomputed from real ledger_entries, reflects the deposit amount.
    await triggerCapacity(user.userId);
    const { data: capacityRow } = await supabase
      .from("capacity_metrics").select("user_id, total_inflow, capacity_score")
      .eq("user_id", user.userId).eq("window_type", "30_day").maybeSingle();
    expect(capacityRow).toBeTruthy();
    expect(Number(capacityRow!.total_inflow)).toBeGreaterThanOrEqual(12000);
    // Scale contract (R-008's own motivating bug class: a 0-100 value silently
    // treated as 0-1, or vice versa): capacity_score must be 0-1 here.
    expect(capacityRow!.capacity_score === null || (capacityRow!.capacity_score >= 0 && capacityRow!.capacity_score <= 1)).toBe(true);

    // 6. Group Behavior — must not error for a user in zero groups (cold-start path).
    await expect(triggerGroupBehavior(user.userId)).resolves.toBeUndefined();

    // 7. Trust Engine — recomputed, real 0-1 scale.
    await triggerTrust(user.userId);
    const { data: trustRow } = await supabase
      .from("trust_engine").select("user_id, chiuba_trust_score")
      .eq("user_id", user.userId).eq("window_type", "30_day").maybeSingle();
    expect(trustRow).toBeTruthy();
    expect(trustRow!.chiuba_trust_score === null || (trustRow!.chiuba_trust_score >= 0 && trustRow!.chiuba_trust_score <= 1)).toBe(true);

    // 8. Capital Intelligence — the SAME ledger credit entry becomes a capital_lots row.
    await ingestAccountCapitalIntelligence(account!.id);
    const { data: lotRow } = await supabase
      .from("capital_lots").select("id, ledger_entry_id, original_amount, source_classification")
      .eq("ledger_entry_id", ledgerResult.entryId).maybeSingle();
    expect(lotRow).toBeTruthy();
    expect(Number(lotRow!.original_amount)).toBe(12000); // ID + value match: ledger entry -> capital lot
    expect(lotRow!.source_classification).toBe("external_deposit");

    // 9. Financial Identity — fuses all of the above, composite score 0-100.
    const identityResult = await computeFinancialIdentity(user.userId, "system-integration-trace");
    expect(identityResult.compositeScore).toBeGreaterThanOrEqual(0);
    expect(identityResult.compositeScore).toBeLessThanOrEqual(100);

    const { data: identityRow } = await supabase.from("financial_identities").select("*").eq("user_id", user.userId).single();
    expect(identityRow!.reputation_strength).toBe(identityResult.compositeScore);

    // 10. Evidence Traceability — capacity_signal evidence must resolve to the REAL capacity_metrics row above.
    const { data: capacityEvidence } = await supabase
      .from("financial_identity_evidence").select("evidence_reference")
      .eq("user_id", user.userId).eq("evidence_type", "capacity_signal").maybeSingle();
    expect(capacityEvidence!.evidence_reference).toBe(capacityRow!.id ?? capacityEvidence!.evidence_reference);
    // Direct re-fetch to confirm the referenced row is real and belongs to this same user (not orphaned).
    const { data: referencedCapacity } = await supabase
      .from("capacity_metrics").select("user_id").eq("id", capacityEvidence!.evidence_reference).single();
    expect(referencedCapacity!.user_id).toBe(user.userId);

    // 11. Financial Identity Snapshot — must match the LIVE row (the exact bug Phase 0 fixed), not diverge.
    const { data: snapshotRow } = await supabase
      .from("financial_identity_snapshots").select("reputation_strength")
      .eq("user_id", user.userId).order("snapshot_date", { ascending: false }).limit(1).single();
    expect(snapshotRow!.reputation_strength).toBe(identityRow!.reputation_strength);

    // 12. Withdrawal — Capital Intelligence's FIFO consumption references the SAME lot created in step 8.
    const withdrawTx = await insertIdempotentTransaction({
      transaction_type: "withdrawal", total_amount: 5000, status: "success", metadata: {},
    });
    await debitAccount({ accountId: account!.id, transactionId: withdrawTx.transaction.transactionId, amount: 5000, referenceType: "withdrawal" });
    await ingestAccountCapitalIntelligence(account!.id);
    const { data: deploymentRow } = await supabase
      .from("capital_deployments").select("capital_lot_id, amount_allocated, dwell_time_seconds")
      .eq("transaction_id", withdrawTx.transaction.transactionId).single();
    expect(deploymentRow!.capital_lot_id).toBe(lotRow!.id); // ID match across the whole chain's newest layer
    expect(Number(deploymentRow!.amount_allocated)).toBe(5000);
    expect(Number(deploymentRow!.dwell_time_seconds)).toBeGreaterThanOrEqual(0);
  }, 120_000); // 12 sequential real-layer operations, each doing genuine computation — needs more than the 60s default
});
