import { describe, it, expect, vi } from "vitest";

// Stage 3B R1 (I-15): an obligation already recorded as RECOVERED in the baseline snapshot keeps its original miss. ISOLATED (verification levels 1-2): pure classification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { classifyAll, classifyObligation, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { summariseObligations } from "../../src/lib/groupObligationEvidence";
import { compareLegacyCounters } from "../../src/lib/legacyCounterComparison";

let seq = 0;
const DUE = "2026-10-01T08:00:00Z", GRACE = "2026-10-04T08:00:00Z";
const ev = (o: Partial<ObligationEventRow> & { event_type: string; obligation_id: string }): ObligationEventRow => ({
  seq: ++seq, group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: DUE, grace_ends_at: GRACE,
  payment_at_ledger: null, transaction_id: null, recovers_seq: null, detail: {}, ...o,
});
const baseline = (id: string, status: string, o: Partial<ObligationEventRow> = {}) => ev({ obligation_id: id, event_type: "baseline", provenance: "baseline", to_status: status, ...o });

describe("a baseline obligation recorded as recovered is a recovered obligation with an original default", () => {
  it("is classified recovered, keeps originalDefault and personalDefault, and says its miss and recovery times are unknown", () => {
    const c = classifyObligation([baseline("a", "recovered")]);
    expect(c).toMatchObject({ cls: "recovered", originalDefault: true, personalDefault: true, assessable: true });
    expect(c.flags).toEqual(expect.arrayContaining(["baseline_recovered_miss", "miss_time_unknown", "recovery_time_unknown", "baseline_origin"]));
    expect(c.missedEventSeq).toBeNull(); expect(c.recoveredEventSeq).toBeNull(); expect(c.recoveryDaysAfterGrace).toBeNull();
  });
  it("an approved exemption still removes only the PERSONAL default; the original default stays", () => {
    const c = classifyObligation([baseline("a", "recovered")], [{ obligation_id: "a", cause: "provider_failure", note: "n", recorded_at: "2026-10-20T00:00:00Z" }]);
    expect(c).toMatchObject({ cls: "recovered", originalDefault: true, personalDefault: false });
  });
  it("the previous misreading is gone: it is no longer 'paid with unknown timing' (unknown_timing / assessable false / originalDefault false)", () => {
    const c = classifyObligation([baseline("a", "recovered")]);
    expect(c.cls).not.toBe("unknown_timing"); expect(c.originalDefault).toBe(true); expect(c.flags).not.toContain("no_ledger_payment_time");
  });
  it("the obligation is counted once everywhere: one recovered, one original default, one fulfilled; a duplicated baseline row does not double it", () => {
    const rows = [baseline("a", "recovered"), baseline("a", "recovered"), baseline("b", "paid_on_time", { payment_at_ledger: "2026-10-01T08:00:00Z" }), baseline("c", "missed")];
    const classified = classifyAll(rows);
    expect(classified).toHaveLength(3);
    const s = summariseObligations(classified);
    expect(s.totalObligations).toBe(3); expect(s.counts).toMatchObject({ recovered: 1, missedUnrecovered: 1 });
    expect(s.rates.originalDefault).toMatchObject({ numerator: 2, denominator: 3 }); expect(s.rates.fulfilled).toMatchObject({ numerator: 2, denominator: 3 });
  });
  it("the counter comparison now agrees with the evidence for a baseline recovery instead of reporting the counter 'ahead'", () => {
    const classified = classifyAll([baseline("a", "recovered")]);
    const r = compareLegacyCounters({ made: 1, missed: 1 }, classified);
    expect(r.evidence).toMatchObject({ originalDefaults: 1, recoveredDefaults: 1, derivedMade: 1 });
    expect(r.disagreements.map(d => d.code)).not.toContain("counter_ahead_of_evidence");
  });
});

describe("nothing else about baseline classification changed", () => {
  it("a baseline paid row, a baseline missed row, a baseline pending row and a live recovery behave exactly as before", () => {
    expect(classifyObligation([baseline("p", "paid_on_time")])).toMatchObject({ cls: "unknown_timing", originalDefault: false });      // paid, but no ledger time in a snapshot: timing unknown, not a miss
    expect(classifyObligation([baseline("m", "missed")])).toMatchObject({ cls: "missed_unrecovered", originalDefault: true, personalDefault: true });
    expect(classifyObligation([baseline("w", "pending")])).toMatchObject({ cls: "pending", originalDefault: false });
    const opened = ev({ obligation_id: "l", event_type: "opened", to_status: "pending" });
    const missed = ev({ obligation_id: "l", event_type: "missed", from_status: "pending", to_status: "missed" });
    const rec = ev({ obligation_id: "l", event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: "2026-10-06T08:00:00Z", recovers_seq: missed.seq });
    const live = classifyObligation([opened, missed, rec]);
    expect(live).toMatchObject({ cls: "recovered", originalDefault: true, missedEventSeq: missed.seq, recoveredEventSeq: rec.seq }); expect(live.flags).not.toContain("baseline_recovered_miss");
  });
  it("a baseline recovered row that is followed by live events keeps the miss and is not re-opened", () => {
    const rows = [baseline("a", "recovered"), ev({ obligation_id: "a", event_type: "payment_claimed", from_status: "recovered", to_status: "recovered" })];
    expect(classifyObligation(rows)).toMatchObject({ cls: "recovered", originalDefault: true });
  });
  it("the input events are not modified", () => {
    const rows = [baseline("a", "recovered")]; const copy = JSON.stringify(rows); classifyAll(rows); expect(JSON.stringify(rows)).toBe(copy);
  });
});
