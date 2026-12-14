import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3B F + D7: the REAL behavioural-metrics function over a scripted database, asserting on what it WRITES. A negative signal from a confirmed member finding counts as current member conduct
// until the finding is withdrawn; an administrative-outcome signal never counts; the signal rows themselves are never modified. (This replaces a source-text check that a mutation survived.)
type Row = Record<string, any>;
const db = { signals: [] as Row[], attributions: [] as Row[], corrections: [] as Row[] };
const written: { table: string; op: string; row: Row }[] = [];
vi.mock("../../src/lib/capacity", () => ({ triggerCapacity: async () => undefined }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (table: string) => {
  const filters: Array<(r: Row) => boolean> = []; let op = "select";
  const rowsFor = () => table === "behavioral_signals" ? db.signals : table === "failure_attributions" ? db.attributions : table === "failure_attribution_corrections" ? db.corrections : [];
  const chain: any = {
    select: () => chain, order: () => chain, limit: () => chain,
    eq: (k: string, v: any) => { filters.push(r => r[k] === v); return chain; },
    in: (k: string, a: any[]) => { filters.push(r => a.includes(r[k])); return chain; },
    insert: (row: Row) => { op = "insert"; written.push({ table, op, row }); return Promise.resolve({ data: null, error: null }); },
    update: (row: Row) => { op = "update"; written.push({ table, op, row }); return { eq: async () => ({ data: null, error: null }) }; },
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: any, bad: any) => Promise.resolve({ data: rowsFor().filter(r => filters.every(f => f(r))), error: null }).then(ok, bad),
  };
  return chain;
} } }));
import { triggerMetrics } from "../../src/lib/metrics";
import { RULES } from "../../src/lib/signals";

const T0 = new Date(Date.now() - 3600_000).toISOString();
const sig = (over: Row): Row => ({ adjusted_signal: 0.2, signal_direction: "positive", signal_core: "reliability", created_at: T0, rule_id: "rule-ok", idempotency_key: null, user_id: "u1", product_type: "group_savings", ...over });
const lifetime = () => { const w = written.filter(x => x.table === "behavioral_metrics" && x.op === "insert" && x.row.window_type === "lifetime" && x.row.product_context === "combined"); return w[w.length - 1]?.row; };
const EV = { independent_fact: "x", fact_source: "y" };
const TX = "tx-finding";
beforeEach(() => {
  written.length = 0;
  db.attributions = [{ id: 1, transaction_id: TX, subject_type: "transaction", action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: "A", recorded_at: "2026-11-01T10:00:00Z" }, { id: 2, transaction_id: TX, subject_type: "transaction", action: "confirm", confirms_id: 1, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T11:00:00Z" }];
  db.corrections = [];
  db.signals = [sig({}), sig({}), sig({ adjusted_signal: -0.2, signal_direction: "negative", rule_id: RULES.TRANSFER_FAILED, idempotency_key: `${TX}:${RULES.TRANSFER_FAILED}:u1` })];
});

describe("the metrics function and an overturned member finding", () => {
  it("BEFORE a correction: the finding's negative signal counts (3 signals, failure ratio > 0)", async () => {
    await triggerMetrics("u1", "group_savings"); const r = lifetime(); expect(r.signals_processed).toBe(3); expect(r.failure_ratio).toBeGreaterThan(0);
  });
  it("AFTER a withdrawal: the same signal row no longer counts (2 signals, failure ratio 0) - and nothing is deleted or rewritten", async () => {
    db.corrections = [{ id: 1, attribution_id: 1, kind: "withdrawn", reason: "appeal upheld", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" }];
    const before = JSON.stringify(db.signals); await triggerMetrics("u1", "group_savings"); const r = lifetime();
    expect(r.signals_processed).toBe(2); expect(r.failure_ratio).toBe(0); expect(JSON.stringify(db.signals)).toBe(before); expect(db.signals).toHaveLength(3);
    expect(written.some(w => w.table === "behavioral_signals")).toBe(false);          // the signals table is never written by the metrics
    expect(written.some(w => w.table === "failure_attributions" || w.table === "failure_attribution_corrections")).toBe(false);
  });
  it("a correction to a NON-member cause with its evidence also stops the signal counting; an UNCONFIRMED finding's correction changes nothing", async () => {
    db.corrections = [{ id: 1, attribution_id: 1, kind: "corrected", new_cause: "provider", evidence: { provider_incident_ref: "I-1" }, reason: "provider fault", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" }];
    await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed).toBe(2);
    written.length = 0; db.attributions = db.attributions.filter(a => a.action === "record");        // unconfirmed: it never counted as a finding
    await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed).toBe(3);
  });
  it("a signal for a DIFFERENT transaction is unaffected by a correction of this one", async () => {
    db.corrections = [{ id: 1, attribution_id: 1, kind: "withdrawn", reason: "r", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" }];
    db.signals.push(sig({ adjusted_signal: -0.2, signal_direction: "negative", rule_id: RULES.TRANSFER_FAILED, idempotency_key: `other-tx:${RULES.TRANSFER_FAILED}:u1` }));
    await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed).toBe(3);
  });
  it("Task 6: a confirmed RISK-FLAG or ACCOUNT-FREEZE member finding that is later withdrawn stops counting too (subject tokens), while an unresolved or unconfirmed one never produced a signal at all", async () => {
    for (const [type, rule] of [["risk_flag", RULES.ADMIN_RISK_FLAG_CREATED], ["account_freeze", RULES.ADMIN_ACCOUNT_FROZEN]] as const) {
      written.length = 0; const subject = type === "risk_flag" ? "flag-1" : "frozen-user-1";
      db.attributions = [{ id: 21, transaction_id: subject, subject_type: type, action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: "A", recorded_at: "2026-11-01T10:00:00Z" }, { id: 22, transaction_id: subject, subject_type: type, action: "confirm", confirms_id: 21, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T11:00:00Z" }];
      db.signals = [sig({}), sig({}), sig({ adjusted_signal: -0.2, signal_direction: "negative", rule_id: rule, idempotency_key: `${type}|${subject}:${rule}:u1` })];
      db.corrections = []; await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed, type + " before").toBe(3);
      written.length = 0; db.corrections = [{ id: 5, attribution_id: 21, kind: "withdrawn", reason: "appeal upheld", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" }];
      await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed, type + " after").toBe(2); expect(db.signals).toHaveLength(3);
    }
  });
  it("Task 6: a risk-flag finding's withdrawal does not touch a TRANSACTION finding that happens to share the same id string", async () => {
    db.attributions = [{ id: 31, transaction_id: "same-id", subject_type: "risk_flag", action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: "A", recorded_at: "2026-11-01T10:00:00Z" }, { id: 32, transaction_id: "same-id", subject_type: "risk_flag", action: "confirm", confirms_id: 31, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T11:00:00Z" }];
    db.corrections = [{ id: 6, attribution_id: 31, kind: "withdrawn", reason: "r", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" }];
    db.signals = [sig({}), sig({ adjusted_signal: -0.2, signal_direction: "negative", rule_id: RULES.TRANSFER_FAILED, idempotency_key: `same-id:${RULES.TRANSFER_FAILED}:u1` })];   // a TRANSACTION signal with that id
    await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed).toBe(2);
  });
  it("D7: administrative-outcome signals never count, whether or not any correction exists", async () => {
    db.signals.push(sig({ rule_id: RULES.ADMIN_AML_CASE_CLEARED }), sig({ adjusted_signal: -0.3, signal_direction: "negative", rule_id: RULES.CHARGEBACK_DENIED }));
    await triggerMetrics("u1", "group_savings"); expect(lifetime().signals_processed).toBe(3);   // the two administrative rows are excluded
  });
});
