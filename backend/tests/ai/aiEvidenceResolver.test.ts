import { describe, it, expect, beforeEach, vi } from "vitest";

// AI Operational Layer V1, D3 (Read-Only Evidence Traceability). Proves the
// resolver (a) never performs a write of any kind, (b) shares the exact same
// allowlist createFinding()/verifyEvidenceResolves() already use at write
// time (F4) — not a second, parallel one — and (c) degrades honestly
// (resolved: false + a reason) rather than throwing or silently omitting,
// for every way a lookup can fail to produce a real record.

const h = vi.hoisted(() => {
  const tables: Record<string, any[]> = {};
  const calls: { table: string; mode: string }[] = [];
  const forcedErrorTables = new Set<string>();

  function from(name: string) {
    tables[name] ??= [];
    const filters: ((r: any) => boolean)[] = [];
    let single = false;
    let projectedCols: string[] | null = null;
    const api: any = {
      // Faithful to real PostgREST: only the requested columns come back,
      // never the full row — this is what actually proves the resolver
      // selects a curated projection instead of "select *".
      select: (cols: string) => { calls.push({ table: name, mode: "select" }); projectedCols = cols.split(",").map(c => c.trim()); return api; },
      insert: () => { calls.push({ table: name, mode: "insert" }); throw new Error(`unexpected INSERT on ${name} — the evidence resolver must never write`); },
      update: () => { calls.push({ table: name, mode: "update" }); throw new Error(`unexpected UPDATE on ${name} — the evidence resolver must never write`); },
      upsert: () => { calls.push({ table: name, mode: "upsert" }); throw new Error(`unexpected UPSERT on ${name} — the evidence resolver must never write`); },
      delete: () => { calls.push({ table: name, mode: "delete" }); throw new Error(`unexpected DELETE on ${name} — the evidence resolver must never write`); },
      eq: (c: string, v: any) => { filters.push(r => r[c] === v); return api; },
      maybeSingle: () => { single = true; return api; },
      then: (resolve: any, reject: any) => {
        if (forcedErrorTables.has(name)) {
          return Promise.resolve({ data: null, error: { message: `simulated lookup failure on ${name}` } }).then(resolve, reject);
        }
        const matched = (tables[name] ?? []).filter(r => filters.every(f => f(r)))
          .map(r => projectedCols ? Object.fromEntries(projectedCols.filter(c => c in r).map(c => [c, r[c]])) : r);
        return Promise.resolve({ data: single ? (matched[0] ?? null) : matched, error: null }).then(resolve, reject);
      },
    };
    return api;
  }

  return {
    tables, calls, forcedErrorTables,
    supabase: { from },
    reset() {
      for (const k of Object.keys(tables)) delete tables[k];
      calls.length = 0;
      forcedErrorTables.clear();
    },
  };
});

vi.mock("../../src/lib/supabase", () => ({ supabase: h.supabase }));

import { resolveEvidenceForDisplay, __EVIDENCE_PROJECTION_TABLES } from "../../src/lib/ai/aiEvidenceResolver";
import { AI_EVIDENCE_SOURCE_KEYS } from "../../src/lib/ai/aiFindings";

function seed(table: string, row: any) {
  h.tables[table] ??= [];
  h.tables[table].push(row);
}

beforeEach(() => h.reset());

describe("D3 — evidence projections share the exact write-time allowlist (no second source of truth)", () => {
  it("every AI_EVIDENCE_SOURCE_KEYS table has a projection, and every projected table is in AI_EVIDENCE_SOURCE_KEYS", () => {
    const writeAllowed = Object.keys(AI_EVIDENCE_SOURCE_KEYS).sort();
    const readProjected = [...__EVIDENCE_PROJECTION_TABLES].sort();
    expect(readProjected).toEqual(writeAllowed);
  });
});

describe("D3 — resolving real evidence", () => {
  it("resolves a real reconciliation_runs row to its curated safe fields", async () => {
    seed("reconciliation_runs", { id: "run-1", run_type: "full", status: "completed", started_at: "t1", completed_at: "t2", metadata: { secret: "not selected" } });
    const [result] = await resolveEvidenceForDisplay([{ table: "reconciliation_runs", id: "run-1" }]);
    expect(result).toEqual({
      table: "reconciliation_runs", id: "run-1", resolved: true,
      record: { id: "run-1", run_type: "full", status: "completed", started_at: "t1", completed_at: "t2" },
    });
  });

  it("resolves a real trust_engine row, including inputs_snapshot (already exposed by the existing ungated trust-engine route)", async () => {
    seed("trust_engine", {
      id: "te-1", user_id: "u-1", computed_at: "t", chiuba_trust_score: 0.7, display_score: 70, display_band: "b",
      confidence_band: "c", maturity_stage: "m", in_recovery_mode: false, severe_violation: false, velocity_cap_hit: false,
      score_trend: "stable", score_delta: 0, score_velocity: 0, score_velocity_cap: 0, risk_state: "ok",
      inputs_snapshot: { consistency: 0.9 },
    });
    const [result] = await resolveEvidenceForDisplay([{ table: "trust_engine", id: "te-1" }]);
    expect(result.resolved).toBe(true);
    if (result.resolved) expect(result.record.inputs_snapshot).toEqual({ consistency: 0.9 });
  });

  it("resolves multiple evidence items across different tables in the given order", async () => {
    seed("fraud_flags", { id: "ff-1", user_id: "u-1", flag_type: "velocity", severity: 4, metadata: {}, status: "open", created_at: "t" });
    seed("cross_account_signals", { id: "sig-1", primary_user_id: "u-1", related_user_ids: [], signal_type: "s", confidence: 0.5, detected_at: "t" });
    const results = await resolveEvidenceForDisplay([
      { table: "fraud_flags", id: "ff-1" },
      { table: "cross_account_signals", id: "sig-1" },
    ]);
    expect(results.map(r => r.table)).toEqual(["fraud_flags", "cross_account_signals"]);
    expect(results.every(r => r.resolved)).toBe(true);
  });
});

describe("D3 — honest degradation instead of throwing or silently omitting", () => {
  it("a row that no longer exists resolves to 'evidence record no longer available'", async () => {
    const [result] = await resolveEvidenceForDisplay([{ table: "reconciliation_runs", id: "ghost" }]);
    expect(result).toEqual({ table: "reconciliation_runs", id: "ghost", resolved: false, reason: "evidence record no longer available" });
  });

  it("a table outside the allowlist resolves to 'not an allowed evidence source', without ever querying it", async () => {
    const [result] = await resolveEvidenceForDisplay([{ table: "transactions", id: "t-1" }]);
    expect(result).toEqual({ table: "transactions", id: "t-1", resolved: false, reason: "not an allowed evidence source" });
    expect(h.calls.some(c => c.table === "transactions")).toBe(false);
  });

  it("a prototype-pollution-style table name resolves safely, not an unallowed passthrough", async () => {
    const [result] = await resolveEvidenceForDisplay([{ table: "constructor", id: "x" }]);
    expect(result.resolved).toBe(false);
  });

  it("a malformed reference (missing id, wrong type) resolves without throwing", async () => {
    const results = await resolveEvidenceForDisplay([{ table: "fraud_flags" } as any, { table: "fraud_flags", id: "" } as any]);
    expect(results.every(r => r.resolved === false)).toBe(true);
  });

  it("a genuine lookup error resolves to 'lookup failed' rather than throwing or crashing the whole batch", async () => {
    seed("fraud_flags", { id: "ff-1", user_id: "u-1", flag_type: "velocity", severity: 4, metadata: {}, status: "open", created_at: "t" });
    h.forcedErrorTables.add("fraud_flags");
    const [result] = await resolveEvidenceForDisplay([{ table: "fraud_flags", id: "ff-1" }]);
    expect(result).toEqual({ table: "fraud_flags", id: "ff-1", resolved: false, reason: "lookup failed" });
  });

  it("an empty evidence array resolves to an empty result, not an error", async () => {
    expect(await resolveEvidenceForDisplay([])).toEqual([]);
  });
});

describe("D3 — this module never writes, ever", () => {
  it("resolving every kind of outcome (found, missing, disallowed, malformed) touches the fake DB only via select()", async () => {
    seed("reconciliation_runs", { id: "run-1", run_type: "full", status: "completed", started_at: "t", completed_at: "t" });
    await resolveEvidenceForDisplay([
      { table: "reconciliation_runs", id: "run-1" }, // found
      { table: "reconciliation_runs", id: "ghost" }, // missing
      { table: "transactions", id: "t-1" }, // disallowed
      { table: "fraud_flags" } as any, // malformed
    ]);
    expect(h.calls.length).toBeGreaterThan(0);
    expect(h.calls.every(c => c.mode === "select")).toBe(true);
  });
});
