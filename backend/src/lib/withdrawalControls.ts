import { supabase } from "./supabase";

// READ-ONLY detection controls for two gaps the money-movement review left open (D-MF-16 stage 4):
//   1. a withdrawal that SUCCEEDED but whose fee was never charged (or was charged twice, or was recorded successful with no ledger entry);
//   2. a successful outward payment (withdrawal, airtime, data, bill) with no liquidity event, or a duplicated one.
// Nothing here writes. It never creates a fee, never posts a liquidity event and never "corrects" anything: it reports, with the rows, so a person decides.
// A measurement that cannot be completed (a failed read, or more rows than the safety cap) is returned as NOT measured. It is never reported as clean.

export const CONTROL_PAGE = 1000;
export const CONTROL_MAX_EXAMINED = 20_000;
const CHUNK = 150;

type Tx = { id: string; reference: string | null; transaction_type: string; total_amount: number; created_at: string; metadata: Record<string, unknown> | null };
type Measured<T> = ({ measured: true; examined: number } & T) | { measured: false; reason: string };

async function successfulOutward(sinceIso: string, types: string[]): Promise<{ ok: true; rows: Tx[] } | { ok: false; reason: string }> {
  const rows: Tx[] = []; let after: { at: string; id: string } | null = null;
  for (;;) {
    let q = supabase.from("transactions").select("id, reference, transaction_type, total_amount, created_at, metadata").in("transaction_type", types).eq("status", "success").gte("created_at", sinceIso).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(CONTROL_PAGE);
    if (after) q = q.or(`created_at.gt.${after.at},and(created_at.eq.${after.at},id.gt.${after.id})`);
    const { data, error } = await q;
    if (error) return { ok: false, reason: `could not read transactions: ${error.message}` };
    const page = (data ?? []) as Tx[]; rows.push(...page);
    if (rows.length > CONTROL_MAX_EXAMINED) return { ok: false, reason: `more than ${CONTROL_MAX_EXAMINED} successful payments in the window: the whole window could not be examined, so nothing is reported as clean` };
    if (page.length < CONTROL_PAGE) return { ok: true, rows };
    const last = page[page.length - 1]; after = { at: last.created_at, id: last.id };
  }
}
const chunks = <T,>(a: T[]): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += CHUNK) out.push(a.slice(i, i + CHUNK)); return out; };

export type FeeException = { withdrawal: string; transactionId: string; amount: number; feeExpected: number; problem: "fee_missing" | "fee_charged_twice" | "fee_not_posted"; at: string };

/** Successful withdrawals whose recorded fee facts (metadata.feeAmount) say a fee was due: was exactly one fee transaction created and actually posted to the ledger? */
export async function findWithdrawalFeeExceptions(opts: { windowDays?: number; now?: Date } = {}): Promise<Measured<{ withFeeFacts: number; withoutFeeFacts: number; feeDueTotal: number; exceptions: FeeException[] }>> {
  const now = opts.now ?? new Date(); const since = new Date(now.getTime() - (opts.windowDays ?? 14) * 86_400_000).toISOString();
  const r = await successfulOutward(since, ["withdrawal"]); if (!r.ok) return { measured: false, reason: r.reason };
  const due: Array<{ tx: Tx; fee: number }> = []; let without = 0;
  for (const tx of r.rows) {
    const m = tx.metadata ?? {};
    if (!Object.prototype.hasOwnProperty.call(m, "feeAmount")) { without += 1; continue; }     // an older withdrawal that never recorded its fee facts: it cannot be judged, and is counted, not assumed fine
    const fee = Number(m.feeAmount); if (Number.isFinite(fee) && fee > 0) due.push({ tx, fee });
  }
  const feeTx = new Map<string, Array<{ id: string; status: string }>>();
  for (const c of chunks(due.map(d => d.tx.id))) {
    const { data, error } = await supabase.from("transactions").select("id, status, metadata").eq("transaction_type", "fee").in("metadata->>originalTransactionId", c);
    if (error) return { measured: false, reason: `could not read fee transactions: ${error.message}` };
    for (const f of (data ?? []) as Array<{ id: string; status: string; metadata: Record<string, unknown> | null }>) { const k = String(f.metadata?.originalTransactionId ?? ""); (feeTx.get(k) ?? feeTx.set(k, []).get(k)!).push({ id: f.id, status: f.status }); }
  }
  const allFeeIds = [...feeTx.values()].flat().map(f => f.id); const posted = new Set<string>();
  for (const c of chunks(allFeeIds)) {
    const { data, error } = await supabase.from("ledger_entries").select("transaction_id").in("transaction_id", c);
    if (error) return { measured: false, reason: `could not read the ledger for fees: ${error.message}` };
    for (const l of (data ?? []) as Array<{ transaction_id: string }>) posted.add(l.transaction_id);
  }
  const exceptions: FeeException[] = [];
  for (const { tx, fee } of due) {
    const fs = feeTx.get(tx.id) ?? []; const base = { withdrawal: tx.reference ?? tx.id.slice(0, 8), transactionId: tx.id, amount: Number(tx.total_amount), feeExpected: fee, at: tx.created_at };
    if (fs.length === 0) exceptions.push({ ...base, problem: "fee_missing" });
    else if (fs.length > 1) exceptions.push({ ...base, problem: "fee_charged_twice" });
    else if (fs[0].status !== "success" || !posted.has(fs[0].id)) exceptions.push({ ...base, problem: "fee_not_posted" });
  }
  return { measured: true, examined: r.rows.length, withFeeFacts: r.rows.length - without, withoutFeeFacts: without, feeDueTotal: due.reduce((n, d) => n + d.fee, 0), exceptions };
}

export type LiquidityException = { payment: string; transactionId: string; type: string; amount: number; expectedEvent: string; problem: "liquidity_event_missing" | "liquidity_event_duplicated"; at: string };
const EXPECTED_EVENT: Record<string, string> = { withdrawal: "withdrawal_processed", airtime: "utility_payment_processed", data: "utility_payment_processed", bill: "utility_payment_processed" };

/** Successful outward payments that moved money out of the provider float: each must have exactly one matching liquidity event. */
export async function findMissingLiquidityEvents(opts: { windowDays?: number; now?: Date } = {}): Promise<Measured<{ exceptions: LiquidityException[]; missingTotal: number }>> {
  const now = opts.now ?? new Date(); const since = new Date(now.getTime() - (opts.windowDays ?? 14) * 86_400_000).toISOString();
  const r = await successfulOutward(since, Object.keys(EXPECTED_EVENT)); if (!r.ok) return { measured: false, reason: r.reason };
  const seen = new Map<string, string[]>();
  for (const c of chunks(r.rows.map(t => t.id))) {
    const { data, error } = await supabase.from("liquidity_events").select("reference_id, event_type").in("reference_id", c);
    if (error) return { measured: false, reason: `could not read liquidity events: ${error.message}` };
    for (const e of (data ?? []) as Array<{ reference_id: string; event_type: string }>) (seen.get(e.reference_id) ?? seen.set(e.reference_id, []).get(e.reference_id)!).push(e.event_type);
  }
  const exceptions: LiquidityException[] = [];
  for (const tx of r.rows) {
    const expected = EXPECTED_EVENT[tx.transaction_type]; const got = (seen.get(tx.id) ?? []).filter(e => e === expected).length;
    const base = { payment: tx.reference ?? tx.id.slice(0, 8), transactionId: tx.id, type: tx.transaction_type, amount: Number(tx.total_amount), expectedEvent: expected, at: tx.created_at };
    if (got === 0) exceptions.push({ ...base, problem: "liquidity_event_missing" }); else if (got > 1) exceptions.push({ ...base, problem: "liquidity_event_duplicated" });
  }
  return { measured: true, examined: r.rows.length, exceptions, missingTotal: exceptions.filter(e => e.problem === "liquidity_event_missing").reduce((n, e) => n + e.amount, 0) };
}
