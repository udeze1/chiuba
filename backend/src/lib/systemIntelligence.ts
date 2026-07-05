import { supabase } from "./supabase";
import { getPendingEventCount } from "./eventProcessor";

// ── Layer 20 — System Intelligence & Observability ────────────────────────────
//
// Covers the three Layer 20 tables:
//   system_state_metrics     — computed health scores aggregated from all layers
//   system_events_aggregated — cross-layer event stream (fraud, reconciliation, invariants, etc.)
//   system_risk_clusters     — detected risk patterns needing investigation or resolution
//
// system_state (maintenance mode control) belongs to Layer 21, not here.

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// ── system_state_metrics ──────────────────────────────────────────────────────

export async function getCurrentMetrics() {
  const { data, error } = await supabase
    .from("system_state_metrics")
    .select("*")
    .order("last_updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to fetch current metrics: ${error.message}`);
  return data;
}

export async function getMetricsHistory(limit = 48) {
  const { data, error } = await supabase
    .from("system_state_metrics")
    .select("*")
    .order("last_updated_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to fetch metrics history: ${error.message}`);
  return data ?? [];
}

// ── computeSystemMetrics ──────────────────────────────────────────────────────
// Reads from all layers and computes a health snapshot. Inserts one row into
// system_state_metrics. Safe to re-run — creates a new time-series record each time.

export async function computeSystemMetrics(): Promise<Record<string, unknown>> {
  const now       = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 3600000).toISOString();

  // 1. Transaction success rate (last 24h)
  const { data: txRows } = await supabase
    .from("transactions")
    .select("status")
    .gte("created_at", oneDayAgo);

  const txTotal   = (txRows ?? []).length;
  const txSuccess = (txRows ?? []).filter(t => t.status === "success").length;
  const transactionSuccessRate = txTotal > 0
    ? Math.round((txSuccess / txTotal) * 1000) / 10
    : 100;

  // 2. Ledger integrity score (based on invariant violations in last 24h)
  // status values: "ok" | "warning" | "violated" (from analytics.checkLedgerInvariants)
  const { data: invariants } = await supabase
    .from("ledger_invariants")
    .select("status")
    .eq("org_id", ORG_ID)
    .gte("created_at", oneDayAgo);

  const invViolated = (invariants ?? []).filter(i => i.status === "violated").length;
  const invWarning  = (invariants ?? []).filter(i => i.status === "warning").length;
  const ledgerIntegrityScore = Math.max(0, 100 - invViolated * 25 - invWarning * 5);

  // 3. Fraud risk score — 0=clean, 100=max risk (inverted for global average)
  const [fraudResult, amlResult] = await Promise.all([
    supabase.from("fraud_flags").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("aml_cases").select("id", { count: "exact", head: true }).eq("case_status", "open"),
  ]);
  const fraudRiskScore = Math.min(100,
    (fraudResult.count ?? 0) * 5 + (amlResult.count ?? 0) * 10
  );

  // 4. Reconciliation score (latest run — critical_count is stored in metadata JSON)
  const { data: latestRun } = await supabase
    .from("reconciliation_runs")
    .select("metadata, status")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let reconciliationScore = 100;
  if (latestRun?.metadata && typeof latestRun.metadata === "object") {
    const meta          = latestRun.metadata as Record<string, unknown>;
    const criticalCount = (meta.critical_count as number) ?? 0;
    reconciliationScore = Math.max(0, 100 - criticalCount * 20);
    if (latestRun.status === "failed") reconciliationScore = Math.max(0, reconciliationScore - 20);
  }

  // 5. Infrastructure health (scheduler recent success rate + event backlog)
  const { data: schedRuns } = await supabase
    .from("scheduler_runs")
    .select("status")
    .order("started_at", { ascending: false })
    .limit(10);

  const schedTotal   = (schedRuns ?? []).length;
  const schedSuccess = (schedRuns ?? []).filter(r => r.status === "completed").length;
  const schedulerScore = schedTotal > 0 ? (schedSuccess / schedTotal) * 100 : 100;

  // getPendingEventCount returns -1 if unavailable (treat as partial degradation)
  const stuckEventCount      = await getPendingEventCount(5);
  const eventScore           = stuckEventCount < 0 ? 50 : Math.max(0, 100 - stuckEventCount * 2);
  const infrastructureHealthScore = Math.round((schedulerScore + eventScore) / 2 * 10) / 10;

  // 6. Active alerts (unresolved high/critical system events)
  const { count: activeAlerts } = await supabase
    .from("system_events_aggregated")
    .select("id", { count: "exact", head: true })
    .in("severity", ["high", "critical"])
    .eq("status", "open");

  // 7. Global health score — fraud risk is inverted (0=good, 100=bad)
  const globalHealthScore = Math.round((
    transactionSuccessRate    * 0.30 +
    ledgerIntegrityScore      * 0.25 +
    (100 - fraudRiskScore)    * 0.20 +
    reconciliationScore       * 0.15 +
    infrastructureHealthScore * 0.10
  ) * 10) / 10;

  const metrics = {
    global_health_score:          globalHealthScore,
    ledger_integrity_score:       Math.round(ledgerIntegrityScore * 10) / 10,
    transaction_success_rate:     transactionSuccessRate,
    fraud_risk_score:             Math.round(fraudRiskScore * 10) / 10,
    reconciliation_score:         Math.round(reconciliationScore * 10) / 10,
    infrastructure_health_score:  infrastructureHealthScore,
    active_alerts_count:          activeAlerts ?? 0,
    last_updated_at:              now.toISOString(),
  };

  const { error } = await supabase.from("system_state_metrics").insert(metrics);
  if (error) throw new Error(`Failed to insert system metrics: ${error.message}`);
  return metrics;
}

// ── system_events_aggregated ──────────────────────────────────────────────────

export async function ingestSystemEvent(event: {
  event_type:    string;
  source_layer:  number;
  source_table?: string;
  entity_type?:  string;
  entity_id?:    string;
  severity?:     "low" | "medium" | "high" | "critical";
  metadata?:     Record<string, unknown>;
}): Promise<void> {
  const { error } = await supabase.from("system_events_aggregated").insert({
    ...event,
    status: "open",
  });
  if (error) throw new Error(`Failed to ingest system event: ${error.message}`);
}

export async function getRecentSystemEvents(params?: {
  severity?:     string;
  status?:       string;
  source_layer?: number;
  entity_type?:  string;
  limit?:        number;
}) {
  let query = supabase
    .from("system_events_aggregated")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(params?.limit ?? 50);

  if (params?.severity)     query = query.eq("severity", params.severity);
  if (params?.status)       query = query.eq("status", params.status);
  if (params?.source_layer !== undefined) query = query.eq("source_layer", params.source_layer);
  if (params?.entity_type)  query = query.eq("entity_type", params.entity_type);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch system events: ${error.message}`);
  return data ?? [];
}

export async function updateSystemEventStatus(id: string, status: string): Promise<void> {
  const { error } = await supabase
    .from("system_events_aggregated")
    .update({ status })
    .eq("id", id);
  if (error) throw new Error(`Failed to update event status: ${error.message}`);
}

// ── system_risk_clusters ──────────────────────────────────────────────────────

export async function getRiskClusters(params?: {
  status?:        string;
  risk_level?:    string;
  cluster_type?:  string;
  limit?:         number;
}) {
  let query = supabase
    .from("system_risk_clusters")
    .select("*")
    .order("first_detected_at", { ascending: false })
    .limit(params?.limit ?? 50);

  if (params?.status)        query = query.eq("status", params.status);
  if (params?.risk_level)    query = query.eq("risk_level", params.risk_level);
  if (params?.cluster_type)  query = query.eq("cluster_type", params.cluster_type);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch risk clusters: ${error.message}`);
  return data ?? [];
}

export async function getRiskCluster(id: string) {
  const { data, error } = await supabase
    .from("system_risk_clusters")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to fetch risk cluster: ${error.message}`);
  return data;
}

export async function resolveRiskCluster(
  id:         string,
  resolvedBy: string,
  note?:      string,
): Promise<void> {
  const { error } = await supabase
    .from("system_risk_clusters")
    .update({
      status:          "resolved",
      resolved_at:     new Date().toISOString(),
      resolved_by:     resolvedBy,
      resolution_note: note ?? null,
    })
    .eq("id", id)
    .eq("status", "open");

  if (error) throw new Error(`Failed to resolve risk cluster: ${error.message}`);
}

// ── detectRiskClusters ────────────────────────────────────────────────────────
// Scans for risk patterns across Layers 7, 12, 14, 17 and writes new clusters.
// Deduplication: skips a cluster type if an open one was detected in the last hour.

export async function detectRiskClusters(): Promise<number> {
  let detected = 0;
  const now        = new Date().toISOString();
  const oneDayAgo  = new Date(Date.now() - 24 * 3600000).toISOString();
  const oneHourAgo = new Date(Date.now() -  3600000).toISOString();

  async function alreadyOpen(clusterType: string): Promise<boolean> {
    const { data } = await supabase
      .from("system_risk_clusters")
      .select("id")
      .eq("cluster_type", clusterType)
      .eq("status", "open")
      .gte("first_detected_at", oneHourAgo)
      .limit(1)
      .maybeSingle();
    return !!data;
  }

  // Pattern 1: User fraud concentration (single user with 3+ open fraud flags in 24h)
  const { data: fraudFlags } = await supabase
    .from("fraud_flags")
    .select("user_id, id")
    .eq("status", "open")
    .gte("created_at", oneDayAgo);

  const fraudByUser: Record<string, string[]> = {};
  for (const f of fraudFlags ?? []) {
    if (!fraudByUser[f.user_id]) fraudByUser[f.user_id] = [];
    fraudByUser[f.user_id].push(f.id);
  }

  for (const [userId, flagIds] of Object.entries(fraudByUser)) {
    if (flagIds.length >= 3 && !(await alreadyOpen("user_fraud_concentration"))) {
      await supabase.from("system_risk_clusters").insert({
        cluster_type:      "user_fraud_concentration",
        risk_level:        flagIds.length >= 5 ? "critical" : "high",
        confidence_score:  Math.min(100, flagIds.length * 20),
        detection_reason:  `User ${userId} has ${flagIds.length} open fraud flags within the last 24 hours`,
        affected_entities: { user_id: userId, flag_ids: flagIds },
        first_detected_at: now,
        status:            "open",
      });
      detected++;
      break; // one cluster per scan for this pattern to prevent flood
    }
  }

  // Pattern 2: Ledger integrity breach (2+ violated invariants in last 24h)
  const { data: violations } = await supabase
    .from("ledger_invariants")
    .select("id, invariant_type")
    .eq("org_id", ORG_ID)
    .eq("status", "violated")
    .gte("created_at", oneDayAgo);

  if ((violations ?? []).length >= 2 && !(await alreadyOpen("ledger_integrity_breach"))) {
    await supabase.from("system_risk_clusters").insert({
      cluster_type:      "ledger_integrity_breach",
      risk_level:        "critical",
      confidence_score:  95,
      detection_reason:  `${(violations ?? []).length} ledger invariant violations detected in 24 hours — financial integrity at risk`,
      affected_entities: {
        count:           (violations ?? []).length,
        invariant_types: (violations ?? []).map(v => v.invariant_type),
      },
      first_detected_at: now,
      status:            "open",
    });
    detected++;
  }

  // Pattern 3: Support volume spike (10+ high-priority open tickets)
  const { count: highPriorityCount } = await supabase
    .from("support_tickets")
    .select("id", { count: "exact", head: true })
    .eq("priority", "high")
    .in("status", ["open", "in_progress"]);

  if ((highPriorityCount ?? 0) >= 10 && !(await alreadyOpen("support_volume_spike"))) {
    await supabase.from("system_risk_clusters").insert({
      cluster_type:      "support_volume_spike",
      risk_level:        "high",
      confidence_score:  80,
      detection_reason:  `${highPriorityCount} high-priority support tickets open simultaneously — possible systemic issue`,
      affected_entities: { high_priority_ticket_count: highPriorityCount },
      first_detected_at: now,
      status:            "open",
    });
    detected++;
  }

  // Pattern 4: Reconciliation crisis (latest run has 3+ critical mismatches)
  const { data: latestReconRun } = await supabase
    .from("reconciliation_runs")
    .select("id, metadata")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestReconRun?.metadata && typeof latestReconRun.metadata === "object") {
    const meta          = latestReconRun.metadata as Record<string, unknown>;
    const criticalCount = (meta.critical_count as number) ?? 0;
    if (criticalCount >= 3 && !(await alreadyOpen("reconciliation_crisis"))) {
      await supabase.from("system_risk_clusters").insert({
        cluster_type:      "reconciliation_crisis",
        risk_level:        criticalCount >= 5 ? "critical" : "high",
        confidence_score:  90,
        detection_reason:  `Latest reconciliation run found ${criticalCount} critical mismatches — ledger-to-bank discrepancy`,
        affected_entities: { run_id: latestReconRun.id, critical_count: criticalCount },
        first_detected_at: now,
        status:            "open",
      });
      detected++;
    }
  }

  return detected;
}

// ── runSystemIntelligence ─────────────────────────────────────────────────────
// Full pipeline: compute metrics then detect clusters.
// Called by scheduler every 30 minutes and manually via POST /system/intelligence/run.

export async function runSystemIntelligence(): Promise<{
  success:          boolean;
  metricsComputed:  boolean;
  clustersDetected: number;
  errors:           string[];
}> {
  const errors: string[] = [];
  let metricsComputed  = false;
  let clustersDetected = 0;

  try {
    await computeSystemMetrics();
    metricsComputed = true;
  } catch (err) {
    errors.push(`computeSystemMetrics: ${(err as Error).message}`);
  }

  try {
    clustersDetected = await detectRiskClusters();
  } catch (err) {
    errors.push(`detectRiskClusters: ${(err as Error).message}`);
  }

  return { success: errors.length === 0, metricsComputed, clustersDetected, errors };
}
