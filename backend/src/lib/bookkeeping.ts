import { ingestSystemEvent } from "./systemIntelligence";

// Checked bookkeeping writes (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §15.5).
//
// supabase-js RETURNS a database error instead of throwing it, so `await supabase.from(t).update(...)` with the result ignored looks like a
// success whatever happened. The contribution, Emergency Fund coverage and missed-contribution paths relied on that in places where the write
// matters. This module is the one small, shared way to (1) look at the answer, (2) retry a write that is safe to repeat, and (3) say so loudly
// when it still failed.
//
// WHAT MAY BE RETRIED: only an IDEMPOTENT write, one that sets absolute values or is guarded by a condition on the row's current state, so doing it
// twice leaves the same state as doing it once (marking a transaction successful, releasing a claim that is still ours, setting a status to the value
// that was already decided). It is NEVER used to repeat a money movement, and never to repeat a claim whose outcome is unknown.
//
// WHERE A PERSISTENT FAILURE GOES: the structured log line below and a high-severity system event (system_events_aggregated, the existing
// operational channel read by the Ops dashboard). It does not page: paging needs a canonical notification event, which is a founder decision
// (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §15.6).

type DbAnswer = { error?: { message?: string } | null } | null | undefined | void;

export type CheckedWrite = { ok: boolean; attempts: number; error?: string };

const errorText = (e: unknown): string => (e && typeof e === "object" && "message" in e ? String((e as { message?: unknown }).message) : String(e));

export async function runChecked(write: () => PromiseLike<DbAnswer>, opts: { attempts?: number; delayMs?: number } = {}): Promise<CheckedWrite> {
  const attempts = Math.max(1, opts.attempts ?? 2);
  let last = "";
  for (let i = 1; i <= attempts; i++) {
    try {
      const answer = await write();
      if (!answer || !(answer as { error?: unknown }).error) return { ok: true, attempts: i };
      last = errorText((answer as { error?: unknown }).error);
    } catch (e) {
      last = errorText(e);
    }
    if (i < attempts) await new Promise(r => setTimeout(r, (opts.delayMs ?? 100) * i));
  }
  return { ok: false, attempts, error: last };
}

export type BookkeepingFailure = {
  operation: string;                 // e.g. "contribution.paid_bookkeeping"
  moneyMoved: boolean | "unknown";   // what is known about the money for this operation
  next: "retry_next_run" | "needs_reconciliation";
  detail: string;
  entityType?: string;
  entityId?: string;
  transactionId?: string;
};

/** Structured log + a high-severity system event. Never throws, never blocks the caller. */
export function reportBookkeepingFailure(f: BookkeepingFailure): void {
  console.error(`[BOOKKEEPING_FAILURE] ${JSON.stringify(f)}`);
  ingestSystemEvent({
    event_type: "bookkeeping_write_failed",
    source_layer: 19,
    source_table: f.entityType,
    entity_type: f.entityType ?? "bookkeeping",
    entity_id: f.entityId,
    severity: f.next === "needs_reconciliation" ? "high" : "medium",
    metadata: { operation: f.operation, moneyMoved: f.moneyMoved, next: f.next, detail: f.detail, transactionId: f.transactionId },
  }).catch(e => console.error("[BOOKKEEPING_FAILURE] could not record the system event:", (e as Error).message));
}
