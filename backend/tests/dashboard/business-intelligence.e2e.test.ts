import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { startAdminApp, createTestAdmin, deactivateTestAdmins, login, call, type TestAdmin } from "../helpers/adminApp";
import { CATEGORIES } from "../../src/lib/businessMetrics";

// Business metrics, end to end: real HTTP behind the production admin guard,
// real SQL functions, real database. Figures are cross-checked against
// independent queries, and the "never invent a number" rules are asserted.

let base: string;
let stop: () => void;
let finance: TestAdmin, viewer: TestAdmin, compliance: TestAdmin;
let fin: ReturnType<typeof call>, view: ReturnType<typeof call>, comp: ReturnType<typeof call>;
const createdInputs: { table: string; id: string }[] = [];

// PostgREST returns at most 1,000 rows per request, so read every test user id in pages.
async function testUserIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let off = 0; ; off += 1000) {
    const { data } = await supabase.from("profiles").select("user_id").ilike("full_name", "ZZ_TEST%").order("user_id").range(off, off + 999);
    for (const u of data ?? []) ids.add(u.user_id as string);
    if (!data || data.length < 1000) break;
  }
  // The authoritative definition of "test user" is the name prefix AND, where the test-origin marker migration is installed, the system-controlled marker (OW-37, docs/evidence/money_movement_closure/
  // test_origin_marker_design_2026-11-12.md). A marked account whose name does not start with ZZ_TEST is excluded by the metric functions, so this independent recount must exclude it too. A database
  // without the column answers with an error: the name rule alone applies, exactly as before.
  for (let off = 0; ; off += 1000) {
    const { data, error } = await (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: boolean) => { order: (c: string) => { range: (a: number, b: number) => Promise<{ data: { user_id: string }[] | null; error: unknown }> } } } } })
      .from("profiles").select("user_id").eq("is_test_origin", true).order("user_id").range(off, off + 999);
    if (error || !data) break;
    for (const u of data) ids.add(u.user_id);
    if (data.length < 1000) break;
  }
  return ids;
}

const TPV_TYPES = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"];

beforeAll(async () => {
  process.env.ADMIN_REQUIRE_MFA = "false";
  ({ base, stop } = await startAdminApp());
  finance = await createTestAdmin("finance", { manage_finance_inputs: true });
  viewer = await createTestAdmin("viewer", {});
  compliance = await createTestAdmin("compliance", { manage_aml_cases: true });
  fin = call(base, (await login(finance)).accessToken);
  view = call(base, (await login(viewer)).accessToken);
  comp = call(base, (await login(compliance)).accessToken);
}, 180_000);

afterAll(async () => {
  stop();
  for (const r of createdInputs) await supabase.from(r.table).delete().eq("id", r.id);   // business-input rows only: not ledger data
  await deactivateTestAdmins([finance, viewer, compliance]);
  delete process.env.ADMIN_REQUIRE_MFA;
});

describe("every category answers, honestly", () => {
  for (const c of CATEGORIES) {
    it(`${c.key}: valid statuses, a definition and a source on every metric, and a reason whenever a value is unknown`, async () => {
      const r = await view("GET", `/admin/ops/business/category/${c.key}?period=month`);
      expect(r.status).toBe(200);
      expect(r.body.metrics.length).toBeGreaterThan(0);
      for (const m of r.body.metrics) {
        expect(["verified", "partial", "provisional", "unavailable"]).toContain(m.status);
        expect(typeof m.definition).toBe("string");
        expect(typeof m.source).toBe("string");
        if (m.value === null) {
          expect(m.status).toBe("unavailable");
          expect(String(m.note ?? "").length).toBeGreaterThan(5);        // unknown always says why
        } else {
          expect(Number.isFinite(m.value)).toBe(true);
          expect(m.status).not.toBe("unavailable");
        }
      }
    }, 90_000);
  }

  it("rejects an unknown category and falls back to month for a bad period", async () => {
    expect((await view("GET", "/admin/ops/business/category/nonsense")).status).toBe(404);
    const r = await view("GET", "/admin/ops/business/category/money?period=decade");
    expect(r.body.period).toBe("month");
  });
});

describe("figures match independent calculations", () => {
  it("TPV and transaction count equal a direct scan of successful TPV-type transactions (test users excluded)", async () => {
    const r = await view("GET", "/admin/ops/business/category/money?period=month");
    const to = new Date(r.body.generatedAt);
    const from = new Date(to.getTime() - 30 * 86_400_000);
    const test = await testUserIds();
    let volume = 0, n = 0;
    for (let off = 0; ; off += 1000) {
      const { data } = await supabase.from("transactions").select("total_amount, initiated_by").eq("status", "success").in("transaction_type", TPV_TYPES).gte("created_at", from.toISOString()).lt("created_at", to.toISOString()).order("created_at").order("id").range(off, off + 999);
      for (const t of data ?? []) if (!t.initiated_by || !test.has(t.initiated_by as string)) { volume += Number(t.total_amount); n++; }
      if (!data || data.length < 1000) break;
    }
    const metrics = Object.fromEntries(r.body.metrics.map((m: any) => [m.key, m.value]));
    expect(metrics.tpv).toBe(volume);
    expect(metrics.tx_count).toBe(n);
  }, 90_000);

  it("new users equals a direct count", async () => {
    const r = await view("GET", "/admin/ops/business/category/growth?period=year");
    const to = new Date(r.body.generatedAt);
    const from = new Date(to.getTime() - 365 * 86_400_000);
    // profiles.created_at is a timestamp WITHOUT time zone whose default is now() in the DATABASE's own zone. The metric function compares it using that zone; a PostgREST filter string with "Z" is read as a bare clock time. On a UTC database (hosted Supabase) the two agree. The local rehearsal database runs in Africa/Lagos (UTC+1), so the recount must express its bounds in the database's clock or it misses the rows created in the last hour of the window (the five "DEV · E2E Member" fixtures, 2026-11-12 investigation). Set TEST_DB_UTC_OFFSET_HOURS=1 for such a database.
    const dbOffsetMs = Number(process.env.TEST_DB_UTC_OFFSET_HOURS ?? 0) * 3_600_000;
    const dbClock = (d: Date) => new Date(d.getTime() + dbOffsetMs).toISOString();
    const test = await testUserIds();
    let n = 0;
    for (let off = 0; ; off += 1000) {
      const { data } = await supabase.from("profiles").select("user_id").gte("created_at", dbClock(from)).lt("created_at", dbClock(to)).order("user_id").range(off, off + 999);
      n += (data ?? []).filter((p) => !test.has(p.user_id as string)).length;
      if (!data || data.length < 1000) break;
    }
    expect(r.body.metrics.find((m: any) => m.key === "new_users").value).toBe(n);
  }, 60_000);

  it("gross revenue equals the operating-account credits for successful fee transactions", async () => {
    const r = await view("GET", "/admin/ops/business/category/revenue?period=year");
    const to = new Date(r.body.generatedAt), from = new Date(to.getTime() - 365 * 86_400_000);
    const test = await testUserIds();
    const { data: op } = await supabase.from("accounts").select("id").eq("account_type", "chiuba_operating").eq("account_status", "active").single();
    const { data: fees } = await supabase.from("transactions").select("id, initiated_by").eq("transaction_type", "fee").eq("status", "success").gte("created_at", from.toISOString()).lt("created_at", to.toISOString()).limit(5000);
    const real = (fees ?? []).filter((f) => !f.initiated_by || !test.has(f.initiated_by as string)).map((f) => f.id as string);
    let gross = 0;
    for (let i = 0; i < real.length; i += 200) {
      const { data } = await supabase.from("ledger_entries").select("amount").eq("account_id", op!.id).eq("entry_type", "credit").in("transaction_id", real.slice(i, i + 200));
      gross += (data ?? []).reduce((s, e) => s + Number(e.amount), 0);
    }
    expect(r.body.metrics.find((m: any) => m.key === "gross_revenue").value).toBe(gross);
  }, 90_000);
});

describe("nothing is invented when inputs are missing", () => {
  it("unit economics and company health show 'awaiting input', never 0", async () => {
    const ue = await view("GET", "/admin/ops/business/category/unit-economics?period=month");
    for (const k of ["cac_by_channel"]) expect(ue.body.metrics.find((m: any) => m.key === k).value).toBeNull();
    const co = await view("GET", "/admin/ops/business/category/company?period=month");
    const cash = co.body.metrics.find((m: any) => m.key === "cash_balance");
    // Before anyone enters finances (or if none exist), cash is unknown, not zero.
    if (!co.body.breakdowns.months?.length) {
      expect(cash.value).toBeNull();
      expect(cash.note).toMatch(/Awaiting business input/);
      expect(co.body.metrics.find((m: any) => m.key === "runway").value).toBeNull();
    }
  }, 90_000);

  it("AML and STR counts are withheld from admins without the permission, shown to those with it", async () => {
    const plain = await view("GET", "/admin/ops/business/category/risk?period=month");
    expect(plain.body.metrics.find((m: any) => m.key === "aml_cases")).toMatchObject({ value: null, status: "unavailable" });
    expect(plain.body.metrics.find((m: any) => m.key === "aml_cases").note).toMatch(/Restricted/);
    const allowed = await comp("GET", "/admin/ops/business/category/risk?period=month");
    expect(allowed.body.metrics.find((m: any) => m.key === "aml_cases").value).not.toBeNull();
  }, 90_000);
});

describe("business inputs turn unavailable metrics into numbers", () => {
  it("are restricted to manage_finance_inputs", async () => {
    expect((await view("POST", "/admin/ops/business/inputs/marketing-spend", { periodStart: "2026-10-01", periodEnd: "2026-10-31", amount: 1000 })).status).toBe(403);
    expect((await view("POST", "/admin/ops/business/inputs/provider-cost-rates", { transactionType: "withdrawal", fixedFee: 10 })).status).toBe(403);
    expect((await view("POST", "/admin/ops/business/inputs/company-financials", { month: "2026-10", cashBalance: 1 })).status).toBe(403);
  });

  it("rejects malformed input", async () => {
    expect((await fin("POST", "/admin/ops/business/inputs/marketing-spend", { periodStart: "2026-10-31", periodEnd: "2026-10-01", amount: 5 })).status).toBe(400);
    expect((await fin("POST", "/admin/ops/business/inputs/marketing-spend", { periodStart: "2026-10-01", periodEnd: "2026-10-31", amount: -5 })).status).toBe(400);
    expect((await fin("POST", "/admin/ops/business/inputs/company-financials", { month: "October" })).status).toBe(400);
    expect((await fin("POST", "/admin/ops/business/inputs/company-financials", { month: "2026-10" })).status).toBe(400);
    expect((await fin("POST", "/admin/ops/business/inputs/provider-cost-rates", { transactionType: "withdrawal", percentFee: 500 })).status).toBe(400);
  });

  it("marketing spend produces CAC, and the write is audited", async () => {
    const w = await fin("POST", "/admin/ops/business/inputs/marketing-spend", { periodStart: "2026-09-01", periodEnd: "2026-10-31", amount: 100000, channel: "zz test", notes: "test entry" });
    expect(w.status).toBe(200);
    createdInputs.push({ table: "marketing_spend", id: w.body.row.id });
    const { data: audit } = await supabase.from("admin_actions").select("id").eq("actor_id", finance.userId).eq("action_type", "enter_marketing_spend");
    expect((audit ?? []).length).toBe(1);
    const ue = await view("GET", "/admin/ops/business/category/unit-economics?period=year");
    const cac = ue.body.metrics.find((m: any) => m.key === "cac");
    const newUsers = (await view("GET", "/admin/ops/business/category/growth?period=year")).body.metrics.find((m: any) => m.key === "new_users").value;
    if (newUsers > 0) { expect(cac.value).toBeGreaterThan(0); expect(cac.status).toBe("provisional"); } else expect(cac.value).toBeNull();
  }, 120_000);

  it("company finances produce cash, burn and runway; a missing provider rate keeps margin unavailable", async () => {
    const month = new Date().toISOString().slice(0, 7);
    const w = await fin("POST", "/admin/ops/business/inputs/company-financials", { month, cashBalance: 6000000, operatingExpenses: 1000000, forecastRevenue: 500000, forecastExpenses: 900000 });
    expect(w.status).toBe(200);
    createdInputs.push({ table: "company_financials", id: w.body.row.id });
    const co = await view("GET", "/admin/ops/business/category/company?period=month");
    const by = Object.fromEntries(co.body.metrics.map((m: any) => [m.key, m]));
    expect(by.cash_balance.value).toBe(6000000);
    expect(by.monthly_opex.value).toBe(1000000);
    expect(by.monthly_burn.value).toBeGreaterThan(0);
    expect(by.runway.value).toBeGreaterThan(0);
    expect(by.runway.status).toBe("provisional");                     // provider costs not entered
    expect(by.gross_margin.value).toBeNull();                          // never guessed
    expect(by.break_even.value).toBeNull();
    // Re-entering the same month updates it rather than adding a second row.
    const again = await fin("POST", "/admin/ops/business/inputs/company-financials", { month, cashBalance: 5000000 });
    expect(again.body.row.id).toBe(w.body.row.id);
  }, 120_000);

  it("provider rates unlock provider cost, and the cost covers only the types that have a rate", async () => {
    const w = await fin("POST", "/admin/ops/business/inputs/provider-cost-rates", { transactionType: "withdrawal", fixedFee: 10, percentFee: 0.5, effectiveFrom: "2026-01-01" });
    expect(w.status).toBe(200);
    createdInputs.push({ table: "provider_cost_rates", id: w.body.row.id });
    const rev = await view("GET", "/admin/ops/business/category/revenue?period=year");
    const cost = rev.body.metrics.find((m: any) => m.key === "provider_cost");
    expect(cost.value).not.toBeNull();
    expect(cost.status).toBe("partial");                               // other transaction types still have no rate
    expect(rev.body.breakdowns.providerCostCoverage.covered).toContain("withdrawal");
    expect(rev.body.breakdowns.providerCostCoverage.missing.length).toBeGreaterThan(0);
    expect(rev.body.metrics.find((m: any) => m.key === "gross_margin").value).toBeNull();   // not stated while any type is uncovered
  }, 120_000);
});

describe("executive view and group drill-down", () => {
  it("answers the five leadership questions and counts what is unavailable", async () => {
    const r = await view("GET", "/admin/ops/business/executive?period=month");
    expect(r.status).toBe(200);
    expect(r.body.sections.map((s: any) => s.question)).toEqual([
      "Are we growing?", "Are groups actually working?", "Are people behaving and retaining?", "Are we making money?", "Is the business sustainable?",
    ]);
    expect(r.body.completeness.total).toBe(r.body.completeness.available + r.body.completeness.unavailable);
  }, 120_000);

  it("opens a group from members to profitability, with cost and profit unavailable until costs are entered", async () => {
    const { data: g } = await supabase.from("groups").select("id").not("name", "ilike", "ZZ%").limit(1).maybeSingle();
    const { data: any1 } = g ? { data: g } : await supabase.from("groups").select("id").limit(1).single();
    const r = await view("GET", `/admin/ops/business/groups/${any1!.id}`);
    expect(r.status).toBe(200);
    for (const k of ["group", "members", "cycles", "contributions", "trust", "economics"]) expect(r.body).toHaveProperty(k);
    expect(r.body.economics.revenue.status).toBe("verified");
    expect(["provisional", "unavailable"]).toContain(r.body.economics.profit.status);
    expect((await view("GET", "/admin/ops/business/groups/not-a-uuid")).status).toBe(400);
    expect((await view("GET", "/admin/ops/business/groups/00000000-0000-4000-8000-000000000000")).status).toBe(404);
  }, 90_000);

  it("serves a daily series for charts", async () => {
    const r = await view("GET", "/admin/ops/business/series?days=14");
    expect(r.body.series.length).toBe(14);
    expect(r.body.series[0]).toHaveProperty("tpv");
  });
});
