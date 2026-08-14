import { supabase } from "./supabase";
import { triggerGroupBehavior } from "./groupBehavior";
import { triggerCapitalIntelligence } from "./capitalIntelligence";

type WindowType = "7_day" | "30_day" | "90_day" | "lifetime";
type CapacityBand = "micro" | "low" | "mid" | "high";
type CapacityTrend = "growing" | "stable" | "declining";
type VolatilityBand = "low" | "moderate" | "high" | "extreme";
type VolatilityTrend = "improving" | "stable" | "worsening";
type FrequencyBand = "low" | "mid" | "high";

type LedgerRow = {
  amount: number;
  entry_type: "credit" | "debit";
  created_at: string | null;
  balance_after: number;
  balance_before: number;
};

const WINDOW_DAYS: Record<WindowType, number> = {
  "7_day": 7,
  "30_day": 30,
  "90_day": 90,
  "lifetime": 365 * 5,
};

const MIN_TRANSACTIONS = 3;

function windowStart(windowType: WindowType): Date {
  const d = new Date();
  d.setDate(d.getDate() - WINDOW_DAYS[windowType]);
  return d;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

// How rhythmic are the inflows? Measures timing consistency between credits.
// Returns 0 (chaotic) to 1 (perfectly regular).
function incomeRhythm(creditTimestamps: Date[]): number {
  if (creditTimestamps.length < 2) return 0;
  const sorted = [...creditTimestamps].sort((a, b) => a.getTime() - b.getTime());
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    gaps.push((sorted[i].getTime() - sorted[i - 1].getTime()) / 86400000); // days
  }
  if (gaps.length === 0) return 0;
  const gapMean = mean(gaps);
  const gapStd = stdDev(gaps);
  const cv = gapMean > 0 ? gapStd / gapMean : 1; // coefficient of variation
  return Math.max(0, Math.min(1, 1 - cv));
}

// How variable are the balance swings? Higher swings = higher volatility.
function balanceVolatilityIndex(entries: LedgerRow[]): number {
  if (entries.length < 2) return 0;
  const balances = entries.map(e => e.balance_after);
  const maxBal = Math.max(...balances);
  const minBal = Math.min(...balances);
  const swing = maxBal - minBal;
  const avgBal = mean(balances);
  return avgBal > 0 ? Math.min(1, swing / avgBal) : 0;
}

function classifyCapacityBand(totalInflow: number, windowDays: number): CapacityBand {
  const dailyInflow = totalInflow / windowDays;
  if (dailyInflow < 500)    return "micro";
  if (dailyInflow < 3000)   return "low";
  if (dailyInflow < 15000)  return "mid";
  return "high";
}

function classifyVolatilityBand(volatilityIndex: number): VolatilityBand {
  if (volatilityIndex < 0.2) return "low";
  if (volatilityIndex < 0.5) return "moderate";
  if (volatilityIndex < 0.8) return "high";
  return "extreme";
}

function classifyFrequencyBand(perDay: number): FrequencyBand {
  if (perDay < 0.3) return "low";
  if (perDay < 1.5) return "mid";
  return "high";
}


function inferTrend(entries: LedgerRow[], type: "credit" | "debit"): CapacityTrend {
  const filtered = entries.filter(e => e.entry_type === type);
  if (filtered.length < 4) return "stable";
  const mid = Math.floor(filtered.length / 2);
  // entries are desc order — first half is most recent
  const recentSum = filtered.slice(0, mid).reduce((a, e) => a + e.amount, 0);
  const olderSum  = filtered.slice(mid).reduce((a, e) => a + e.amount, 0);
  const delta = (recentSum - olderSum) / (olderSum + 0.001);
  if (delta > 0.15) return "growing";
  if (delta < -0.15) return "declining";
  return "stable";
}

async function computeWindowCapacity(
  userId: string,
  accountId: string,
  windowType: WindowType,
  entries: LedgerRow[],
  wStart: Date,
  wEnd: Date
): Promise<void> {
  const inWindow = entries.filter(e => new Date(e.created_at ?? 0) >= wStart);
  if (inWindow.length === 0) {
    const { data: existingEmpty } = await supabase
      .from("capacity_metrics").select("id")
      .eq("user_id", userId).eq("window_type", windowType).maybeSingle();
    if (existingEmpty?.id) {
      await supabase.from("capacity_metrics").update({
        transactions_processed: 0,
        is_cold_start: true,
        minimum_transactions_reached: false,
        window_start: wStart.toISOString(),
        window_end: wEnd.toISOString(),
        updated_at: wEnd.toISOString(),
      }).eq("id", existingEmpty.id);
    }
    return;
  }

  const credits = inWindow.filter(e => e.entry_type === "credit");
  const debits  = inWindow.filter(e => e.entry_type === "debit");

  const creditAmounts = credits.map(e => e.amount);
  const debitAmounts  = debits.map(e => e.amount);

  const totalInflow  = creditAmounts.reduce((a, b) => a + b, 0);
  const totalOutflow = debitAmounts.reduce((a, b) => a + b, 0);
  const netCashflow  = totalInflow - totalOutflow;
  const cashflowRatio = totalOutflow > 0 ? totalInflow / totalOutflow : totalInflow > 0 ? 2 : 1;

  const avgInflowSize  = credits.length > 0 ? totalInflow  / credits.length : 0;
  const avgOutflowSize = debits.length  > 0 ? totalOutflow / debits.length  : 0;

  const windowDays = WINDOW_DAYS[windowType];
  // Store raw transaction counts (integer columns) — rate can be derived from count / windowDays
  const inflowFreq  = credits.length;
  const outflowFreq = debits.length;

  const peakInflow  = creditAmounts.length > 0 ? Math.max(...creditAmounts) : 0;
  const peakOutflow = debitAmounts.length  > 0 ? Math.max(...debitAmounts)  : 0;

  const inflowStd  = stdDev(creditAmounts);
  const outflowStd = stdDev(debitAmounts);

  // Irregular = beyond 2 standard deviations from mean
  const inflowMean  = mean(creditAmounts);
  const outflowMean = mean(debitAmounts);
  const irregularInflows  = creditAmounts.filter(a => Math.abs(a - inflowMean)  > 2 * inflowStd).length;
  const irregularOutflows = debitAmounts.filter(a => Math.abs(a - outflowMean) > 2 * outflowStd).length;

  // Stability: low variance relative to mean = high stability
  const inflowCV  = inflowMean  > 0 ? inflowStd  / inflowMean  : 1;
  const outflowCV = outflowMean > 0 ? outflowStd / outflowMean : 1;
  const cashflowStabilityScore   = Math.max(0, Math.min(1, 1 - inflowCV));
  const outflowConsistencyScore  = Math.max(0, Math.min(1, 1 - outflowCV));
  const inflowVariance = inflowStd;

  // Income rhythm: how regularly does money arrive?
  const creditDates = credits.map(e => new Date(e.created_at ?? 0));
  const incomeRhythmScore = incomeRhythm(creditDates);

  // Peak and floor balance — the most and least this user has ever held at one time
  const allBalancesAfter = inWindow.map(e => e.balance_after);
  const peakBalanceHeld    = Math.max(...allBalancesAfter);
  const minBalanceMaintained = Math.min(...allBalancesAfter);

  // Inflow concentration: what fraction of total inflow came from the single largest deposit?
  // High = income is lumpy (one big source, fragile). Low = many small inflows (stable rhythm).
  const inflowConcentrationRatio = totalInflow > 0 && peakInflow > 0
    ? peakInflow / totalInflow
    : null;

  // Average balance just before money arrives — reveals how empty the wallet runs between inflows
  // Near zero = every tranche is absorbed before the next arrives (high trance-absorption risk)
  const avgPreCreditBalance = credits.length > 0
    ? mean(credits.map(e => e.balance_before))
    : null;

  // Max lump sum capacity: the most they can realistically meet in a single obligation.
  // Uses peak_balance_held — not net cashflow — because distributed income doesn't
  // accumulate into a lump sum even when the monthly total looks healthy.
  const maxLumpSumCapacity = Math.round(peakBalanceHeld * 0.7);

  // Balance volatility: how much does the balance swing?
  const volatilityIdx = balanceVolatilityIndex(inWindow);
  const volatilityBand = classifyVolatilityBand(volatilityIdx);

  // Volatility trend: compare first vs second half of window
  const midIdx = Math.floor(inWindow.length / 2);
  const recentVol = balanceVolatilityIndex(inWindow.slice(0, midIdx));
  const olderVol  = balanceVolatilityIndex(inWindow.slice(midIdx));
  let volatilityTrend: VolatilityTrend = "stable";
  if (recentVol < olderVol - 0.1) volatilityTrend = "improving";
  else if (recentVol > olderVol + 0.1) volatilityTrend = "worsening";

  // Capacity score: composite of key positive signals
  // Higher cashflow ratio + lower volatility + higher rhythm = higher capacity
  const capacityScore = Math.max(0, Math.min(1,
    (cashflowStabilityScore * 0.35)
    + (incomeRhythmScore * 0.25)
    + (outflowConsistencyScore * 0.2)
    + (Math.min(1, (cashflowRatio - 1) / 2) * 0.2)  // bonus for cashflow ratio > 1
  ));

  const capacityBand = classifyCapacityBand(totalInflow, windowDays);
  const inflowGrowthTrend = inferTrend(inWindow, "credit");

  let capacityTrend: CapacityTrend = "stable";
  if (netCashflow > 0 && inflowGrowthTrend === "growing") capacityTrend = "growing";
  else if (netCashflow < 0 || inflowGrowthTrend === "declining") capacityTrend = "declining";

  // How much can this user safely commit to a savings group each cycle?
  // Capped by max_lump_sum_capacity — even if net cashflow is high, tranched income
  // never accumulates into a lump sum, making large obligations risky to meet.
  const safeContributionEstimate = totalInflow > 0
    ? Math.max(0, Math.min(Math.round(netCashflow * 0.3), maxLumpSumCapacity))
    : 0;

  // Max recurring obligation: the lower of cashflow-based estimate and what they can actually hold.
  // This is the fix for the "good month trap" — someone with ₦30k total inflow across
  // many small tranches but peak balance of ₦3k cannot sustainably repay ₦7k in one go.
  const sustainableRepaymentSize = totalInflow > 0
    ? Math.max(0, Math.min(Math.round(netCashflow * 0.5), maxLumpSumCapacity))
    : 0;

  // What fraction of income is consumed by outflows (0 = all saved, 1 = all spent)
  const sacrificeRatio = totalInflow > 0 ? Math.min(1, totalOutflow / totalInflow) : null;

  // Total committed financial capacity available for new obligations
  const financialLoadCapacity = totalInflow > 0
    ? Math.max(0, Math.round(netCashflow * 0.5 * capacityScore))
    : 0;

  // Confidence: improves with more transactions and lower variance
  const transactionBoost = Math.min(1, inWindow.length / 20); // saturates at 20 transactions
  const variancePenalty  = Math.min(1, inflowCV);
  const capacityConfidence = Math.max(0, Math.min(1, transactionBoost * (1 - variancePenalty * 0.5)));

  const isColdStart = inWindow.length < MIN_TRANSACTIONS;

  const idempotencyKey = `${userId}:${windowType}:${wEnd.toISOString().slice(0, 10)}`;

  // ── Audit & explainability ─────────────────────────────────────────────────
  // Unlike behavioral_metrics, this doesn't need a per-entry array to be
  // reproducible — ledger_entries are hash-chained and trigger-protected
  // against UPDATE/DELETE (frozen Wallet & Ledger hardening), so re-querying
  // this exact window will always return the same entries. This snapshot
  // exists so a historical row can be explained from one query, without
  // re-running the aggregation code.
  const inputsSnapshot = {
    total_inflow: totalInflow,
    total_outflow: totalOutflow,
    net_cashflow: netCashflow,
    cashflow_ratio: cashflowRatio,
    inflow_mean: inflowMean,
    inflow_std: inflowStd,
    outflow_mean: outflowMean,
    outflow_std: outflowStd,
    peak_inflow: peakInflow,
    peak_outflow: peakOutflow,
    credit_count: credits.length,
    debit_count: debits.length,
    window_start: wStart.toISOString(),
    window_end: wEnd.toISOString(),
    computed_at: wEnd.toISOString(),
  };

  const row = {
    user_id: userId,
    window_type: windowType,
    window_start: wStart.toISOString(),
    window_end: wEnd.toISOString(),
    transactions_processed: inWindow.length,
    total_inflow: totalInflow,
    total_outflow: totalOutflow,
    net_cashflow: netCashflow,
    cashflow_ratio: cashflowRatio,
    average_inflow_size: avgInflowSize,
    average_outflow_size: avgOutflowSize,
    inflow_frequency: inflowFreq,
    outflow_frequency: outflowFreq,
    inflow_frequency_band: classifyFrequencyBand(inflowFreq / windowDays),
    peak_inflow_amount: peakInflow,
    peak_outflow_amount: peakOutflow,
    inflow_variance: inflowVariance,
    irregular_inflow_count: irregularInflows,
    irregular_outflow_count: irregularOutflows,
    cashflow_stability_score: cashflowStabilityScore,
    outflow_consistency_score: outflowConsistencyScore,
    income_rhythm_score: incomeRhythmScore,
    inflow_growth_trend: inflowGrowthTrend,
    capacity_trend: capacityTrend,
    capacity_score: capacityScore,
    capacity_band: capacityBand,
    capacity_confidence: capacityConfidence,
    financial_load_capacity: financialLoadCapacity,
    safe_contribution_estimate: safeContributionEstimate,
    sustainable_repayment_size: sustainableRepaymentSize,
    sacrifice_ratio: sacrificeRatio,
    peak_balance_held: peakBalanceHeld,
    min_balance_maintained: minBalanceMaintained,
    inflow_concentration_ratio: inflowConcentrationRatio,
    avg_pre_credit_balance: avgPreCreditBalance,
    max_lump_sum_capacity: maxLumpSumCapacity,
    repayment_pressure_ratio: null, // computed by trust engine when group data is available
    volatility_index: volatilityIdx,
    volatility_band: volatilityBand,
    volatility_trend: volatilityTrend,
    is_cold_start: isColdStart,
    minimum_transactions_reached: !isColdStart,
    last_transaction_at: inWindow[0]?.created_at ?? null,
    idempotency_key: idempotencyKey,
    updated_at: wEnd.toISOString(),
    inputs_snapshot: inputsSnapshot,
  };

  const { data: existing } = await supabase
    .from("capacity_metrics")
    .select("id")
    .eq("user_id", userId)
    .eq("window_type", windowType)
    .maybeSingle();

  if (existing?.id) {
    await supabase.from("capacity_metrics").update(row).eq("id", existing.id);
  } else {
    await supabase.from("capacity_metrics").insert(row);
  }
}

// Internal: compute all capacity windows for a user without triggering trust.
// Used by both triggerCapacity (event-driven) and runCapacityPipeline (batch).
async function computeCapacityForUser(userId: string): Promise<void> {
  const { data: account, error: accErr } = await supabase
    .from("accounts")
    .select("id")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .maybeSingle();

  if (accErr || !account) return;

  // Fetch all ledger entries for this account (lifetime) — slice per window in memory
  const { data: allEntries, error: ledgerErr } = await supabase
    .from("ledger_entries")
    .select("amount, entry_type, created_at, balance_after, balance_before")
    .eq("account_id", account.id)
    .order("created_at", { ascending: false });

  if (ledgerErr || !allEntries || allEntries.length === 0) return;

  const now = new Date();
  const windows: WindowType[] = ["7_day", "30_day", "90_day", "lifetime"];

  await Promise.all(
    windows.map(wt =>
      computeWindowCapacity(userId, account.id, wt, allEntries as LedgerRow[], windowStart(wt), now)
    )
  );
}

// Called fire-and-forget after metric computation (or directly after a financial operation).
export async function triggerCapacity(userId: string): Promise<void> {
  await computeCapacityForUser(userId);

  // Group Behavior reads capacity_metrics — fire-and-forget (group behavior → trust chain)
  triggerGroupBehavior(userId).catch(err => {
    console.error("[GROUP_BEHAVIOR] Computation failed:", { userId, error: (err as Error).message });
  });

  // Capital Intelligence — additive, read-only-over-the-ledger observer.
  // Fire-and-forget, same shape as the Group Behavior trigger above; never
  // blocks or affects this function's own capacity computation/output.
  triggerCapitalIntelligence(userId).catch(err => {
    console.error("[CAPITAL_INTELLIGENCE] Ingestion failed:", { userId, error: (err as Error).message });
  });
}

// Batch recompute: refreshes all users' capacity windows and recalculates capacity_percentile.
// Called by scheduler at 1:45am WAT daily — after metrics (1:30am), before trust/FI (2am).
export async function runCapacityPipeline(): Promise<{ success: boolean; errors: string[] }> {
  const { data: accounts } = await supabase
    .from("accounts")
    .select("owner_id")
    .eq("owner_type", "user")
    .eq("account_status", "active");

  const userIds = [...new Set(
    (accounts ?? []).map((a: { owner_id: string }) => a.owner_id).filter(Boolean)
  )];

  const errors: string[] = [];

  for (const userId of userIds) {
    try {
      await computeCapacityForUser(userId);
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  // Compute capacity_percentile for 30_day window — requires all scores to be fresh first.
  // Percentile rank: 0 = lowest capacity in system, 100 = highest.
  try {
    const { data: allRows } = await supabase
      .from("capacity_metrics")
      .select("id, capacity_score")
      .eq("window_type", "30_day")
      .not("capacity_score", "is", null);

    if (allRows && allRows.length > 0) {
      const sorted = [...allRows].sort(
        (a, b) => ((a as { capacity_score: number }).capacity_score) - ((b as { capacity_score: number }).capacity_score)
      );
      for (let i = 0; i < sorted.length; i++) {
        const percentile = sorted.length === 1
          ? 50
          : Math.round((i / (sorted.length - 1)) * 100);
        await supabase
          .from("capacity_metrics")
          .update({ capacity_percentile: percentile })
          .eq("id", (sorted[i] as { id: string }).id);
      }
    }
  } catch (err) {
    errors.push(`percentile_compute: ${(err as Error).message}`);
  }

  return { success: errors.length === 0, errors };
}
