import { describe, it, expect, vi, beforeEach } from "vitest";

// DAY 101, F-TL-2: "active users" and the platform recovery rate count CUSTOMER activity only. A reversal, fee, reward, refund or suspense row is created by the system (its initiated_by is the owning customer, or null) and must never make a customer
// "active" or "recovered". DR-TL2 (Day 104): the customer-initiated list in lib/tpv.ts is applied (a payout RECEIVED is group participation, not customer-initiated). Isolated: an in-memory table applies the real query filters.
type Row = Record<string, any>;
const state = { transactions: [] as Row[], profiles: [] as Row[], upserts: [] as Row[] };
const DAY = "2026-11-20";

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = []; let head = false;
  const rows = () => ((state as any)[table] ?? []).filter((r: Row) => filters.every((f) => f(r)));
  const b: any = {
    select: (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; return b; },
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return b; },
    in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return b; },
    gte: (k: string, v: string) => { filters.push((r) => String(r[k]) >= v); return b; },
    lte: (k: string, v: string) => { filters.push((r) => String(r[k]) <= v); return b; },
    order: () => b, limit: () => b, range: () => b,
    insert: () => { const w: any = { select: () => w, single: async () => ({ data: { id: "x1" }, error: null }), then: (res: (v: unknown) => unknown) => res({ data: null, error: null }) }; return w; },
    upsert: (row: Row) => { state.upserts.push(row); return { select: () => ({ single: async () => ({ data: { id: "m1" }, error: null }) }) }; },
    single: async () => ({ data: rows()[0] ?? null, error: null }), maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => res(head ? { data: null, count: rows().length, error: null } : { data: rows(), count: rows().length, error: null }),
  };
  return b;
}
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => builder(t) } }));

const tx = (type: string, user: string | null, status = "success", at = `${DAY}T12:00:00.000Z`): Row => ({ id: `${type}-${user}-${state.transactions.length}`, transaction_type: type, initiated_by: user, status, created_at: at });

beforeEach(() => { state.transactions = []; state.upserts = []; state.profiles = [{ id: "A", account_status: "active", created_at: "2026-01-01T00:00:00Z" }, { id: "B", account_status: "active", created_at: "2026-01-01T00:00:00Z" }, { id: "C", account_status: "active", created_at: "2026-01-01T00:00:00Z" }]; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("active users count customer activity only", () => {
  it("a customer who only received a reversal, fee, reward, refund or suspense row is NOT active; a real transfer, withdrawal or contribution is", async () => {
    const { computeUserMetrics } = await import("../../src/lib/analytics");
    state.transactions = [
      tx("transfer", "A"),                                   // genuine customer activity
      tx("reversal", "B"), tx("fee", "B"), tx("fee_reversal", "B"), tx("reward", "B"), tx("refund", "B"), tx("payout", "B"), tx("suspense_credit", null), tx("emergency_fund_disbursement", "B"),   // system-created: never activity
      tx("contribution", "C", "failed"),                     // failed is not activity
    ];
    await computeUserMetrics(DAY);
    expect(state.upserts).toHaveLength(1); expect(state.upserts[0].active_users).toBe(1);
  });

  it("legitimate customer activity of every customer-initiated type still counts (one user each)", async () => {
    const { computeUserMetrics } = await import("../../src/lib/analytics");
    state.transactions = [tx("transfer", "A"), tx("withdrawal", "B"), tx("airtime", "C"), tx("bill", "D"), tx("contribution", "E"), tx("data", "F"), tx("deposit", "G")];
    await computeUserMetrics(DAY);
    expect(state.upserts[0].active_users).toBe(7);
  });

  it("churn uses the same definition: a customer whose only recent rows are system-created is churned", async () => {
    const { computeUserMetrics } = await import("../../src/lib/analytics");
    const recent = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    state.transactions = [tx("transfer", "A", "success", recent), tx("reversal", "B", "success", recent), tx("fee", "C", "success", recent)];
    await computeUserMetrics(DAY);
    expect(state.upserts[0].churned_users).toBe(2);   // B and C only had system rows
  });
});

describe("platform recovery rate is not inflated by the refund of the failed payment itself", () => {
  it("a customer whose payment failed and was refunded is NOT 'recovered' until a genuine customer transaction succeeds", async () => {
    const { getPlatformRecoveryRate } = await import("../../src/lib/analytics");
    const now = new Date().toISOString();
    state.transactions = [tx("withdrawal", "A", "reversed", now), tx("reversal", "A", "success", now)];
    expect(await getPlatformRecoveryRate(30)).toMatchObject({ failedUsers: 1, recoveredUsers: 0 });
    state.transactions.push(tx("transfer", "A", "success", now));
    expect(await getPlatformRecoveryRate(30)).toMatchObject({ failedUsers: 1, recoveredUsers: 1 });
  });
});

// DAY 104 (DR-TL2, Stage B): the three categories, the overlay rule and the group series.
describe("activity categories (customer-initiated, group participation, system-generated)", () => {
  it("every transaction type belongs to exactly one of: customer-initiated, payout (group only) or system-generated; a contribution is customer-initiated AND group participation", async () => {
    const t = await import("../../src/lib/tpv");
    const all = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill", "utility_payment", "reversal", "fee", "fee_reversal", "reward", "interest", "refund", "emergency_fund_disbursement", "suspense_credit"];
    for (const ty of all) {
      const owners = [t.isCustomerActivityType(ty) ? "customer" : null, ty === "payout" ? "payout" : null, t.isSystemType(ty) ? "system" : null].filter(Boolean);
      expect(owners, ty).toHaveLength(1);
    }
    expect(t.isCustomerActivityType("payout")).toBe(false); expect(t.isGroupActivityType("payout")).toBe(true);
    expect(t.isCustomerActivityType("contribution") && t.isGroupActivityType("contribution")).toBe(true);
    expect((t.CUSTOMER_ACTIVITY_TYPES as readonly string[]).filter((x) => (t.SYSTEM_TYPES as readonly string[]).includes(x))).toEqual([]);
  });

  it("TPV (money volume) is unchanged and counts each transaction once: the activity overlay is never added to it", async () => {
    const t = await import("../../src/lib/tpv");
    expect([...t.TPV_TYPES]).toEqual(["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"]);
    const rows = [{ type: "contribution", amt: 100 }, { type: "payout", amt: 300 }, { type: "transfer", amt: 50 }, { type: "fee", amt: 10 }];
    const tpv = rows.filter((r) => t.isTpvType(r.type)).reduce((n, r) => n + r.amt, 0);
    expect(tpv).toBe(450);                                   // the contribution appears in the customer series and the group series, but its money is counted once
  });

  it("group participation is its own series: a payout-only member is group-active but NOT customer-active; a contribution-only member is both; a system-only row is neither; the row is marked definition version 2", async () => {
    const { computeUserMetrics } = await import("../../src/lib/analytics");
    state.transactions = [tx("payout", "P"), tx("contribution", "C"), tx("transfer", "T"), tx("fee", "S"), tx("reversal", "S2"), tx("emergency_fund_disbursement", "S3")];
    await computeUserMetrics(DAY);
    const row = state.upserts[0];
    expect(row.active_users).toBe(2);                         // C and T
    expect(row.group_active_users).toBe(2);                   // P and C
    expect(row.activity_definition_version).toBe(2);
  });
});
