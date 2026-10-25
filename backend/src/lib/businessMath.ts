// Pure maths and shapes for the business metrics. No database access, so every
// formula here is unit-tested against hand-computed values.
//
// Rule that runs through all of it: a number that cannot be computed honestly is
// `null` with a status and a reason, never 0 and never a guess.

export type Period = "day" | "week" | "month" | "year";
export const PERIODS: Period[] = ["day", "week", "month", "year"];

export type MetricStatus =
  | "verified"      // computed from authoritative records
  | "partial"       // computed, but from incomplete data (the note says what is missing)
  | "provisional"   // computed, but rests on an assumption (the note says which)
  | "unavailable";  // cannot be computed; the note says exactly what is missing

export type MetricUnit = "count" | "ngn" | "percent" | "hours" | "days" | "ratio" | "months";

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  unit: MetricUnit;
  status: MetricStatus;
  note?: string;
  previous?: number | null;
  changePct?: number | null;
  definition: string;
  source: string;
  inventoryId?: string;
}

const DAY = 86_400_000;
const WINDOW_DAYS: Record<Period, number> = { day: 1, week: 7, month: 30, year: 365 };
const LABEL: Record<Period, string> = { day: "last 24 hours", week: "last 7 days", month: "last 30 days", year: "last 12 months" };

export function resolvePeriod(period: Period, now: Date) {
  const days = WINDOW_DAYS[period];
  const to = now;
  const from = new Date(now.getTime() - days * DAY);
  const prevFrom = new Date(from.getTime() - days * DAY);
  return { period, label: LABEL[period], days, from, to, prevFrom };
}

export const isPeriod = (v: unknown): v is Period => typeof v === "string" && (PERIODS as string[]).includes(v);

export const ratio = (n: number | null | undefined, d: number | null | undefined): number | null =>
  n === null || n === undefined || d === null || d === undefined || d <= 0 ? null : n / d;

// (current - previous) / previous. Unknown when there is no earlier value to compare with.
export const pctChange = (cur: number | null | undefined, prev: number | null | undefined): number | null =>
  cur === null || cur === undefined || prev === null || prev === undefined || prev <= 0 ? null : (cur - prev) / prev;

// ── Metric builders ─────────────────────────────────────────────────────────

type Base = { definition: string; source: string; inventoryId?: string; note?: string };

export function metric(key: string, label: string, value: number | null, unit: MetricUnit, base: Base & { status?: MetricStatus; previous?: number | null }): Metric {
  const status: MetricStatus = value === null ? "unavailable" : base.status ?? "verified";
  return {
    key, label, value, unit, status, definition: base.definition, source: base.source, inventoryId: base.inventoryId,
    // An unknown value always says why. The usual reason is an empty denominator.
    note: base.note ?? (value === null ? "Nothing to measure in this period: the figure this is divided by was zero." : undefined),
    ...(base.previous !== undefined ? { previous: base.previous, changePct: pctChange(value, base.previous) } : {}),
  };
}

export const unavailable = (key: string, label: string, unit: MetricUnit, reason: string, base: Base): Metric =>
  ({ key, label, value: null, unit, status: "unavailable", note: reason, definition: base.definition, source: base.source, inventoryId: base.inventoryId });

export const AWAITING_PROVIDER_COST = "Awaiting business input: the provider's fee schedule (Business, Inputs, Provider costs).";
export const AWAITING_SPEND = "Awaiting business input: marketing spend (Business, Inputs, Marketing spend).";
export const AWAITING_COMPANY = "Awaiting business input: company finance figures (Business, Inputs, Company finances).";

// ── Provider cost ───────────────────────────────────────────────────────────

export type CostRate = { transaction_type: string; fixed_fee: number; percent_fee: number; effective_from: string };
export type TypeTotals = Record<string, { success_count: number; success_volume: number }>;

// What the payment provider charged CHiUBA for these successful transactions:
// per type, count x fixed fee + volume x percent / 100, using the rate that was
// in force at `asOf`. Types that moved money but have no rate are reported, so
// the caller can mark the figure partial instead of treating them as free.
export function providerCost(byType: TypeTotals, rates: CostRate[], asOf: Date) {
  const asOfDay = asOf.toISOString().slice(0, 10);
  const latest = new Map<string, CostRate>();
  for (const r of rates) {
    if (r.effective_from > asOfDay) continue;
    const cur = latest.get(r.transaction_type);
    if (!cur || r.effective_from > cur.effective_from) latest.set(r.transaction_type, r);
  }
  let total = 0;
  const covered: string[] = [];
  const missing: string[] = [];
  for (const [type, t] of Object.entries(byType)) {
    if (!t || (t.success_count <= 0 && t.success_volume <= 0)) continue;
    const rate = latest.get(type);
    if (!rate) { missing.push(type); continue; }
    covered.push(type);
    total += t.success_count * Number(rate.fixed_fee) + (t.success_volume * Number(rate.percent_fee)) / 100;
  }
  return { total, covered, missing, anyRates: latest.size > 0 };
}

// ── Marketing spend ─────────────────────────────────────────────────────────

export type SpendRow = { period_start: string; period_end: string; amount: number; channel: string };

// Spend that falls inside [from, to], pro-rated by days when an entry straddles the edge.
export function spendInWindow(rows: SpendRow[], from: Date, to: Date): number {
  let total = 0;
  for (const r of rows) {
    const s = Date.parse(`${r.period_start}T00:00:00Z`);
    const e = Date.parse(`${r.period_end}T00:00:00Z`) + DAY;
    const overlap = Math.min(e, to.getTime()) - Math.max(s, from.getTime());
    if (overlap <= 0) continue;
    total += (Number(r.amount) * overlap) / (e - s);
  }
  return total;
}

// ── Unit economics ──────────────────────────────────────────────────────────

// Revenue-based lifetime value: monthly revenue per active user divided by the
// monthly churn rate. A standard simplification, and only as good as the churn
// figure behind it, so callers label it provisional.
export function lifetimeValue(monthlyArpu: number | null, monthlyChurn: number | null): number | null {
  if (monthlyArpu === null || monthlyChurn === null || monthlyChurn <= 0) return null;
  return monthlyArpu / monthlyChurn;
}

export const paybackMonths = (cac: number | null, monthlyArpu: number | null): number | null =>
  cac === null || monthlyArpu === null || monthlyArpu <= 0 ? null : cac / monthlyArpu;

// ── Company finances ────────────────────────────────────────────────────────

export type FinanceMonth = { month: string; cash_balance: number | null; operating_expenses: number | null; forecast_revenue: number | null; forecast_expenses: number | null };

// Monthly burn is how much more the company spends than it earns. A month where
// revenue covers expenses has no burn (0), which is a real result, not "unknown".
export function monthlyBurn(opex: number | null, netRevenue: number | null): number | null {
  if (opex === null || netRevenue === null) return null;
  return Math.max(0, opex - netRevenue);
}

// Months of cash left at the current burn. Null when it cannot be known;
// Infinity when the company is not burning.
export function runwayMonths(cash: number | null, burn: number | null): number | null {
  if (cash === null || burn === null) return null;
  if (burn <= 0) return Infinity;
  return Math.max(0, cash / burn);
}

// Monthly revenue needed to cover operating expenses at a given gross margin.
export function breakEvenRevenue(opex: number | null, grossMarginPct: number | null): number | null {
  if (opex === null || grossMarginPct === null || grossMarginPct <= 0) return null;
  return opex / grossMarginPct;
}

// Calendar-month bounds in Africa/Lagos (UTC+1, no daylight saving) for a "YYYY-MM-01" key.
export function lagosMonthBounds(month: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1, -1, 0, 0));
  const to = new Date(Date.UTC(y, m, 1, -1, 0, 0));
  return { from, to };
}

export const monthKey = (d: Date): string => {
  const lagos = new Date(d.getTime() + 3_600_000);
  return `${lagos.getUTCFullYear()}-${String(lagos.getUTCMonth() + 1).padStart(2, "0")}-01`;
};
