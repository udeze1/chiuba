import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { computeFinancialIdentity } from "../../src/lib/financialIdentity";

// Regression test for the reputation_strength semantic-mismatch fix
// (financialIdentity.ts): financial_identity_snapshots.reputation_strength
// used to store the raw behavioral-only sub-score under the same field name
// financial_identities.reputation_strength uses for the full weighted
// composite score (trust 30% + behavioral 25% + capacity 25% + group 20%).
// Real Supabase, no mocking — same convention as the rest of this suite.
//
// The fixture seeds ONLY capacity_metrics with a nonzero score, leaving
// behavioral_metrics/trust_engine/group_behavior_metrics absent for this
// user. That makes the pre-fix bug observable: behavioralScore is 0 (no
// behavioral_metrics row), while compositeScore is nonzero (capacity
// contributes 25% weight) — so a regression back to writing behavioralScore
// into the snapshot would show up as a snapshot reputation_strength of 0,
// diverging from the live identity's nonzero value.

describe("Financial Identity — reputation_strength snapshot/live parity", () => {
  it("writes the same reputation_strength to financial_identity_snapshots as to financial_identities", async () => {
    const user = await createTestUser(`fid-rep-${Date.now()}`, { withPhone: true });

    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - 30 * 86400000).toISOString();

    const { error: capacityError } = await supabase.from("capacity_metrics").insert({
      user_id: user.userId,
      window_type: "30_day",
      window_start: windowStart,
      window_end: now,
      capacity_score: 0.8,
    });
    if (capacityError) throw new Error(`Fixture setup failed: ${capacityError.message}`);

    const result = await computeFinancialIdentity(user.userId, "test");

    // Sanity check on the fixture itself: composite must actually differ
    // from a behavioral-only score (0, since no behavioral_metrics row
    // exists) for this test to be able to catch a regression at all.
    expect(result.compositeScore).toBeGreaterThan(0);

    const { data: liveIdentity, error: liveError } = await supabase
      .from("financial_identities")
      .select("reputation_strength")
      .eq("user_id", user.userId)
      .single();
    if (liveError || !liveIdentity) throw new Error(`Failed to read live identity: ${liveError?.message}`);

    const { data: snapshot, error: snapshotError } = await supabase
      .from("financial_identity_snapshots")
      .select("reputation_strength")
      .eq("user_id", user.userId)
      .order("snapshot_date", { ascending: false })
      .limit(1)
      .single();
    if (snapshotError || !snapshot) throw new Error(`Failed to read snapshot: ${snapshotError?.message}`);

    expect(liveIdentity.reputation_strength).toBe(result.compositeScore);
    expect(snapshot.reputation_strength).toBe(liveIdentity.reputation_strength);
  });
});
