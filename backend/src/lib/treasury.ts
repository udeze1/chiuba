import { supabase } from "./supabase";
import { writeAuditLog } from "./compliance";

// ── Layer 12 — Treasury & Liquidity Engine ────────────────────────────────────
//
// All 8 Layer 12 tables used:
//   treasury_accounts          — CHiUBA's internal float/reserve/settlement positions
//   liquidity_events           — every event that changes treasury position
//   settlement_reserves        — amounts currently locked (withdrawal pending, payout queued, regulatory)
//   settlement_forecasts       — expected incoming settlements (deposits in transit from VFD)
//   liquidity_health_snapshots — point-in-time health picture (total float, ratio, status)
//   treasury_snapshots         — org-level position snapshots over time
//   liquidity_metrics          — daily aggregated metrics (stress level, ratios)
//   liquidity_intelligence     — generated insights about liquidity drivers

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

const STRESS = {
  healthy:  1.5,
  moderate: 1.0,
  stressed: 0.5,
} as const;

// ── Treasury account bootstrap ─────────────────────────────────────────────────
// Ensures the float/reserve/settlement treasury accounts exist. Idempotent.

export async function ensureTreasuryAccounts(): Promise<void> {
  const types = ["float", "reserve", "settlement"] as const;
  for (const accountType of types) {
    const { data: existing } = await supabase
      .from("treasury_accounts")
      .select("id")
      .eq("account_type", accountType)
      .maybeSingle();

    if (!existing) {
      const { error } = await supabase.from("treasury_accounts").insert({
        account_type: accountType,
        balance:      0,
        currency:     "NGN",
        status:       "active",
        metadata:     { description: `CHiUBA internal ${accountType} account`, org_id: ORG_ID },
      });
      if (error) console.error(`[TREASURY] Failed to create ${accountType} account:`, error.message);
    }
  }
}

// ── Liquidity event recording ─────────────────────────────────────────────────
// Writes to liquidity_events and updates the treasury_accounts balance.

export type LiquidityEventType =
  | "deposit_received"
  | "withdrawal_processed"
  | "payout_disbursed"
  | "reversal_credit"
  | "reserve_funded"
  | "reserve_released"
  | "settlement_received"
  | "settlement_sent"
  | "reconciliation_adjust";

export async function recordLiquidityEvent(params: {
  eventType:      LiquidityEventType;
  amount:         number;
  referenceId?:   string;
  referenceType?: string;
}): Promise<void> {
  const { eventType, amount, referenceId, referenceType } = params;

  const accountType =
    eventType === "reserve_funded" || eventType === "reserve_released"   ? "reserve"
    : eventType === "settlement_received" || eventType === "settlement_sent" ? "settlement"
    : "float";

  const { data: account } = await supabase
    .from("treasury_accounts")
    .select("id, balance")
    .eq("account_type", accountType)
    .eq("status", "active")
    .maybeSingle();

  if (!account) {
    console.error("[TREASURY] No active treasury account for type:", accountType);
    await ensureTreasuryAccounts();
    return;
  }

  const { error: eventError } = await supabase.from("liquidity_events").insert({
    treasury_account_id: account.id,
    event_type:          eventType,
    amount,
    reference_id:        referenceId  ?? null,
    reference_type:      referenceType ?? "transaction",
    status:              "recorded",
  });

  if (eventError) {
    console.error("[TREASURY] liquidity_events insert failed:", eventError.message);
    return;
  }

  const isCredit = ["deposit_received", "reversal_credit", "reserve_released", "settlement_received"]
    .includes(eventType);

  await supabase
    .from("treasury_accounts")
    .update({ balance: account.balance + (isCredit ? amount : -amount) })
    .eq("id", account.id);
}

export function triggerLiquidityEvent(params: Parameters<typeof recordLiquidityEvent>[0]): void {
  recordLiquidityEvent(params).catch(err =>
    console.error("[TREASURY] Liquidity event failed:", (err as Error).message)
  );
}

// ── Settlement reserves ────────────────────────────────────────────────────────
// Tracks amounts currently locked and unavailable for disbursement.
// Deducted from available_funds in every snapshot.
//
// Lock a reserve when: withdrawal is initiated, payout is queued.
// Release a reserve when: the operation completes (success or reversal).

export async function lockSettlementReserve(params: {
  purpose:    string;
  amount:     number;
  expiresAt?: string; // ISO — when the lock auto-expires (e.g. +2h for withdrawals)
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("settlement_reserves")
    .insert({
      purpose:    params.purpose,
      amount:     params.amount,
      currency:   "NGN",
      locked:     true,
      expires_at: params.expiresAt ?? null,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[TREASURY] lockSettlementReserve failed:", error.message);
    return null;
  }
  return data.id;
}

export async function releaseSettlementReserve(reserveId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_reserves")
    .update({ locked: false })
    .eq("id", reserveId);

  if (error) console.error("[TREASURY] releaseSettlementReserve failed:", error.message);
}

// Returns total amount currently locked in active, non-expired reserves.
async function getLockedReservesTotal(): Promise<number> {
  const now = new Date().toISOString();

  const { data } = await supabase
    .from("settlement_reserves")
    .select("amount")
    .eq("locked", true)
    .or(`expires_at.is.null,expires_at.gt.${now}`);

  return (data ?? []).reduce((s, r) => s + (r.amount ?? 0), 0);
}

// ── Settlement forecasts ───────────────────────────────────────────────────────
// Tracks expected incoming settlements (deposits in transit from VFD).
// Contributes to pending_inflows in every snapshot.
//
// Create when: a deposit is initiated with VFD.
// Fulfill when: VFD confirms the funds have settled.

export async function createSettlementForecast(params: {
  source:          string;  // "vfd", "bank_transfer"
  expectedAmount:  number;
  expectedTime:    string;  // ISO — when VFD expects to settle
}): Promise<string | null> {
  const { data, error } = await supabase
    .from("settlement_forecasts")
    .insert({
      source:          params.source,
      expected_amount: params.expectedAmount,
      currency:        "NGN",
      expected_time:   params.expectedTime,
      status:          "pending",
    })
    .select("id")
    .single();

  if (error) {
    console.error("[TREASURY] createSettlementForecast failed:", error.message);
    return null;
  }
  return data.id;
}

export async function fulfillSettlementForecast(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({
      status:               "received",
      actual_received_time: new Date().toISOString(),
    })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] fulfillSettlementForecast failed:", error.message);
}

export async function markForecastDelayed(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "delayed" })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] markForecastDelayed failed:", error.message);
}

export async function markForecastFailed(forecastId: string): Promise<void> {
  const { error } = await supabase
    .from("settlement_forecasts")
    .update({ status: "failed" })
    .eq("id", forecastId);

  if (error) console.error("[TREASURY] markForecastFailed failed:", error.message);
}

// Returns total amount in pending settlement forecasts (expected but not yet received).
async function getPendingForecastsTotal(): Promise<number> {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("expected_amount")
    .eq("status", "pending");

  return (data ?? []).reduce((s, f) => s + (f.expected_amount ?? 0), 0);
}

// Returns delayed forecasts for intelligence generation.
async function getDelayedForecasts(): Promise<{ expected_amount: number | null; expected_time: string | null; source: string | null }[]> {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("expected_amount, expected_time, source")
    .eq("status", "delayed");
  return data ?? [];
}

// ── Position computation (pure — no writes) ────────────────────────────────────

type TreasuryPosition = {
  totalFloat:       number;
  lockedReserves:   number;
  availableFunds:   number;
  pendingInflows:   number;  // pending deposits + pending settlement forecasts
  pendingOutflows:  number;  // pending withdrawals + pending payouts
  liquidityRatio:   number;
  healthStatus:     "healthy" | "moderate" | "stressed" | "critical";
};

async function computePosition(): Promise<TreasuryPosition> {
  const [
    userAccounts,
    lockedReservesTotal,
    pendingForecastsTotal,
    pendingDepositTxs,
    pendingOutflowTxs,
  ] = await Promise.all([
    supabase.from("accounts").select("balance").eq("account_status", "active").eq("owner_type", "user"),
    getLockedReservesTotal(),
    getPendingForecastsTotal(),
    supabase.from("transactions").select("total_amount").eq("status", "pending").eq("transaction_type", "deposit"),
    supabase.from("transactions").select("total_amount").eq("status", "pending")
      .in("transaction_type", ["withdrawal", "payout", "airtime", "data", "bill"]),
  ]);

  const totalFloat      = (userAccounts.data ?? []).reduce((s, a) => s + (a.balance ?? 0), 0);
  const availableFunds  = Math.max(0, totalFloat - lockedReservesTotal);

  const txPendingInflows   = (pendingDepositTxs.data ?? []).reduce((s, t) => s + (t.total_amount ?? 0), 0);
  const pendingInflows     = txPendingInflows + pendingForecastsTotal;
  const pendingOutflows    = (pendingOutflowTxs.data ?? []).reduce((s, t) => s + (t.total_amount ?? 0), 0);

  const liquidityRatio =
    pendingOutflows > 0
      ? Math.round((availableFunds / pendingOutflows) * 100) / 100
      : 99.0;

  const healthStatus: TreasuryPosition["healthStatus"] =
    liquidityRatio >= STRESS.healthy  ? "healthy"  :
    liquidityRatio >= STRESS.moderate ? "moderate" :
    liquidityRatio >= STRESS.stressed ? "stressed" : "critical";

  return { totalFloat, lockedReserves: lockedReservesTotal, availableFunds, pendingInflows, pendingOutflows, liquidityRatio, healthStatus };
}

// ── Snapshot — writes to health_snapshots + treasury_snapshots ────────────────

export async function snapshotTreasury(): Promise<TreasuryPosition> {
  const pos = await computePosition();

  await Promise.all([
    supabase.from("liquidity_health_snapshots").insert({
      total_float:      pos.totalFloat,
      total_reserves:   pos.lockedReserves,
      pending_inflows:  pos.pendingInflows,
      pending_outflows: pos.pendingOutflows,
      liquidity_ratio:  pos.liquidityRatio,
      status:           pos.healthStatus,
    }),
    supabase.from("treasury_snapshots").insert({
      org_id:              ORG_ID,
      available_funds:     pos.availableFunds,
      reserved_funds:      pos.lockedReserves,
      pending_withdrawals: pos.pendingOutflows,
      liquidity_ratio:     pos.liquidityRatio,
    }),
  ]);

  if (pos.healthStatus === "critical" || pos.healthStatus === "stressed") {
    console.error(
      `[TREASURY] ${pos.healthStatus.toUpperCase()}: ratio=${pos.liquidityRatio} ` +
      `float=₦${pos.totalFloat} locked=₦${pos.lockedReserves} pending_out=₦${pos.pendingOutflows}`
    );
  }

  return pos;
}

// ── Daily metrics aggregation ──────────────────────────────────────────────────

async function computeDailyMetrics(pos: TreasuryPosition): Promise<void> {
  const dateBucket = new Date().toISOString().slice(0, 10);

  const stressLevel = pos.healthStatus;

  const { error } = await supabase.from("liquidity_metrics").upsert({
    org_id:              ORG_ID,
    date_bucket:         dateBucket,
    available_float:     pos.availableFunds,
    reserved_float:      pos.lockedReserves,
    pending_withdrawals: pos.pendingOutflows,
    liquidity_ratio:     pos.liquidityRatio,
    stress_level:        stressLevel,
  }, { onConflict: "org_id,date_bucket" });

  if (error) console.error("[TREASURY] liquidity_metrics upsert failed:", error.message);
}

// ── Liquidity intelligence ─────────────────────────────────────────────────────
// Reads settlement_forecasts and settlement_reserves alongside the position
// to generate insights. Writes to liquidity_intelligence.

async function generateIntelligence(pos: TreasuryPosition): Promise<void> {
  const delayed = await getDelayedForecasts();
  const insights: Array<{ driver_type: string; insight: string; confidence_score: number }> = [];

  if (pos.pendingOutflows > pos.totalFloat * 0.3) {
    insights.push({
      driver_type:      "payout_demand",
      insight:          `Pending outflows ₦${pos.pendingOutflows.toLocaleString()} = ` +
                        `${Math.round((pos.pendingOutflows / pos.totalFloat) * 100)}% of float. Monitor queue.`,
      confidence_score: 0.9,
    });
  }

  if (pos.lockedReserves > pos.totalFloat * 0.2) {
    insights.push({
      driver_type:      "reserve_pressure",
      insight:          `₦${pos.lockedReserves.toLocaleString()} locked in settlement reserves ` +
                        `(${Math.round((pos.lockedReserves / pos.totalFloat) * 100)}% of float). ` +
                        `High reserve concentration may restrict available funds.`,
      confidence_score: 0.85,
    });
  }

  if (pos.pendingInflows > 0) {
    insights.push({
      driver_type:      "deposit_volume",
      insight:          `₦${pos.pendingInflows.toLocaleString()} in pending inflows (deposits + forecasts) expected to clear soon.`,
      confidence_score: 0.75,
    });
  }

  if (delayed.length > 0) {
    const delayedTotal = delayed.reduce((s, f) => s + (f.expected_amount ?? 0), 0);
    insights.push({
      driver_type:      "settlement_delay",
      insight:          `${delayed.length} settlement forecast(s) overdue — ₦${delayedTotal.toLocaleString()} expected but not yet received. Investigate with VFD.`,
      confidence_score: 0.95,
    });
  }

  if (pos.healthStatus === "stressed" || pos.healthStatus === "critical") {
    insights.push({
      driver_type:      "liquidity_warning",
      insight:          `Ratio ${pos.liquidityRatio.toFixed(2)} — ${pos.healthStatus.toUpperCase()}. ` +
                        `Available: ₦${pos.availableFunds.toLocaleString()}. Consider pausing non-critical outflows.`,
      confidence_score: 0.95,
    });
  }

  if (pos.healthStatus === "healthy" && pos.liquidityRatio > 5) {
    insights.push({
      driver_type:      "surplus_detected",
      insight:          `Float surplus (ratio ${pos.liquidityRatio.toFixed(1)}×). Consider increasing regulatory reserve allocation.`,
      confidence_score: 0.8,
    });
  }

  if (insights.length === 0) {
    insights.push({
      driver_type:      "normal_operations",
      insight:          `Liquidity is ${pos.healthStatus} (ratio ${pos.liquidityRatio.toFixed(2)}). No action required.`,
      confidence_score: 0.85,
    });
  }

  for (const item of insights) {
    await supabase.from("liquidity_intelligence").insert({
      org_id:           ORG_ID,
      driver_type:      item.driver_type,
      insight:          item.insight,
      confidence_score: item.confidence_score,
    });
  }
}

// ── Full run: snapshot + metrics + intelligence ────────────────────────────────
// Position computed once and shared — no double-snapshot.

export async function runTreasurySnapshot(): Promise<TreasuryPosition> {
  await ensureTreasuryAccounts();

  const pos = await snapshotTreasury();      // computes position, writes health + treasury snapshots
  await computeDailyMetrics(pos);            // writes liquidity_metrics (upsert by date)
  await generateIntelligence(pos);           // writes liquidity_intelligence

  await writeAuditLog({
    action:     "treasury_snapshot_taken",
    entityType: "treasury",
    metadata: {
      org_id:          ORG_ID,
      liquidity_ratio: pos.liquidityRatio,
      health_status:   pos.healthStatus,
      total_float:     pos.totalFloat,
      available_funds: pos.availableFunds,
      locked_reserves: pos.lockedReserves,
      pending_inflows: pos.pendingInflows,
      pending_outflows: pos.pendingOutflows,
    },
  });

  return pos;
}

// ── Query helpers (used by admin dashboard / Layer 16) ────────────────────────

export async function getCurrentHealth() {
  const { data } = await supabase
    .from("liquidity_health_snapshots")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

export async function getRecentMetrics(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("liquidity_metrics")
    .select("*")
    .eq("org_id", ORG_ID)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: false });
  return data ?? [];
}

export async function getRecentLiquidityEvents(limit = 50) {
  const { data } = await supabase
    .from("liquidity_events")
    .select("id, event_type, amount, reference_id, reference_type, status, created_at, treasury_accounts(account_type)")
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getRecentIntelligence(limit = 20) {
  const { data } = await supabase
    .from("liquidity_intelligence")
    .select("*")
    .eq("org_id", ORG_ID)
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function getTreasuryAccounts() {
  const { data } = await supabase
    .from("treasury_accounts")
    .select("id, account_type, balance, currency, status, metadata")
    .eq("status", "active")
    .order("account_type");
  return data ?? [];
}

export async function getActiveReserves() {
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("settlement_reserves")
    .select("id, purpose, amount, currency, locked, expires_at, created_at")
    .eq("locked", true)
    .or(`expires_at.is.null,expires_at.gt.${now}`)
    .order("created_at", { ascending: false });
  return data ?? [];
}

export async function getPendingForecasts() {
  const { data } = await supabase
    .from("settlement_forecasts")
    .select("id, source, expected_amount, currency, expected_time, status, created_at")
    .in("status", ["pending", "delayed"])
    .order("expected_time", { ascending: true });
  return data ?? [];
}
