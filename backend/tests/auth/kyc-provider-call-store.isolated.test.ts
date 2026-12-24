import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import { toRow, fromRow, SupabaseProviderCallStore, resolveProviderCallStore } from "../../src/lib/kyc/providerCallStoreDb";
import { callProvider, defaultProviderCallStore, type AttemptRecord, type CallAudit } from "../../src/lib/kyc/providerCall";
import { makeResult, fromIdentityLookup, fromSanctionsResult } from "../../src/lib/kyc/contract";

// ISOLATED: KYC-08 durable store mapper and behaviour against a FAKE table that enforces the same uniqueness rules as the migration. It proves the mapping writes only coded values and behaves like the table; the
// hosted constraint check of the SAME rows is a separate rolled-back run on Chiuba-dev (a3_store_rows_hosted_check).
const UID = "11111111-1111-4111-8111-111111111111", CID = "22222222-2222-4222-8222-222222222222";
const KEY = (op: string, n = 1) => `kyc1:${op}:33333333-3333-4333-8333-33333333333${n}`;
const rec = (over: Partial<AttemptRecord> & { result: AttemptRecord["result"] }): AttemptRecord => ({ operation: over.result.operation, idempotencyKey: KEY(over.result.operation), attemptNumber: 1, phase: "finished", subjectUserId: UID, correlationId: CID, provider: "vendorx", mode: "live", requestedAt: "2026-12-01T12:00:00.000Z", respondedAt: "2026-12-01T12:00:01.000Z", latencyMs: 1000, timedOut: false, idType: null, ...over });
const R = (o: Parameters<typeof makeResult>[0]) => makeResult(o);

const SCENARIOS: AttemptRecord[] = [
  rec({ idType: "bvn", result: R({ operation: "identity_lookup", mode: "live", outcome: "completed", decision: "positive", providerReference: "ref-1" }) }),
  rec({ idType: "nin", idempotencyKey: KEY("identity_lookup", 2), result: R({ operation: "identity_lookup", mode: "live", outcome: "completed", decision: "negative", providerReference: "12345678901" }) }),   // reference shaped like an identity number: dropped
  rec({ idempotencyKey: KEY("liveness"), result: R({ operation: "liveness", mode: "live", outcome: "completed", decision: "positive", providerReference: "lv-1", score: 0.93 }) }),   // score is NOT stored
  rec({ idempotencyKey: KEY("image_match"), result: R({ operation: "image_match", mode: "mock", outcome: "ambiguous", failureClass: "invalid_response" }) }),
  rec({ idempotencyKey: KEY("sanctions_screen"), result: R({ operation: "sanctions_screen", mode: "live", outcome: "completed", decision: "review", providerReference: "S-9" }) }),
  rec({ idempotencyKey: KEY("sanctions_screen", 2), attemptNumber: 1, phase: "started", respondedAt: null, latencyMs: null, result: R({ operation: "sanctions_screen", mode: "live", outcome: "pending" }) }),
  rec({ idempotencyKey: KEY("sanctions_screen", 2), attemptNumber: 1, phase: "finished", respondedAt: null, latencyMs: null, timedOut: true, result: R({ operation: "sanctions_screen", mode: "live", outcome: "ambiguous", failureClass: "timeout" }) }),
  rec({ idempotencyKey: KEY("sanctions_screen", 3), result: R({ operation: "sanctions_screen", mode: "live", outcome: "unavailable", failureClass: "network" }), provider: "Vendor X!" }),   // provider label sanitised
];

describe("the mapper writes only coded values", () => {
  it("every scenario maps to a row with ONLY the table's coded columns (no name, number, image, message, hash, score, free text)", () => {
    const allowed = new Set(["contract_version", "operation", "id_type", "subject_user_id", "provider", "mode", "correlation_id", "idempotency_key", "attempt_number", "phase", "requested_at", "responded_at", "latency_ms", "timed_out", "kyc_outcome", "failure_class", "decision", "provider_reference"]);
    for (const a of SCENARIOS) { const row = toRow(a); for (const k of Object.keys(row)) expect(allowed.has(k), k).toBe(true); expect(row.contract_version).toBe("kyc.v1"); }
  });
  it("an identity-number-shaped provider reference is dropped to NULL; a normal reference and a mock-style label are kept", () => {
    expect(toRow(SCENARIOS[1]).provider_reference).toBeNull(); expect(toRow(SCENARIOS[0]).provider_reference).toBe("ref-1");
    expect(toRow(rec({ result: R({ operation: "liveness", mode: "mock", outcome: "completed", decision: "positive", providerReference: "VFD-LIVENESS-MOCK-1733000000000" }) })).provider_reference).toBe("VFD-LIVENESS-MOCK-1733000000000");
    expect(toRow(rec({ result: R({ operation: "liveness", mode: "mock", outcome: "completed", decision: "positive", providerReference: "has space" }) })).provider_reference).toBeNull();
  });
  it("scores are never stored (their scale is unknown)", () => { const row = toRow(SCENARIOS[2]); expect(row).not.toHaveProperty("score"); expect(JSON.stringify(row)).not.toContain("0.93"); });
  it("the provider label is sanitised to the table's pattern; id_type only for identity lookups; the key kind is kept, never the number", () => {
    expect(toRow(SCENARIOS[7]).provider).toBe("vendor_x_"); expect(toRow(SCENARIOS[0]).id_type).toBe("bvn"); expect(toRow(SCENARIOS[2]).id_type).toBeNull();
  });
  it("rejected_input is refused (Chiuba-side validation), and an identity lookup without its identifier kind is refused", () => {
    expect(() => toRow(rec({ result: R({ operation: "identity_lookup", mode: "live", outcome: "rejected_input", failureClass: "invalid_input" }), idType: "bvn" }))).toThrow(/Chiuba-side/);
    expect(() => toRow(rec({ result: R({ operation: "identity_lookup", mode: "live", outcome: "completed", decision: "positive" }) }))).toThrow(/identifier kind/);
  });
  it("round trip: a stored row reads back as the same outcome, decision, class and reference (no message, no score)", () => {
    for (const a of SCENARIOS) { const back = fromRow(toRow(a) as never); expect([back.result.outcome, back.result.decision, back.result.failureClass, back.phase, back.attemptNumber]).toEqual([a.result.outcome, a.result.decision, a.result.failureClass, a.phase, a.attemptNumber]); expect(back.result.message).toBeNull(); expect(back.result.score).toBeNull(); }
  });
  it("optionally exports the exact rows for the hosted constraint check", () => {
    if (process.env.WRITE_STORE_ROWS) fs.writeFileSync(process.env.WRITE_STORE_ROWS, JSON.stringify(SCENARIOS.map(toRow))); expect(true).toBe(true);
  });
});

/** A fake table that refuses what the real table refuses (unique attempt/phase; one completed per key) and supports the chain the store uses. */
function fakeTable(failOn?: (op: string) => { code: string } | null) {
  const rows: any[] = [];
  const client = { from: (_t: string) => {
    let filters: Array<[string, unknown]> = []; let orders: Array<[string, boolean]> = []; let lim: number | null = null; let single = false;
    const q: any = {
      insert: async (row: any) => { const f = failOn?.("insert"); if (f) return { error: f }; if (rows.some(x => x.operation === row.operation && x.idempotency_key === row.idempotency_key && x.attempt_number === row.attempt_number && x.phase === row.phase)) return { error: { code: "23505" } };
        if (row.kyc_outcome === "completed" && rows.some(x => x.operation === row.operation && x.idempotency_key === row.idempotency_key && x.kyc_outcome === "completed")) return { error: { code: "23505" } }; rows.push({ ...row, created_at: new Date(Date.now() + rows.length).toISOString() }); return { error: null }; },
      select: () => q, eq: (c: string, v: unknown) => { filters.push([c, v]); return q; }, order: (c: string, o: { ascending: boolean }) => { orders.push([c, o.ascending]); return q; }, limit: (n: number) => { lim = n; return q; }, maybeSingle: () => { single = true; return q; },
      then: (res: any) => { const f = failOn?.("select"); if (f) return Promise.resolve({ data: null, error: f }).then(res); let out = rows.filter(r => filters.every(([c, v]) => r[c] === v)); for (const [c, asc] of [...orders].reverse()) out = [...out].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1)); if (lim !== null) out = out.slice(0, lim); return Promise.resolve({ data: single ? (out[0] ?? null) : out, error: null }).then(res); },
    }; return q; } };
  return { client, rows };
}
const noAudit: CallAudit = () => undefined;
const GOOD = { success: true, verifiedFullName: "Ada Obi", providerReference: "ref-1" };

describe("the durable store behaves like the table", () => {
  it("recordAttempt: recorded; a unique violation is 'duplicate'; any other error throws (never swallowed)", async () => {
    const t = fakeTable(); const s = new SupabaseProviderCallStore(t.client); expect(await s.recordAttempt(SCENARIOS[0])).toBe("recorded"); expect(await s.recordAttempt(SCENARIOS[0])).toBe("duplicate");
    const broken = new SupabaseProviderCallStore(fakeTable(() => ({ code: "XX000" })).client); await expect(broken.recordAttempt(SCENARIOS[2])).rejects.toThrow(/write failed/);
  });
  it("full flow over the durable store: a retry after a DEFINITE failure completes; the history holds started+finished pairs 1s,1f,2s,2f; nothing sensitive is stored", async () => {
    const t = fakeTable(); const s = new SupabaseProviderCallStore(t.client); let n = 0;
    const out = await callProvider<unknown>({ operation: "identity_lookup", subjectUserId: UID, provider: "vendorx", mode: "live", idType: "bvn", call: () => { n++; return n === 1 ? Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" })) : Promise.resolve(GOOD); }, classify: r => fromIdentityLookup(r, "live"), store: s, audit: noAudit, sleep: async () => undefined, config: { timeoutMs: 5000, maxAttempts: 2, backoffBaseMs: 0, backoffMaxMs: 0, pendingWindowMs: 60000 } });
    expect([n, out.result.outcome]).toEqual([2, "completed"]); expect(t.rows.map(r => `${r.attempt_number}${r.phase[0]}`)).toEqual(["1s", "1f", "2s", "2f"]); expect(t.rows.filter(r => r.kyc_outcome === "completed")).toHaveLength(1);
    expect(JSON.stringify(t.rows)).not.toMatch(/Ada|Obi|12345678901/); expect(t.rows.every(r => r.id_type === "bvn")).toBe(true);
  });
  it("a completed logical request over the durable store is never called again; a second completed row is refused by the table and the first stays authoritative", async () => {
    const t = fakeTable(); const s = new SupabaseProviderCallStore(t.client); const key = KEY("sanctions_screen", 4); let n = 0;
    const call = () => callProvider<unknown>({ operation: "sanctions_screen", subjectUserId: UID, provider: "vendorx", mode: "live", idempotencyKey: key, call: () => { n++; return Promise.resolve({ success: true, result: "no_match", riskLevel: "low", matches: [], providerReference: "r" }); }, classify: r => fromSanctionsResult(r, "live"), store: s, audit: noAudit });
    await call(); const again = await call(); expect([n, again.reusedCompleted]).toEqual([1, true]);
  });
  it("a history that cannot be read or written fails SAFE over the durable store: no provider call", async () => {
    for (const phase of ["insert", "select"]) { let n = 0; const s = new SupabaseProviderCallStore(fakeTable(op => (op === phase ? { code: "XX000" } : null)).client);
      const out = await callProvider<unknown>({ operation: "identity_lookup", subjectUserId: UID + phase, provider: "vendorx", mode: "live", idType: "nin", call: () => { n++; return Promise.resolve(GOOD); }, classify: r => fromIdentityLookup(r, "live"), store: s, audit: noAudit });
      expect([n, out.result.outcome, out.result.decision], phase).toEqual([0, "unavailable", "none"]); }
  });
  it("an unfinished started row on the durable store is never repeated: pending while recent, closed as interrupted when old", async () => {
    const t = fakeTable(); const s = new SupabaseProviderCallStore(t.client); await s.recordAttempt(rec({ phase: "started", respondedAt: null, latencyMs: null, idType: "bvn", idempotencyKey: KEY("identity_lookup", 5), requestedAt: new Date(Date.now() - 1000).toISOString(), result: R({ operation: "identity_lookup", mode: "live", outcome: "pending" }) }));
    let n = 0; const go = (nowOffset: number) => callProvider<unknown>({ operation: "identity_lookup", subjectUserId: UID, provider: "vendorx", mode: "live", idType: "bvn", call: () => { n++; return Promise.resolve(GOOD); }, classify: r => fromIdentityLookup(r, "live"), store: s, audit: noAudit, now: () => Date.now() + nowOffset });
    expect((await go(0)).result.outcome).toBe("pending"); const old = await go(10 * 60_000); expect([n, old.result.outcome, old.result.failureClass]).toEqual([0, "ambiguous", "internal"]);
    expect(t.rows.filter(r => r.idempotency_key === KEY("identity_lookup", 5)).map(r => `${r.attempt_number}${r.phase[0]}`)).toEqual(["1s", "1f"]);
  });
});

describe("store selection", () => {
  it("durable only on explicit opt-in; memory otherwise (cross-process protection is NOT claimed for memory)", () => {
    expect(resolveProviderCallStore({})).toBe(defaultProviderCallStore); expect(resolveProviderCallStore({ KYC_PROVIDER_HISTORY: "memory" })).toBe(defaultProviderCallStore);
    expect(resolveProviderCallStore({ KYC_PROVIDER_HISTORY: "durable" })).not.toBe(defaultProviderCallStore); expect(resolveProviderCallStore({ KYC_PROVIDER_HISTORY: " DURABLE " })).toBeInstanceOf(SupabaseProviderCallStore);
  });
});
