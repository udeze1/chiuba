import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 / Phase 3 (M-B01…B18, M-F01…F06, M-F08; F-01…F-06, F-52): the group-obligation dimension, and the removal of mis-attributed behavioural signals.
// ISOLATED: pure summary + fake database. Source-level guards are labelled as such: they prove the code no longer references the rule, not live behaviour.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { summariseObligations, loadGroupObligationEvidence, MIN_ASSESSABLE_OBLIGATIONS } from "../../src/lib/groupObligationEvidence";
import type { ClassifiedObligation, ObligationClass } from "../../src/lib/obligationClassification";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
let n = 0;
const ob = (cls: ObligationClass, o: Partial<ClassifiedObligation> = {}): ClassifiedObligation => {
  const missedEver = ["missed_unrecovered", "recovered", "missed_payment_in_flight"].includes(cls);
  return { obligationId: `o${++n}`, groupId: "g1", cycleNumber: n, memberId: "m", userId: "u", cls, originalDefault: missedEver, personalDefault: missedEver && cls !== "missed_payment_in_flight",
    dueAt: "2026-11-01T08:00:00Z", graceEndsAt: "2026-11-04T08:00:00Z", paidAtLedger: null, missedEventSeq: null, recoveredEventSeq: null,
    recoveryDaysAfterGrace: cls === "recovered" ? 2 : null, assessable: cls !== "pending" && cls !== "unknown_timing", flags: [], ...o };
};
beforeEach(() => { n = 0; resetAll(); });

describe("insufficient evidence is UNKNOWN, never good (settled decision 1)", () => {
  it("below the floor every rate is null/unknown even if every obligation was paid", () => {
    const s = summariseObligations([ob("on_time"), ob("on_time")]);
    expect(MIN_ASSESSABLE_OBLIGATIONS).toBe(3);
    expect(s.sufficient).toBe(false);
    for (const r of Object.values(s.rates)) expect(r).toMatchObject({ value: null, unknown: true });
    expect(s.rates.fulfilled).toMatchObject({ numerator: 2, denominator: 2 });          // the counts remain visible
    expect(s.flags.join(" ")).toMatch(/insufficient_evidence/);
  });
  it("pending and unknown-timing obligations are counted separately and never as good or bad", () => {
    const s = summariseObligations([ob("on_time"), ob("on_time"), ob("on_time"), ob("pending"), ob("unknown_timing")]);
    expect(s).toMatchObject({ totalObligations: 5, assessableObligations: 3, sufficient: true });
    expect(s.rates.fulfilled).toMatchObject({ value: 1, numerator: 3, denominator: 3 });
    expect(s.counts).toMatchObject({ pending: 1, unknownTiming: 1 });
  });
});

describe("misses, lateness, recovery and exposure are separate facts (M-B03…B08)", () => {
  const mixed = () => [ob("on_time"), ob("early"), ob("late_within_grace"), ob("late_after_grace_undetected"), ob("recovered", { recoveryDaysAfterGrace: 2 }), ob("recovered", { recoveryDaysAfterGrace: 6 }), ob("missed_unrecovered"), ob("missed_unrecovered")];
  it("late payments are reported as late (not as on time); the recovered default stays an original default", () => {
    const s = summariseObligations(mixed());
    expect(s.assessableObligations).toBe(8);
    expect(s.rates.onTimeOrEarly).toMatchObject({ numerator: 2, denominator: 8, value: 0.25 });
    expect(s.rates.late).toMatchObject({ numerator: 2, denominator: 8 });
    expect(s.rates.originalDefault).toMatchObject({ numerator: 4, denominator: 8 });      // 2 recovered + 2 unrecovered: recovery did not erase them
    expect(s.rates.fulfilled).toMatchObject({ numerator: 6, denominator: 8 });
    expect(s.recoveryRate).toMatchObject({ numerator: 2, denominator: 4, value: 0.5 });
    expect(s.recovery).toEqual({ recovered: 2, medianDaysAfterGrace: 4, maxDaysAfterGrace: 6 });
  });
  it("no defaults means the recovery rate is unknown, not a perfect 100%", () => {
    const s = summariseObligations([ob("on_time"), ob("on_time"), ob("on_time")]);
    expect(s.recoveryRate).toMatchObject({ value: null, unknown: true });
  });
  it("a miss with a payment in flight, and an exempted miss, are NOT personal defaults but remain in the record", () => {
    const s = summariseObligations([ob("on_time"), ob("on_time"), ob("missed_payment_in_flight"), ob("missed_unrecovered", { personalDefault: false, exemption: { cause: "provider_failure", note: "outage", recordedAt: "2026-11-06T00:00:00Z" } })]);
    expect(s.rates.originalDefault.numerator).toBe(2); expect(s.rates.personalDefault.numerator).toBe(0);
    expect(s.counts).toMatchObject({ missedPaymentInFlight: 1, exemptedFromPersonalDefault: 1 });
  });
  it("consecutive unrecovered personal defaults are a trailing run per group; a later payment ends the run", () => {
    expect(summariseObligations([ob("on_time"), ob("on_time"), ob("missed_unrecovered"), ob("missed_unrecovered")]).consecutiveUnrecoveredDefaults).toBe(2);
    expect(summariseObligations([ob("missed_unrecovered"), ob("missed_unrecovered"), ob("on_time"), ob("on_time")]).consecutiveUnrecoveredDefaults).toBe(0);
  });
  it("exposure uses the obligation size per group, and says so when the size is unknown (F-52)", () => {
    const list = [ob("on_time"), ob("on_time"), ob("missed_unrecovered"), ob("missed_unrecovered", { groupId: "g2" })];
    expect(summariseObligations(list, {}, { g1: 5000, g2: 2000 }).exposure).toEqual({ hardDefaults: 2, obligationAmountOutstanding: 7000 });
    expect(summariseObligations(list, {}, { g1: 5000 }).exposure).toMatchObject({ hardDefaults: 2, obligationAmountOutstanding: null });
  });
});

describe("loading from the Stage 1 log (fake database)", () => {
  it("derives the dimension end to end, applying a recorded exemption without altering the events", async () => {
    const e = (o: any) => ({ seq: ++n, group_id: "g1", member_id: "m1", user_id: "u1", provenance: "live", due_at: "2026-11-02T08:00:00Z", grace_ends_at: "2026-11-05T08:00:00Z", payment_at_ledger: null, recovers_seq: null, detail: {}, from_status: null, to_status: null, ...o });
    for (let c = 1; c <= 3; c++) {
      T("group_obligation_events").push(e({ obligation_id: `ok${c}`, cycle_number: c, event_type: "opened", to_status: "pending" }));
      T("group_obligation_events").push(e({ obligation_id: `ok${c}`, cycle_number: c, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: "2026-11-02T10:00:00Z" }));
    }
    T("group_obligation_events").push(e({ obligation_id: "bad", cycle_number: 4, event_type: "opened", to_status: "pending" }), e({ obligation_id: "bad", cycle_number: 4, event_type: "missed", from_status: "pending", to_status: "missed" }));
    T("group_obligation_exemptions").push({ obligation_id: "bad", cause: "maintenance", note: "planned downtime on due date", recorded_at: "2026-11-06T00:00:00Z", recorded_by: "admin" });
    T("groups").push({ id: "g1", contribution_amount: 5000 });
    const before = JSON.stringify(T("group_obligation_events"));
    const s = await loadGroupObligationEvidence({ userId: "u1" });
    expect(s).toMatchObject({ totalObligations: 4, assessableObligations: 4, sufficient: true });
    expect(s.rates.originalDefault.numerator).toBe(1); expect(s.rates.personalDefault.numerator).toBe(0); expect(s.counts.exemptedFromPersonalDefault).toBe(1);
    expect(JSON.stringify(T("group_obligation_events"))).toBe(before);                  // read-only
  });
});

describe("source-level guards: the mis-attributed behavioural signals are gone, the events are not (D-S3-02, D-S3-04, settled decision 2)", () => {
  const SRC = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("no behavioural signal is emitted for payout receipt, admin dissolve, KYC approval/rejection, or confirmed-provider/admin withdrawal reversal", () => {
    for (const [f, tokens] of [["lib/payoutEngine.ts", ["RULES.PAYOUT_COMPLETED"]], ["routes/admin.ts", ["RULES.ADMIN_GROUP_DISSOLVED", "RULES.ADMIN_KYC_APPROVED", "RULES.ADMIN_KYC_REJECTED", "RULES.WITHDRAWAL_REVERSED"]],
      ["lib/outwardPayments.ts", ["RULES.WITHDRAWAL_REVERSED"]], ["lib/withdrawalRelease.ts", ["RULES.WITHDRAWAL_REVERSED"]], ["lib/strandedTransactionRecovery.ts", ["RULES.WITHDRAWAL_REVERSED"]], ["routes/wallet.ts", ["RULES.WITHDRAWAL_REVERSED"]]] as [string, string[]][]) {
      const src = SRC(f); for (const t of tokens) expect(src.includes(t), `${f} still references ${t}`).toBe(false);
    }
  });
  it("the events (notifications, audit) are still emitted", () => {
    expect(SRC("lib/payoutEngine.ts")).toContain('eventType: "payout_completed"');
    expect(SRC("routes/admin.ts")).toContain('eventType: "group_dissolved"'); expect(SRC("routes/admin.ts")).toContain('eventType: "kyc_approved"'); expect(SRC("routes/admin.ts")).toContain('eventType: "kyc_rejected"');
    expect(SRC("lib/outwardPayments.ts")).toContain('eventType: "withdrawal_reversed"');
  });
  it("cause-unconfirmed failures are deliberately unchanged (transfer/deposit failed signals remain; recorded as limitation)", () => {
    expect(SRC("routes/wallet.ts")).toContain("RULES.TRANSFER_FAILED");
  });
  it("the contribution signal is unchanged (still the only group-obligation behavioural signal)", () => {
    expect(SRC("routes/groups.ts")).toContain("RULES.CONTRIBUTION_SUCCESS");
  });
});
