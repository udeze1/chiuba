import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { computeFinancialIdentity } from "../../src/lib/financialIdentity";
import { emitEvent } from "../../src/lib/events";
import { emitSignal, RULES } from "../../src/lib/signals";

// Phase 3 (Tasks 26-32): evidence_reference wiring. Real Supabase, no mocking.
// Seeds behavioral_metrics/capacity_metrics/trust_engine/group_behavior_metrics
// directly (same fixture pattern as the Phase 0 reputation-strength test) so
// every evidence type's reference can be checked against a known source row.

describe("Financial Identity — evidence_reference traceability", () => {
  it("each evidence row's reference resolves to the exact source row that produced its value", async () => {
    const user = await createTestUser(`fid-evidence-${Date.now()}`, { withPhone: true });
    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();

    const { data: behavioralRow, error: behavioralErr } = await supabase
      .from("behavioral_metrics")
      .insert({
        user_id: user.userId, product_context: "combined", window_type: "30_day",
        window_start: windowStart, window_end: now,
        consistency_score: 0.7, recovery_score: 0.6, predictability_score: 0.5, stability_score: 0.4,
      })
      .select("id")
      .single();
    if (behavioralErr) throw new Error(`Fixture setup failed (behavioral_metrics): ${behavioralErr.message}`);

    const { data: capacityRow, error: capacityErr } = await supabase
      .from("capacity_metrics")
      .insert({ user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, capacity_score: 0.8 })
      .select("id")
      .single();
    if (capacityErr) throw new Error(`Fixture setup failed (capacity_metrics): ${capacityErr.message}`);

    const { data: trustRow, error: trustErr } = await supabase
      .from("trust_engine")
      .insert({ user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, chiuba_trust_score: 0.65, trust_band: "trusted" })
      .select("id")
      .single();
    if (trustErr) throw new Error(`Fixture setup failed (trust_engine): ${trustErr.message}`);

    const { data: gbmRow, error: gbmErr } = await (supabase as unknown as { from: (t: string) => any }).from("group_behavior_metrics")
      .insert({
        user_id: user.userId, window_type: "lifetime", window_start: windowStart, window_end: now,
        group_behavior_score: 0.75, contribution_timing_score: 0.9, renewal_rate: 0.5, circles_completed: 2, groups_joined: 2,
      })
      .select("id")
      .single();
    if (gbmErr) throw new Error(`Fixture setup failed (group_behavior_metrics): ${gbmErr.message}`);

    // A real behavioral_signals row via the actual production write path
    // (emitSignal) — this auto-computes user_default_rate/utility_failure_rate
    // from real transaction history rather than requiring every NOT NULL/FK
    // field (event_id, rule_id, ...) to be hand-satisfied on a raw insert.
    const event = await emitEvent({
      eventType: "large_deposit_received", aggregateId: user.userId, aggregateType: "user",
      payload: { note: "evidence-reference fixture" },
    });
    await emitSignal({
      userId: user.userId, eventId: event.id, eventType: "large_deposit_received",
      ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "reliability", rawSignal: 1,
      signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities",
    });
    // emitSignal auto-computes user_default_rate/utility_failure_rate from
    // real transaction history, which is empty for this fresh user (both
    // would land as 0/null) — force known, non-zero values afterward so the
    // evidence_reference assertions below are deterministic. The row itself
    // (id, event_id, rule_id, and every other constraint) is the real one
    // emitSignal produced.
    const { data: signalRow, error: signalErr } = await supabase
      .from("behavioral_signals")
      .update({ user_default_rate: 0.1, utility_failure_rate: 0.05 })
      .eq("event_id", event.id)
      .select("id")
      .single();
    if (signalErr) throw new Error(`Fixture setup failed (behavioral_signals): ${signalErr.message}`);

    const result = await computeFinancialIdentity(user.userId, "test");
    expect(result.compositeScore).toBeGreaterThan(0);

    const { data: evidence, error: evidenceErr } = await supabase
      .from("financial_identity_evidence")
      .select("evidence_type, evidence_reference")
      .eq("user_id", user.userId);
    if (evidenceErr) throw new Error(evidenceErr.message);

    const byType = new Map(evidence!.map(e => [e.evidence_type, e.evidence_reference]));

    expect(byType.get("trust_score_input")).toBe(trustRow!.id);
    expect(byType.get("capacity_signal")).toBe(capacityRow!.id);
    expect(byType.get("streak_record")).toBe(behavioralRow!.id);
    expect(byType.get("recovery_event")).toBe(behavioralRow!.id);
    expect(byType.get("contribution_pattern")).toBe(gbmRow!.id);
    expect(byType.get("payout_behavior")).toBe(gbmRow!.id);
    expect(byType.get("default_event")).toBe(signalRow!.id);
    expect(byType.get("utility_usage")).toBe(signalRow!.id);

    // group_completion is a genuine aggregate across many groups — must stay null.
    expect(byType.get("group_completion")).toBeNull();
  });

  it("does not change compositeScore/identityClass/trajectory output (regression guard)", async () => {
    const user = await createTestUser(`fid-evidence-regress-${Date.now()}`, { withPhone: true });
    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();
    await supabase.from("capacity_metrics").insert({ user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, capacity_score: 0.5 });

    const result = await computeFinancialIdentity(user.userId, "test");
    const { data: identity } = await supabase.from("financial_identities").select("identity_class, trajectory, reputation_strength").eq("user_id", user.userId).single();

    expect(identity!.reputation_strength).toBe(result.compositeScore);
    expect(identity!.identity_class).toBe(result.identityClass);
    expect(identity!.trajectory).toBe(result.trajectory);
  });
});
