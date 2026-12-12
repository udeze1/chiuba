import { supabase } from "./supabase";
import { paymentProvider } from "./payments";
import { loadProviderCalls } from "./opsOverview";
import { summariseCalls } from "./providerHealth";
import {
  type Metric, type Period, type CostRate, type TypeTotals, type SpendRow,
  resolvePeriod, metric, unavailable, ratio, pctChange, providerCost, spendInWindow, lifetimeValue, paybackMonths,
  monthlyBurn, runwayMonths, breakEvenRevenue, lagosMonthBounds, monthKey,
  AWAITING_PROVIDER_COST, AWAITING_SPEND, AWAITING_COMPANY,
} from "./businessMath";

// The Business view. Every number comes from the authoritative tables through
// the read-only ops_* SQL functions (migrations 20261009140000/160000), or from
// the three business-input tables. Nothing is estimated except where a metric is
// labelled provisional. See docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md for each
// metric's definition and source.

export type CategoryKey = "growth" | "engagement" | "money" | "revenue" | "unit-economics" | "quality" | "risk" | "groups" | "acquisition" | "company";
export const CATEGORIES: { key: CategoryKey; label: string; question: string }[] = [
  { key: "growth", label: "Growth", question: "Are we growing?" },
  { key: "groups", label: "Group economics", question: "Are groups actually working?" },
  { key: "engagement", label: "Engagement", question: "Are people behaving and retaining?" },
  { key: "money", label: "Money & scale", question: "How much money is moving, and where?" },
  { key: "revenue", label: "Revenue", question: "How much of it do we keep?" },
  { key: "unit-economics", label: "Unit economics", question: "Does each user and group pay for itself?" },
  { key: "quality", label: "Transaction quality", question: "Do payments work?" },
  { key: "risk", label: "Risk & trust", question: "Is the book safe, and is trust building?" },
  { key: "acquisition", label: "Acquisition", question: "How are people finding us?" },
  { key: "company", label: "Company health", question: "Is the business economically sustainable?" },
];

export interface CategoryResult {
  category: CategoryKey;
  period: Period;
  periodLabel: string;
  generatedAt: string;
  metrics: Metric[];
  breakdowns: Record<string, unknown>;
  notes: string[];
}

// ── Data access ─────────────────────────────────────────────────────────────

async function rpc<T = any>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase as any).rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}
async function headCount(table: string, build: (q: any) => any = (q) => q, col = "id"): Promise<number> {
  const { count, error } = await build(supabase.from(table).select(col, { count: "exact", head: true }));
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
// A table that may not exist yet (the business-input tables before their migration is applied).
async function optionalRows<T>(table: string, build: (q: any) => any): Promise<{ rows: T[]; missing: boolean }> {
  const { data, error } = await build(supabase.from(table).select("*"));
  if (error) {
    if (/does not exist|schema cache|relation/i.test(error.message)) return { rows: [], missing: true };
    throw new Error(`${table}: ${error.message}`);
  }
  return { rows: (data ?? []) as T[], missing: false };
}

type Win = ReturnType<typeof resolvePeriod>;
const iso = (d: Date) => d.toISOString();

async function loadCostRates() {
  const r = await optionalRows<CostRate>("provider_cost_rates", (q) => q.order("effective_from", { ascending: false }).limit(500));
  return r;
}
async function loadSpend() {
  return optionalRows<SpendRow>("marketing_spend", (q) => q.order("period_start", { ascending: false }).limit(1000));
}

function typeTotals(summary: any): TypeTotals {
  const out: TypeTotals = {};
  for (const [type, v] of Object.entries<any>(summary?.byType ?? {})) out[type] = { success_count: Number(v.success_count ?? 0), success_volume: Number(v.success_volume ?? 0) };
  return out;
}

// Revenue, TPV and provider cost for a window: the building blocks several categories share.
async function financials(win: { from: Date; to: Date }) {
  const [money, revenue, ratesRes] = await Promise.all([
    rpc("ops_money_summary", { p_from: iso(win.from), p_to: iso(win.to) }),
    rpc("ops_revenue", { p_from: iso(win.from), p_to: iso(win.to) }),
    loadCostRates(),
  ]);
  const totals = typeTotals(money);
  const cost = providerCost(totals, ratesRes.rows, win.to);
  const gross = Number(revenue.gross ?? 0);
  const feeReversals = Number(revenue.feeReversals?.amt ?? 0);
  return { money, revenue, totals, cost, ratesMissingTable: ratesRes.missing, gross, feeReversals, netOfReversals: gross - feeReversals };
}

const SRC_TX = "transactions (successful TPV-type rows)";
const SRC_LEDGER = "chiuba_operating ledger credits for successful fee transactions";

// ── Categories ──────────────────────────────────────────────────────────────

async function growth(win: Win): Promise<Omit<CategoryResult, "category" | "period" | "periodLabel" | "generatedAt">> {
  const [g, act, grp] = await Promise.all([
    rpc("ops_growth", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    rpc("ops_user_activity", { p_now: iso(win.to) }),
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
  ]);
  const activeGroups = Number(grp.activeGroups);
  const prevUsers = Number(g.newUsersPrev);
  return {
    metrics: [
      metric("total_users", "Registered users", Number(g.totalUsers), "count", { definition: "Profiles created, excluding test accounts.", source: "profiles", inventoryId: "1.1" }),
      metric("new_users", "New users", Number(g.newUsers), "count", { definition: "Profiles created in the period.", source: "profiles.created_at", inventoryId: "1.2", previous: prevUsers }),
      metric("verified_users", "Verified users", Number(g.verifiedUsers), "count", { definition: "Users whose KYC status is a verified tier (tier1_verified or higher).", source: "kyc_profiles.kyc_status", inventoryId: "1.3" }),
      metric("activated_users", "Activated users", Number(g.activated), "count", { definition: "Users whose first successful wallet funding (deposit) happened in the period.", source: "transactions (first successful deposit per user)", inventoryId: "1.4", previous: Number(g.activatedPrev) }),
      metric("dau", "Daily active users", Number(act.dau), "count", { definition: "Distinct users with a successful customer-initiated transaction (a payout received and system-generated rows do not count) in the last 24 hours.", source: SRC_TX, inventoryId: "1.5" }),
      metric("wau", "Weekly active users", Number(act.wau), "count", { definition: "Same, last 7 days.", source: SRC_TX, inventoryId: "1.6" }),
      metric("mau", "Monthly active users", Number(act.mau), "count", { definition: "Same, last 30 days.", source: SRC_TX, inventoryId: "1.7", previous: Number(act.priorMau) }),
      metric("new_groups", "New groups", Number(grp.newGroups), "count", { definition: "Groups created in the period (test groups excluded).", source: "groups.created_at", inventoryId: "1.8", previous: Number(grp.newGroupsPrev) }),
      metric("active_groups", "Active groups", activeGroups, "count", { definition: "Groups in 'active' status with at least one contribution paid in the last 30 days.", source: "groups + group_cycle_contributions", inventoryId: "1.9" }),
      metric("users_per_active_group", "Members per active group", ratio(Number(grp.membersInActiveGroups), activeGroups), "count", { definition: "Members of active groups divided by active groups.", source: "groups.current_member_count", inventoryId: "1.10", note: activeGroups === 0 ? "No active group in the last 30 days." : undefined }),
      metric("group_activation_rate", "Group activation rate", ratio(Number(grp.newGroupsActivated), Number(grp.newGroups)), "percent", { definition: "Share of groups created in the period that have since left the 'forming' stage.", source: "groups.status", inventoryId: "1.11", note: Number(grp.newGroups) === 0 ? "No group was created in this period." : undefined }),
      metric("user_growth_rate", "New-user growth", pctChange(Number(g.newUsers), prevUsers), "percent", { definition: "New users this period compared with the previous period of the same length.", source: "profiles.created_at", inventoryId: "1.12", note: prevUsers === 0 ? "No new users in the previous period to compare with." : undefined }),
      metric("group_growth_rate", "New-group growth", pctChange(Number(grp.newGroups), Number(grp.newGroupsPrev)), "percent", { definition: "New groups this period compared with the previous period.", source: "groups.created_at", inventoryId: "1.13", note: Number(grp.newGroupsPrev) === 0 ? "No new groups in the previous period to compare with." : undefined }),
      unavailable("market_growth", "Growth by market / city", "count", "Not yet instrumented: profiles carry no location. Groups state a location, shown below as a partial view.", { definition: "New users by city or market.", source: "none", inventoryId: "1.14" }),
    ],
    breakdowns: { groupLocations: grp.locations },
    notes: [],
  };
}

async function engagement(win: Win) {
  const now = win.to;
  const [g, act, rep, grp, r7, r30, r60, r90, matrix, money] = await Promise.all([
    rpc("ops_growth", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    rpc("ops_user_activity", { p_now: iso(now) }),
    rpc("ops_repeat_activity", { p_from: iso(win.from), p_to: iso(win.to) }),
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    rpc("ops_retention", { p_days: 7, p_now: iso(now) }), rpc("ops_retention", { p_days: 30, p_now: iso(now) }),
    rpc("ops_retention", { p_days: 60, p_now: iso(now) }), rpc("ops_retention", { p_days: 90, p_now: iso(now) }),
    rpc("ops_cohort_matrix", { p_months: 6 }),
    rpc("ops_money_summary", { p_from: iso(win.from), p_to: iso(win.to) }),
  ]);
  const total = Number(g.totalUsers);
  const ret = (r: any, d: number, id: string) => metric(`retention_${d}`, `${d}-day retention`, ratio(Number(r.retained), Number(r.cohort)), "percent", {
    definition: `Of users who signed up in the 30 days ending ${d} days ago, the share who made a successful transaction at least ${d} days after signing up.`,
    source: "profiles + transactions", inventoryId: id, status: Number(r.cohort) < 20 ? "partial" : "verified",
    note: Number(r.cohort) === 0 ? `No users signed up in that window.` : Number(r.cohort) < 20 ? `Small cohort (${r.cohort} users): treat as indicative.` : `${r.retained} of ${r.cohort} users.`,
  });
  const dueResolved = Number(grp.contributionsOnTime) + Number(grp.contributionsLate) + Number(grp.contributionsMissed);
  const churnBase = Number(act.priorMau);
  return {
    metrics: [
      metric("funded_pct", "Users who funded their wallet", ratio(Number(g.everFunded), total), "percent", { definition: "Users with at least one successful deposit, divided by registered users.", source: "transactions + profiles", inventoryId: "2.1" }),
      metric("first_tx_pct", "Users who made a first transaction", ratio(Number(g.everTransacted), total), "percent", { definition: "Users with at least one successful customer-initiated transaction (a payout received and system-generated rows do not count), divided by registered users.", source: "transactions + profiles", inventoryId: "2.2" }),
      metric("time_to_first_tx", "Time to first transaction", g.timeToFirstTxMedianHours === null ? null : Number(g.timeToFirstTxMedianHours), "hours", { definition: "Median hours from sign-up to first successful transaction, for users who signed up in the period.", source: "profiles + transactions", inventoryId: "2.3", note: Number(g.cohortWithFirstTx) === 0 ? "No user who signed up in this period has transacted yet." : `${g.cohortWithFirstTx} users.` }),
      metric("tx_per_active_user", "Transactions per active user", ratio(Number(rep.transactions), Number(rep.activeUsers)), "ratio", { definition: "Successful customer-initiated transactions divided by users active in the period.", source: SRC_TX, inventoryId: "2.4" }),
      metric("contribution_frequency", "Contributions per contributing member", ratio(Number(grp.contributionCount), Number(grp.contributingMembers)), "ratio", { definition: "Contributions paid in the period divided by distinct members who paid.", source: "group_cycle_contributions", inventoryId: "2.5" }),
      metric("avg_contribution", "Average contribution", ratio(Number(grp.contributionVolume), Number(grp.contributionCount)), "ngn", { definition: "Contribution volume divided by contributions paid.", source: "group_cycle_contributions + transactions", inventoryId: "2.6" }),
      metric("repeat_rate", "Repeat transaction rate", ratio(Number(rep.repeatUsers), Number(rep.activeUsers)), "percent", { definition: "Users with two or more successful transactions in the period, divided by users with at least one.", source: SRC_TX, inventoryId: "2.7" }),
      metric("wau_engage", "Weekly active transacting users", Number(act.wau), "count", { definition: "Distinct users with a successful transaction in the last 7 days.", source: SRC_TX, inventoryId: "2.8" }),
      metric("mau_engage", "Monthly active transacting users", Number(act.mau), "count", { definition: "Same, last 30 days.", source: SRC_TX, inventoryId: "2.8" }),
      metric("group_participation", "Group participation rate", ratio(Number(grp.contributionsOnTime) + Number(grp.contributionsLate), dueResolved), "percent", { definition: "Contributions paid (on time or late) divided by contributions that were due and resolved, for cycles that fell due in the period.", source: "group_cycles + group_cycle_contributions", inventoryId: "2.9" }),
      metric("cycle_completion", "Group cycle completion rate", ratio(Number(grp.cyclesCompleted), Number(grp.cyclesDue)), "percent", { definition: "Cycles that fell due in the period and are completed, divided by cycles that fell due.", source: "group_cycles", inventoryId: "2.10" }),
      ret(r7, 7, "2.11"), ret(r30, 30, "2.11"), ret(r60, 60, "2.11"), ret(r90, 90, "2.11"),
      metric("churn", "Churn (30-day)", churnBase === 0 ? null : 1 - Number(act.priorActiveStillActive) / churnBase, "percent", {
        definition: "Of users active in the 30 days before the last 30, the share who were not active in the last 30 days.", source: SRC_TX, inventoryId: "2.12",
        note: churnBase === 0 ? "No user was active in the earlier 30-day window." : `${act.priorActiveStillActive} of ${churnBase} earlier-active users stayed active.`,
      }),
    ],
    breakdowns: { cohortMatrix: matrix, transactionsInPeriod: Number(money.successCount) },
    notes: ["Retention counts financial activity (successful transactions), not app opens."],
  };
}

async function moneyCat(win: Win) {
  const [cur, prev, balances, grp] = await Promise.all([
    rpc("ops_money_summary", { p_from: iso(win.from), p_to: iso(win.to) }),
    rpc("ops_money_summary", { p_from: iso(win.prevFrom), p_to: iso(win.from) }),
    rpc("ops_balances", {}),
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
  ]);
  const t = (s: any, type: string, f: "success_volume" | "success_count") => Number(s.byType?.[type]?.[f] ?? 0);
  const bt = balances.byType ?? {};
  const bal = (type: string) => Number(bt[type]?.balance ?? 0);
  const wallets = balances.userWallets ?? { accounts: 0, balance: 0 };
  const customerBalances = Number(wallets.balance);
  const groupBalances = bal("group_pool") + bal("group_emergency_fund");
  return {
    metrics: [
      metric("tpv", "Total payment value (TPV)", Number(cur.tpv), "ngn", { definition: "Value of successful deposit, withdrawal, transfer, contribution, payout, airtime, data and bill transactions. Excludes fees, refunds, reversals, rewards and Emergency Fund bookkeeping.", source: SRC_TX, inventoryId: "3.1", previous: Number(prev.tpv) }),
      metric("tx_count", "Transactions", Number(cur.successCount), "count", { definition: "Successful TPV-type transactions.", source: SRC_TX, inventoryId: "3.2", previous: Number(prev.successCount) }),
      metric("avg_tx_value", "Average transaction value", ratio(Number(cur.tpv), Number(cur.successCount)), "ngn", { definition: "TPV divided by transactions.", source: SRC_TX, inventoryId: "3.3" }),
      metric("inflows", "Money in (deposits)", t(cur, "deposit", "success_volume"), "ngn", { definition: "Successful deposits.", source: SRC_TX, inventoryId: "3.4", previous: t(prev, "deposit", "success_volume") }),
      metric("outflows", "Money out (withdrawals)", t(cur, "withdrawal", "success_volume"), "ngn", { definition: "Successful withdrawals.", source: SRC_TX, inventoryId: "3.5", previous: t(prev, "withdrawal", "success_volume") }),
      metric("contribution_volume", "Group contribution volume", t(cur, "contribution", "success_volume"), "ngn", { definition: "Successful contributions.", source: SRC_TX, inventoryId: "3.6", previous: t(prev, "contribution", "success_volume") }),
      metric("payout_volume", "Group payout volume", t(cur, "payout", "success_volume"), "ngn", { definition: "Successful group payouts.", source: SRC_TX, inventoryId: "3.7", previous: t(prev, "payout", "success_volume") }),
      metric("avg_wallet", "Average wallet balance", ratio(customerBalances, Number(wallets.accounts)), "ngn", { definition: "Customer wallet balances divided by customer wallets (test accounts excluded).", source: "accounts (user_main)", inventoryId: "3.8" }),
      metric("customer_balances", "Total customer balances", customerBalances, "ngn", { definition: "Sum of customer wallet balances (test accounts excluded).", source: "accounts (user_main)", inventoryId: "3.9" }),
      metric("group_balances", "Total group balances", groupBalances, "ngn", { definition: "Group pools plus group Emergency Funds.", source: "accounts (group_pool, group_emergency_fund)", inventoryId: "3.10", note: "Includes test groups in non-production data." }),
      metric("custody", "Money held in custody (internal ledger)", Object.entries<any>(bt).filter(([k]) => ["user_main", "group_pool", "group_emergency_fund", "suspense"].includes(k)).reduce((s, [, v]) => s + Number(v.balance), 0), "ngn", {
        definition: "Everything CHiUBA owes: wallets, group pools, Emergency Funds and suspense. This is the ledger's view of custody, not the money actually held at the provider.", source: "accounts", inventoryId: "3.11", status: "partial",
        note: "Whether this matches money held externally cannot be shown until live VFD access exists (see Reconciliation).",
      }),
      unavailable("volume_by_cohort", "Volume by user cohort", "ngn", "Deferred: needs signup-cohort rollups; the retention matrix shows cohort activity in the meantime.", { definition: "TPV split by signup cohort.", source: "transactions + profiles", inventoryId: "3.13" }),
    ],
    breakdowns: {
      byProduct: Object.entries<any>(cur.byType ?? {}).map(([type, v]) => ({ type, volume: Number(v.success_volume), count: Number(v.success_count), previousVolume: Number(prev.byType?.[type]?.success_volume ?? 0) })).sort((a, b) => b.volume - a.volume),
      topGroupsByContribution: grp.topGroups,
      balancesByAccountType: bt,
    },
    notes: ["Money in and money out are measured at the edge (deposits, withdrawals). Internal transfers, contributions and payouts move money between ledger accounts, so they are part of TPV but not new money entering or leaving CHiUBA."],
  };
}

async function revenueCat(win: Win) {
  const [cur, prev, act] = await Promise.all([financials(win), financials({ from: win.prevFrom, to: win.from }), rpc("ops_user_activity", { p_now: iso(win.to) })]);
  const mau = Number(act.mau);
  const costKnown = cur.cost.anyRates && cur.cost.missing.length === 0;
  const costPartial = cur.cost.anyRates && cur.cost.missing.length > 0;
  const net = cur.netOfReversals;
  const netAfterProvider = costKnown ? net - cur.cost.total : null;
  const costNote = !cur.cost.anyRates ? AWAITING_PROVIDER_COST : costPartial ? `Provider cost is missing for: ${cur.cost.missing.join(", ")}.` : undefined;
  const topReason = Object.entries<number>(cur.revenue.byReason ?? {}).sort((a, b) => b[1] - a[1])[0];
  return {
    metrics: [
      metric("gross_revenue", "Gross revenue", cur.gross, "ngn", { definition: "Platform fees CHiUBA actually collected: credits to the operating ledger account for successful fee transactions.", source: SRC_LEDGER, inventoryId: "4.1", previous: prev.gross }),
      metric("net_revenue", "Net revenue (after fee refunds)", net, "ngn", { definition: "Gross revenue minus fees refunded to customers. Provider costs are shown separately below.", source: "chiuba_operating ledger", inventoryId: "4.2", previous: prev.netOfReversals, status: costKnown ? "verified" : "provisional", note: costKnown ? undefined : "Before provider costs. " + (costNote ?? "") }),
      metric("revenue_by_fee_type", "Fee types earning revenue", Object.keys(cur.revenue.byReason ?? {}).length, "count", { definition: "Distinct fee types (contribution fee, withdrawal fee, ...) with revenue in the period.", source: SRC_LEDGER, inventoryId: "4.4", note: topReason ? `Largest: ${topReason[0]}.` : "No fee revenue in this period." }),
      metric("arpu", "Revenue per active user (ARPU)", ratio(cur.gross, mau), "ngn", { definition: "Gross revenue divided by monthly active users (last 30 days).", source: SRC_LEDGER + " / ops_user_activity", inventoryId: "4.5", status: win.period === "month" ? "verified" : "provisional", note: win.period === "month" ? undefined : "Revenue is for the chosen period; active users are the last 30 days." }),
      metric("take_rate", "Take rate", ratio(cur.gross, Number(cur.money.tpv)), "percent", { definition: "Gross revenue divided by TPV: how much of each naira moved CHiUBA keeps.", source: "ledger / transactions", inventoryId: "4.6", previous: ratio(prev.gross, Number(prev.money.tpv)) }),
      metric("provider_cost", "Payment-provider costs", cur.cost.anyRates ? cur.cost.total : null, "ngn", { definition: "What the provider charges CHiUBA for the successful transactions of the period, from the entered fee schedule.", source: "provider_cost_rates x transactions", inventoryId: "4.10", status: costPartial ? "partial" : "provisional", note: costNote ?? "Estimated from the entered rate card, not from provider invoices." }),
      metric("gross_profit", "Gross profit", netAfterProvider, "ngn", { definition: "Net revenue minus provider costs.", source: "ledger + provider_cost_rates", inventoryId: "4.7", status: "provisional", note: netAfterProvider === null ? costNote : "Excludes company operating expenses." }),
      metric("gross_margin", "Gross margin", netAfterProvider === null ? null : ratio(netAfterProvider, net), "percent", { definition: "Gross profit divided by net revenue.", source: "derived", inventoryId: "4.8", status: "provisional", note: netAfterProvider === null ? costNote : undefined }),
      metric("net_transaction_margin", "Net margin per ₦ moved", netAfterProvider === null ? null : ratio(netAfterProvider, Number(cur.money.tpv)), "percent", { definition: "Gross profit divided by TPV: what CHiUBA keeps of each naira after provider costs.", source: "derived", inventoryId: "4.9", status: "provisional", note: netAfterProvider === null ? costNote : undefined }),
      metric("platform_funded_costs", "Platform-funded costs", Number(cur.revenue.platformCosts?.total ?? 0), "ngn", { definition: "Money CHiUBA paid out of its own operating account: referral rewards, chargeback refunds and funding for admin reversals.", source: "chiuba_operating ledger debits", inventoryId: "4.10", previous: Number(prev.revenue.platformCosts?.total ?? 0) }),
      metric("revenue_growth", "Revenue growth", pctChange(cur.gross, prev.gross), "percent", { definition: "Gross revenue against the previous period of the same length.", source: SRC_LEDGER, inventoryId: "4.11", note: prev.gross <= 0 ? "No revenue in the previous period to compare with." : undefined }),
      metric("revenue_concentration", "Revenue from top 10 payers", cur.revenue.topPayersShareOfGross === null ? null : Number(cur.revenue.topPayersShareOfGross), "percent", { definition: "Share of gross revenue that came from the ten highest-paying users.", source: SRC_LEDGER, inventoryId: "4.12", note: cur.revenue.topPayersShareOfGross === null ? "No revenue in this period." : `${cur.revenue.payingUsers} paying users.` }),
    ],
    breakdowns: { byFeeType: cur.revenue.byReason, platformCostsByType: cur.revenue.platformCosts?.byType, feeReversals: cur.revenue.feeReversals, providerCostCoverage: { covered: cur.cost.covered, missing: cur.cost.missing } },
    notes: ["Fees are only counted when the matching credit exists in the operating ledger account. A fee record with no ledger credit is not revenue."],
  };
}

async function unitEconomics(win: Win) {
  const [cur, act, g, spendRes, grp] = await Promise.all([
    financials(win), rpc("ops_user_activity", { p_now: iso(win.to) }),
    rpc("ops_growth", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    loadSpend(),
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
  ]);
  const mau = Number(act.mau);
  const newUsers = Number(g.newUsers);
  const spend = spendRes.missing || spendRes.rows.length === 0 ? null : spendInWindow(spendRes.rows, win.from, win.to);
  const cac = spend === null ? null : ratio(spend, newUsers);
  const monthlyFactor = 30 / win.days;
  const monthlyArpu = ratio(cur.gross * monthlyFactor, mau);
  const churnBase = Number(act.priorMau);
  const churn = churnBase === 0 ? null : 1 - Number(act.priorActiveStillActive) / churnBase;
  const ltv = lifetimeValue(monthlyArpu, churn);
  const costKnown = cur.cost.anyRates && cur.cost.missing.length === 0;
  const costNote = !cur.cost.anyRates ? AWAITING_PROVIDER_COST : !costKnown ? `Provider cost is missing for: ${cur.cost.missing.join(", ")}.` : undefined;
  const net = cur.netOfReversals - (costKnown ? cur.cost.total : 0);
  const activeGroups = Number(grp.activeGroups);
  const groupRevenue = (cur.revenue.byGroup ?? []).reduce((s: number, r: any) => s + Number(r.revenue), 0);
  const spendNote = spend === null ? AWAITING_SPEND : undefined;
  return {
    metrics: [
      metric("cac", "Customer acquisition cost (CAC)", cac, "ngn", { definition: "Marketing spend in the period divided by new users in the period.", source: "marketing_spend / profiles", inventoryId: "5.1", status: "provisional", note: spendNote ?? (newUsers === 0 ? "No new users in the period." : "Divides all spend by all new users; per-channel attribution is not recorded.") }),
      unavailable("cac_by_channel", "CAC by channel", "ngn", "Not yet instrumented: sign-ups do not record an acquisition channel, so spend cannot be tied to users per channel.", { definition: "Spend by channel divided by users acquired through that channel.", source: "none", inventoryId: "5.2" }),
      metric("ltv", "Lifetime value (LTV)", ltv, "ngn", { definition: "Monthly revenue per active user divided by monthly churn. Revenue-based, before costs.", source: "derived", inventoryId: "5.3", status: "provisional", note: ltv === null ? (churn === null ? "Needs a churn figure: no users were active in the earlier window." : churn <= 0 ? "Churn is zero, so lifetime is unbounded; LTV is not stated." : undefined) : "Revenue-based and rests on a single month of churn." }),
      metric("ltv_cac", "LTV : CAC", ratio(ltv, cac), "ratio", { definition: "LTV divided by CAC.", source: "derived", inventoryId: "5.4", status: "provisional", note: cac === null ? spendNote : ltv === null ? "Needs LTV." : undefined }),
      metric("cac_payback", "CAC payback", paybackMonths(cac, monthlyArpu), "months", { definition: "CAC divided by monthly revenue per active user.", source: "derived", inventoryId: "5.5", status: "provisional", note: cac === null ? spendNote : undefined }),
      metric("margin_per_user", "Contribution margin per active user", costKnown ? ratio(net, mau) : null, "ngn", { definition: "Net revenue minus provider costs, divided by active users.", source: "derived", inventoryId: "5.6", status: "provisional", note: costNote }),
      metric("margin_per_tx", "Contribution margin per transaction", costKnown ? ratio(net, Number(cur.money.successCount)) : null, "ngn", { definition: "Net revenue minus provider costs, divided by transactions.", source: "derived", inventoryId: "5.7", status: "provisional", note: costNote }),
      metric("margin_per_group", "Contribution margin per active group", costKnown ? ratio(net, activeGroups) : null, "ngn", { definition: "Net revenue minus provider costs, divided by active groups. A group-level view is in Group economics.", source: "derived", inventoryId: "5.8", status: "provisional", note: costNote }),
      metric("revenue_per_active_user", "Revenue per active user", ratio(cur.gross, mau), "ngn", { definition: "Gross revenue divided by monthly active users.", source: SRC_LEDGER, inventoryId: "5.9" }),
      metric("revenue_per_group", "Fee revenue attributed to groups, per active group", ratio(groupRevenue, activeGroups), "ngn", { definition: "Fee revenue tagged to a group (contribution fees), divided by active groups.", source: SRC_LEDGER, inventoryId: "8.13", status: "partial", note: "Counts the top 10 revenue-earning groups only." }),
      metric("cost_to_serve_user", "Cost to serve a user", cur.cost.anyRates && costKnown ? ratio(cur.cost.total, mau) : null, "ngn", { definition: "Provider costs divided by active users. Excludes company overheads.", source: "provider_cost_rates", inventoryId: "5.10", status: "provisional", note: costNote ?? "Provider costs only; company overheads are not allocated." }),
      metric("cost_to_serve_tx", "Cost to serve a transaction", cur.cost.anyRates && costKnown ? ratio(cur.cost.total, Number(cur.money.successCount)) : null, "ngn", { definition: "Provider costs divided by transactions.", source: "provider_cost_rates", inventoryId: "5.11", status: "provisional", note: costNote }),
    ],
    breakdowns: { spendEntered: spendRes.rows.length, spendTableMissing: spendRes.missing },
    notes: ["Unit economics stay 'awaiting input' until marketing spend and the provider's fee schedule are entered. They are never estimated."],
  };
}

async function qualityCat(win: Win) {
  const cutoff = new Date(win.to.getTime() - 30 * 60_000).toISOString();
  const [cur, prev, chargebacks, refunds, stuck, calls] = await Promise.all([
    rpc("ops_money_summary", { p_from: iso(win.from), p_to: iso(win.to) }),
    rpc("ops_money_summary", { p_from: iso(win.prevFrom), p_to: iso(win.from) }),
    headCount("chargeback_cases", (q) => q.gte("created_at", iso(win.from)).lt("created_at", iso(win.to))),
    headCount("transactions", (q) => q.eq("transaction_type", "refund").eq("status", "success").gte("created_at", iso(win.from)).lt("created_at", iso(win.to))),
    headCount("transactions", (q) => q.eq("status", "pending").lt("created_at", cutoff).in("transaction_type", ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"])),
    loadProviderCalls(paymentProvider.isMockMode() ? "mock" : "live", win.days * 24).catch(() => null),
  ]);
  const attempted = Number(cur.attempted);
  const live = !paymentProvider.isMockMode();
  const providerSummary = calls && live ? summariseCalls(calls.calls) : null;
  const lat = providerSummary ? [...providerSummary.ops].sort((a, b) => b.p95Ms - a.p95Ms)[0] : null;
  const providerReason = live ? "No live provider call was recorded in this period." : "Awaiting external access: the payment provider is in mock mode, so there is no real provider data.";
  const rate = (n: unknown, id: string, key: string, label: string, def: string, prevN?: unknown) => metric(key, label, ratio(Number(n), attempted), "percent", {
    definition: def, source: SRC_TX, inventoryId: id, previous: prevN === undefined ? undefined : ratio(Number(prevN), Number(prev.attempted)),
    note: attempted === 0 ? "No transactions in this period." : undefined,
  });
  return {
    metrics: [
      rate(cur.successCount, "6.1", "success_rate", "Payment success rate", "Successful transactions divided by all TPV-type transactions created in the period (pending ones count as not yet successful).", prev.successCount),
      rate(cur.failedCount, "6.2", "failure_rate", "Failure rate", "Failed transactions divided by all created in the period.", prev.failedCount),
      rate(cur.pendingCount, "6.3", "pending_rate", "Pending rate", "Transactions still pending divided by all created in the period.", prev.pendingCount),
      rate(cur.reversedCount, "6.4", "reversal_rate", "Reversal rate", "Transactions that were reversed divided by all created in the period.", prev.reversedCount),
      metric("refund_rate", "Refund rate", ratio(refunds, Number(cur.successCount)), "percent", { definition: "Refund transactions divided by successful transactions in the period.", source: "transactions", inventoryId: "6.5", note: Number(cur.successCount) === 0 ? "No successful transactions in this period." : undefined }),
      unavailable("completion_time", "Average transaction completion time", "hours", "Not yet instrumented: transactions record when they were created and last updated, not when they completed.", { definition: "Time from creation to a final status.", source: "none", inventoryId: "6.6" }),
      metric("provider_failure_rate", "Provider failure rate", providerSummary && providerSummary.total > 0 ? providerSummary.errorRate : null, "percent", { definition: "Provider calls that failed or errored, divided by all provider calls in the period.", source: "provider call telemetry (audit_logs)", inventoryId: "6.7", note: providerSummary && providerSummary.total > 0 ? `${providerSummary.total} calls.` : providerReason }),
      metric("provider_latency", "Provider latency (slowest operation, 95th percentile)", lat && providerSummary!.total > 0 ? lat.p95Ms : null, "count", { definition: "95th-percentile response time in milliseconds of the slowest provider operation.", source: "provider call telemetry (audit_logs)", inventoryId: "6.8", note: lat ? `${lat.operation}, ms.` : providerReason }),
      unavailable("duplicate_rate", "Duplicate-attempt rate", "percent", "Not yet instrumented: duplicate requests are blocked by idempotency, but blocked replays are not counted.", { definition: "Repeat requests with an already-used idempotency key, divided by requests.", source: "none", inventoryId: "6.9" }),
      metric("chargeback_rate", "Chargeback rate", ratio(chargebacks, Number(cur.successCount)), "percent", { definition: "Chargeback cases opened in the period divided by successful transactions.", source: "chargeback_cases", inventoryId: "6.10", note: `${chargebacks} cases.` }),
      metric("failed_value", "Failed transaction value", Number(cur.failedValue), "ngn", { definition: "Value of TPV-type transactions that failed in the period.", source: SRC_TX, inventoryId: "6.11", previous: Number(prev.failedValue) }),
      metric("money_stuck", "Money stuck pending (over 30 min)", Number(stuck), "count", { definition: "TPV-type transactions pending for more than 30 minutes right now. Value is on the Command Center.", source: "transactions", inventoryId: "6.12" }),
    ],
    breakdowns: { byType: cur.byType, providerOps: providerSummary?.ops ?? [], providerMode: live ? "live" : "mock" },
    notes: ["Denominators: every rate divides by the TPV-type transactions created in the period, so pending and reversed ones are visible instead of hidden."],
  };
}

async function riskCat(win: Win, canSeeAml: boolean) {
  const [cur, fraudFlags, flaggedTx, efDebts, trust, grp, users, aml, str] = await Promise.all([
    rpc("ops_money_summary", { p_from: iso(win.from), p_to: iso(win.to) }),
    headCount("fraud_flags", (q) => q.gte("created_at", iso(win.from)).lt("created_at", iso(win.to))),
    headCount("transaction_admin_audit", (q) => q.eq("flagged", true).gte("created_at", iso(win.from)).lt("created_at", iso(win.to))),
    headCount("group_emergency_fund_debts", (q) => q.gte("created_at", iso(win.from)).lt("created_at", iso(win.to))),
    rpc("ops_trust_summary", { p_from: iso(win.from) }),
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    rpc("ops_growth", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    canSeeAml ? headCount("aml_cases", (q) => q.gte("created_at", iso(win.from)).lt("created_at", iso(win.to))) : Promise.resolve(null),
    canSeeAml ? headCount("str_reports", (q) => q.gte("created_at", iso(win.from)).lt("created_at", iso(win.to))) : Promise.resolve(null),
  ]);
  const success = Number(cur.successCount);
  const resolved = Number(grp.contributionsOnTime) + Number(grp.contributionsLate) + Number(grp.contributionsMissed);
  const restricted = "Restricted: AML and STR figures are visible only to roles that manage AML cases (tipping-off protection).";
  const dist = trust.distribution ?? {};
  const bandOrder = ["emerging", "known", "trusted", "respected"];
  return {
    metrics: [
      metric("fraud_rate", "Fraud flags per 1,000 transactions", ratio(fraudFlags * 1000, success), "ratio", { definition: "Fraud flags raised in the period per 1,000 successful transactions.", source: "fraud_flags", inventoryId: "7.1", note: `${fraudFlags} flags.` }),
      unavailable("fraud_loss", "Fraud loss (₦)", "ngn", "Not yet instrumented: confirmed fraud losses are not recorded as an amount anywhere.", { definition: "Money lost to confirmed fraud.", source: "none", inventoryId: "7.2" }),
      canSeeAml ? metric("aml_cases", "AML cases opened", Number(aml), "count", { definition: "AML cases opened in the period.", source: "aml_cases", inventoryId: "7.3" }) : unavailable("aml_cases", "AML cases opened", "count", restricted, { definition: "AML cases opened in the period.", source: "aml_cases", inventoryId: "7.3" }),
      canSeeAml ? metric("strs", "STR reports drafted", Number(str), "count", { definition: "Suspicious Transaction Reports drafted in the period.", source: "str_reports", inventoryId: "7.4" }) : unavailable("strs", "STR reports drafted", "count", restricted, { definition: "STRs drafted in the period.", source: "str_reports", inventoryId: "7.4" }),
      metric("suspicious_rate", "Transactions flagged per 1,000", ratio(flaggedTx * 1000, success), "ratio", { definition: "Transactions flagged for review by an admin, per 1,000 successful transactions.", source: "transaction_admin_audit", inventoryId: "7.5", status: "partial", note: "Only transactions an admin flagged by hand are counted; automatic fraud flags are in the first row." }),
      metric("chargebacks", "Chargeback rate", null, "percent", { definition: "See Transaction quality.", source: "chargeback_cases", inventoryId: "7.6", note: "Shown under Transaction quality." }),
      metric("default_rate", "Emergency Fund defaults per 1,000 contributions", ratio(efDebts * 1000, resolved), "ratio", { definition: "Emergency Fund debts created in the period (a member defaulted and the fund covered), per 1,000 resolved contributions.", source: "group_emergency_fund_debts", inventoryId: "7.7", note: `${efDebts} debts.` }),
      metric("missed_rate", "Group missed-contribution rate", ratio(Number(grp.contributionsMissed), resolved), "percent", { definition: "Missed contributions divided by contributions that were due and resolved, for cycles due in the period.", source: "group_cycle_contributions", inventoryId: "7.8" }),
      metric("trust_users", "Users with a trust record", Number(trust.usersWithTrustRecord), "count", { definition: "Users with a live Trust Engine record.", source: "trust_engine", inventoryId: "7.9", note: bandOrder.map((b) => `${b}: ${dist[b] ?? 0}`).join(" · ") }),
      metric("fi_coverage", "Financial Identity coverage", ratio(Number(trust.financialIdentities), Number(users.totalUsers)), "percent", { definition: "Users with a Financial Identity divided by registered users.", source: "financial_identities / profiles", inventoryId: "7.10" }),
      unavailable("trust_outcome", "Trust versus outcomes (default, retention, balances)", "ratio", `Insufficient history: ${trust.usersWithHistory} users have any trust history, and almost all are in the lowest band, so no honest correlation can be drawn yet. Method when ready: compare each band's default rate, 90-day retention and average balance.`, { definition: "Relationship between trust band and financial outcomes.", source: "trust_engine_history + outcomes", inventoryId: "7.12" }),
    ],
    breakdowns: { trustDistribution: dist, identityClasses: trust.identityClasses, bandMovement: trust.bandMovement, bandOrder },
    notes: ["Trust and Financial Identity figures come from the existing Trust Engine and Financial Identity tables; this view computes no score of its own."],
  };
}

async function groupsCat(win: Win) {
  const [grp, rev, cost] = await Promise.all([
    rpc("ops_group_summary", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    rpc("ops_revenue", { p_from: iso(win.from), p_to: iso(win.to) }),
    loadCostRates(),
  ]);
  const active = Number(grp.activeGroups);
  const resolved = Number(grp.contributionsOnTime) + Number(grp.contributionsLate) + Number(grp.contributionsMissed);
  const terminal = Number(grp.completedInWindow) + Number(grp.dissolvedInWindow);
  const payoutDone = Number(grp.payoutsSucceeded) + Number(grp.payoutsFailed);
  const groupRevenue = (rev.byGroup ?? []).reduce((s: number, r: any) => s + Number(r.revenue), 0);
  const contribTotals: TypeTotals = { contribution: { success_count: Number(grp.contributionCount), success_volume: Number(grp.contributionVolume) } };
  const c = providerCost(contribTotals, cost.rows, win.to);
  const costAvail = c.anyRates && c.missing.length === 0;
  const churnDen = active + Number(grp.dissolvedInWindow);
  return {
    metrics: [
      metric("active_groups", "Active groups", active, "count", { definition: "Groups in 'active' status with a contribution paid in the last 30 days.", source: "groups + group_cycle_contributions", inventoryId: "8.1" }),
      metric("new_groups", "New groups", Number(grp.newGroups), "count", { definition: "Groups created in the period.", source: "groups", inventoryId: "8.2", previous: Number(grp.newGroupsPrev) }),
      metric("group_activation", "Group activation rate", ratio(Number(grp.newGroupsActivated), Number(grp.newGroups)), "percent", { definition: "New groups that have left the 'forming' stage, divided by new groups.", source: "groups.status", inventoryId: "8.3", note: Number(grp.newGroups) === 0 ? "No group was created in this period." : undefined }),
      metric("avg_group_size", "Average group size", ratio(Number(grp.membersInActiveGroups), active), "count", { definition: "Members of active groups divided by active groups.", source: "groups.current_member_count", inventoryId: "8.4", note: active === 0 ? "No active group." : undefined }),
      metric("group_contribution_volume", "Group contribution volume", Number(grp.contributionVolume), "ngn", { definition: "Contributions paid in the period.", source: "group_cycle_contributions + transactions", inventoryId: "8.5" }),
      metric("avg_contrib_member", "Average contribution per member", ratio(Number(grp.contributionVolume), Number(grp.contributingMembers)), "ngn", { definition: "Contribution volume divided by distinct contributing members.", source: "group_cycle_contributions", inventoryId: "8.6" }),
      metric("contrib_frequency", "Contributions per member", ratio(Number(grp.contributionCount), Number(grp.contributingMembers)), "ratio", { definition: "Contributions paid divided by contributing members.", source: "group_cycle_contributions", inventoryId: "8.7" }),
      metric("on_time_rate", "On-time contribution rate", ratio(Number(grp.contributionsOnTime), resolved), "percent", { definition: "Contributions paid on or before the due date divided by contributions due and resolved, for cycles due in the period.", source: "group_cycle_contributions", inventoryId: "8.8", note: resolved === 0 ? "No cycle fell due in this period." : `${grp.contributionsOnTime} of ${resolved}.` }),
      metric("missed_rate", "Missed contribution rate", ratio(Number(grp.contributionsMissed), resolved), "percent", { definition: "Missed contributions divided by contributions due and resolved.", source: "group_cycle_contributions", inventoryId: "8.9", note: resolved === 0 ? "No cycle fell due in this period." : undefined }),
      metric("group_completion", "Group completion rate", ratio(Number(grp.completedInWindow), terminal), "percent", { definition: "Groups that completed their rotation divided by groups that ended (completed or dissolved) in the period.", source: "groups.status", inventoryId: "8.10", note: terminal === 0 ? "No group ended in this period." : undefined }),
      metric("group_churn", "Group churn", ratio(Number(grp.dissolvedInWindow), churnDen), "percent", { definition: "Groups dissolved in the period divided by active groups plus those dissolved.", source: "groups.status", inventoryId: "8.11", note: churnDen === 0 ? "No active or dissolved groups." : undefined }),
      metric("group_retention", "Group retention", churnDen === 0 ? null : 1 - Number(grp.dissolvedInWindow) / churnDen, "percent", { definition: "One minus group churn.", source: "groups.status", inventoryId: "8.11" }),
      metric("group_lifetime", "Average group lifetime (completed groups)", grp.avgLifetimeDaysCompleted === null ? null : Number(grp.avgLifetimeDaysCompleted), "days", { definition: "Average days from creation to completion, across all completed groups.", source: "groups", inventoryId: "8.12", note: grp.avgLifetimeDaysCompleted === null ? "No group has completed yet." : undefined }),
      metric("group_revenue", "Fee revenue from groups", groupRevenue, "ngn", { definition: "Fee revenue tagged to a group (contribution fees), top 10 groups.", source: SRC_LEDGER, inventoryId: "8.13", status: "partial", note: "Top 10 revenue-earning groups only." }),
      metric("revenue_per_group", "Revenue per active group", ratio(groupRevenue, active), "ngn", { definition: "Group-tagged fee revenue divided by active groups.", source: SRC_LEDGER, inventoryId: "8.13", status: "partial" }),
      metric("cost_per_group", "Provider cost per active group", costAvail ? ratio(c.total, active) : null, "ngn", { definition: "Estimated provider cost of the period's contributions, divided by active groups.", source: "provider_cost_rates x contributions", inventoryId: "8.14", status: "provisional", note: costAvail ? "Estimated from the rate card; excludes payouts and overheads." : AWAITING_PROVIDER_COST }),
      metric("group_profit", "Group profitability (fees minus provider cost)", costAvail ? groupRevenue - c.total : null, "ngn", { definition: "Group-tagged fee revenue minus the estimated provider cost of contributions.", source: "derived", inventoryId: "8.15", status: "provisional", note: costAvail ? "Provisional: contribution costs only." : AWAITING_PROVIDER_COST }),
      metric("payout_success", "Successful payout rate", ratio(Number(grp.payoutsSucceeded), payoutDone), "percent", { definition: "Payouts that succeeded divided by payouts that succeeded or failed in the period.", source: "transactions (payout)", inventoryId: "8.16", note: `${grp.payoutsPending} payouts still pending (not counted).` }),
    ],
    breakdowns: { topGroups: grp.topGroups, groupsByStatus: grp.groupsByStatus, locations: grp.locations },
    notes: ["Open any group in the table to see its members, contributions, cycles, money, reliability, behaviour, trust, revenue, cost and profitability."],
  };
}

async function acquisition(win: Win) {
  const [g, referredJoined, invited, converted] = await Promise.all([
    rpc("ops_growth", { p_from: iso(win.from), p_to: iso(win.to), p_prev_from: iso(win.prevFrom) }),
    headCount("referrals", (q) => q.not("referred_user_id", "is", null).gte("joined_at", iso(win.from)).lt("joined_at", iso(win.to))),
    headCount("referrals", (q) => q.gte("invited_at", iso(win.from)).lt("invited_at", iso(win.to))),
    headCount("referrals", (q) => q.in("status", ["joined", "rewarded"]).gte("invited_at", iso(win.from)).lt("invited_at", iso(win.to))),
  ]);
  const newUsers = Number(g.newUsers);
  const referralRate = ratio(referredJoined, newUsers);
  return {
    metrics: [
      metric("referral_rate", "Referral rate", referralRate === null ? null : Math.min(1, referralRate), "percent", { definition: "Users who joined through a referral in the period, divided by new users in the period.", source: "referrals / profiles", inventoryId: "9.1", note: newUsers === 0 ? "No new users in this period." : `${referredJoined} of ${newUsers} new users.` }),
      metric("referral_conversion", "Referral conversion rate", ratio(converted, invited), "percent", { definition: "Invitations sent in the period that led to a sign-up, divided by invitations sent.", source: "referrals", inventoryId: "9.2", note: invited === 0 ? "No invitations were sent in this period." : `${converted} of ${invited} invitations.` }),
      metric("organic_growth", "Organic growth (not referred)", referralRate === null ? null : Math.max(0, 1 - Math.min(1, referralRate)), "percent", { definition: "New users who did not join through a referral, divided by new users.", source: "referrals / profiles", inventoryId: "9.3", status: "provisional", note: "Means 'not referred'. A true organic channel is not recorded, so paid and organic sign-ups cannot be separated." }),
    ],
    breakdowns: {},
    notes: ["Kept to three metrics by design. To separate paid from organic, sign-ups would need to record an acquisition source."],
  };
}

async function company(win: Win) {
  const [fin, rates] = await Promise.all([
    optionalRows<any>("company_financials", (q) => q.order("month", { ascending: false }).limit(24)),
    loadCostRates(),
  ]);
  const notEntered = fin.missing ? "Awaiting business input: the finance table is not set up." : AWAITING_COMPANY;
  const base = (id: string, def: string, src = "company_financials") => ({ definition: def, source: src, inventoryId: id });
  const months: any[] = fin.rows;
  const latest = months[0] ?? null;
  const prior = months[1] ?? null;
  const key = latest ? String(latest.month).slice(0, 10) : null;
  let revenueM: number | null = null, mau: number | null = null, grossMargin: number | null = null, netRev: number | null = null;
  let providerNote: string | undefined;
  if (key) {
    const b = lagosMonthBounds(key);
    const f = await financials(b);
    const a = await rpc("ops_user_activity", { p_now: iso(b.to > new Date() ? new Date() : b.to) });
    const costKnown = f.cost.anyRates && f.cost.missing.length === 0;
    revenueM = f.netOfReversals;
    netRev = costKnown ? f.netOfReversals - f.cost.total : f.netOfReversals;
    grossMargin = costKnown ? ratio(f.netOfReversals - f.cost.total, f.netOfReversals) : null;
    providerNote = costKnown ? undefined : "Provider costs not entered, so revenue is before provider costs.";
    mau = Number(a.mau);
  }
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const cash = latest ? num(latest.cash_balance) : null;
  const opex = latest ? num(latest.operating_expenses) : null;
  const burn = monthlyBurn(opex, netRev);
  const runway = runwayMonths(cash, burn);
  const prevOpex = prior ? num(prior.operating_expenses) : null;
  const status = providerNote ? "provisional" as const : "verified" as const;
  const cur = await financials(win);
  const prev = await financials({ from: win.prevFrom, to: win.from });
  const monthLabel = latest ? `for ${key!.slice(0, 7)}` : "";
  const forecastRev = latest ? num(latest.forecast_revenue) : null;
  const forecastExp = latest ? num(latest.forecast_expenses) : null;
  return {
    metrics: [
      metric("cash_balance", "Cash balance", cash, "ngn", { ...base("10.1", "Company cash at the end of the latest entered month. Not customer wallet money."), note: cash === null ? notEntered : monthLabel }),
      metric("monthly_burn", "Monthly burn", burn, "ngn", { ...base("10.2", "Operating expenses minus net revenue for the latest entered month (zero when revenue covers expenses)."), status, note: burn === null ? notEntered : providerNote }),
      metric("monthly_opex", "Monthly operating expenses", opex, "ngn", { ...base("10.3", "Operating expenses entered for the latest month."), note: opex === null ? notEntered : monthLabel, previous: prevOpex }),
      metric("gross_margin", "Gross margin", grossMargin, "percent", { ...base("10.4", "Net revenue minus provider costs, divided by net revenue, for the latest entered month.", "ledger + provider_cost_rates"), status: "provisional", note: grossMargin === null ? (latest ? AWAITING_PROVIDER_COST : notEntered) : undefined }),
      metric("net_margin", "Net margin", opex === null || netRev === null || netRev <= 0 ? null : (netRev - opex) / netRev, "percent", { ...base("10.5", "Net revenue minus operating expenses, divided by net revenue, for the latest entered month."), status, note: opex === null ? notEntered : netRev !== null && netRev <= 0 ? "No revenue that month." : providerNote }),
      metric("runway", "Runway (months)", runway === null ? null : runway === Infinity ? 999 : runway, "months", { ...base("10.6", "Cash divided by monthly burn."), status, note: runway === Infinity ? "Not burning: revenue covers expenses (shown as 999)." : runway === null ? notEntered : providerNote }),
      metric("revenue_growth", "Revenue growth", pctChange(cur.gross, prev.gross), "percent", { definition: "Gross revenue against the previous period of the same length.", source: SRC_LEDGER, inventoryId: "10.7", note: prev.gross <= 0 ? "No revenue in the previous period to compare with." : undefined }),
      metric("expense_growth", "Expense growth (month on month)", pctChange(opex, prevOpex), "percent", { ...base("10.8", "Operating expenses against the previous entered month."), note: opex === null || prevOpex === null ? notEntered : undefined }),
      metric("cost_per_active_user", "Operating cost per active user", opex === null ? null : ratio(opex, mau), "ngn", { ...base("10.9", "Operating expenses divided by active users in the latest entered month."), note: opex === null ? notEntered : undefined }),
      metric("break_even", "Break-even monthly revenue", breakEvenRevenue(opex, grossMargin), "ngn", { ...base("10.10", "Operating expenses divided by gross margin: the monthly revenue at which the company covers its costs."), status: "provisional", note: grossMargin === null ? (opex === null ? notEntered : AWAITING_PROVIDER_COST) : undefined }),
      metric("forecast_revenue_vs_actual", "Revenue: actual vs forecast", forecastRev && revenueM !== null ? revenueM / forecastRev : null, "percent", { ...base("10.11", "Net revenue of the latest entered month divided by the forecast for it."), status, note: forecastRev ? `Forecast ₦${Math.round(forecastRev).toLocaleString("en-NG")}.` : notEntered }),
      metric("forecast_expenses_vs_actual", "Expenses: actual vs forecast", forecastExp && opex !== null ? opex / forecastExp : null, "percent", { ...base("10.11", "Operating expenses divided by the forecast for the latest entered month."), note: forecastExp ? `Forecast ₦${Math.round(forecastExp).toLocaleString("en-NG")}.` : notEntered }),
    ],
    breakdowns: { months: months.map((m) => ({ month: String(m.month).slice(0, 7), cash: num(m.cash_balance), opex: num(m.operating_expenses), forecastRevenue: num(m.forecast_revenue), forecastExpenses: num(m.forecast_expenses) })), tablesReady: !fin.missing, providerRatesEntered: rates.rows.length },
    notes: ["These figures come only from what the finance owner enters under Business, Inputs. Nothing is estimated, and customer wallet balances are never treated as company cash."],
  };
}

// ── Public ──────────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: CategoryResult }>();
// Called when a business input is entered, so the next view reflects it at once.
export function clearBusinessCache(): void { cache.clear(); }
const CACHE_MS = 60_000;

export async function getCategory(category: CategoryKey, period: Period, opts: { canSeeAml: boolean }, now = new Date()): Promise<CategoryResult> {
  const cacheKey = `${category}:${period}:${opts.canSeeAml}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const win = resolvePeriod(period, now);
  const body =
    category === "growth" ? await growth(win)
    : category === "engagement" ? await engagement(win)
    : category === "money" ? await moneyCat(win)
    : category === "revenue" ? await revenueCat(win)
    : category === "unit-economics" ? await unitEconomics(win)
    : category === "quality" ? await qualityCat(win)
    : category === "risk" ? await riskCat(win, opts.canSeeAml)
    : category === "groups" ? await groupsCat(win)
    : category === "acquisition" ? await acquisition(win)
    : await company(win);
  const value: CategoryResult = { category, period, periodLabel: win.label, generatedAt: new Date().toISOString(), ...body };
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}

// The executive view: the handful of numbers that answer "are we growing, are
// groups working, are people retaining, are we making money, is it sustainable".
export async function getExecutive(period: Period, opts: { canSeeAml: boolean }, now = new Date()) {
  const pick = (r: CategoryResult, keys: string[]) => keys.map((k) => r.metrics.find((m) => m.key === k)).filter(Boolean) as Metric[];
  const [g, grp, eng, money, rev, comp] = await Promise.all([
    getCategory("growth", period, opts, now), getCategory("groups", period, opts, now), getCategory("engagement", period, opts, now),
    getCategory("money", period, opts, now), getCategory("revenue", period, opts, now), getCategory("company", period, opts, now),
  ]);
  const sections = [
    { question: "Are we growing?", metrics: pick(g, ["new_users", "mau", "activated_users"]) },
    { question: "Are groups actually working?", metrics: pick(grp, ["active_groups", "on_time_rate", "payout_success"]) },
    { question: "Are people behaving and retaining?", metrics: [...pick(eng, ["repeat_rate", "retention_30", "churn"])] },
    { question: "Are we making money?", metrics: [...pick(money, ["tpv"]), ...pick(rev, ["gross_revenue", "take_rate", "gross_margin"])] },
    { question: "Is the business sustainable?", metrics: pick(comp, ["monthly_burn", "runway"]) },
  ];
  const all = [g, grp, eng, money, rev, comp].flatMap((r) => r.metrics);
  return {
    period, periodLabel: resolvePeriod(period, now).label, generatedAt: new Date().toISOString(), sections,
    completeness: { total: all.length, available: all.filter((m) => m.status !== "unavailable").length, unavailable: all.filter((m) => m.status === "unavailable").length },
  };
}

// ── One group: members to profitability ─────────────────────────────────────

export async function getGroupEconomics(groupId: string) {
  const [{ data: group }, { data: members }, { data: cycles }, contribs, { data: behaviour }, { data: community }, ratesRes] = await Promise.all([
    supabase.from("groups").select("*").eq("id", groupId).maybeSingle(),
    supabase.from("group_members").select("user_id, role, status, joined_at, total_contributions_made, total_contributions_missed, total_amount_contributed, consecutive_on_time, trust_score_at_join, trust_band_at_join").eq("group_id", groupId).limit(200),
    supabase.from("group_cycles").select("cycle_number, status, due_date, payout_recipient_user_id").eq("group_id", groupId).order("cycle_number", { ascending: true }).limit(500),
    supabase.from("group_cycle_contributions").select("status, transaction_id, paid_at, cycle_number, user_id").eq("group_id", groupId).limit(5000),
    supabase.from("group_behavior_metrics").select("*").eq("group_id", groupId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("community_metrics").select("*").eq("group_id", groupId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    loadCostRates(),
  ]);
  if (!group) return null;
  const rows = contribs.data ?? [];
  const txIds = rows.map((r) => r.transaction_id).filter(Boolean) as string[];
  let volume = 0;
  for (let i = 0; i < txIds.length; i += 200) {
    const { data } = await supabase.from("transactions").select("total_amount").in("id", txIds.slice(i, i + 200)).eq("status", "success");
    volume += (data ?? []).reduce((s, t) => s + Number(t.total_amount ?? 0), 0);
  }
  const count = (s: string[]) => rows.filter((r) => s.includes(r.status as string)).length;
  const onTime = count(["paid_on_time", "paid_early"]); const late = count(["paid_late", "recovered"]); const missed = count(["missed"]);
  const resolved = onTime + late + missed;

  // Revenue: fee transactions tagged with this group, backed by the operating-account credit.
  const { data: feeTx } = await supabase.from("transactions").select("id").eq("transaction_type", "fee").eq("status", "success").contains("metadata", { group_id: groupId }).limit(2000);
  let revenue = 0;
  const feeIds = (feeTx ?? []).map((t) => t.id as string);
  const { data: op } = await supabase.from("accounts").select("id").eq("account_type", "chiuba_operating").eq("account_status", "active").maybeSingle();
  if (op) {
    for (let i = 0; i < feeIds.length; i += 200) {
      const { data } = await supabase.from("ledger_entries").select("amount").eq("account_id", op.id).eq("entry_type", "credit").in("transaction_id", feeIds.slice(i, i + 200));
      revenue += (data ?? []).reduce((s, e) => s + Number(e.amount ?? 0), 0);
    }
  }
  const cost = providerCost({ contribution: { success_count: rows.filter((r) => r.transaction_id).length, success_volume: volume } }, ratesRes.rows, new Date());
  const costKnown = cost.anyRates && cost.missing.length === 0;

  const memberIds = (members ?? []).map((m) => m.user_id as string);
  const { data: profiles } = memberIds.length ? await supabase.from("profiles").select("user_id, full_name").in("user_id", memberIds) : { data: [] as any[] };
  const names = Object.fromEntries((profiles ?? []).map((p: any) => [p.user_id, p.full_name]));
  const { data: trusts } = memberIds.length ? await supabase.from("trust_engine").select("user_id, chiuba_trust_score, trust_band").eq("window_type", "30_day").in("user_id", memberIds) : { data: [] as any[] };
  const trustBy = Object.fromEntries((trusts ?? []).map((t: any) => [t.user_id, t]));
  const scores = (trusts ?? []).map((t: any) => Number(t.chiuba_trust_score)).filter((n: number) => Number.isFinite(n));

  return {
    group: { id: group.id, name: group.name, status: group.status, location: group.location, contributionAmount: group.contribution_amount, frequency: group.contribution_frequency, createdAt: group.created_at, currentCycle: group.current_cycle, members: group.current_member_count, healthScore: group.group_health_score, emergencyFundBalance: group.emergency_fund_balance },
    members: (members ?? []).map((m) => ({ ...m, name: names[m.user_id as string] ?? null, trust: trustBy[m.user_id as string] ?? null })),
    cycles: cycles ?? [],
    contributions: { total: rows.length, onTime, late, missed, open: count(["pending"]), volume, onTimeRate: ratio(onTime, resolved), missedRate: ratio(missed, resolved) },
    behaviour: behaviour ?? null, community: community ?? null,
    trust: { members: scores.length, average: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null, scale: "0-1" },
    economics: {
      revenue: { value: revenue, status: "verified", definition: "Fees tagged to this group that reached the operating ledger account." },
      cost: costKnown ? { value: cost.total, status: "provisional", definition: "Estimated provider cost of this group's contributions from the entered rate card." } : { value: null, status: "unavailable", reason: AWAITING_PROVIDER_COST },
      profit: costKnown ? { value: revenue - cost.total, status: "provisional", definition: "Revenue minus estimated provider cost of contributions. Excludes overheads." } : { value: null, status: "unavailable", reason: AWAITING_PROVIDER_COST },
    },
  };
}

// ── Business inputs ─────────────────────────────────────────────────────────

export async function listInputs() {
  const [fin, spend, rates] = await Promise.all([
    optionalRows<any>("company_financials", (q) => q.order("month", { ascending: false }).limit(36)),
    optionalRows<any>("marketing_spend", (q) => q.order("period_start", { ascending: false }).limit(200)),
    optionalRows<any>("provider_cost_rates", (q) => q.order("effective_from", { ascending: false }).limit(200)),
  ]);
  return { companyFinancials: fin.rows, marketingSpend: spend.rows, providerCostRates: rates.rows, tablesMissing: fin.missing || spend.missing || rates.missing };
}

export const __test = { monthKey };
