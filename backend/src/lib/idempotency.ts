import { supabase } from "./supabase";

// transactions.idempotency_key has carried a UNIQUE constraint since it was
// first added, but no money-movement route ever read or wrote it — nothing
// stopped a duplicate network retry or a double-tapped button from creating
// a second real transfer/withdrawal/deposit/contribution/payout. This is the
// one shared check point every such route now calls first.
//
// Client-supplied and optional by design (a route without a key behaves
// exactly as before) — the frontend doesn't generate one yet, so this is the
// backend half of idempotency protection, ready the moment it does.

export type IdempotentReplay = {
  transactionId: string;
  status: string;
  reference: string | null;
};

export async function findIdempotentReplay(idempotencyKey: string | undefined | null): Promise<IdempotentReplay | null> {
  if (!idempotencyKey) return null;

  const { data } = await supabase
    .from("transactions")
    .select("id, status, reference")
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (!data) return null;
  return { transactionId: data.id, status: data.status, reference: data.reference };
}

// Postgres SQLSTATE for unique_violation — PostgREST passes it straight through.
const UNIQUE_VIOLATION = "23505";

export type TransactionInsertResult = {
  isReplay: boolean; // true = another concurrent request won the race; this IS that request's transaction
  transaction: IdempotentReplay;
};

// findIdempotentReplay() is a check, not a lock — two concurrent identical
// requests can both pass it before either has inserted (the whole point of
// "duplicate request" protection is that this happens). The UNIQUE
// constraint on transactions.idempotency_key already stops a second real
// transaction/ledger posting from ever being created; without this wrapper,
// the loser of that race got a raw 23505 surfaced as a generic 500 instead
// of the graceful "already processed" replay every route intends to return.
// Every route that does findIdempotentReplay() then transactions.insert()
// should insert through this instead.
export async function insertIdempotentTransaction(
  payload: Record<string, unknown>
): Promise<TransactionInsertResult> {
  const { data, error } = await supabase
    .from("transactions")
    .insert(payload)
    .select("id, status, reference")
    .single();

  if (!error && data) {
    return { isReplay: false, transaction: { transactionId: data.id, status: data.status, reference: data.reference } };
  }

  const idempotencyKey = payload.idempotency_key as string | null | undefined;
  if (error?.code === UNIQUE_VIOLATION && idempotencyKey) {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) return { isReplay: true, transaction: replay };
  }

  throw new Error(error?.message ?? "Failed to create transaction record");
}
