import { createHash } from "crypto";
import { supabase } from "./supabase";
import { getChiubaOperatingAccount } from "./platformAccounts";
import { isTpvType, CUSTOMER_ACTIVITY_TYPES, GROUP_ACTIVITY_TYPES, ACTIVITY_DEFINITION_VERSION } from "./tpv";
import { ingestSystemEvent } from "./systemIntelligence";
import { getRotationInfo, getRotationInfos, cycleInCurrentRotation, type RotationInfo } from "./groupRotation";

// ── Layer 15 — Analytics & Intelligence Layer ─────────────────────────────────
//
// Tables Layer 15 WRITES:
//   analytics_events        — universal analytics ingest from every layer
//   analytics_entity_map    — event → metric record mapping
//   event_metric_lineage    — audit trail: which event produced which metric
//   financial_metrics       — daily platform financial KPIs (+ 5 cols from migration 20260703)
//   financial_intelligence  — insights about financial flow patterns
//   community_metrics       — per-group daily health snapshot
//   community_intelligence  — insights about group/community health
//   user_metrics            — daily user activity KPIs
//   user_intelligence       — insights about user behavior
//   trust_metrics           — per-user daily trust score + delta
//   trust_intelligence      — insights about trust network health
//   ledger_invariants       — financial integrity checks (float consistency, stale pendings, etc.)
//
// Tables Layer 15 READS (owned by Layer 12):
//   liquidity_metrics         — daily treasury liquidity KPIs
//   liquidity_health_snapshots — point-in-time treasury health
//
// Tables Layer 15 READS (owned by Layer 7):
//   fraud_flags               — active fraud flags for trend analysis

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// ── WAT-aware date bucketing ───────────────────────────────────────────────────
// Africa/Lagos (WAT, UTC+1, no DST) is the canonical business timezone — every
// scheduler job in scheduler.ts is registered in it. Found live during this
// review: every "today" default in this file used raw UTC calendar dates
// instead. A job firing at WAT midnight (= 23:00 UTC the previous day) would
// stamp metrics with yesterday's UTC date and query a UTC day-window shifted
// an hour from the real WAT day — silently excluding each WAT day's first
// hour of transactions from every daily metric. Fixed once, used everywhere.

function watDateBucket(daysOffset = 0): string {
  const watMs = Date.now() + 60 * 60 * 1000 + daysOffset * 24 * 60 * 60 * 1000;
  return new Date(watMs).toISOString().slice(0, 10);
}

function watDayRange(dateBucket: string): { dayStart: string; dayEnd: string } {
  const start = new Date(`${dateBucket}T00:00:00.000Z`).getTime() - 60 * 60 * 1000;
  const end   = new Date(`${dateBucket}T23:59:59.999Z`).getTime() - 60 * 60 * 1000;
  return { dayStart: new Date(start).toISOString(), dayEnd: new Date(end).toISOString() };
}

// ── Analytics event ingest ────────────────────────────────────────────────────
// Deduplicated by event_hash (org + layer + type + entity + hour window).

export async function emitAnalyticsEvent(params: {
  eventType:   string;
  sourceLayer: string;
  entityId?:   string;
  entityType?: string;
  userId?:     string;
  metadata?:   Record<string, unknown>;
}): Promise<string | null> {
  const { eventType, sourceLayer, entityId, entityType, userId, metadata } = params;

  const hashInput = [ORG_ID, sourceLayer, eventType, entityId ?? "", new Date().toISOString().slice(0, 13)].join("|");
  const eventHash = createHash("sha256").update(hashInput).digest("hex");

  const { data: existing } = await supabase
    .from("analytics_events")
    .select("id")
    .eq("event_hash", eventHash)
    .maybeSingle();

  if (existing) return existing.id;

  const { data, error } = await supabase
    .from("analytics_events")
    .insert({
      org_id:       ORG_ID,
      event_type:   eventType,
      source_layer: sourceLayer,
      entity_id:    entityId  ?? null,
      entity_type:  entityType ?? null,
      user_id:      userId    ?? null,
      event_hash:   eventHash,
      metadata:     metadata  ?? null,
    })
    .select("id")
    .single();

  if (error) { console.error("[ANALYTICS] emitAnalyticsEvent failed:", error.message); return null; }
  return data.id;
}

export function triggerAnalyticsEvent(params: Parameters<typeof emitAnalyticsEvent>[0]): void {
  emitAnalyticsEvent(params).catch(err =>
    console.error("[ANALYTICS] triggerAnalyticsEvent dropped:", (err as Error).message)
  );
}

// ── Event → metric lineage ─────────────────────────────────────────────────────

async function linkEventToMetric(params: {
  analyticsEventId?:  string | null;
  metricId:           string;
  metricTable:        string;
  domainType:         string;
  entityId?:          string;
  entityType?:        string;
  transformationType: string;
}): Promise<void> {
  if (!params.analyticsEventId) return;
  await Promise.all([
    supabase.from("analytics_entity_map").insert({
      event_id:    params.analyticsEventId,
      metric_id:   params.metricId,
      domain_type: params.domainType,
      entity_id:   params.entityId   ?? null,
      entity_type: params.entityType ?? null,
    }),
    supabase.from("event_metric_lineage").insert({
      event_id:            params.analyticsEventId,
      metric_id:           params.metricId,
      metric_table:        params.metricTable,
      transformation_type: params.transformationType,
    }),
  ]);
}

// ── Financial metrics ──────────────────────────────────────────────────────────
// Aggregates ALL transactions (all statuses) for the day.
// Computes success/failure rates and four-trade volumes.

export async function computeFinancialMetrics(date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);

  // Page through the whole day. A single un-paged select returns at most 1,000
  // rows (the project default), which silently under-counts a busy day.
  const rows: { id: string; transaction_type: string; total_amount: number | null; status: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error: pageErr } = await supabase
      .from("transactions")
      .select("id, transaction_type, total_amount, status")
      .gte("created_at", dayStart)
      .lte("created_at", dayEnd)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (pageErr) { console.error("[ANALYTICS] computeFinancialMetrics read failed:", pageErr.message); return; }
    rows.push(...(page ?? []));
    if (!page || page.length < 1000) break;
  }

  const successRows  = rows.filter(t => t.status === "success");
  const failedRows   = rows.filter(t => t.status === "failed");
  const reversedRows = rows.filter(t => t.status === "reversed");

  const sum = (arr: typeof rows, type?: string) =>
    arr.filter(t => !type || t.transaction_type === type).reduce((s, t) => s + (t.total_amount ?? 0), 0);

  const deposits             = sum(successRows, "deposit");
  const withdrawals          = sum(successRows, "withdrawal");
  const roscaContributions   = sum(successRows, "contribution");
  const savingsContributions = roscaContributions;
  const utilityVolume        = sum(successRows, "airtime") + sum(successRows, "data") + sum(successRows, "bill");
  const transferVolume       = sum(successRows, "transfer");
  // Gross revenue = platform fees CHiUBA actually collected: the credits posted
  // to the chiuba_operating ledger account for this day's successful `fee`
  // transactions. A `fee` row with no operating-account credit (e.g. a
  // synthetic/test row) is NOT revenue. Before, this summed the fee
  // transactions' amounts without checking the ledger, which a dev-data check
  // found overstated revenue (₦244,700 reported vs ₦4,700 in the ledger).
  // Reversed fees are not netted out here (gross); fee_reversal rows stay excluded.
  const operatingAccount = await getChiubaOperatingAccount();
  if (!operatingAccount) { console.error("[ANALYTICS] computeFinancialMetrics: no active chiuba_operating account; revenue cannot be verified, skipping this run"); return; }
  const feeTxIds = successRows.filter(t => t.transaction_type === "fee").map(t => t.id);
  let revenue = 0;
  for (let i = 0; i < feeTxIds.length; i += 200) {
    const { data: credits, error: creditErr } = await supabase
      .from("ledger_entries")
      .select("amount")
      .eq("account_id", operatingAccount.id)
      .eq("entry_type", "credit")
      .in("transaction_id", feeTxIds.slice(i, i + 200));
    if (creditErr) { console.error("[ANALYTICS] computeFinancialMetrics revenue lookup failed:", creditErr.message); return; }
    revenue += (credits ?? []).reduce((acc, c) => acc + Number(c.amount ?? 0), 0);
  }
  // Volume, counts and rates cover customer money movements only (tpv.ts). They
  // used to include fee, refund, reversal, reward and Emergency Fund rows, which
  // inflated the volume and flattered the success rate (fee rows always succeed).
  const tpvSuccess           = successRows.filter(t => isTpvType(t.transaction_type));
  const transactionVolume    = tpvSuccess.reduce((s, t) => s + (t.total_amount ?? 0), 0);
  const transactionCount     = tpvSuccess.length;
  const failedCount          = failedRows.filter(t => isTpvType(t.transaction_type)).length;
  const reversedCount        = reversedRows.filter(t => isTpvType(t.transaction_type)).length;
  const totalAttempted       = rows.filter(t => isTpvType(t.transaction_type)).length;
  const successRate          = totalAttempted > 0
    ? Math.round((transactionCount / totalAttempted) * 10000) / 10000
    : 1;

  const { data: metric, error } = await supabase
    .from("financial_metrics")
    .upsert({
      org_id:                ORG_ID,
      date_bucket:           dateBucket,
      deposits,
      withdrawals,
      rosca_contributions:   roscaContributions,
      savings_contributions: savingsContributions,
      transaction_count:     transactionCount,
      transaction_volume:    transactionVolume,
      revenue,
      failed_count:          failedCount,
      reversed_count:        reversedCount,
      success_rate:          successRate,
      utility_volume:        utilityVolume,
      transfer_volume:       transferVolume,
    }, { onConflict: "org_id,date_bucket" })
    .select("id")
    .single();

  if (error) { console.error("[ANALYTICS] computeFinancialMetrics failed:", error.message); return; }

  const analyticsEventId = await emitAnalyticsEvent({
    eventType:   "financial_metrics_computed",
    sourceLayer: "layer_15",
    entityType:  "org",
    entityId:    ORG_ID,
    metadata:    { date_bucket: dateBucket, transaction_count: transactionCount, failed_count: failedCount, success_rate: successRate },
  });

  await linkEventToMetric({
    analyticsEventId,
    metricId:           metric.id,
    metricTable:        "financial_metrics",
    domainType:         "platform",
    entityId:           ORG_ID,
    entityType:         "org",
    transformationType: "aggregation",
  });
}

// ── Financial intelligence ─────────────────────────────────────────────────────

export async function generateFinancialIntelligence(): Promise<void> {
  const { data: recent } = await supabase
    .from("financial_metrics")
    .select("*")
    .eq("org_id", ORG_ID)
    .order("date_bucket", { ascending: false })
    .limit(7);

  if (!recent || recent.length === 0) return;

  const today     = recent[0] as Record<string, number | null | string>;
  const yesterday = (recent[1] ?? null) as Record<string, number | null | string> | null;

  const insights: Array<{ driver_type: string; insight: string; confidence_score: number }> = [];

  const vol     = (today.transaction_volume as number) ?? 0;
  const volYest = (yesterday?.transaction_volume as number) ?? 0;
  const volChange = volYest > 0 ? (vol - volYest) / volYest : 0;

  if (volChange > 0.2) {
    insights.push({ driver_type: "volume_surge", insight: `Transaction volume up ${Math.round(volChange * 100)}% vs yesterday — ₦${vol.toLocaleString()}.`, confidence_score: 0.9 });
  } else if (volChange < -0.2) {
    insights.push({ driver_type: "volume_drop", insight: `Transaction volume down ${Math.round(Math.abs(volChange) * 100)}% vs yesterday. Monitor for platform issues.`, confidence_score: 0.85 });
  }

  const successRate = (today.success_rate as number) ?? 1;
  if (successRate < 0.9) {
    insights.push({ driver_type: "high_failure_rate", insight: `Transaction success rate today: ${Math.round(successRate * 100)}%. ${today.failed_count} failed, ${today.reversed_count} reversed. Investigate payment provider.`, confidence_score: 0.93 });
  }

  const roscaRatio = vol > 0 ? ((today.rosca_contributions as number) ?? 0) / vol : 0;
  if (roscaRatio > 0.5) {
    insights.push({ driver_type: "group_savings_dominant", insight: `Group savings = ${Math.round(roscaRatio * 100)}% of total volume. Group product is the primary revenue driver.`, confidence_score: 0.88 });
  }

  if (((today.withdrawals as number) ?? 0) > ((today.deposits as number) ?? 0) * 1.5) {
    insights.push({ driver_type: "withdrawal_pressure", insight: `Withdrawals (₦${((today.withdrawals as number) ?? 0).toLocaleString()}) outpaced deposits by >50%. Watch float.`, confidence_score: 0.92 });
  }

  if (insights.length === 0) {
    insights.push({ driver_type: "normal_flow", insight: `Financial metrics normal — ₦${vol.toLocaleString()} across ${today.transaction_count} transactions. Success rate: ${Math.round(successRate * 100)}%.`, confidence_score: 0.8 });
  }

  for (const item of insights) {
    await supabase.from("financial_intelligence").insert({ org_id: ORG_ID, ...item });
  }
}

// ── Ledger invariants ─────────────────────────────────────────────────────────
// Verifies four financial integrity invariants and writes each result.
// Violations are logged as errors; warnings are logged but non-blocking.

export async function checkLedgerInvariants(): Promise<void> {
  type InvariantResult = { invariant_type: string; expected_value: number; actual_value: number; deviation: number; status: string };
  const results: InvariantResult[] = [];

  // 1. No negative account balances
  const { data: negAccounts } = await supabase
    .from("accounts")
    .select("id")
    .eq("account_status", "active")
    .lt("balance", 0);

  const negCount = (negAccounts ?? []).length;
  results.push({
    invariant_type: "no_negative_balances",
    expected_value: 0,
    actual_value:   negCount,
    deviation:      negCount,
    status:         negCount === 0 ? "ok" : "violated",
  });

  // 2. Float balance consistency: sum(user accounts.balance) ≈ sum(ledger credits − debits)
  const [acctRes, ledgerRes] = await Promise.all([
    supabase.from("accounts").select("balance").eq("account_status", "active").eq("owner_type", "user"),
    supabase.from("ledger_entries").select("entry_type, amount"),
  ]);

  const accountsTotal = (acctRes.data ?? []).reduce((s, a) => s + (a.balance ?? 0), 0);
  const ledgerTotal   = (ledgerRes.data ?? []).reduce((s, e) =>
    s + (e.entry_type === "credit" ? (e.amount ?? 0) : -(e.amount ?? 0)), 0);

  const floatDev    = Math.abs(accountsTotal - ledgerTotal);
  const floatDevPct = accountsTotal > 0 ? floatDev / accountsTotal : 0;

  results.push({
    invariant_type: "float_balance_consistency",
    expected_value: Math.round(accountsTotal * 100) / 100,
    actual_value:   Math.round(ledgerTotal * 100) / 100,
    deviation:      Math.round(floatDev * 100) / 100,
    status: floatDevPct < 0.001 ? "ok" : floatDevPct < 0.01 ? "warning" : "violated",
  });

  // 3. No stale pending transactions (pending > 4 hours is a system problem)
  const staleCutoff = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
  const { count: staleCount } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .lt("created_at", staleCutoff);

  results.push({
    invariant_type: "no_stale_pending_transactions",
    expected_value: 0,
    actual_value:   staleCount ?? 0,
    deviation:      staleCount ?? 0,
    status: (staleCount ?? 0) === 0 ? "ok" : (staleCount ?? 0) <= 5 ? "warning" : "violated",
  });

  // 4. Successful transactions must have ledger entries (check last 500 recent)
  const { data: successTxs } = await supabase
    .from("transactions")
    .select("id")
    .eq("status", "success")
    .not("transaction_type", "in", '("transfer")') // internal transfers may not have ledger entries in all paths
    .order("created_at", { ascending: false })
    .limit(500);

  let orphanCount = 0;
  if (successTxs && successTxs.length > 0) {
    const txIds = successTxs.map(t => t.id);
    const { data: ledgerTxIds } = await supabase
      .from("ledger_entries")
      .select("transaction_id")
      .in("transaction_id", txIds);

    const covered = new Set((ledgerTxIds ?? []).map(l => l.transaction_id));
    orphanCount = txIds.filter(id => !covered.has(id)).length;
  }

  results.push({
    invariant_type: "success_transactions_have_ledger_entries",
    expected_value: 0,
    actual_value:   orphanCount,
    deviation:      orphanCount,
    status: orphanCount === 0 ? "ok" : "violated",
  });

  // Write all results — the only metric-computing function in this file that
  // didn't participate in event/metric lineage, found during this review.
  // One event for the run, linked to each of the 4 invariant rows it wrote.
  const analyticsEventId = await emitAnalyticsEvent({
    eventType:   "ledger_invariants_checked",
    sourceLayer: "layer_15",
    entityType:  "org",
    entityId:    ORG_ID,
    metadata:    { violation_count: results.filter(r => r.status === "violated").length, warning_count: results.filter(r => r.status === "warning").length },
  });

  for (const result of results) {
    const { data: row, error } = await supabase
      .from("ledger_invariants")
      .insert({ org_id: ORG_ID, ...result })
      .select("id")
      .single();
    if (!error && row) {
      await linkEventToMetric({
        analyticsEventId,
        metricId:           row.id,
        metricTable:        "ledger_invariants",
        domainType:         "platform",
        entityId:           ORG_ID,
        entityType:         "org",
        transformationType: "integrity_check",
      });
    }
  }

  const violations = results.filter(r => r.status === "violated");
  const warnings   = results.filter(r => r.status === "warning");
  if (violations.length > 0) {
    console.error("[LEDGER INVARIANTS] VIOLATED:", violations.map(v => `${v.invariant_type} deviation=${v.deviation}`).join(", "));
    // Layer 20 — a violated financial invariant is exactly the kind of
    // cross-layer signal system_events_aggregated exists for; one event per
    // violated invariant so an ops view can see which one, not just a count.
    for (const v of violations) {
      ingestSystemEvent({
        event_type:   "ledger_invariant_violated",
        source_layer: 4,
        source_table: "ledger_invariants",
        severity:     "critical",
        metadata:     { invariant_type: v.invariant_type, deviation: v.deviation },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] ledger_invariant_violated failed:", (err as Error).message));
    }
  }
  if (warnings.length > 0) {
    console.warn("[LEDGER INVARIANTS] WARNING:", warnings.map(v => `${v.invariant_type} deviation=${v.deviation}`).join(", "));
  }
}

// ── Fraud trends ───────────────────────────────────────────────────────────────
// Reads fraud_flags (owned by Layer 7). No new writes — purely a query view.

export async function getFraudTrends(days = 30) {
  const since      = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const todayStart = watDayRange(watDateBucket()).dayStart;

  const [allFlags, todayFlags] = await Promise.all([
    supabase.from("fraud_flags").select("flag_type, severity, status, user_id").gte("created_at", since),
    supabase.from("fraud_flags").select("id, flag_type, severity, status").gte("created_at", todayStart),
  ]);

  const flags         = allFlags.data ?? [];
  const openFlags     = flags.filter(f => f.status !== "resolved");
  const todayList     = todayFlags.data ?? [];

  const byType: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  for (const f of openFlags) {
    byType[f.flag_type] = (byType[f.flag_type] ?? 0) + 1;
    const sev = f.severity != null ? (f.severity >= 8 ? "critical" : f.severity >= 5 ? "high" : f.severity >= 3 ? "medium" : "low") : "unknown";
    bySeverity[sev] = (bySeverity[sev] ?? 0) + 1;
  }

  return {
    periodDays:      days,
    totalFlags:      flags.length,
    openFlags:       openFlags.length,
    resolvedFlags:   flags.length - openFlags.length,
    newFlagsToday:   todayList.length,
    uniqueUsers:     new Set(openFlags.map(f => f.user_id)).size,
    byType,
    bySeverity,
  };
}

// ── Platform-level recovery rate ───────────────────────────────────────────────
// Of all users who had a reversed or failed transaction in the last 30 days,
// how many subsequently had a successful transaction of the same type?

export async function getPlatformRecoveryRate(days = 30): Promise<{
  failedUsers: number;
  recoveredUsers: number;
  recoveryRate: number;
}> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const { data: failedTxs } = await supabase
    .from("transactions")
    .select("initiated_by, transaction_type, created_at")
    .in("status", ["failed", "reversed"])
    .gte("created_at", since);

  if (!failedTxs || failedTxs.length === 0) return { failedUsers: 0, recoveredUsers: 0, recoveryRate: 1 };

  const failedUsers = new Set(failedTxs.map(t => t.initiated_by).filter(Boolean));

  const { data: successAfterFail } = await supabase
    .from("transactions")
    .select("initiated_by")
    .eq("status", "success")
    .in("transaction_type", [...CUSTOMER_ACTIVITY_TYPES]).in("initiated_by", [...failedUsers])   // the refund credit of the very payment that failed must not count as the customer having "recovered"
    .gte("created_at", since);

  const recoveredUsers = new Set((successAfterFail ?? []).map(t => t.initiated_by).filter(Boolean));

  return {
    failedUsers:   failedUsers.size,
    recoveredUsers: recoveredUsers.size,
    recoveryRate:  failedUsers.size > 0
      ? Math.round((recoveredUsers.size / failedUsers.size) * 10000) / 10000
      : 1,
  };
}

// ── Group health KPIs ──────────────────────────────────────────────────────────
// Five per-group KPIs. Reads from groups, group_members, and transactions.
// No new writes — this is a live computation returned directly.

export async function getGroupHealthKPIs(groupId: string): Promise<{
  defaultRate:              number;
  contributionSuccessRate:  number;
  recoveryRate:             number;
  payoutSuccessRate:        number;
  cycleCompletionRate:      number;
}> {
  const { data: group } = await supabase
    .from("groups")
    .select("total_contributions_made, total_contributions_missed, total_payouts_completed, total_cycles_planned, current_cycle, current_member_count, total_defaults")
    .eq("id", groupId)
    .maybeSingle();

  if (!group) {
    return { defaultRate: 0, contributionSuccessRate: 1, recoveryRate: 1, payoutSuccessRate: 1, cycleCompletionRate: 0 };
  }

  const made    = group.total_contributions_made  ?? 0;
  const missed  = group.total_contributions_missed ?? 0;
  const total   = made + missed;

  // 1. Default rate
  const defaultRate = total > 0 ? Math.round((missed / total) * 10000) / 10000 : 0;

  // 2. Contribution success rate (inverse of default rate)
  const contributionSuccessRate = total > 0 ? Math.round((made / total) * 10000) / 10000 : 1;

  // 3. Recovery rate: members who had failed contributions but later succeeded
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id")
    .eq("group_id", groupId)
    .eq("status", "active");

  const memberIds = (members ?? []).map(m => m.user_id);
  let recoveryRate = 1;

  if (memberIds.length > 0) {
    const { data: failedContribs } = await supabase
      .from("transactions")
      .select("initiated_by")
      .in("status", ["failed", "reversed"])
      .eq("transaction_type", "contribution")
      .in("initiated_by", memberIds)
      .filter("metadata->>group_id", "eq", groupId);

    const everFailed = new Set((failedContribs ?? []).map(t => t.initiated_by).filter(Boolean));

    if (everFailed.size > 0) {
      const { data: laterSuccess } = await supabase
        .from("transactions")
        .select("initiated_by")
        .eq("status", "success")
        .eq("transaction_type", "contribution")
        .in("initiated_by", [...everFailed])
        .filter("metadata->>group_id", "eq", groupId);

      const recovered = new Set((laterSuccess ?? []).map(t => t.initiated_by).filter(Boolean));
      recoveryRate = Math.round((recovered.size / everFailed.size) * 10000) / 10000;
    }
  }

  // 4. Payout success rate: payouts completed / payouts expected by current cycle.
  // Cycle numbers keep counting across renewals (rotation 2 of a 5-cycle group runs cycles 6..10) and the group's payout
  // counter is lifetime, so for a renewed group both are measured within the CURRENT rotation. A group still in its first
  // rotation (every group today) takes the unchanged path.
  let rotation: RotationInfo | undefined;
  try { rotation = await getRotationInfo(groupId); } catch { rotation = undefined; }   // unreadable: behave as before
  const renewed = !!rotation && rotation.rotationNumber > 1;
  const cyclesElapsed    = cycleInCurrentRotation(rotation, group.current_cycle);
  const expectedPayouts  = cyclesElapsed; // one payout per cycle
  let completedPayouts = group.total_payouts_completed ?? 0;
  if (renewed) {
    const { count } = await supabase
      .from("group_cycles").select("id", { count: "exact", head: true })
      .eq("group_id", groupId).eq("status", "completed").gte("cycle_number", rotation!.startCycle);
    completedPayouts = count ?? 0;
  }
  const payoutSuccessRate = expectedPayouts > 0
    ? Math.round((Math.min(completedPayouts, expectedPayouts) / expectedPayouts) * 10000) / 10000
    : 1;

  // 5. Cycle completion rate
  const planned = group.total_cycles_planned ?? 1;
  const cycleCompletionRate = Math.round((Math.min(cyclesElapsed, planned) / planned) * 10000) / 10000;

  return { defaultRate, contributionSuccessRate, recoveryRate, payoutSuccessRate, cycleCompletionRate };
}

// Emergency Fund Debt Attribution & Recovery — read-only, same pattern as
// getGroupHealthKPIs above: a pure query helper, no new metric table, always
// derived live from group_emergency_fund_debts (Layer 15 reads, never writes,
// a layer this table doesn't itself own). Platform-wide when groupId is
// omitted, scoped to one group otherwise.
export async function getEmergencyFundDebtSummary(groupId?: string): Promise<{
  totalOutstanding:    number;
  totalRepaid:         number;
  debtorCount:         number;
  outstandingDebtCount: number;
  avgDaysOutstanding:  number;
  repaymentRate:       number; // repaid / (outstanding + repaid), by amount
}> {
  let query = supabase
    .from("group_emergency_fund_debts")
    .select("user_id, original_amount, repaid_amount, remaining_amount, status, created_at");
  if (groupId) query = query.eq("group_id", groupId);

  const { data: debts } = await query;
  const rows = debts ?? [];

  const outstandingRows = rows.filter(d => d.status !== "repaid");
  const totalOutstanding = outstandingRows.reduce((sum, d) => sum + (d.remaining_amount ?? 0), 0);
  const totalRepaid = rows.reduce((sum, d) => sum + (d.repaid_amount ?? 0), 0);
  const totalOriginal = rows.reduce((sum, d) => sum + (d.original_amount ?? 0), 0);
  const debtorCount = new Set(outstandingRows.map(d => d.user_id)).size;

  const now = Date.now();
  const avgDaysOutstanding = outstandingRows.length > 0
    ? Math.round(outstandingRows.reduce((sum, d) => sum + (now - new Date(d.created_at).getTime()) / (24 * 60 * 60 * 1000), 0) / outstandingRows.length)
    : 0;

  const repaymentRate = totalOriginal > 0 ? Math.round((totalRepaid / totalOriginal) * 10000) / 10000 : 1;

  return {
    totalOutstanding,
    totalRepaid,
    debtorCount,
    outstandingDebtCount: outstandingRows.length,
    avgDaysOutstanding,
    repaymentRate,
  };
}

// ── Four-trade breakdown per group ─────────────────────────────────────────────

export async function getGroupFourTrades(groupId: string, date?: string): Promise<{
  contributions: { count: number; total: number };
  payouts:       { count: number; total: number };
  utilities:     { count: number; total: number };
  transfers:     { count: number; total: number };
}> {
  const dateBucket = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);

  const [memberRows, groupTxs] = await Promise.all([
    supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active"),
    supabase.from("transactions")
      .select("transaction_type, total_amount, initiated_by")
      .eq("status", "success")
      .gte("created_at", dayStart)
      .lte("created_at", dayEnd)
      .filter("metadata->>group_id", "eq", groupId),
  ]);

  const memberIds = new Set((memberRows.data ?? []).map(m => m.user_id));
  const txs       = groupTxs.data ?? [];

  let memberActivityTxs: Array<{ transaction_type: string; total_amount: number | null }> = [];
  if (memberIds.size > 0) {
    const { data } = await supabase
      .from("transactions")
      .select("transaction_type, total_amount")
      .eq("status", "success")
      .in("initiated_by", [...memberIds])
      .in("transaction_type", ["airtime", "data", "bill", "transfer"])
      .gte("created_at", dayStart)
      .lte("created_at", dayEnd);
    memberActivityTxs = data ?? [];
  }

  const sum = (arr: Array<{ total_amount: number | null }>) =>
    arr.reduce((s, t) => s + (t.total_amount ?? 0), 0);

  const contributionTxs = txs.filter(t => t.transaction_type === "contribution");
  const payoutTxs       = txs.filter(t => t.transaction_type === "payout");
  const utilityTxs      = memberActivityTxs.filter(t => ["airtime", "data", "bill"].includes(t.transaction_type));
  const transferTxs     = memberActivityTxs.filter(t => t.transaction_type === "transfer");

  return {
    contributions: { count: contributionTxs.length, total: sum(contributionTxs) },
    payouts:       { count: payoutTxs.length,       total: sum(payoutTxs) },
    utilities:     { count: utilityTxs.length,      total: sum(utilityTxs) },
    transfers:     { count: transferTxs.length,     total: sum(transferTxs) },
  };
}

// ── Community metrics (per group) ─────────────────────────────────────────────

export async function computeCommunityMetrics(groupId?: string, date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();

  const groupQuery = supabase
    .from("groups")
    .select("id, status, current_member_count, total_contributions_made, total_contributions_missed, total_payouts_completed, total_cycles_planned, current_cycle, location");

  const { data: groups } = groupId
    ? await groupQuery.eq("id", groupId)
    : await groupQuery.in("status", ["active", "completed"]);

  if (!groups || groups.length === 0) return;
  const rotations = await getRotationInfos(groups.map(g => g.id));   // fail-soft: empty map = stored cycle, as before

  for (const group of groups) {
    const made   = group.total_contributions_made  ?? 0;
    const missed = group.total_contributions_missed ?? 0;
    const total  = made + missed;

    const cycleCompletionRate    = (group.total_cycles_planned ?? 0) > 0
      ? Math.min(1, cycleInCurrentRotation(rotations.get(group.id), group.current_cycle) / (group.total_cycles_planned ?? 1))
      : 0;
    const contributionConsistency = total > 0 ? made / total : 1;
    const defaultRate             = total > 0 ? missed / total : 0;

    const { data: metric, error } = await supabase
      .from("community_metrics")
      .upsert({
        org_id:                  ORG_ID,
        group_id:                group.id,
        date_bucket:             dateBucket,
        active_groups:           group.status === "active"    ? 1 : 0,
        completed_groups:        group.status === "completed" ? 1 : 0,
        failed_groups:           group.status === "failed"    ? 1 : 0,
        cycle_completion_rate:   Math.round(cycleCompletionRate * 10000)    / 10000,
        contribution_consistency: Math.round(contributionConsistency * 10000) / 10000,
        default_rate:            Math.round(defaultRate * 10000)            / 10000,
        region:                  group.location ?? "Enugu",
      }, { onConflict: "group_id,date_bucket" })
      .select("id")
      .single();

    if (error) { console.error(`[ANALYTICS] community_metrics upsert failed for group ${group.id}:`, error.message); continue; }

    const analyticsEventId = await emitAnalyticsEvent({
      eventType:   "community_metrics_computed",
      sourceLayer: "layer_15",
      entityId:    group.id,
      entityType:  "group",
      metadata:    { date_bucket: dateBucket, cycle_completion_rate: cycleCompletionRate, default_rate: defaultRate },
    });

    await linkEventToMetric({
      analyticsEventId,
      metricId:           metric.id,
      metricTable:        "community_metrics",
      domainType:         "community",
      entityId:           group.id,
      entityType:         "group",
      transformationType: "aggregation",
    });
  }
}

// ── Community intelligence ─────────────────────────────────────────────────────

export async function generateCommunityIntelligence(): Promise<void> {
  const { data: metrics } = await supabase
    .from("community_metrics")
    .select("*")
    .eq("org_id", ORG_ID)
    .eq("date_bucket", watDateBucket());

  if (!metrics || metrics.length === 0) return;

  const atRisk    = metrics.filter(m => (m.default_rate ?? 0) > 0.3);
  const healthy   = metrics.filter(m => (m.contribution_consistency ?? 0) > 0.9 && (m.default_rate ?? 0) === 0);
  const completed = metrics.filter(m => m.completed_groups === 1);
  const avgConsistency = metrics.reduce((s, m) => s + (m.contribution_consistency ?? 0), 0) / metrics.length;

  const insights: Array<{ insight_type: string; insight: string; confidence_score: number }> = [];

  if (atRisk.length > 0)    insights.push({ insight_type: "at_risk_groups",    insight: `${atRisk.length} group(s) have a default rate above 30%.`, confidence_score: 0.92 });
  if (healthy.length > 0)   insights.push({ insight_type: "healthy_groups",    insight: `${healthy.length} group(s) at 100% consistency with zero defaults.`, confidence_score: 0.9 });
  if (completed.length > 0) insights.push({ insight_type: "cycle_completions", insight: `${completed.length} group(s) completed their savings cycle today.`, confidence_score: 0.95 });
  if (avgConsistency < 0.7) insights.push({ insight_type: "platform_consistency_warning", insight: `Platform contribution consistency at ${Math.round(avgConsistency * 100)}%. Below 70% threshold.`, confidence_score: 0.88 });

  if (insights.length === 0) {
    insights.push({ insight_type: "normal_group_activity", insight: `${metrics.length} groups tracked today. Avg consistency: ${Math.round(avgConsistency * 100)}%.`, confidence_score: 0.8 });
  }
  for (const item of insights) await supabase.from("community_intelligence").insert({ org_id: ORG_ID, ...item });
}

// ── User metrics ───────────────────────────────────────────────────────────────
// Churn is defined as: active users with zero successful transactions in the last 30 days.

export async function computeUserMetrics(date?: string): Promise<void> {
  const dateBucket  = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);
  const churnSince  = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [newUsersRes, activeUsersRes, allActiveRes, onboardingRes, recentTxRes, groupActiveRes] = await Promise.all([
    supabase.from("profiles").select("id", { count: "exact", head: true }).gte("created_at", dayStart).lte("created_at", dayEnd),
    supabase.from("transactions").select("initiated_by").eq("status", "success").in("transaction_type", [...CUSTOMER_ACTIVITY_TYPES]).gte("created_at", dayStart).lte("created_at", dayEnd),   // DR-TL2: customer-INITIATED activity only (a payout received and system-created rows never count)
    supabase.from("profiles").select("id").eq("account_status", "active"),
    supabase.from("profiles").select("account_status").gte("created_at", dayStart).lte("created_at", dayEnd),
    // Users who have transacted in last 30 days — used to determine churn
    supabase.from("transactions").select("initiated_by").eq("status", "success").in("transaction_type", [...CUSTOMER_ACTIVITY_TYPES]).gte("created_at", churnSince),
    // DR-TL2: group participation (contributions made and payouts received) is its OWN series; a contribution is also customer-initiated activity (an overlay, not added to it)
    supabase.from("transactions").select("initiated_by").eq("status", "success").in("transaction_type", [...GROUP_ACTIVITY_TYPES]).gte("created_at", dayStart).lte("created_at", dayEnd),
  ]);

  const newUsers            = newUsersRes.count ?? 0;
  const groupActiveUsers    = new Set((groupActiveRes.data ?? []).map(t => t.initiated_by).filter(Boolean)).size;
  const activeUsers         = new Set((activeUsersRes.data ?? []).map(t => t.initiated_by).filter(Boolean)).size;
  const onboardingRows      = onboardingRes.data ?? [];
  const onboardingCompleted = onboardingRows.filter(p => p.account_status === "active").length;
  const onboardingAbandoned = onboardingRows.filter(p => p.account_status !== "active").length;

  // Churn: active profiles who have NOT transacted in the last 30 days
  const recentlyActive = new Set((recentTxRes.data ?? []).map(t => t.initiated_by).filter(Boolean));
  const allActiveIds   = (allActiveRes.data ?? []).map(p => p.id);
  const churnedUsers   = allActiveIds.filter(id => !recentlyActive.has(id)).length;

  const { data: metric, error } = await supabase
    .from("user_metrics")
    .upsert({
      org_id:               ORG_ID,
      date_bucket:          dateBucket,
      new_users:            newUsers,
      active_users:         activeUsers,
      group_active_users:   groupActiveUsers,
      activity_definition_version: ACTIVITY_DEFINITION_VERSION,
      churned_users:        churnedUsers,
      onboarding_completed: onboardingCompleted,
      onboarding_abandoned: onboardingAbandoned,
    }, { onConflict: "org_id,date_bucket" })
    .select("id")
    .single();

  if (error) { console.error("[ANALYTICS] computeUserMetrics failed:", error.message); return; }

  const analyticsEventId = await emitAnalyticsEvent({
    eventType:   "user_metrics_computed",
    sourceLayer: "layer_15",
    entityType:  "org",
    entityId:    ORG_ID,
    metadata:    { date_bucket: dateBucket, new_users: newUsers, active_users: activeUsers, churned_users: churnedUsers },
  });

  await linkEventToMetric({ analyticsEventId, metricId: metric.id, metricTable: "user_metrics", domainType: "user", entityId: ORG_ID, entityType: "org", transformationType: "aggregation" });
}

// ── User intelligence ──────────────────────────────────────────────────────────

export async function generateUserIntelligence(): Promise<void> {
  const { data: recent } = await supabase
    .from("user_metrics").select("*").eq("org_id", ORG_ID).order("date_bucket", { ascending: false }).limit(7);

  if (!recent || recent.length === 0) return;

  const today     = recent[0];
  const yesterday = recent[1] ?? null;
  const insights: Array<{ insight_type: string; insight: string; confidence_score: number }> = [];

  if ((today.new_users ?? 0) > 0) {
    const trend = yesterday ? ((today.new_users ?? 0) >= (yesterday.new_users ?? 0) ? "up" : "down") : "stable";
    insights.push({ insight_type: "user_acquisition", insight: `${today.new_users} new user(s) joined today. Acquisition trend: ${trend}.`, confidence_score: 0.9 });
  }

  const onboardTotal = (today.onboarding_completed ?? 0) + (today.onboarding_abandoned ?? 0);
  const onboardRate  = onboardTotal > 0 ? (today.onboarding_completed ?? 0) / onboardTotal : 1;
  if (onboardRate < 0.7 && (today.onboarding_abandoned ?? 0) > 0) {
    insights.push({ insight_type: "onboarding_drop_off", insight: `Onboarding completion rate: ${Math.round(onboardRate * 100)}%. ${today.onboarding_abandoned} user(s) did not complete setup.`, confidence_score: 0.88 });
  }

  const churnedPct = (today.active_users ?? 0) > 0 ? (today.churned_users ?? 0) / (today.active_users ?? 1) : 0;
  if (churnedPct > 0.3) {
    insights.push({ insight_type: "churn_signal", insight: `${today.churned_users} users (${Math.round(churnedPct * 100)}% of active base) have not transacted in 30 days. Consider re-engagement.`, confidence_score: 0.85 });
  }

  if (insights.length === 0) {
    insights.push({ insight_type: "normal_user_activity", insight: `${today.active_users ?? 0} active users today, ${today.new_users ?? 0} new sign-ups.`, confidence_score: 0.8 });
  }
  for (const item of insights) await supabase.from("user_intelligence").insert({ org_id: ORG_ID, ...item });
}

// ── Trust metrics ──────────────────────────────────────────────────────────────

export async function computeTrustMetrics(date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();
  const yesterday  = watDateBucket(-1);

  const { data: snapshots } = await supabase
    .from("financial_identity_snapshots")
    .select("user_id, trust_score")
    .eq("snapshot_date", dateBucket);

  if (!snapshots || snapshots.length === 0) return;

  const { data: prevScores } = await supabase
    .from("trust_metrics")
    .select("user_id, trust_score")
    .eq("org_id", ORG_ID)
    .eq("date_bucket", yesterday);

  const prevMap = new Map((prevScores ?? []).map(r => [r.user_id, r.trust_score ?? 0]));

  for (const snap of snapshots) {
    const prev        = prevMap.get(snap.user_id) ?? 0;
    const trustChange = (snap.trust_score ?? 0) - prev;
    await supabase.from("trust_metrics").upsert({
      org_id:       ORG_ID,
      user_id:      snap.user_id,
      date_bucket:  dateBucket,
      trust_score:  snap.trust_score,
      trust_change: Math.round(trustChange * 10000) / 10000,
      region:       "Enugu",
    }, { onConflict: "user_id,date_bucket" });
  }

  const analyticsEventId = await emitAnalyticsEvent({
    eventType: "trust_metrics_computed", sourceLayer: "layer_15", entityType: "org", entityId: ORG_ID,
    metadata: { date_bucket: dateBucket, users_snapshotted: snapshots.length },
  });

  const { data: firstMetric } = await supabase.from("trust_metrics").select("id").eq("org_id", ORG_ID).eq("date_bucket", dateBucket).limit(1).maybeSingle();
  if (firstMetric) {
    await linkEventToMetric({ analyticsEventId, metricId: firstMetric.id, metricTable: "trust_metrics", domainType: "trust", entityId: ORG_ID, entityType: "org", transformationType: "aggregation" });
  }
}

// ── Trust intelligence ─────────────────────────────────────────────────────────

export async function generateTrustIntelligence(): Promise<void> {
  const dateBucket = watDateBucket();

  const { data: metrics } = await supabase
    .from("trust_metrics").select("trust_score, trust_change, user_id").eq("org_id", ORG_ID).eq("date_bucket", dateBucket);

  if (!metrics || metrics.length === 0) return;

  // trust_metrics.trust_score/trust_change are copied from
  // financial_identity_snapshots.trust_score, which financialIdentity.ts
  // stores as chiuba_trust_score * 100 (a 0-100 scale) — NOT the 0-1 scale
  // trust_engine itself uses internally. Found live during this review:
  // these thresholds were written for a 0-1 scale (matching trust.ts's own
  // 0.20/0.40/0.60/0.80 band cutoffs), so highRisk almost never fired (a
  // real score of 1.46/100 never beats "< 0.3") while declining/improving
  // fired on nearly any nonzero day-over-day change (0.05 out of 100 is
  // noise-level). Fixed to match the actual stored scale.
  const avgScore  = metrics.reduce((s, m) => s + (m.trust_score ?? 0), 0) / metrics.length;
  const declining = metrics.filter(m => (m.trust_change ?? 0) < -5);
  const improving = metrics.filter(m => (m.trust_change ?? 0) > 5);
  const highRisk  = metrics.filter(m => (m.trust_score ?? 0) < 30);

  const insights: Array<{ driver_type: string; insight: string; confidence_score: number }> = [];

  if (highRisk.length > 0)
    insights.push({ driver_type: "high_risk_users", insight: `${highRisk.length} user(s) have trust score below 30/100. Consider access restrictions.`, confidence_score: 0.92 });
  if (declining.length > metrics.length * 0.2)
    insights.push({ driver_type: "trust_erosion", insight: `${declining.length} users (${Math.round(declining.length / metrics.length * 100)}%) saw trust decline today.`, confidence_score: 0.88 });
  if (improving.length > metrics.length * 0.3)
    insights.push({ driver_type: "trust_growth", insight: `${improving.length} users improved trust score today. Positive platform signal.`, confidence_score: 0.85 });

  insights.push({ driver_type: "platform_trust_summary", insight: `Platform average trust: ${avgScore.toFixed(1)}/100 across ${metrics.length} users.`, confidence_score: 0.9 });

  for (const item of insights) {
    await supabase.from("trust_intelligence").insert({ org_id: ORG_ID, driver_type: item.driver_type, insight: item.insight, confidence_score: item.confidence_score, region: "Enugu" });
  }
}

// ── Daily analytics run ────────────────────────────────────────────────────────

export async function runDailyAnalytics(date?: string): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); }
    catch (err) { const msg = `${name}: ${(err as Error).message}`; console.error("[ANALYTICS]", msg); errors.push(msg); }
  };

  await run("computeFinancialMetrics",       () => computeFinancialMetrics(date));
  await run("computeUserMetrics",            () => computeUserMetrics(date));
  await run("computeCommunityMetrics",       () => computeCommunityMetrics(undefined, date));
  await run("computeTrustMetrics",           () => computeTrustMetrics(date));
  await run("checkLedgerInvariants",         checkLedgerInvariants);
  await run("generateFinancialIntelligence", generateFinancialIntelligence);
  await run("generateUserIntelligence",      generateUserIntelligence);
  await run("generateCommunityIntelligence", generateCommunityIntelligence);
  await run("generateTrustIntelligence",     generateTrustIntelligence);

  return { success: errors.length === 0, errors };
}

// ── Query helpers (KPI dashboard reads) ───────────────────────────────────────

export async function getPlatformKPIs(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [financial, users, liquidity, liquidityHealth, recovery, emergencyFundDebt] = await Promise.all([
    supabase.from("financial_metrics").select("*").eq("org_id", ORG_ID).gte("date_bucket", since).order("date_bucket", { ascending: false }),
    supabase.from("user_metrics").select("*").eq("org_id", ORG_ID).gte("date_bucket", since).order("date_bucket", { ascending: false }),
    // Read liquidity_metrics from Layer 12 — do not write to it here
    supabase.from("liquidity_metrics").select("*").eq("org_id", ORG_ID).gte("date_bucket", since).order("date_bucket", { ascending: false }),
    supabase.from("liquidity_health_snapshots").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    getPlatformRecoveryRate(days),
    getEmergencyFundDebtSummary(),
  ]);

  return {
    financialMetrics:      financial.data ?? [],
    userMetrics:           users.data ?? [],
    liquidityMetrics:      liquidity.data ?? [],
    currentLiquidityHealth: liquidityHealth.data ?? null,
    recoveryRate:          recovery,
    emergencyFundDebt,
  };
}

export async function getGroupKPIs(groupId: string) {
  const dateBucket = watDateBucket();

  const [groupRes, metricsRes, trades, healthKPIs, emergencyFundDebt] = await Promise.all([
    supabase.from("groups")
      .select("id, name, status, contribution_amount, current_cycle, total_cycles_planned, max_members, current_member_count, group_health_score, total_contributions_made, total_contributions_missed, total_payouts_completed, total_defaults")
      .eq("id", groupId)
      .maybeSingle(),
    supabase.from("community_metrics").select("*").eq("group_id", groupId).order("date_bucket", { ascending: false }).limit(30),
    getGroupFourTrades(groupId, dateBucket),
    getGroupHealthKPIs(groupId),
    getEmergencyFundDebtSummary(groupId),
  ]);

  return {
    group:            groupRes.data ?? null,
    communityMetrics: metricsRes.data ?? [],
    todayFourTrades:  trades,
    healthKPIs,
    emergencyFundDebt,
  };
}

export async function getLedgerInvariants(limit = 20) {
  const { data } = await supabase
    .from("ledger_invariants")
    .select("*")
    .eq("org_id", ORG_ID)
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getLatestInvariantStatus() {
  const { data } = await supabase
    .from("ledger_invariants")
    .select("invariant_type, status, deviation, created_at")
    .eq("org_id", ORG_ID)
    .order("created_at", { ascending: false })
    .limit(8); // last 2 complete runs (4 invariants each)

  const byType: Record<string, { status: string; deviation: number | null; checked_at: string | null }> = {};
  for (const row of (data ?? [])) {
    if (!byType[row.invariant_type ?? ""]) {
      byType[row.invariant_type ?? ""] = { status: row.status ?? "unknown", deviation: row.deviation, checked_at: row.created_at };
    }
  }
  return byType;
}

export async function getRecentFinancialIntelligence(limit = 20) {
  const { data } = await supabase.from("financial_intelligence").select("*").eq("org_id", ORG_ID).order("created_at", { ascending: false }).limit(limit);
  return data ?? [];
}

export async function getRecentCommunityIntelligence(limit = 20) {
  const { data } = await supabase.from("community_intelligence").select("*").eq("org_id", ORG_ID).order("created_at", { ascending: false }).limit(limit);
  return data ?? [];
}

export async function getRecentUserIntelligence(limit = 20) {
  const { data } = await supabase.from("user_intelligence").select("*").eq("org_id", ORG_ID).order("created_at", { ascending: false }).limit(limit);
  return data ?? [];
}

export async function getRecentTrustIntelligence(limit = 20) {
  const { data } = await supabase.from("trust_intelligence").select("*").eq("org_id", ORG_ID).order("created_at", { ascending: false }).limit(limit);
  return data ?? [];
}

export async function getUserTrustHistory(userId: string, days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("trust_metrics")
    .select("date_bucket, trust_score, trust_change")
    .eq("org_id", ORG_ID)
    .eq("user_id", userId)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: true });
  return data ?? [];
}
