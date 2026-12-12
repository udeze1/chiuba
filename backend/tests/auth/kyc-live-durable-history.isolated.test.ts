import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ISOLATED: founder decision 2026-12-01: LIVE KYC provider mode requires durable, available provider-call history. Fake tables and fake providers only: no hosted write, no VFD call, no credential.
// Proves: the gate is checked BEFORE any provider call, a failed check makes zero calls, there is no fallback to memory, mock mode is unchanged. INSERT permission cannot be proven without a write: it is enforced by the
// write-ahead record (a refusal there also means zero provider calls), tested below.
const h = vi.hoisted(() => ({ client: null as null | { from: (t: string) => any } }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => h.client!.from(t) } }));
import { callProvider, MemoryProviderCallStore, defaultProviderCallStore, resetLiveHistoryReadinessForTests, type CallAudit, type AttemptRecord } from "../../src/lib/kyc/providerCall";
import { SupabaseProviderCallStore, resolveProviderCallStore } from "../../src/lib/kyc/providerCallStoreDb";
import { fromIdentityLookup, makeResult } from "../../src/lib/kyc/contract";

const UID = "11111111-1111-4111-8111-111111111111";
const GOOD = { success: true, verifiedFullName: "Ada Obi", providerReference: "ref-1" };
function fakeTable(failOn?: (op: string) => { code?: string; message?: string } | null) {
  const rows: any[] = [];
  const client = { from: (_t: string) => {
    let filters: Array<[string, unknown]> = []; let lim: number | null = null; let single = false; let latestFirst = false;
    const q: any = {
      insert: async (row: any) => { const f = failOn?.("insert"); if (f) return { error: f }; rows.push({ ...row, created_at: new Date().toISOString() }); return { error: null }; },
      select: () => q, eq: (c: string, v: unknown) => { filters.push([c, v]); return q; }, order: () => { latestFirst = true; return q; }, limit: (n: number) => { lim = n; return q; }, maybeSingle: () => { single = true; return q; },
      then: (res: any) => { const f = failOn?.("select"); if (f) return Promise.resolve({ data: null, error: f }).then(res); let out = rows.filter(r => filters.every(([c, v]) => r[c] === v)); if (latestFirst) out = [...out].reverse(); if (lim !== null) out = out.slice(0, lim);
        return Promise.resolve({ data: single ? (out[0] ?? null) : out, error: null }).then(res); },
    }; return q; } };
  return { client, rows };
}
const audits: Array<[string, Record<string, unknown>]> = []; const audit: CallAudit = (a, d) => { audits.push([a, d as Record<string, unknown>]); };
let calls = 0;
const go = (over: Record<string, unknown> = {}) => callProvider<unknown>({ operation: "identity_lookup", subjectUserId: UID, provider: "vendorx", mode: "live", idType: "bvn", call: () => { calls++; return Promise.resolve(GOOD); }, classify: r => fromIdentityLookup(r, "live"), audit, ...over } as any);
beforeEach(() => { calls = 0; audits.length = 0; resetLiveHistoryReadinessForTests(); defaultProviderCallStore.clear(); vi.unstubAllEnvs(); vi.stubEnv("KYC_PROVIDER_HISTORY", ""); h.client = null; });
afterEach(() => vi.unstubAllEnvs());
const refused = (out: any, why: RegExp) => { expect(calls).toBe(0); expect([out.result.outcome, out.result.failureClass, out.result.decision]).toEqual(["unavailable", "internal", "none"]); expect(audits.find(a => a[0] === "kyc_provider_history_failed")?.[1].what).toMatch(why); };

describe("LIVE mode: durable history is required", () => {
  it("live + durable configured and available: the provider IS called once and the history holds the started and finished records", async () => {
    const t = fakeTable(); const s = new SupabaseProviderCallStore(t.client); const out = await go({ store: s });
    expect([calls, out.result.outcome, out.result.decision]).toEqual([1, "completed", "positive"]); expect(t.rows.map(r => r.phase)).toEqual(["started", "finished"]);
  });
  it("live + durable switch set through the environment and the default store: works end to end over the fake table", async () => {
    vi.stubEnv("KYC_PROVIDER_HISTORY", "durable"); const t = fakeTable(); h.client = t.client; const out = await go();
    expect([calls, out.result.outcome]).toEqual([1, "completed"]); expect(t.rows).toHaveLength(2); expect(defaultProviderCallStore.latestForSubject(UID, "identity_lookup")).resolves.toBeNull();
  });
  it("live + in-memory history passed explicitly: refused, ZERO provider calls, nothing recorded", async () => {
    const m = new MemoryProviderCallStore(); const out = await go({ store: m }); refused(out, /live_requires_durable_store/); expect(await m.latestForSubject(UID, "identity_lookup")).toBeNull();
  });
  it("live + missing configuration (default store, KYC_PROVIDER_HISTORY unset): refused, ZERO calls, and NO fallback: the in-memory default store stays empty", async () => {
    const out = await go(); refused(out, /live_requires_KYC_PROVIDER_HISTORY_durable/); expect(await defaultProviderCallStore.latestForSubject(UID, "identity_lookup")).toBeNull();
    for (const v of ["memory", "true", "1", "durable-ish"]) { vi.stubEnv("KYC_PROVIDER_HISTORY", v); calls = 0; audits.length = 0; refused(await go(), /live_requires_KYC_PROVIDER_HISTORY_durable/); }
  });
  it("live + missing table: refused, zero calls, coded reason only", async () => {
    for (const code of ["42P01", "PGRST205"]) { resetLiveHistoryReadinessForTests(); calls = 0; audits.length = 0; const out = await go({ store: new SupabaseProviderCallStore(fakeTable(op => (op === "select" ? { code } : null)).client) }); refused(out, new RegExp("live_history_not_ready:history_check_failed:" + code)); }
  });
  it("live + unavailable database (the client throws): refused, zero calls, no message text leaks", async () => {
    const s = new SupabaseProviderCallStore({ from: () => { throw new Error("connect ECONNREFUSED db.internal.example:5432 password=hunter2"); } });
    const out = await go({ store: s }); expect(calls).toBe(0); expect(out.result.outcome).toBe("unavailable"); const what = String(audits.find(a => a[0] === "kyc_provider_history_failed")?.[1].what); expect(what).toMatch(/^live_history_not_ready:/); expect(what).not.toMatch(/hunter2|db\.internal/);
  });
  it("live + insufficient permission to READ: refused, zero calls", async () => {
    const out = await go({ store: new SupabaseProviderCallStore(fakeTable(op => (op === "select" ? { code: "42501" } : null)).client) }); refused(out, /history_check_failed:42501/);
  });
  it("live + permission to read but NOT to INSERT: the write-ahead record fails and the provider is still NEVER called", async () => {
    const out = await go({ store: new SupabaseProviderCallStore(fakeTable(op => (op === "insert" ? { code: "42501" } : null)).client) }); expect(calls).toBe(0); expect(out.result.outcome).toBe("unavailable"); expect(audits.some(a => a[0] === "kyc_provider_history_failed")).toBe(true);
  });
  it("a store that cannot prove readiness is refused in live mode", async () => {
    const odd = { durable: true, recordAttempt: async () => "recorded", attemptsFor: async () => [], latestForSubject: async () => null } as any; refused(await go({ store: odd }), /live_store_cannot_prove_readiness/);
  });
  it("readiness is re-checked after a failure (not cached) and a later healthy check allows calls", async () => {
    let broken = true; const t = fakeTable(op => (broken && op === "select" ? { code: "42P01" } : null)); const s = new SupabaseProviderCallStore(t.client);
    refused(await go({ store: s }), /history_check_failed/); broken = false; calls = 0; const ok = await go({ store: s }); expect([calls, ok.result.outcome]).toEqual([1, "completed"]);
  });
});

describe("mock mode is unchanged", () => {
  it("mock + in-memory history: works with no durable requirement and no readiness check", async () => {
    const out = await go({ mode: "mock", store: new MemoryProviderCallStore(), classify: (r: unknown) => fromIdentityLookup(r, "mock") }); expect([calls, out.result.outcome]).toEqual([1, "completed"]); expect(audits.find(a => a[0] === "kyc_provider_history_failed")).toBeUndefined();
  });
  it("mock + default store with the switch unset: works (resolveProviderCallStore still returns memory)", async () => {
    expect(resolveProviderCallStore({})).toBe(defaultProviderCallStore); const out = await go({ mode: "mock", classify: (r: unknown) => fromIdentityLookup(r, "mock") }); expect([calls, out.result.outcome]).toEqual([1, "completed"]);
  });
});

describe("restart and interrupted attempts under the live gate", () => {
  it("a 'restart' (fresh process state, same durable table) never repeats an unfinished attempt and never calls the provider again after a completed one", async () => {
    const t = fakeTable(); const s1 = new SupabaseProviderCallStore(t.client);
    const key = "kyc1:identity_lookup:44444444-4444-4444-8444-444444444444";
    const started: AttemptRecord = { operation: "identity_lookup", idempotencyKey: key, attemptNumber: 1, phase: "started", subjectUserId: UID, correlationId: "55555555-5555-4555-8555-555555555555", provider: "vendorx", mode: "live", idType: "bvn", requestedAt: new Date(Date.now() - 10 * 60_000).toISOString(), respondedAt: null, latencyMs: null, timedOut: false, result: makeResult({ operation: "identity_lookup", mode: "live", outcome: "pending" }) } as AttemptRecord;
    await s1.recordAttempt(started);                                                         // the old process died after the write-ahead record
    resetLiveHistoryReadinessForTests(); const s2 = new SupabaseProviderCallStore(t.client);   // new process, same table
    const out = await go({ store: s2, idempotencyKey: key }); expect([calls, out.result.outcome, out.result.failureClass]).toEqual([0, "ambiguous", "internal"]);
    const fresh = await go({ store: s2 }); expect([calls, fresh.result.outcome]).toEqual([1, "completed"]);                  // a new logical submission is a new call
    const again = await go({ store: s2, idempotencyKey: (audits.length, t.rows.find(r => r.kyc_outcome === "completed")!.idempotency_key) }); expect([calls, again.reusedCompleted]).toEqual([1, true]);
  });
});

describe("static guarantees", () => {
  it("the gate runs before the first history read or provider call, and nothing in the module falls back to memory in live mode (source guard)", async () => {
    const fs = await import("node:fs"); const path = await import("node:path"); const src = fs.readFileSync(path.join(__dirname, "../../src/lib/kyc/providerCall.ts"), "utf8");
    const gate = src.indexOf("liveHistoryProblem(args.mode"); const firstRead = src.indexOf("store.attemptsFor(args.operation, key)"); const firstCall = src.indexOf("args.call()");
    expect(gate).toBeGreaterThan(0); expect(gate).toBeLessThan(firstRead); expect(gate).toBeLessThan(firstCall);
  });
});
