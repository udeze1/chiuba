import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 2 (M-A08, M-A12, M-A18, M-C09, M-F06; F-20, F-38, F-46, F-47, F-53): obligation classes are derived from the Stage 1 evidence log.
// ISOLATED: pure derivation plus a fake-database reader. Nothing here is live-database verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { classifyObligation, classifyAll, reconcileCountersWithEvidence, loadObligationEvents, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { recordObligationExemption, loadObligationExemptions } from "../../src/lib/obligationExemptions";
import { db, resetAll, limits, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const DUE = "2026-11-02T08:00:00Z";                       // Monday 09:00 Lagos
const GRACE3 = "2026-11-05T08:00:00Z";                    // stored: due + 3 days (the current policy)
let seq = 0;
const ev = (o: Partial<ObligationEventRow> & { event_type: string }): ObligationEventRow => ({
  seq: ++seq, obligation_id: "ob1", group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null,
  due_at: DUE, grace_ends_at: GRACE3, payment_at_ledger: null, transaction_id: null, recovers_seq: null, detail: {}, ...o,
});
const opened = () => ev({ event_type: "opened", to_status: "pending" });
const paid = (at: string | null, grace = GRACE3) => [opened(), ev({ event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: at, grace_ends_at: grace })];
beforeEach(() => { seq = 0; resetAll(); (db as any).group_obligation_events = []; (db as any).group_obligation_exemptions = []; });

describe("every class is derived from stored evidence", () => {
  it("early / on time (same Lagos day) / late within grace / late after grace (undetected)", () => {
    expect(classifyObligation(paid("2026-11-02T06:00:00Z")).cls).toBe("early");
    seq = 0; expect(classifyObligation(paid("2026-11-02T20:00:00Z")).cls).toBe("on_time");       // later the same Lagos day (21:00 WAT)
    seq = 0; expect(classifyObligation(paid("2026-11-04T09:00:00Z")).cls).toBe("late_within_grace");
    seq = 0; expect(classifyObligation(paid("2026-11-07T09:00:00Z")).cls).toBe("late_after_grace_undetected");
  });
  it("missed and never recovered is a hard default; a miss with a payment claim in flight is not yet a personal default", () => {
    const o = opened(); const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed" });
    expect(classifyObligation([o, m])).toMatchObject({ cls: "missed_unrecovered", originalDefault: true, personalDefault: true, assessable: true });
    seq = 0; const o2 = opened();
    const inflight = classifyObligation([o2, ev({ event_type: "missed", from_status: "pending", to_status: "missed", detail: { claim_in_flight: true } })]);
    expect(inflight).toMatchObject({ cls: "missed_payment_in_flight", originalDefault: true, personalDefault: false });
  });
  it("a recovery ADDS evidence and the original default stays true; recovery duration is measured from the stored grace deadline", () => {
    const o = opened(); const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed" });
    const r = ev({ event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: "2026-11-08T08:00:00Z", recovers_seq: m.seq });
    const c = classifyObligation([o, m, r]);
    expect(c).toMatchObject({ cls: "recovered", originalDefault: true, personalDefault: true, missedEventSeq: m.seq, recoveredEventSeq: r.seq, recoveryDaysAfterGrace: 3 });
    expect(c.flags).not.toContain("recovery_not_linked");
  });
  it("pending is not assessable; the stored label is never trusted over the events", () => {
    expect(classifyObligation([opened()])).toMatchObject({ cls: "pending", assessable: false, originalDefault: false });
  });
});

describe("unknown is unknown (F-38) and the grace period is the STORED value (settled decision 3)", () => {
  it("no due date (group predates the schedule) → unknown_timing, never assumed on time", () => {
    const evs = paid(DUE).map(e => ({ ...e, due_at: null, grace_ends_at: null }));
    const c = classifyObligation(evs);
    expect(c).toMatchObject({ cls: "unknown_timing", assessable: false }); expect(c.flags).toContain("no_due_date");
  });
  it("no ledger payment time → unknown_timing with a reason", () => {
    const c = classifyObligation(paid(null)); expect(c.cls).toBe("unknown_timing"); expect(c.flags).toContain("no_ledger_payment_time");
  });
  it("the same payment is judged by each cycle's own stored grace: 3 days today, 1 day for another cycle, nothing is hard-coded", () => {
    const pay = "2026-11-04T09:00:00Z";                                              // two days after the due day
    expect(classifyObligation(paid(pay, "2026-11-05T08:00:00Z")).cls).toBe("late_within_grace");   // 3-day grace stored
    seq = 0; expect(classifyObligation(paid(pay, "2026-11-03T08:00:00Z")).cls).toBe("late_after_grace_undetected"); // 1-day grace stored
  });
});

describe("non-personal causes are overlays, never edits (settled decision 2)", () => {
  it("an exemption clears the PERSONAL default only; the original default, the miss and the input events are untouched", () => {
    const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed" });
    const events = Object.freeze([opened(), m].map(e => Object.freeze(e))) as ObligationEventRow[];
    const c = classifyObligation(events, [{ obligation_id: "ob1", cause: "provider_failure", note: "VFD outage 2026-11-05", recorded_at: "2026-11-06T00:00:00Z" }]);
    expect(c).toMatchObject({ originalDefault: true, personalDefault: false, cls: "missed_unrecovered", exemption: { cause: "provider_failure" } });
  });
  it("recording requires a known cause, a written note and an author; it appends (insert only)", async () => {
    expect((await recordObligationExemption({ obligationId: "ob1", cause: "bogus" as any, note: "x", recordedBy: "a" })).ok).toBe(false);
    expect((await recordObligationExemption({ obligationId: "ob1", cause: "maintenance", note: "  ", recordedBy: "a" })).ok).toBe(false);
    expect((await recordObligationExemption({ obligationId: "ob1", cause: "maintenance", note: "planned downtime", recordedBy: "" })).ok).toBe(false);
    expect((await recordObligationExemption({ obligationId: "ob1", cause: "maintenance", note: "planned downtime", recordedBy: "admin-1" })).ok).toBe(true);
    expect(T("group_obligation_exemptions")).toHaveLength(1);
    expect(await loadObligationExemptions(["ob1", "ob2"])).toHaveLength(1);
  });
});

describe("reading the Stage 1 log and checking the counters", () => {
  it("reads every event even past the 1,000-row response cap, and classifies 600 obligations", async () => {
    limits.maxRows = 1000;
    for (let i = 1; i <= 600; i++) for (const e of paid("2026-11-02T10:00:00Z")) T("group_obligation_events").push({ ...e, seq: ++seq, obligation_id: `o${i}` });
    const rows = await loadObligationEvents({ groupId: "g1" });
    expect(rows).toHaveLength(1200);
    expect(classifyAll(rows)).toHaveLength(600);
  });
  it("returns an empty list (not an error) where the log table does not exist", async () => {
    const real = fakeSupabase.from;
    const failing = () => { const r: any = Promise.resolve({ data: null, error: { message: 'relation "group_obligation_events" does not exist' } }); r.eq = () => r; return r; };
    (fakeSupabase as any).from = () => ({ select: () => ({ order: () => ({ range: failing }) }) });
    try { expect(await loadObligationEvents({ userId: "u1" })).toEqual([]); } finally { (fakeSupabase as any).from = real; }
  });
  it("counter drift is reported read-only: agreement, and a lost increment", () => {
    const a = paid("2026-11-02T10:00:00Z").map(e => ({ ...e, obligation_id: "a" }));
    const o = ev({ event_type: "opened", to_status: "pending", obligation_id: "b" });
    const m = ev({ event_type: "missed", from_status: "pending", to_status: "missed", obligation_id: "b" });
    const all = classifyAll([...a, o, m]);
    expect(reconcileCountersWithEvidence({ made: 1, missed: 1 }, all)).toMatchObject({ derivedMade: 1, derivedMissedEver: 1, inAgreement: true });
    expect(reconcileCountersWithEvidence({ made: 0, missed: 1 }, all)).toMatchObject({ inAgreement: false, madeDifference: -1 });
  });
});
