import { describe, it, expect, vi, beforeEach } from "vitest";

// The money-integrity report scans the whole ledger. Measured on Chiuba-dev (2026-11-12): 1-8 simultaneous calls answered in 2-3 s, 12 simultaneous calls ALL failed with a statement timeout after ~20 s.
// The Command Center asks from two places and every open dashboard asks again on each refresh, so simultaneous identical scans must share one computation, and a failure must stay a failure.
const h = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, impl: null as null | (() => Promise<{ data: unknown; error: { message: string } | null }>) }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { rpc: (fn: string, args: Record<string, unknown>) => { h.calls.push({ fn, ...args }); return h.impl!(); } },
}));

import { getSharedIntegrityReport, resetSharedIntegrityReportForTests, INTEGRITY_REPORT_TTL_MS } from "../../src/lib/integrityReportShare";

const good = (n = 3) => ({ verdict: "attention", needs_attention: Array.from({ length: n }, (_, i) => `measure_${i}`) });
const later = (ms: number, value: { data: unknown; error: { message: string } | null }) => () => new Promise<{ data: unknown; error: { message: string } | null }>((res) => setTimeout(() => res(value), ms));

beforeEach(() => { h.calls = []; h.impl = later(0, { data: good(), error: null }); resetSharedIntegrityReportForTests(); });

describe("shared money-integrity report", () => {
  it("TWELVE simultaneous callers cause exactly ONE report computation and all receive the same answer", async () => {
    h.impl = later(40, { data: good(5), error: null });
    const results = await Promise.all(Array.from({ length: 12 }, () => getSharedIntegrityReport()));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ fn: "money_integrity_report", p_overdue_minutes: 60, p_sample: 0, p_exclude_test_fixtures: false });
    for (const r of results) { expect(r.error).toBeNull(); expect(r.data?.needs_attention).toHaveLength(5); }
    expect(results.filter((r) => !r.shared)).toHaveLength(1);                   // one computed it, eleven shared it
    expect(new Set(results.map((r) => r.computedAt.getTime())).size).toBe(1);   // everyone is told the SAME computation time
  });

  it("a successful answer is reused inside the window and recomputed after it, and the reported age is the computation time", async () => {
    const t0 = Date.now();
    const first = await getSharedIntegrityReport({}, t0);
    const again = await getSharedIntegrityReport({}, t0 + INTEGRITY_REPORT_TTL_MS - 1);
    expect(h.calls).toHaveLength(1); expect(again.shared).toBe(true); expect(again.computedAt).toEqual(first.computedAt);
    await getSharedIntegrityReport({}, t0 + INTEGRITY_REPORT_TTL_MS + 500);
    expect(h.calls).toHaveLength(2);
  });

  it("an ERROR is never remembered: every waiter sees the error (so the page says 'unknown'), and the very next call tries again", async () => {
    h.impl = later(30, { data: null, error: { message: "canceling statement due to statement timeout" } });
    const waiters = await Promise.all(Array.from({ length: 6 }, () => getSharedIntegrityReport()));
    expect(h.calls).toHaveLength(1);
    for (const w of waiters) { expect(w.error?.message).toMatch(/statement timeout/); expect(w.data).toBeNull(); }
    h.impl = later(0, { data: good(2), error: null });
    const recovered = await getSharedIntegrityReport();
    expect(h.calls).toHaveLength(2); expect(recovered.error).toBeNull(); expect(recovered.data?.needs_attention).toHaveLength(2);
  });

  it("a THROWN failure is reported as an error and never remembered", async () => {
    h.impl = () => Promise.reject(new Error("fetch failed"));
    const r = await getSharedIntegrityReport();
    expect(r.data).toBeNull(); expect(r.error?.message).toBe("fetch failed");
    h.impl = later(0, { data: good(), error: null });
    expect((await getSharedIntegrityReport()).error).toBeNull(); expect(h.calls).toHaveLength(2);
  });

  it("a malformed answer (no needs_attention list) is passed on but never remembered, so it can never be mistaken for a clean ledger later", async () => {
    h.impl = later(0, { data: { verdict: "ok" }, error: null });
    const bad = await getSharedIntegrityReport();
    expect(Array.isArray(bad.data?.needs_attention)).toBe(false);
    h.impl = later(0, { data: good(1), error: null });
    const fresh = await getSharedIntegrityReport();
    expect(h.calls).toHaveLength(2); expect(fresh.data?.needs_attention).toHaveLength(1);
  });

  it("different parameters are different computations (a sample or fixture filter is never answered from another call's result)", async () => {
    await getSharedIntegrityReport({});
    await getSharedIntegrityReport({ excludeTestFixtures: true });
    await getSharedIntegrityReport({ sample: 5 });
    expect(h.calls).toHaveLength(3);
    expect(h.calls.map((c) => c.p_exclude_test_fixtures)).toEqual([false, true, false]);
  });
});
