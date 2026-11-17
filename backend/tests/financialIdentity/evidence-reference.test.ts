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


type AnyDb = { from: (t: string) => any };
const db = supabase as unknown as AnyDb;

// Wait until this user's background metric recompute has gone quiet: trust_engine row exists and behavioral/capacity/trust rows are unchanged across two polls 1s apart.
async function settleMetrics(userId: string): Promise<void> {
  const snap = async () => {
    const out: string[] = [];
    for (const t of ["behavioral_metrics", "capacity_metrics", "trust_engine"]) {
      const { data } = await db.from(t).select("id,updated_at").eq("user_id", userId).order("updated_at", { ascending: false });
      out.push(JSON.stringify(data ?? []));
    }
    return out.join("|");
  };
  const deadline = Date.now() + 30_000;
  let prev = "";
  while (Date.now() < deadline) {
    const cur = await snap();
    if (cur === prev && cur.includes('"id"')) return;
    prev = cur;
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error("Background metric recompute did not settle within 30s");
}

// Set the known fixture values on the (possibly recompute-created) row for this key, or insert it; returns the row id.
async function seedRow(table: string, key: Record<string, string>, values: Record<string, unknown>): Promise<{ id: string }> {
  let q = db.from(table).select("id");
  for (const [k, v] of Object.entries(key)) q = q.eq(k, v);
  const { data: existing, error: selErr } = await q.limit(1).maybeSingle();
  if (selErr) throw new Error(`Fixture setup failed (${table} lookup): ${selErr.message}`);
  if (existing) {
    const { error } = await db.from(table).update(values).eq("id", existing.id);
    if (error) throw new Error(`Fixture setup failed (${table} update): ${error.message}`);
    return { id: existing.id };
  }
  const { data, error } = await db.from(table).insert({ ...key, ...values }).select("id").single();
  if (error) throw new Error(`Fixture setup failed (${table}): ${error.message}`);
  return { id: data.id };
}

describe("Financial Identity — evidence_reference traceability", () => {
  it("each evidence row's reference resolves to the exact source row that produced its value", async () => {
    const user = await createTestUser(`fid-evidence-${Date.now()}`, { withPhone: true });
    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();

    // emitSignal fires triggerMetrics WITHOUT awaiting it: a background recompute rewrites this user's behavioral/capacity/trust rows ~0.2-0.5s later.
    // Seeding first and emitting after made the test depend on whether computeFinancialIdentity read before or after that recompute (failed ~2 in 8 runs; proven 2026-11-12:
    // the seeded trust score 0.65 became 0.12 and the seeded behavioral row was replaced). So: emit first, wait for the recompute to go quiet, then set the known values.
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
    await settleMetrics(user.userId);

    const behavioralRow = await seedRow("behavioral_metrics", { user_id: user.userId, product_context: "combined", window_type: "30_day" }, {
        user_id: user.userId, product_context: "combined", window_type: "30_day",
        window_start: windowStart, window_end: now,
        consistency_score: 0.7, recovery_score: 0.6, predictability_score: 0.5, stability_score: 0.4,
      });

    const capacityRow = await seedRow("capacity_metrics", { user_id: user.userId, window_type: "30_day" }, { user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, capacity_score: 0.8 });

    const trustRow = await seedRow("trust_engine", { user_id: user.userId, window_type: "30_day" }, { user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, chiuba_trust_score: 0.65, trust_band: "trusted" });

    const gbmRow = await seedRow("group_behavior_metrics", { user_id: user.userId, window_type: "lifetime" }, {
        user_id: user.userId, window_type: "lifetime", window_start: windowStart, window_end: now,
        group_behavior_score: 0.75, contribution_timing_score: 0.9, renewal_rate: 0.5, circles_completed: 2, groups_joined: 2,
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

    expect(byType.get("trust_score_input")).toBe(trustRow.id);
    expect(byType.get("capacity_signal")).toBe(capacityRow.id);
    expect(byType.get("streak_record")).toBe(behavioralRow.id);
    expect(byType.get("recovery_event")).toBe(behavioralRow.id);
    expect(byType.get("contribution_pattern")).toBe(gbmRow.id);
    expect(byType.get("payout_behavior")).toBe(gbmRow.id);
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
