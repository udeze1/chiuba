import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 / Phase 4 (M-C02, M-C07, F-07, F-26, D-S3-05; settled decision 1): too little evidence is UNKNOWN, never perfect. ISOLATED: fake database.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/capacity", () => ({ triggerCapacity: async () => undefined }));
import { runMetricsPipeline } from "../../src/lib/metrics";
import { assessSample, evidenceConfidence, toStoredConfidence } from "../../src/lib/evidenceSufficiency";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const sig = (u: string, d: number, v: number, dir = "positive") => T("behavioral_signals").push({ id: `s${T("behavioral_signals").length}`, user_id: u, created_at: ago(d), signal_direction: dir, adjusted_signal: v, signal_core: "reliability", product_type: "group_savings" });
const row = (u: string, w: string) => T("behavioral_metrics").find(r => r.user_id === u && r.product_context === "combined" && r.window_type === w);
beforeEach(() => { resetAll(); for (const t of ["behavioral_signals", "behavioral_metrics"]) (db as any)[t] = []; });

describe("metrics: one-point windows are unknown, sufficient windows are unchanged", () => {
  it("a single signal gives NULL consistency and volatility (not 1.0 / 0), and the window stays cold-start", async () => {
    T("accounts").push({ id: "a1", owner_id: "u-one" }); sig("u-one", 3, 1.0);
    await runMetricsPipeline();
    const r = row("u-one", "30_day");
    expect(r.is_cold_start).toBe(true);
    expect(r.consistency_score).toBeNull(); expect(r.volatility_score).toBeNull(); expect(r.volatility_index).toBeNull(); expect(r.behavioral_variance).toBeNull();
  });
  it("four signals (still below the existing 5-signal floor) are unknown too", async () => {
    T("accounts").push({ id: "a2", owner_id: "u-four" }); for (const d of [10, 8, 6, 4]) sig("u-four", d, 0.3);
    await runMetricsPipeline();
    expect(row("u-four", "30_day").consistency_score).toBeNull();
  });
  it("at the floor (5 signals) the numbers are exactly what they were: six identical signals → consistency 1, six mixed → 1 − stdDev", async () => {
    T("accounts").push({ id: "a3", owner_id: "u-six" }); for (const d of [20, 17, 14, 11, 8, 5]) sig("u-six", d, 1.0);
    T("accounts").push({ id: "a4", owner_id: "u-mix" }); for (const d of [20, 17, 14]) sig("u-mix", d, 1.0); for (const d of [11, 8, 5]) sig("u-mix", d, 0.3);
    await runMetricsPipeline();
    expect(row("u-six", "30_day").consistency_score).toBe(1);
    expect(row("u-mix", "30_day").consistency_score).toBeCloseTo(1 - 0.35, 6);       // population std of {1,1,1,.3,.3,.3} = 0.35
    expect(row("u-six", "30_day").is_cold_start).toBe(false);
  });
  it("recovery stays null when there was nothing to recover from (unchanged)", async () => {
    T("accounts").push({ id: "a5", owner_id: "u-clean" }); for (const d of [20, 17, 14, 11, 8, 5]) sig("u-clean", d, 1.0);
    await runMetricsPipeline();
    expect(row("u-clean", "30_day").recovery_score).toBeNull();
  });
});

describe("evidence sufficiency helpers (settled decision 1)", () => {
  it("assessSample is a plain floor", () => { expect(assessSample(2, 3).sufficient).toBe(false); expect(assessSample(3, 3).sufficient).toBe(true); });
  it("confidence is the WEAKEST of quantity, recency and quality", () => {
    expect(evidenceConfidence({ count: 2, minimum: 3, daysSinceLatest: 1, problemShare: 0 }).level).toBe("unknown");           // tiny fresh clean sample
    expect(evidenceConfidence({ count: 40, minimum: 3, daysSinceLatest: 400, problemShare: 0 }).level).toBe("low");             // large but old
    expect(evidenceConfidence({ count: 40, minimum: 3, daysSinceLatest: 2, problemShare: 0.6 }).level).toBe("low");             // large, fresh, doubtful
    expect(evidenceConfidence({ count: 40, minimum: 3, daysSinceLatest: 2, problemShare: 0.05 }).level).toBe("high");
    expect(evidenceConfidence({ count: 40, minimum: 3, daysSinceLatest: 2, problemShare: null }).level).toBe("moderate");       // quality not assessed caps it
    expect(evidenceConfidence({ count: 4, minimum: 3, daysSinceLatest: 2, problemShare: 0 }).level).toBe("low");
    expect(evidenceConfidence({ count: 0, minimum: 3, daysSinceLatest: null, problemShare: null }).basis.join(" ")).toMatch(/at least 3 needed/);
  });
  it("the stored label never exceeds the evidence", () => {
    expect(toStoredConfidence("unknown")).toBe("low"); expect(toStoredConfidence("moderate")).toBe("moderate"); expect(toStoredConfidence("high")).toBe("high");
  });
});
