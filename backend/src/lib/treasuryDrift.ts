import { supabase } from "./supabase";

/**
 * OW-93 (founder decision, option A): the historical difference between a stored treasury counter and the net of its own liquidity events is an ACCEPTED, DOCUMENTED
 * exception. It is never corrected (no adjustment event, no counter edit). This module is READ-ONLY and answers one question every time it runs: is the difference EXACTLY
 * the accepted one, or has something NEW happened? The accepted amount is never subtracted silently: it is reported on its own line, and any change in it is reported as NEW DRIFT.
 *
 * Invariant: for each treasury account, (stored counter) - (sum of sign(event type) x amount over its events) = K, where K is the accepted constant for that account (0 when none).
 * New counter movement and new event movement are measured against a recorded baseline so a counter-only change and an event-only change are told apart.
 * It never repairs anything. Event types are signed exactly as the writers sign them (CREDIT/DEBIT sets; every other type, including payout_disbursed, moves nothing).
 */
export type AcceptedTreasuryException = { accountId: string; accountType: string; acceptedDifference: number; decision: string; originalCause: "unproven" };

/** Chiuba-dev float account. Recorded 2026-11-28: stored -578,579, derived -563,079, difference -15,500; static since 2026-11-17; cause unproven. Other databases carry no accepted exception. */
export const ACCEPTED_TREASURY_EXCEPTIONS: readonly AcceptedTreasuryException[] = [
  { accountId: "2e738466-3071-41bf-b612-b29550d7a87a", accountType: "float", acceptedDifference: -15500, decision: "OW-93 option A (accepted historical exception, no adjustment, monitoring retained)", originalCause: "unproven" },
];
/** The accepted exceptions' known historical duplicate (event_type, reference_id) pairs: 2026-08-05 duplicate reversal credit. Any other duplicate group is new. */
export const ACCEPTED_DUPLICATE_EVENTS: readonly { eventType: string; referenceId: string }[] = [{ eventType: "reversal_credit", referenceId: "448a4ebe-50bb-4705-8b09-641869fc9355" }];

const CREDIT = new Set(["deposit_received", "reversal_credit", "reserve_funded", "settlement_received", "provider_charge_reversal", "opening_balance", "manual_adjustment_credit"]);
const DEBIT = new Set(["withdrawal_processed", "utility_payment_processed", "reserve_released", "settlement_sent", "provider_charge", "manual_adjustment_debit"]);
export const signOf = (eventType: string): 1 | -1 | 0 => (CREDIT.has(eventType) ? 1 : DEBIT.has(eventType) ? -1 : 0);

export type DriftBaseline = { accountId: string; stored: number; derived: number; recordedAt: string };
export const CHIUBA_DEV_FLOAT_BASELINE: DriftBaseline = { accountId: "2e738466-3071-41bf-b612-b29550d7a87a", stored: -578579, derived: -563079, recordedAt: "2026-11-28" };

export type AccountDrift = {
  accountId: string; accountType: string; stored: number; derived: number; difference: number;
  acceptedDifference: number | null;
  /** difference - accepted (accepted is 0 when none): anything other than 0 is NEW and is never hidden */
  newDrift: number;
  status: "match" | "accepted_exception" | "new_drift";
  sinceBaseline: null | { counterMovement: number; eventMovement: number; unexplained: number };
};
export type TreasuryDriftReport = { measured: boolean; reason?: string; accounts: AccountDrift[]; duplicateEventGroups: { eventType: string; referenceId: string; count: number; accepted: boolean }[]; newDuplicateGroups: number; ok: boolean };

type Db = { from: (t: string) => any };

async function allEvents(db: Db): Promise<{ treasury_account_id: string; event_type: string; amount: number; reference_id: string | null }[]> {
  const out: { treasury_account_id: string; event_type: string; amount: number; reference_id: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("liquidity_events").select("treasury_account_id, event_type, amount, reference_id").order("created_at").order("id").range(from, from + 999);
    if (error) throw new Error(`liquidity_events read failed: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function checkTreasuryDrift(opts: { db?: Db; accepted?: readonly AcceptedTreasuryException[]; acceptedDuplicates?: readonly { eventType: string; referenceId: string }[]; baselines?: readonly DriftBaseline[] } = {}): Promise<TreasuryDriftReport> {
  const db = (opts.db ?? (supabase as unknown as Db));
  const accepted = opts.accepted ?? ACCEPTED_TREASURY_EXCEPTIONS;
  const acceptedDup = opts.acceptedDuplicates ?? ACCEPTED_DUPLICATE_EVENTS;
  const baselines = opts.baselines ?? [CHIUBA_DEV_FLOAT_BASELINE];
  try {
    const acc = await db.from("treasury_accounts").select("id, account_type, balance");
    if (acc.error) return { measured: false, reason: acc.error.message, accounts: [], duplicateEventGroups: [], newDuplicateGroups: 0, ok: false };
    const events = await allEvents(db);
    const net = new Map<string, number>(); const groups = new Map<string, number>();
    for (const e of events) {
      net.set(e.treasury_account_id, (net.get(e.treasury_account_id) ?? 0) + signOf(e.event_type) * Number(e.amount));
      if (e.reference_id) { const k = `${e.event_type}|${e.reference_id}`; groups.set(k, (groups.get(k) ?? 0) + 1); }
    }
    const accounts: AccountDrift[] = (acc.data ?? []).map((a: { id: string; account_type: string; balance: number }) => {
      const stored = Number(a.balance), derived = net.get(a.id) ?? 0, difference = stored - derived;
      const ex = accepted.find(x => x.accountId === a.id);
      const acceptedDifference = ex ? ex.acceptedDifference : null;
      const newDrift = difference - (acceptedDifference ?? 0);
      const b = baselines.find(x => x.accountId === a.id);
      const sinceBaseline = b ? { counterMovement: stored - b.stored, eventMovement: derived - b.derived, unexplained: (stored - b.stored) - (derived - b.derived) } : null;
      const status = newDrift !== 0 ? "new_drift" : acceptedDifference !== null ? "accepted_exception" : "match";
      return { accountId: a.id, accountType: a.account_type, stored, derived, difference, acceptedDifference, newDrift, status, sinceBaseline };
    });
    const duplicateEventGroups = [...groups.entries()].filter(([, n]) => n > 1).map(([k, count]) => {
      const [eventType, referenceId] = k.split("|"); return { eventType, referenceId, count, accepted: acceptedDup.some(x => x.eventType === eventType && x.referenceId === referenceId) };
    });
    const newDuplicateGroups = duplicateEventGroups.filter(g => !g.accepted).length;
    return { measured: true, accounts, duplicateEventGroups, newDuplicateGroups, ok: accounts.every(a => a.status !== "new_drift") && newDuplicateGroups === 0 };
  } catch (e) {
    return { measured: false, reason: (e as Error).message, accounts: [], duplicateEventGroups: [], newDuplicateGroups: 0, ok: false };
  }
}
