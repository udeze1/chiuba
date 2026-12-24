import { supabase } from "./supabase";

// Stage 3 / Phase 7 (matrix M-E01…E09; findings F-22, F-23; SETTLED DECISION 4): Capital Dwell Time, as an OBSERVER.
//
// Definition adopted for this phase (founder instruction, not inferred): the duration and observable STATE of capital within Chiuba's measurable boundaries.
//   idle         money still unspent in the wallet (open lots); its dwell so far is now minus the credit time
//   committed    money that went into group-savings obligations (contributions, Emergency Fund repayments) - it stayed inside Chiuba's group boundary
//   circulating  money moved to another Chiuba account (internal transfer out)
//   deployed     money spent on services and fees through Chiuba (bills, airtime, data, fees)
//   withdrawn    money that left Chiuba's boundary (external withdrawal)
//   unclassified the evidence does not say
// A deployment whose transaction is reversed NOW is excluded (the money came back), even if it was ingested before the reversal (the stored tag is not enough).
// What this is NOT: it does not say where money came from or whose it is (the lot classification is the transaction type only), it does not treat stationary capital as
// unproductive or as earning a yield, it does not judge a withdrawal, and FIFO is an allocation convention (the oldest credit is assigned to a debit first), not tracing of
// particular money. Averages are weighted by AMOUNT, so a tiny split does not weigh as much as a large movement.
// OBSERVER-ONLY: no score, rule, ranking, eligibility or Trust input reads this module (tests/intelligence/decision-consumers guards that). Existing capital_* tables,
// the ingestion RPC and capital_retention_metrics are unchanged.

export type CapitalState = "idle" | "committed" | "circulating" | "deployed" | "withdrawn" | "unclassified";
export type LotRow = { id: string; original_amount: number; remaining_amount: number; credited_at: string; source_classification?: string | null };
export type DeploymentRow = { capital_lot_id: string; amount_allocated: number; dwell_time_seconds: number; destination_classification: string; deployed_at?: string | null; transaction_status?: string | null };
export type StateSummary = { amount: number; allocations: number; weightedMeanDwellSeconds: number | null; weightedMedianDwellSeconds: number | null; maxDwellSeconds: number | null };
export type CapitalObservation = {
  asOf: string;
  states: Record<CapitalState, StateSummary>;
  reversedExcluded: { amount: number; allocations: number };
  totals: { creditedIn: number; idle: number; observedLeaving: number };
  evidence: { lots: number; deployments: number };
  sufficient: boolean;
  notes: string[];
};

const MIN_LOTS = 3;     // the same small-sample floor used elsewhere in this programme (D-S3-05)
const STATE_OF: Record<string, CapitalState> = {
  group_contribution: "committed", group_obligation_repayment: "committed",
  internal_transfer_out: "circulating",
  bill_payment: "deployed", airtime: "deployed", data: "deployed", fee: "deployed",
  external_withdrawal: "withdrawn",
};

function summarise(items: { amount: number; dwell: number }[]): StateSummary {
  const total = items.reduce((s, i) => s + i.amount, 0);
  if (!items.length || total <= 0) return { amount: 0, allocations: items.length, weightedMeanDwellSeconds: null, weightedMedianDwellSeconds: null, maxDwellSeconds: null };
  const mean = items.reduce((s, i) => s + i.amount * i.dwell, 0) / total;
  const sorted = [...items].sort((a, b) => a.dwell - b.dwell);
  let cum = 0, median = sorted[sorted.length - 1].dwell;
  for (const i of sorted) { cum += i.amount; if (cum >= total / 2) { median = i.dwell; break; } }
  return { amount: total, allocations: items.length, weightedMeanDwellSeconds: Math.round(mean), weightedMedianDwellSeconds: Math.round(median), maxDwellSeconds: Math.round(sorted[sorted.length - 1].dwell) };
}

/** Pure: lots and deployments in, the observable-state summary out. */
export function summariseCapital(lots: LotRow[], deployments: DeploymentRow[], now: Date = new Date()): CapitalObservation {
  const buckets: Record<CapitalState, { amount: number; dwell: number }[]> = { idle: [], committed: [], circulating: [], deployed: [], withdrawn: [], unclassified: [] };
  let reversedAmount = 0, reversedCount = 0;
  for (const lot of lots) {
    if (Number(lot.remaining_amount) > 0) buckets.idle.push({ amount: Number(lot.remaining_amount), dwell: Math.max(0, (now.getTime() - new Date(lot.credited_at).getTime()) / 1000) });
  }
  for (const d of deployments) {
    const reversed = String(d.destination_classification).endsWith("_reversed") || d.transaction_status === "reversed";
    if (reversed) { reversedAmount += Number(d.amount_allocated); reversedCount++; continue; }
    buckets[STATE_OF[d.destination_classification] ?? "unclassified"].push({ amount: Number(d.amount_allocated), dwell: Number(d.dwell_time_seconds) });
  }
  const states = Object.fromEntries((Object.keys(buckets) as CapitalState[]).map(k => [k, summarise(buckets[k])])) as Record<CapitalState, StateSummary>;
  const leaving = (["committed", "circulating", "deployed", "withdrawn", "unclassified"] as CapitalState[]).reduce((s, k) => s + states[k].amount, 0);
  return {
    asOf: now.toISOString(), states, reversedExcluded: { amount: reversedAmount, allocations: reversedCount },
    totals: { creditedIn: lots.reduce((s, l) => s + Number(l.original_amount), 0), idle: states.idle.amount, observedLeaving: leaving },
    evidence: { lots: lots.length, deployments: deployments.length },
    sufficient: lots.length >= MIN_LOTS,
    notes: [
      "Dwell time is a FIFO allocation (oldest credit assigned to a debit first), not tracing of particular money.",
      "The origin of a credit is its transaction type only; whose money it was is not established.",
      "Stationary capital is not assumed to be unproductive and no yield is implied; a withdrawal is not judged.",
      ...(lots.length < MIN_LOTS ? [`insufficient evidence: ${lots.length} credit(s), ${MIN_LOTS} needed`] : []),
    ],
  };
}

const PAGE = 1000;
async function readAll<T>(table: string, cols: string, userId: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).from(table).select(cols).eq("user_id", userId).order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`${table} unreadable: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Reads the existing Capital Intelligence tables (read-only) and observes. A deployment's transaction status is read NOW so a later reversal is respected. */
export async function observeCapital(userId: string, now: Date = new Date()): Promise<CapitalObservation> {
  const lots = await readAll<LotRow>("capital_lots", "id, original_amount, remaining_amount, credited_at, source_classification", userId);
  const deps = await readAll<DeploymentRow & { transaction_id?: string }>("capital_deployments", "id, capital_lot_id, amount_allocated, dwell_time_seconds, destination_classification, deployed_at, transaction_id", userId);
  const ids = [...new Set(deps.map(d => d.transaction_id).filter((x): x is string => !!x))];
  const status = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 150) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).from("transactions").select("id, status").in("id", ids.slice(i, i + 150));
    if (error) throw new Error(`transactions unreadable: ${error.message}`);
    for (const t of (data ?? []) as { id: string; status: string | null }[]) status.set(t.id, t.status);
  }
  return summariseCapital(lots, deps.map(d => ({ ...d, transaction_status: d.transaction_id ? status.get(d.transaction_id) ?? null : null })), now);
}
