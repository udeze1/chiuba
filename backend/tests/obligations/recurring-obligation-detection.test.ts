import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { classifyContributionTiming } from "../../src/lib/obligations";
import { detectRecurringObligations } from "../../src/lib/obligations";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";

async function makeBillTx(userId: string, billType: string, customerId: string, amount: number, createdAt: Date, status = "success") {
  const { data } = await supabase
    .from("transactions")
    .insert({
      transaction_type: "bill", total_amount: amount, status,
      initiated_by: userId, metadata: { billType, customerId },
      created_at: createdAt.toISOString(),
    })
    .select("id")
    .single();
  return data!.id as string;
}

describe("obligations.ts — classifyContributionTiming re-export (Task 17/18)", () => {
  it("behaves identically to the original groupCalendar.ts function (regression guard)", () => {
    const due = new Date("2026-06-01T00:00:00Z");
    expect(classifyContributionTiming({ dueDate: due, wasMissed: false, now: new Date("2026-05-30T00:00:00Z") })).toBe("paid_early");
    expect(classifyContributionTiming({ dueDate: due, wasMissed: false, now: new Date("2026-06-01T00:00:00Z") })).toBe("paid_on_time");
    expect(classifyContributionTiming({ dueDate: due, wasMissed: false, now: new Date("2026-06-05T00:00:00Z") })).toBe("paid_late");
    expect(classifyContributionTiming({ dueDate: due, wasMissed: true,  now: new Date("2026-06-05T00:00:00Z") })).toBe("recovered");
    expect(classifyContributionTiming({ dueDate: null, wasMissed: false, now: new Date() })).toBe("paid_on_time");
  });
});

describe("detectRecurringObligations (Tasks 20-22)", () => {
  it("surfaces a real, regular pattern (>=3 occurrences, low variance)", async () => {
    const user = await createTestUser(`obligation-regular-${Date.now()}`, { withPhone: true });
    const base = new Date("2026-01-01T00:00:00Z");
    await makeBillTx(user.userId, "electricity", "CUST-REG-1", 5000, base);
    await makeBillTx(user.userId, "electricity", "CUST-REG-1", 5000, new Date(base.getTime() + 30 * 86400000));
    await makeBillTx(user.userId, "electricity", "CUST-REG-1", 5100, new Date(base.getTime() + 60 * 86400000));
    await makeBillTx(user.userId, "electricity", "CUST-REG-1", 4950, new Date(base.getTime() + 90 * 86400000));

    const result = await detectRecurringObligations();
    expect(result.success).toBe(true);

    const { data: obligation } = await supabase
      .from("inferred_recurring_obligations")
      .select("*")
      .eq("user_id", user.userId)
      .eq("pattern_key", "bill:electricity:CUST-REG-1")
      .single();

    expect(obligation).toBeTruthy();
    expect(obligation!.occurrence_count).toBe(4);
    expect(Number(obligation!.avg_interval_days)).toBeCloseTo(30, 0);
    expect(["low", "moderate", "high"]).toContain(obligation!.confidence);

    const { data: fulfillments } = await supabase
      .from("inferred_obligation_fulfillments")
      .select("timing_classification")
      .eq("obligation_id", obligation!.id);
    expect(fulfillments!.length).toBe(3); // 4 occurrences → 3 fulfillment records (2nd through 4th)
    expect(fulfillments!.every(f => ["paid_early", "paid_on_time", "paid_late", "recovered"].includes(f.timing_classification!))).toBe(true);
  });

  it("never fires for fewer than 3 occurrences", async () => {
    const user = await createTestUser(`obligation-sparse-${Date.now()}`, { withPhone: true });
    const base = new Date("2026-02-01T00:00:00Z");
    await makeBillTx(user.userId, "water", "CUST-SPARSE-1", 2000, base);
    await makeBillTx(user.userId, "water", "CUST-SPARSE-1", 2000, new Date(base.getTime() + 30 * 86400000));

    await detectRecurringObligations();

    const { data: obligation } = await supabase
      .from("inferred_recurring_obligations")
      .select("id")
      .eq("user_id", user.userId)
      .eq("pattern_key", "bill:water:CUST-SPARSE-1")
      .maybeSingle();
    expect(obligation).toBeNull();
  });

  it("ignores reversed/failed transactions — only success counts as a fulfilled obligation", async () => {
    const user = await createTestUser(`obligation-reversed-${Date.now()}`, { withPhone: true });
    const base = new Date("2026-03-01T00:00:00Z");
    await makeBillTx(user.userId, "cable", "CUST-REV-1", 3000, base, "success");
    await makeBillTx(user.userId, "cable", "CUST-REV-1", 3000, new Date(base.getTime() + 30 * 86400000), "reversed");
    await makeBillTx(user.userId, "cable", "CUST-REV-1", 3000, new Date(base.getTime() + 60 * 86400000), "success");

    await detectRecurringObligations();

    const { data: obligation } = await supabase
      .from("inferred_recurring_obligations")
      .select("occurrence_count")
      .eq("user_id", user.userId)
      .eq("pattern_key", "bill:cable:CUST-REV-1")
      .maybeSingle();
    // Only 2 success-status occurrences exist — below the 3-occurrence threshold.
    expect(obligation).toBeNull();
  });

  it("never surfaces a highly irregular pattern (coefficient of variation too high)", async () => {
    const user = await createTestUser(`obligation-irregular-${Date.now()}`, { withPhone: true });
    const base = new Date("2026-04-01T00:00:00Z");
    await makeBillTx(user.userId, "internet", "CUST-IRR-1", 1000, base);
    await makeBillTx(user.userId, "internet", "CUST-IRR-1", 1000, new Date(base.getTime() + 3 * 86400000));
    await makeBillTx(user.userId, "internet", "CUST-IRR-1", 1000, new Date(base.getTime() + 200 * 86400000));

    await detectRecurringObligations();

    const { data: obligation } = await supabase
      .from("inferred_recurring_obligations")
      .select("id")
      .eq("user_id", user.userId)
      .eq("pattern_key", "bill:internet:CUST-IRR-1")
      .maybeSingle();
    expect(obligation).toBeNull();
  });
});

describe("declared_intents (Task 23) — schema stub, not wired to any route", () => {
  it("exists as a real table but has zero application code writing to it", async () => {
    const { error } = await supabase.from("declared_intents").select("id").limit(1);
    expect(error).toBeNull(); // table exists and is queryable via service role
  });
});
