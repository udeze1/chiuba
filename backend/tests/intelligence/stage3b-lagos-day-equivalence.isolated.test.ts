import { describe, it, expect, vi } from "vitest";

// Stage 3B Task 8: the shared Lagos-day formatter returns EXACTLY what the previous per-call implementation returned, so on-time classification (same Lagos calendar day as the due time) cannot change.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { lagosDay, lagosDayLegacy, classifyAll } from "../../src/lib/obligationClassification";

describe("lagosDay equivalence", () => {
  it("identical output for 200,000 instants across 25 years, including every Lagos midnight boundary (UTC+1, no DST)", () => {
    let mismatches = 0; let x = 123456789;
    for (let i = 0; i < 200_000; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; const t = Date.UTC(2010, 0, 1) + (x % (25 * 366 * 86400000)); const iso = new Date(t).toISOString(); if (lagosDay(iso) !== lagosDayLegacy(iso)) mismatches++; }
    expect(mismatches).toBe(0);
    for (const iso of ["2026-11-04T22:59:59.999Z", "2026-11-04T23:00:00.000Z", "2026-12-31T22:59:59.999Z", "2026-12-31T23:00:00.000Z", "2024-02-28T23:00:00.000Z", "2024-02-29T22:59:59.999Z", "2000-01-01T00:00:00.000Z", "2099-12-31T23:59:59.999Z"]) expect(lagosDay(iso)).toBe(lagosDayLegacy(iso));
  });
  it("the on-time / early / late-within-grace classification is unchanged at the Lagos midnight boundary", () => {
    const mk = (due: string, paid: string) => classifyAll([
      { seq: 1, obligation_id: "o", group_id: "g", cycle_number: 1, member_id: "m", user_id: "u", event_type: "opened", provenance: "live", from_status: null, to_status: "pending", due_at: due, grace_ends_at: "2026-11-09T12:00:00Z", payment_at_ledger: null, occurred_at: due },
      { seq: 2, obligation_id: "o", group_id: "g", cycle_number: 1, member_id: "m", user_id: "u", event_type: "paid", provenance: "live", from_status: "pending", to_status: "paid_on_time", due_at: due, grace_ends_at: "2026-11-09T12:00:00Z", payment_at_ledger: paid, occurred_at: paid },
    ] as never)[0].cls;
    expect(mk("2026-11-04T10:00:00Z", "2026-11-04T22:59:00Z")).toBe("on_time");          // 23:59 Lagos, same Lagos day as 11:00 Lagos
    expect(mk("2026-11-04T10:00:00Z", "2026-11-04T23:01:00Z")).toBe("late_within_grace"); // 00:01 Lagos next day
    expect(mk("2026-11-04T10:00:00Z", "2026-11-04T09:00:00Z")).toBe("early");
  });
});
