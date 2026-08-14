import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { computeFinancialIdentity } from "../../src/lib/financialIdentity";

// Task 31: confirms the documented evidence_reference -> {table}_history
// reconstruction pattern actually works against the real BEFORE UPDATE
// history triggers (20260916/20260917 migrations) — not just a design
// claim. Real Supabase, no mocking.

describe("evidence_reference point-in-time reconstruction via *_history", () => {
  it("an evidence row's reference can be resolved to the exact capacity_metrics state as of when it was recorded", async () => {
    const user = await createTestUser(`fid-history-${Date.now()}`, { withPhone: true });
    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();

    await supabase.from("capacity_metrics").insert({
      user_id: user.userId, window_type: "30_day", window_start: windowStart, window_end: now, capacity_score: 0.5,
    });

    // First identity computation — evidence_reference points at capacity_metrics's CURRENT row while capacity_score=0.5.
    await computeFinancialIdentity(user.userId, "test");
    const { data: firstEvidence } = await supabase
      .from("financial_identity_evidence")
      .select("evidence_reference, recorded_at")
      .eq("user_id", user.userId)
      .eq("evidence_type", "capacity_signal")
      .order("recorded_at", { ascending: false })
      .limit(1)
      .single();
    const referencedId = firstEvidence!.evidence_reference;
    const recordedAt = firstEvidence!.recorded_at;

    // Now capacity_metrics is updated (score changes) — this fires the real
    // BEFORE UPDATE history trigger, writing the OLD (0.5) state into
    // capacity_metrics_history before the new value lands on the live row.
    await supabase.from("capacity_metrics").update({ capacity_score: 0.9 }).eq("id", referencedId);

    // The live row no longer reflects what the evidence was actually based on.
    const { data: liveRow } = await supabase.from("capacity_metrics").select("capacity_score").eq("id", referencedId).single();
    expect(Number(liveRow!.capacity_score)).toBe(0.9);

    // Reconstruction: join capacity_metrics_history on the SAME id, bounded
    // by valid_from <= recorded_at <= valid_to, recovers the ORIGINAL 0.5.
    const { data: historyRow, error: historyErr } = await supabase
      .from("capacity_metrics_history")
      .select("capacity_score, valid_from, valid_to")
      .eq("id", referencedId)
      .lte("valid_from", recordedAt)
      .gt("valid_to", recordedAt)
      .maybeSingle();

    if (historyErr) throw new Error(`History reconstruction query failed: ${historyErr.message}`);
    expect(historyRow).toBeTruthy();
    expect(Number(historyRow!.capacity_score)).toBe(0.5); // recovers the state as of when the evidence was recorded, not the current live value
  });
});
