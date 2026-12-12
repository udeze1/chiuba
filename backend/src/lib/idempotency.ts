import { v4 as uuidv4 } from "uuid";
import { supabase } from "./supabase";
import { NEW_DEVICE_CAP_DB_MESSAGE, NewDeviceCapExceededError } from "./deviceBinding";
import { DAILY_LIMIT_DB_MESSAGE, DailyLimitExceededError } from "./dailyLimit";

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

  // The new-device cap trigger rejected this insert (CBN: ₦20,000 cumulative
  // external outflow in the first 24h after a device replacement).
  if (error?.message === NEW_DEVICE_CAP_DB_MESSAGE) throw new NewDeviceCapExceededError();
  // The daily-limit reservation trigger refused this insert (a concurrent request used the remaining budget). Same typed refusal as above; the customer gets the daily-limit answer.
  if (error?.message === DAILY_LIMIT_DB_MESSAGE) throw new DailyLimitExceededError((error as { details?: string | null }).details);

  const idempotencyKey = payload.idempotency_key as string | null | undefined;
  if (error?.code === UNIQUE_VIOLATION && idempotencyKey) {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) return { isReplay: true, transaction: replay };
  }

  throw new Error(error?.message ?? "Failed to create transaction record");
}

// ── Rollout plumbing for a future mandatory-idempotency requirement ─────────
//
// Deliberately NOT enforced yet — the mobile app doesn't send a key on every
// money-movement call today, and rejecting those requests now would break
// it. This is the safer staged rollout: keep accepting a client key exactly
// as before (unchanged behavior), but when one is missing, generate a
// server-side key instead of leaving idempotency_key null, and log the gap
// so there's a real, queryable signal for how often the client omits one —
// the evidence needed before flipping this to a hard requirement once a
// versioned/public API surface exists. A server-generated key is prefixed
// distinctly (`srv-`) so a future audit can always tell a client-originated
// key apart from one this function invented.
//
// A generated key does not, by itself, protect against a genuine double-tap
// (two separate requests each get their own fresh generated key) — it never
// pretends to. What it buys today is: every transaction row consistently
// carries a non-null idempotency_key, and real visibility into adoption.
export function resolveIdempotencyKey(params: {
  clientKey: string | null | undefined;
  route: string;
  userId?: string;
}): string {
  const { clientKey, route, userId } = params;
  // transactions.idempotency_key is UNIQUE across every user and a replay is found by key alone, so a client key
  // is namespaced by the authenticated user. Without this, user B sending a key user A already used was told A's
  // transaction "was already processed" (and shown its id and reference), and nothing happened for B. userId
  // comes from the verified JWT and always leads the key, so no client key can reach another user's namespace.
  // (A key stored before this change is not matched by its raw value: only a retry that straddles a deploy is
  // affected.)
  if (typeof clientKey === "string" && clientKey) return userId ? `${userId}:${clientKey}` : clientKey;

  const generated = `srv-${uuidv4()}`;
  console.warn(`[IDEMPOTENCY] missing client idempotency key on ${route} — generated server-side`, { route, userId, generatedKey: generated });
  return generated;
}

// ── Replay response shaping ──────────────────────────────────────────────
//
// Real defect found on re-audit (2026-08-05): every idempotent-replay branch
// across wallet/utilities/groups unconditionally responded `success: true,
// "already processed"` the moment a matching transaction row was found —
// without ever looking at that row's actual status. A transaction genuinely
// left `failed` (provider declined, ledger RPC threw) or still `pending`
// (request crashed between the insert and the money movement) would tell a
// legitimately retrying client "already processed" — a false success on a
// purchase/transfer/withdrawal/contribution that either never happened or
// hasn't happened yet. This is the one shared place that now decides what a
// replay actually means, so every route reports the same real outcome
// instead of assuming the first attempt succeeded.
export type IdempotentReplayResponse = {
  statusCode: number;
  body: {
    success: boolean;
    transactionId: string;
    reference: string | null;
    status: string;
    message: string;
    idempotentReplay: true;
    requiresRetry?: boolean;
  };
};

export function describeIdempotentReplay(replay: IdempotentReplay, operationLabel: string): IdempotentReplayResponse {
  if (replay.status === "success") {
    return {
      statusCode: 200,
      body: { success: true, transactionId: replay.transactionId, reference: replay.reference, status: replay.status, message: `This ${operationLabel} was already processed.`, idempotentReplay: true },
    };
  }
  if (replay.status === "reversed") {
    // The original attempt did not complete and its money was returned. That is not a success, and the customer may
    // submit a NEW request (with a new key) if they still want it.
    return {
      statusCode: 200,
      body: { success: false, transactionId: replay.transactionId, reference: replay.reference, status: replay.status, message: `This ${operationLabel} could not be completed and the money was returned. You can try again as a new request.`, idempotentReplay: true, requiresRetry: true },
    };
  }
  if (replay.status === "failed") {
    return {
      statusCode: 200,
      body: { success: false, transactionId: replay.transactionId, reference: replay.reference, status: replay.status, message: `This ${operationLabel} was already attempted and did not succeed — please submit it again as a new request.`, idempotentReplay: true, requiresRetry: true },
    };
  }
  // pending / processing — the original attempt hasn't resolved yet; not a
  // confirmed success or failure, so don't claim either.
  return {
    statusCode: 202,
    body: { success: true, transactionId: replay.transactionId, reference: replay.reference, status: replay.status, message: `This ${operationLabel} is still processing — please wait a moment before retrying.`, idempotentReplay: true },
  };
}
