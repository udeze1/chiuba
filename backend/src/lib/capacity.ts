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
  transaction_id?: string | null;
  flow?: FlowClass;
};

// ── Stage 3 / Phase 5 (matrix M-D01…D09; findings F-09, F-21, F-45): what counts as money coming IN and going OUT ──────────────────────────────────────
// Capacity used to treat every ledger credit as income and every debit as spending. A group payout, a refund, a reversal, a reward or an Emergency Fund disbursement is
// money RETURNED or MOVED, not earned; a contribution or an Emergency Fund repayment is the other half of that same circulation; a debit whose transaction was reversed or
// failed never left. Those are excluded from the flows below (and counted in inputs_snapshot, never hidden). Inflow is classified CONSERVATIVELY (unknown = excluded);
// outflow the same way round (unknown = counted), so uncertainty never raises capacity. Whose money an external deposit is cannot be proven and stays labelled "received".
export type FlowClass = "genuine_inflow" | "genuine_outflow" | "excluded_inflow" | "excluded_outflow";
const GENUINE_CREDIT_TYPES = new Set(["deposit", "transfer", "suspense_credit"]);
const CIRCULATION_DEBIT_TYPES = new Set(["contribution", "emergency_fund_repayment"]);
export function classifyFlow(entryType: "credit" | "debit", tx: { transaction_type?: string | null; status?: string | null } | undefined): { flow: FlowClass; label: string } {
  const type = tx?.transaction_type ?? null;
  if (entryType === "credit") {
    if (type && GENUINE_CREDIT_TYPES.has(type)) return { flow: "genuine_inflow", label: type };
    return { flow: "excluded_inflow", label: type ?? "unclassified" };
  }
  if (tx?.status === "reversed" || tx?.status === "failed") return { flow: "excluded_outflow", label: "reversed_or_failed" };
  if (type && CIRCULATION_DEBIT_TYPES.has(type)) return { flow: "excluded_outflow", label: type };
  return { flow: "genuine_outflow", label: type ?? "unclassified" };
}
/** Fewer points than this cannot establish regularity: the measures are unknown (null), never 1.0 (settled decision 1; D-S3-05). */
const MIN_POINTS = 3;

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

  const credits = inWindow.filter(e => e.flow === "genuine_inflow");
  const debits  = inWindow.filter(e => e.flow === "genuine_outflow");
  const excludedSummary = (kind: "excluded_inflow" | "excluded_outflow") => {
    const by: Record<string, { count: number; amount: number }> = {};
    for (const e of inWindow) if (e.flow === kind) { const l = (e as LedgerRow & { flowLabel?: string }).flowLabel ?? "unclassified"; by[l] ??= { count: 0, amount: 0 }; by[l].count++; by[l].amount += e.amount; }
    return by;
  };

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
  // Unknown (null) below MIN_POINTS: one credit has zero variance, which is NOT stability.
  const cashflowStabilityScore: number | null  = credits.length >= MIN_POINTS ? Math.max(0, Math.min(1, 1 - inflowCV)) : null;
  const outflowConsistencyScore: number | null = debits.length  >= MIN_POINTS ? Math.max(0, Math.min(1, 1 - outflowCV)) : null;
  const inflowVariance = inflowStd;

  // Income rhythm: how regularly does money arrive?
  const creditDates = credits.map(e => new Date(e.created_at ?? 0));
  const incomeRhythmScore: number | null = credits.length >= MIN_POINTS ? incomeRhythm(creditDates) : null;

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
  // Unknown only when BOTH the stability and the rhythm of inflows are unknown (fewer than 3 genuine inflows); otherwise unknown terms add nothing.
  const capacityScore: number | null = cashflowStabilityScore === null && incomeRhythmScore === null ? null : Math.max(0, Math.min(1,
    ((cashflowStabilityScore ?? 0) * 0.35)
    + ((incomeRhythmScore ?? 0) * 0.25)
    + ((outflowConsistencyScore ?? 0) * 0.2)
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
    ? Math.max(0, Math.round(netCashflow * 0.5 * (capacityScore ?? 0)))
    : 0;

  // Confidence: improves with more transactions and lower variance
  const transactionBoost = Math.min(1, inWindow.length / 20); // saturates at 20 transactions
  const variancePenalty  = Math.min(1, inflowCV);
  const capacityConfidence = Math.max(0, Math.min(1, transactionBoost * (1 - variancePenalty * 0.5)));

  const isColdStart = (credits.length + debits.length) < MIN_TRANSACTIONS;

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
    // Stage 3 / Phase 5: what was left out, and what is unknown, so a value can always be explained
    classification: "capacity-source-v1",
    genuine_credit_count: credits.length,
    genuine_debit_count: debits.length,
    excluded_inflow: excludedSummary("excluded_inflow"),
    excluded_outflow: excludedSummary("excluded_outflow"),
    unknown: [
      ...(cashflowStabilityScore === null ? ["cashflow_stability (fewer than " + MIN_POINTS + " genuine inflows)"] : []),
      ...(incomeRhythmScore === null ? ["income_rhythm (fewer than " + MIN_POINTS + " genuine inflows)"] : []),
      ...(outflowConsistencyScore === null ? ["outflow_consistency (fewer than " + MIN_POINTS + " genuine outflows)"] : []),
    ],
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

  // Fetch ALL ledger entries for this account (lifetime), a page at a time: one unpaged select stops at the platform's 1,000-row response cap (supabase/config.toml
  // max_rows) and would silently drop older rows (Stage 3 / Phase 5, F-45). The secondary order key makes paging stable when timestamps tie.
  const allEntries: LedgerRow[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data: page, error: ledgerErr } = await supabase
      .from("ledger_entries")
      .select("amount, entry_type, created_at, balance_after, balance_before, transaction_id")
      .eq("account_id", account.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (ledgerErr) { console.error("[CAPACITY] ledger read failed; capacity left unchanged:", { userId, error: ledgerErr.message }); return; }
    allEntries.push(...((page ?? []) as unknown as LedgerRow[]));
    if ((page ?? []).length < PAGE) break;
  }
  if (allEntries.length === 0) return;

  // Classify every entry by what the money WAS. If the transactions cannot be read, leave the previous capacity as it is rather than guess.
  const txIds = [...new Set(allEntries.map(e => e.transaction_id).filter((x): x is string => !!x))];
  const txById = new Map<string, { transaction_type: string | null; status: string | null }>();
  for (let i = 0; i < txIds.length; i += 150) {
    const { data: txs, error: txErr } = await supabase.from("transactions").select("id, transaction_type, status").in("id", txIds.slice(i, i + 150));
    if (txErr) { console.error("[CAPACITY] transaction read failed; capacity left unchanged:", { userId, error: txErr.message }); return; }
    for (const t of (txs ?? []) as { id: string; transaction_type: string | null; status: string | null }[]) txById.set(t.id, t);
  }
  for (const e of allEntries) {
    const c = classifyFlow(e.entry_type, e.transaction_id ? txById.get(e.transaction_id) : undefined);
    e.flow = c.flow; (e as LedgerRow & { flowLabel?: string }).flowLabel = c.label;
  }

  const now = new Date();
  const windows: WindowType[] = ["7_day", "30_day", "90_day", "lifetime"];

  await Promise.all(
    windows.map(wt =>
      computeWindowCapacity(userId, account.id, wt, allEntries, windowStart(wt), now)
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
