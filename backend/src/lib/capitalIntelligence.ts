import { supabase } from "./supabase";

// Capital Intelligence — thin wrapper around the atomic
// process_capital_intelligence_ingestion RPC (see supabase/migrations/
// 20260918_capital_intelligence_core.sql / 20260919_..._ingestion_rpc.sql).
//
// All FIFO consumption, reversal-aware classification, and idempotent
// upserts happen inside that single Postgres function — this file only
// resolves which account(s) to ingest and calls it, matching ledger.ts's
// existing wrapper pattern (creditAccount/debitAccount) exactly.
//
// Phase 1 v1 scope: user-owned wallets only (owner_type='user') — also
// enforced inside the RPC itself, this is a defensive pre-filter so a
// group/EF account never even attempts the call.

export type CapitalIntelligenceResult = {
  lotsCreated: number;
  deploymentsCreated: number;
  entriesProcessed: number;
};

export async function ingestAccountCapitalIntelligence(accountId: string): Promise<CapitalIntelligenceResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("process_capital_intelligence_ingestion", {
    p_account_id: accountId,
  });
  if (error) throw new Error(`Capital intelligence ingestion failed: ${error.message}`);
  const row = data[0];
  return {
    lotsCreated: row.lots_created,
    deploymentsCreated: row.deployments_created,
    entriesProcessed: row.entries_processed,
  };
}

// Called fire-and-forget after capacity computation (capacity.ts's
// triggerCapacity) — same cascade shape as triggerGroupBehavior. Resolves
// the user's own wallet account and ingests it; silently no-ops if the user
// has no active user-owned account yet (nothing to ingest).
export async function triggerCapitalIntelligence(userId: string): Promise<void> {
  const { data: account } = await supabase
    .from("accounts")
    .select("id")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .maybeSingle();

  if (!account) return;

  await ingestAccountCapitalIntelligence(account.id);
}

// ── Retention rollup (Task 11) ────────────────────────────────────────────

type WindowType = "7_day" | "30_day" | "90_day" | "lifetime";
const WINDOW_DAYS: Record<Exclude<WindowType, "lifetime">, number> = {
  "7_day": 7,
  "30_day": 30,
  "90_day": 90,
};

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export async function computeRetentionForUser(userId: string, windowType: WindowType): Promise<void> {
  const now = new Date();
  const windowStart = windowType === "lifetime" ? null : new Date(now.getTime() - WINDOW_DAYS[windowType] * 86400000);

  let lotsQuery = supabase.from("capital_lots").select("original_amount, remaining_amount, credited_at").eq("user_id", userId);
  if (windowStart) lotsQuery = lotsQuery.gte("credited_at", windowStart.toISOString());
  const { data: lots } = await lotsQuery;

  let deploymentsQuery = supabase
    .from("capital_deployments")
    .select("amount_allocated, dwell_time_seconds, destination_classification, capital_lot_id, deployed_at")
    .eq("user_id", userId);
  if (windowStart) deploymentsQuery = deploymentsQuery.gte("deployed_at", windowStart.toISOString());
  const { data: deployments } = await deploymentsQuery;

  const allLots = lots ?? [];
  const allDeployments = deployments ?? [];

  const genuine = allDeployments.filter(d => !String(d.destination_classification).endsWith("_reversed"));
  const reversed = allDeployments.filter(d => String(d.destination_classification).endsWith("_reversed"));

  const dwellTimes = genuine.map(d => Number(d.dwell_time_seconds)).sort((a, b) => a - b);
  const avgDwell = dwellTimes.length > 0 ? dwellTimes.reduce((s, v) => s + v, 0) / dwellTimes.length : null;
  const medianDwell = percentile(dwellTimes, 50);
  const p90Dwell = percentile(dwellTimes, 90);

  const totalIn = allLots.reduce((s, l) => s + Number(l.original_amount), 0);
  const totalDeployed = genuine.reduce((s, d) => s + Number(d.amount_allocated), 0);
  const totalRetained = allLots.reduce((s, l) => s + Number(l.remaining_amount), 0);

  const retentionCutoff = (days: number) => {
    const cutoff = new Date(now.getTime() - days * 86400000);
    const eligible = allLots.filter(l => new Date(l.credited_at) <= cutoff);
    const eligibleOriginal = eligible.reduce((s, l) => s + Number(l.original_amount), 0);
    const eligibleRemaining = eligible.reduce((s, l) => s + Number(l.remaining_amount), 0);
    return eligibleOriginal > 0 ? eligibleRemaining / eligibleOriginal : null;
  };

  const distinctLotsTouched = new Set(genuine.map(d => d.capital_lot_id)).size;
  const fragmentationIndex = distinctLotsTouched > 0 ? genuine.length / distinctLotsTouched : null;
  const windowDays = windowType === "lifetime" ? null : WINDOW_DAYS[windowType];
  const velocity = windowDays && windowDays > 0 ? totalDeployed / windowDays : null;

  const idempotencyKey = `${userId}:${windowType}:${now.toISOString().slice(0, 13)}`; // hourly-bucketed, re-runs within the hour are no-ops

  await supabase.from("capital_retention_metrics").upsert(
    {
      user_id: userId,
      window_type: windowType,
      avg_dwell_time_seconds: avgDwell,
      median_dwell_time_seconds: medianDwell,
      p90_dwell_time_seconds: p90Dwell,
      pct_retained_7d: retentionCutoff(7),
      pct_retained_30d: retentionCutoff(30),
      deployment_velocity: velocity,
      deployment_fragmentation_index: fragmentationIndex,
      total_capital_in: totalIn,
      total_capital_deployed: totalDeployed,
      total_capital_retained: totalRetained,
      reversed_deployment_count: reversed.length,
      reversed_deployment_amount: reversed.reduce((s, d) => s + Number(d.amount_allocated), 0),
      computed_at: now.toISOString(),
      idempotency_key: idempotencyKey,
      updated_at: now.toISOString(),
    },
    { onConflict: "user_id,window_type" }
  );
}

// Nightly batch (scheduler: capital_retention_rollup, 2:10am WAT). Sequential
// per-user loop, matching the existing runCapacityPipeline/
// computeAllFinancialIdentities pattern in this codebase.
export async function runCapitalRetentionPipeline(): Promise<{ success: boolean; errors: string[] }> {
  const { data: rows } = await supabase.from("capital_lots").select("user_id");
  const userIds = [...new Set((rows ?? []).map(r => r.user_id))];

  const errors: string[] = [];
  const windows: WindowType[] = ["7_day", "30_day", "90_day", "lifetime"];

  for (const userId of userIds) {
    for (const windowType of windows) {
      try {
        await computeRetentionForUser(userId, windowType);
      } catch (err) {
        errors.push(`${userId}/${windowType}: ${(err as Error).message}`);
      }
    }
  }

  return { success: errors.length === 0, errors };
}

// ── Reconciliation backstop (Task 12) ─────────────────────────────────────
// Catches any account whose fire-and-forget triggerCapitalIntelligence call
// was dropped (crash/timeout) — the nightly capacity batch does NOT cascade
// into this layer (confirmed: runCapacityPipeline calls computeCapacityForUser
// directly, not triggerCapacity), so this backstop is the only safety net,
// not a redundant one. Scheduler: capital_intelligence_reconciliation, 2:05am WAT.
//
// Targeted, not a blind sweep: list_stale_capital_intelligence_accounts()
// (see supabase/migrations/20260921_..._stale_accounts_fn.sql) returns only
// accounts whose ledger has moved past their cursor — found live during this
// build that a blind sweep over every active account timed out once the
// account base grew past a few hundred rows, most of which have nothing new
// to process on any given night.
export async function reconcileCapitalIntelligence(): Promise<{ success: boolean; errors: string[]; accountsCaughtUp: number; skippedNoOwner: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: staleAccounts, error } = await (supabase as any).rpc("list_stale_capital_intelligence_accounts");
  if (error) throw new Error(`Failed to list stale accounts: ${error.message}`);

  const errors: string[] = [];
  let accountsCaughtUp = 0;
  let skippedNoOwner = 0;

  for (const row of staleAccounts ?? []) {
    try {
      const result = await ingestAccountCapitalIntelligence(row.account_id);
      if (result.entriesProcessed > 0) accountsCaughtUp++;
    } catch (err) {
      const message = (err as Error).message;
      // An account's ledger history outlives its owner (accounts and ledger entries are never deleted). Capital intelligence is about a PERSON, so an account whose owner no longer exists has nothing
      // to derive: it is counted and skipped, not reported as a failure, or this nightly job would fail (and page) every night for ever for each such account.
      if (/capital_lots_user_id_fkey|capital_.*_user_id_fkey/.test(message)) { skippedNoOwner++; continue; }
      errors.push(`${row.account_id}: ${message}`);
    }
  }

  return { success: errors.length === 0, errors, accountsCaughtUp, skippedNoOwner };
}
