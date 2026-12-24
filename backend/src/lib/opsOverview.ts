import { supabase } from "./supabase";
import { getSchedulerStatus } from "./scheduler";
import { getCurrentState } from "./maintenanceMode";
import { paymentProvider } from "./payments";
import { INVARIANT_WINDOW_HOURS, RECONCILIATION_STALE_HOURS } from "./healthScoring";
import { summariseCalls, judgeProvider, type CallRow } from "./providerHealth";
import { buildMoneyControlChecks } from "./opsMoneyChecks";

// Command Center checks. Each check answers one question an operator asks at
// 2 AM, with an honest status:
//   ok        measured, and fine
//   warn      measured, needs a look
//   critical  measured, act now
//   unknown   could not be measured (no data, stale, error). NEVER shown as ok.
// Checks only READ. They never write and never change a financial record.

export type CheckStatus = "ok" | "warn" | "critical" | "unknown";

export interface OpsCheck {
  key: string;
  group: "money" | "compliance" | "operations" | "provider";
  label: string;
  status: CheckStatus;
  summary: string;
  asOf: string | null;      // when the underlying data was produced
  link: string | null;      // dashboard route to investigate
  details?: Record<string, unknown>;
}

const RANK: Record<CheckStatus, number> = { critical: 3, unknown: 2, warn: 1, ok: 0 };
export const worstStatus = (s: CheckStatus[]): CheckStatus =>
  s.reduce<CheckStatus>((w, x) => (RANK[x] > RANK[w] ? x : w), "ok");

// ── Cron helpers (pure) ─────────────────────────────────────────────────────

// Expected gap between runs, in minutes, for the cron shapes this codebase uses.
// Returns null for shapes we do not understand (treated as "cannot judge").
export function cronIntervalMinutes(expr: string): number | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [min, hour, dom, , dow] = f;
  if (min === "*" && hour === "*") return 1;
  const everyMin = /^\*\/(\d+)$/.exec(min);
  if (everyMin && hour === "*") return Number(everyMin[1]);
  const everyHour = /^\*\/(\d+)$/.exec(hour);
  if (/^\d+$/.test(min) && hour === "*") return 60;
  if (/^\d+$/.test(min) && everyHour) return Number(everyHour[1]) * 60;
  if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
    if (dow !== "*") return 7 * 1440;
    if (dom !== "*") return 31 * 1440;
    return 1440;
  }
  return null;
}

export type JobState = "ok" | "failed" | "stale" | "never_ran" | "running_long" | "unjudgeable";

export function assessJob(
  job: { schedule: string; lastRun: { status: string; started_at: string } | null },
  now: Date,
): JobState {
  const interval = cronIntervalMinutes(job.schedule);
  const last = job.lastRun;
  if (!last) return interval !== null && interval >= 7 * 1440 ? "unjudgeable" : "never_ran";
  const ageMin = (now.getTime() - new Date(last.started_at).getTime()) / 60_000;
  if (last.status === "failed") return "failed";
  if (last.status === "running") return ageMin > 60 ? "running_long" : "ok";
  if (interval === null) return "unjudgeable";
  // Missed more than one full cycle (plus slack) = stale.
  return ageMin > interval * 2 + 10 ? "stale" : "ok";
}

const hoursSince = (iso: string, now: Date) => (now.getTime() - new Date(iso).getTime()) / 3_600_000;
export function ageLabel(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 72) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}
const money = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const unknown = (key: string, group: OpsCheck["group"], label: string, why: string, link: string | null): OpsCheck =>
  ({ key, group, label, status: "unknown", summary: why, asOf: null, link });

async function count(table: string, build: (q: any) => any, col = "id"): Promise<number | null> {
  const { count: c, error } = await build(supabase.from(table).select(col, { count: "exact", head: true }));
  return error ? null : c ?? 0;
}

// Sums total_amount of up to 5,000 rows; reports whether the sum is partial.
async function sumPending(build: (q: any) => any): Promise<{ n: number; sum: number; partial: boolean } | null> {
  let sum = 0, n = 0;
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await build(supabase.from("transactions").select("total_amount")).order("id", { ascending: true }).range(from, from + 999);   // stable order: offset paging without one can skip or repeat rows
    if (error) return null;
    n += (data ?? []).length;
    sum += (data ?? []).reduce((s: number, r: any) => s + Number(r.total_amount ?? 0), 0);
    if (!data || data.length < 1000) return { n, sum, partial: false };
  }
  return { n, sum, partial: true };
}

// ── Individual checks ───────────────────────────────────────────────────────

async function checkLedgerInvariants(now: Date): Promise<OpsCheck> {
  const since = new Date(now.getTime() - INVARIANT_WINDOW_HOURS * 3_600_000).toISOString();
  const { data, error } = await supabase.from("ledger_invariants").select("status, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(1000);
  if (error) return unknown("ledger_invariants", "money", "Ledger invariants", "Could not read invariant checks.", "/system/health");
  if (!data || data.length === 0) return unknown("ledger_invariants", "money", "Ledger invariants", `No invariant check ran in the last ${INVARIANT_WINDOW_HOURS}h.`, "/system/health");
  const violated = data.filter((r) => r.status === "violated").length;
  const warning = data.filter((r) => r.status === "warning").length;
  const status: CheckStatus = violated > 0 ? "critical" : warning > 0 ? "warn" : "ok";
  return {
    key: "ledger_invariants", group: "money", label: "Ledger invariants", status,
    summary: violated > 0 ? `${violated} invariant violation(s) in the last ${INVARIANT_WINDOW_HOURS}h` : warning > 0 ? `${warning} warning(s)` : "All invariant checks passed",
    asOf: data[0].created_at as string, link: "/system/health", details: { violated, warning, checks: data.length },
  };
}

async function checkReconciliation(now: Date): Promise<OpsCheck> {
  const { data: run, error } = await supabase.from("reconciliation_runs").select("id, run_type, status, started_at, metadata").order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return unknown("reconciliation", "money", "Reconciliation", "Could not read reconciliation runs.", "/reconciliation");
  if (!run) return unknown("reconciliation", "money", "Reconciliation", "No reconciliation run has ever been recorded.", "/reconciliation");
  const [openCritical, openAll] = await Promise.all([
    count("reconciliation_mismatches", (q) => q.eq("resolved", false).eq("severity", "critical")),
    count("reconciliation_mismatches", (q) => q.eq("resolved", false)),
  ]);
  const meta = (run.metadata ?? {}) as Record<string, unknown>;
  const stale = hoursSince(run.started_at as string, now) > RECONCILIATION_STALE_HOURS;
  let status: CheckStatus;
  let summary: string;
  if (run.status === "failed") { status = "critical"; summary = "The latest reconciliation run failed."; }
  else if (stale) { status = "unknown"; summary = `Last run is older than ${RECONCILIATION_STALE_HOURS}h; current state is not known.`; }
  else if ((openCritical ?? 0) > 0) { status = "critical"; summary = `${openCritical} unresolved critical mismatch(es).`; }
  else if ((openAll ?? 0) > 0) { status = "warn"; summary = `${openAll} unresolved mismatch(es), none critical.`; }
  else if (run.status === "running") { status = "unknown"; summary = "A run is in progress; no completed result yet."; }
  else { status = "ok"; summary = "Latest run completed with no open mismatches."; }
  return {
    key: "reconciliation", group: "money", label: "Reconciliation (internal)", status, summary,
    asOf: run.started_at as string, link: "/reconciliation",
    details: { runId: run.id, runType: run.run_type, runStatus: run.status, criticalInRun: meta.critical_count ?? null, openMismatches: openAll, openCritical, externalCheck: "not available until live VFD access" },
  };
}

// Unmatched inbound money. Two things are checked: items waiting for a decision
// (and how long they have waited), and whether the suspense ACCOUNT balance equals
// the sum of those items. A balance with no explaining item is money sitting in
// suspense that nobody is tracking.
async function checkSuspense(now: Date): Promise<OpsCheck> {
  const label = "Unmatched inbound money (suspense)";
  const [itemsRes, acct] = await Promise.all([
    supabase.from("transactions").select("total_amount, created_at").eq("transaction_type", "suspense_credit").eq("status", "success").contains("metadata", { resolutionStatus: "pending" }).order("created_at", { ascending: true }).limit(1000),
    supabase.from("accounts").select("balance").eq("account_type", "suspense").eq("account_status", "active").maybeSingle(),
  ]);
  if (itemsRes.error || acct.error) return unknown("suspense", "money", label, "Could not read suspense items or the suspense account.", "/money/suspense");
  const items = itemsRes.data ?? [];
  const total = items.reduce((s, r) => s + Number(r.total_amount ?? 0), 0);
  const balance = acct.data ? Number(acct.data.balance) : null;
  const unexplained = balance === null ? null : balance - total;
  const mismatch = unexplained !== null && unexplained !== 0;
  const oldestH = items.length ? hoursSince(items[0].created_at as string, now) : 0;
  const details = { count: items.length, total, accountBalance: balance, unexplained, oldestHours: Math.round(oldestH) };
  if (items.length === 0 && !mismatch) return { key: "suspense", group: "money", label, status: "ok", summary: "No unresolved items and the suspense account balance is zero.", asOf: now.toISOString(), link: "/money/suspense", details };
  const parts: string[] = [];
  if (items.length) parts.push(`${items.length} item(s), ${money(total)}, oldest ${ageLabel(oldestH)}`);
  if (mismatch) parts.push(`the account holds ${money(balance!)}, which is ${money(Math.abs(unexplained!))} ${unexplained! > 0 ? "more" : "less"} than the items explain`);
  return { key: "suspense", group: "money", label, status: oldestH > 72 ? "critical" : "warn", summary: parts.join("; ") + ".", asOf: now.toISOString(), link: "/money/suspense", details };
}

async function checkStuckPending(now: Date): Promise<OpsCheck> {
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  const r = await sumPending((q) => q.eq("status", "pending").lt("created_at", cutoff).order("created_at", { ascending: true }));
  if (!r) return unknown("stuck_pending", "money", "Transactions stuck pending", "Could not read pending transactions.", "/money/transactions?status=pending");
  if (r.n === 0) return { key: "stuck_pending", group: "money", label: "Transactions stuck pending", status: "ok", summary: "No transaction pending longer than 30 minutes.", asOf: now.toISOString(), link: "/money/transactions?status=pending" };
  return {
    key: "stuck_pending", group: "money", label: "Transactions stuck pending", status: r.n >= 10 || r.partial ? "critical" : "warn",
    summary: `${r.partial ? "at least " : ""}${r.n} transaction(s) pending over 30 min, ${r.partial ? "at least " : ""}${money(r.sum)}.`,
    asOf: now.toISOString(), link: "/money/transactions?status=pending", details: { count: r.n, total: r.sum, partial: r.partial },
  };
}

async function checkManualReview(now: Date): Promise<OpsCheck> {
  const { data, error } = await supabase.from("transactions").select("total_amount, created_at").eq("transaction_type", "withdrawal").eq("status", "pending").contains("metadata", { requiresManualReview: true }).order("created_at", { ascending: true }).limit(1000);
  if (error) return unknown("manual_review", "money", "Withdrawals awaiting review", "Could not read held withdrawals.", "/system/operational-outcomes");
  const rows = data ?? [];
  if (rows.length === 0) return { key: "manual_review", group: "money", label: "Withdrawals awaiting review", status: "ok", summary: "No withdrawal is held for review.", asOf: now.toISOString(), link: "/system/operational-outcomes" };
  const oldestH = hoursSince(rows[0].created_at as string, now);
  return {
    key: "manual_review", group: "money", label: "Withdrawals awaiting review", status: oldestH > 24 ? "critical" : "warn",
    summary: `${rows.length} held (${money(rows.reduce((s, r) => s + Number(r.total_amount ?? 0), 0))}), oldest ${ageLabel(oldestH)}.`,
    asOf: now.toISOString(), link: "/system/operational-outcomes", details: { count: rows.length, oldestHours: Math.round(oldestH) },
  };
}

async function checkTreasury(now: Date): Promise<OpsCheck> {
  const { data, error } = await supabase.from("liquidity_health_snapshots").select("status, total_float, created_at").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return unknown("treasury", "money", "Treasury liquidity", "Could not read treasury health.", "/reconciliation");
  if (!data) return unknown("treasury", "money", "Treasury liquidity", "No treasury snapshot recorded.", "/reconciliation");
  if (hoursSince(data.created_at as string, now) > 3) return { ...unknown("treasury", "money", "Treasury liquidity", "Treasury snapshot is more than 3h old (hourly job).", "/reconciliation"), asOf: data.created_at as string };
  const st = String(data.status);
  const status: CheckStatus = st === "healthy" ? "ok" : st === "moderate" ? "warn" : st === "stressed" || st === "critical" ? "critical" : "unknown";
  return { key: "treasury", group: "money", label: "Treasury liquidity", status, summary: `Liquidity ${st}; customer float ${money(Number(data.total_float ?? 0))}.`, asOf: data.created_at as string, link: "/reconciliation" };
}

async function checkJobs(now: Date): Promise<OpsCheck> {
  let jobs;
  try { jobs = await getSchedulerStatus(); } catch { return unknown("jobs", "operations", "Scheduled jobs", "Could not read scheduler status.", "/system/jobs"); }
  const assessed = jobs.map((j) => ({ name: j.name, state: assessJob(j as never, now), lastRun: j.lastRun as { started_at: string } | null }));
  const failed = assessed.filter((j) => j.state === "failed");
  const stale = assessed.filter((j) => j.state === "stale" || j.state === "running_long");
  const never = assessed.filter((j) => j.state === "never_ran");
  const bad = failed.length + stale.length;
  const status: CheckStatus = failed.length > 0 ? "critical" : stale.length > 0 ? "critical" : never.length > 0 ? "warn" : "ok";
  const parts = [failed.length && `${failed.length} failed`, stale.length && `${stale.length} stale/stuck`, never.length && `${never.length} never ran in 7 days`].filter(Boolean);
  return {
    key: "jobs", group: "operations", label: "Scheduled jobs", status,
    summary: bad + never.length === 0 ? `All ${assessed.length} jobs on schedule.` : `${parts.join(", ")} of ${assessed.length} jobs.`,
    asOf: now.toISOString(), link: "/system/jobs",
    details: { failed: failed.map((j) => j.name), stale: stale.map((j) => j.name), neverRan: never.map((j) => j.name) },
  };
}

async function checkSystemEvents(now: Date): Promise<OpsCheck> {
  const [crit, high] = await Promise.all([
    count("system_events_aggregated", (q) => q.eq("status", "open").eq("severity", "critical")),
    count("system_events_aggregated", (q) => q.eq("status", "open").eq("severity", "high")),
  ]);
  if (crit === null || high === null) return unknown("system_events", "operations", "Open system alerts", "Could not read system events.", "/system/health");
  const status: CheckStatus = crit > 0 ? "critical" : high > 0 ? "warn" : "ok";
  return { key: "system_events", group: "operations", label: "Open system alerts", status, summary: crit + high === 0 ? "No open high/critical alerts." : `${crit} critical, ${high} high open.`, asOf: now.toISOString(), link: "/system/health" };
}

async function checkBackendCrashes(now: Date): Promise<OpsCheck> {
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const [crashes, starts] = await Promise.all([
    count("system_events_aggregated", (q) => q.eq("event_type", "backend_process_crash").gte("created_at", since)),
    count("system_events_aggregated", (q) => q.eq("event_type", "backend_started").gte("created_at", since)),
  ]);
  if (crashes === null || starts === null) return unknown("backend_crashes", "operations", "Backend crashes and restarts", "Could not read crash records.", "/system/health");
  const status: CheckStatus = crashes > 0 ? "critical" : starts > 3 ? "warn" : "ok";
  return { key: "backend_crashes", group: "operations", label: "Backend crashes and restarts", status, summary: crashes > 0 ? `${crashes} crash(es) and ${starts} start(s) in the last 24h.` : starts === 0 ? "No crashes recorded. (No start was recorded either: crash recording began with this release.)" : `No crashes; ${starts} start(s) in the last 24h.`, asOf: now.toISOString(), link: "/system/health" };
}

async function checkAnalyticsFreshness(now: Date): Promise<OpsCheck> {
  const { data, error } = await supabase.from("financial_metrics").select("date_bucket").order("date_bucket", { ascending: false }).limit(1).maybeSingle();
  if (error) return unknown("analytics", "operations", "Business metrics freshness", "Could not read metrics.", "/business");
  if (!data) return unknown("analytics", "operations", "Business metrics freshness", "No daily metrics have been computed.", "/business");
  const lagDays = Math.floor((now.getTime() - new Date(`${data.date_bucket}T00:00:00Z`).getTime()) / 86_400_000);
  // yesterday's bucket is the freshest a midnight job can have produced
  return { key: "analytics", group: "operations", label: "Business metrics freshness", status: lagDays <= 2 ? "ok" : "warn", summary: lagDays <= 2 ? `Latest daily metrics: ${data.date_bucket}.` : `Latest daily metrics are ${lagDays} days old (${data.date_bucket}).`, asOf: `${data.date_bucket}T00:00:00Z`, link: "/business" };
}

async function checkMaintenance(now: Date): Promise<OpsCheck> {
  try {
    const s = await getCurrentState();
    const cur = String(s?.current_state ?? "NORMAL");
    const status: CheckStatus = cur === "NORMAL" ? "ok" : cur === "DEGRADED" ? "warn" : "critical";
    return { key: "maintenance", group: "operations", label: "Platform state", status, summary: cur === "NORMAL" ? "Platform is NORMAL." : `Platform is ${cur}${s?.reason ? `: ${s.reason}` : ""}.`, asOf: (s?.updated_at as string) ?? now.toISOString(), link: "/system/maintenance" };
  } catch { return unknown("maintenance", "operations", "Platform state", "Could not read platform state.", "/system/maintenance"); }
}

async function checkCompliance(now: Date): Promise<OpsCheck[]> {
  const old = async (table: string, col: string, build: (q: any) => any) => {
    const { data } = await build(supabase.from(table).select(col)).order(col, { ascending: true }).limit(1);
    return data && data[0] ? hoursSince((data[0] as any)[col], now) : null;
  };
  const defs: { key: string; label: string; table: string; col: string; build: (q: any) => any; link: string; critHours: number; idCol?: string }[] = [
    { key: "kyc_pending", label: "KYC awaiting review", table: "kyc_profiles", col: "submitted_at", build: (q) => q.eq("kyc_status", "pending"), link: "/risk/kyc", critHours: 72, idCol: "user_id" },
    { key: "aml_open", label: "Open AML cases", table: "aml_cases", col: "created_at", build: (q) => q.eq("case_status", "open"), link: "/risk/aml", critHours: 72 },
    { key: "fraud_open", label: "Open fraud flags", table: "fraud_flags", col: "created_at", build: (q) => q.eq("status", "open"), link: "/risk/fraud", critHours: 48 },
    { key: "disputes_open", label: "Open disputes", table: "disputes", col: "created_at", build: (q) => q.eq("status", "open"), link: "/risk/disputes", critHours: 96 },
    { key: "risk_flags_open", label: "Open risk flags", table: "risk_flags", col: "created_at", build: (q) => q.eq("status", "open"), link: "/risk/flags", critHours: 96 },
  ];
  return Promise.all(defs.map(async (d): Promise<OpsCheck> => {
    const n = await count(d.table, d.build, d.idCol ?? "id");
    if (n === null) return unknown(d.key, "compliance", d.label, "Could not read this queue.", d.link);
    if (n === 0) return { key: d.key, group: "compliance", label: d.label, status: "ok", summary: "Queue is empty.", asOf: now.toISOString(), link: d.link };
    const ageH = await old(d.table, d.col, d.build);
    return { key: d.key, group: "compliance", label: d.label, status: ageH !== null && ageH > d.critHours ? "critical" : "warn", summary: `${n} open${ageH !== null ? `, oldest ${ageLabel(ageH)}` : ""}.`, asOf: now.toISOString(), link: d.link, details: { count: n, oldestHours: ageH === null ? null : Math.round(ageH) } };
  }));
}

// Outbound provider calls recorded by the telemetry wrapper in the last
// `hours`, for the current mode only (mock traffic never counts as live).
export async function loadProviderCalls(mode: "mock" | "live", hours: number): Promise<{ calls: CallRow[]; capped: boolean }> {
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const { data, error } = await supabase.from("audit_logs").select("metadata, created_at").eq("action", "provider_call").gte("created_at", since).order("created_at", { ascending: false }).limit(5000);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return {
    capped: rows.length >= 5000,
    calls: rows.filter((r) => (r.metadata as any)?.mode === mode).map((r) => ({
      operation: String((r.metadata as any).operation), outcome: (r.metadata as any).outcome,
      latencyMs: Number((r.metadata as any).latencyMs ?? 0), at: r.created_at as string,
    })),
  };
}

async function checkProvider(now: Date): Promise<OpsCheck> {
  const mode = paymentProvider.isMockMode() ? "mock" : "live";
  let verdict;
  try {
    const { calls } = await loadProviderCalls(mode, 24);
    verdict = judgeProvider(summariseCalls(calls), mode, 24);
  } catch {
    return unknown("provider", "provider", "Payment provider (VFD)", "Could not read provider call records.", "/system/provider");
  }
  return {
    key: "provider", group: "provider", label: "Payment provider (VFD)", status: verdict.status,
    summary: verdict.reason, asOf: now.toISOString(), link: "/system/provider",
    details: { provider: paymentProvider.name, mode },
  };
}

// ── Public entry point ──────────────────────────────────────────────────────

export interface OpsOverview {
  generatedAt: string;
  overall: CheckStatus;
  checks: OpsCheck[];
  attention: OpsCheck[];   // everything not ok, worst first
}

export async function buildOpsOverview(now = new Date()): Promise<OpsOverview> {
  const settled = await Promise.all([
    checkLedgerInvariants(now), checkReconciliation(now), checkSuspense(now), checkStuckPending(now),
    checkManualReview(now), checkTreasury(now), checkJobs(now), checkSystemEvents(now),
    checkAnalyticsFreshness(now), checkBackendCrashes(now), checkMaintenance(now), checkCompliance(now),
  ]);
  const checks = [...settled.flat(), ...(await buildMoneyControlChecks(now)), await checkProvider(now)];
  const attention = checks.filter((c) => c.status !== "ok").sort((a, b) => RANK[b.status] - RANK[a.status]);
  return { generatedAt: now.toISOString(), overall: worstStatus(checks.map((c) => c.status)), checks, attention };
}
