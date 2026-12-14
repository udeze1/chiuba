import { supabase } from "./supabase";
import { LedgerCallError } from "./ledger";

// OW-92 (Day 70, amended Day 73 W0-A): typed wrappers for the five atomic posting functions of supabase/proposed/20261125100000_atomic_posting_functions_v2.sql (v2 supersedes 20261120120000).
//
// STATUS: ADDITIVE AND NOT YET CALLED BY ANY ROUTE. The functions are NOT installed on Chiuba-dev (the migration awaits founder approval), so no writer uses this module yet; wiring the 11
// frozen writers (docs/.../OW92_DAY20_ATOMIC_POSTING_IMPLEMENTATION_REPORT.md section 5) is a separate, per-family, approved step. Nothing here moves money by itself.
//
// WHY: each function claims a keyed `pending` transaction row, calls the EXISTING ledger posting function and marks the row `success`, all in ONE database transaction, so a "success row
// without a ledger entry" can no longer be left behind by a failure between the three steps. This module only builds the system idempotency keys, calls the function and classifies the answer.
//
// Keys are SYSTEM keys (never client keys, which always look like `<userId>:<key>`); the database refuses anything else (CG042). The patterns below mirror the v2 SQL exactly and are checked against it by
// tests/transactions/atomic-posting-client.isolated.test.ts. For reversals the uuid in the key IS the original transaction (the database refuses a key and an original that disagree, CG042) and a second
// reversal of the same original is refused whatever the key family (CG043).
//
// BALANCE: the database returns NULL balance_after when nothing was posted NOW (replay, finish). That is carried as null and is never converted to 0: a caller that needs the balance must read it from the account.

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp("^" + UUID_PART + "$");

export const ATOMIC_KEY_PATTERNS = {
  fee: new RegExp("^(outward-fee|contribution-fee)-" + UUID_PART + "$"),
  reversalCredit: new RegExp("^(outward-reversal|recovery-reversal)-" + UUID_PART + "$"),
  operatingReversal: new RegExp("^outward-reversal-" + UUID_PART + "$"),
  reward: new RegExp("^referral-reward-" + UUID_PART + "$"),
  feeReversal: new RegExp("^fee-reversal-" + UUID_PART + "$"),
  suspenseRefund: new RegExp("^suspense-refund-" + UUID_PART + "$"),
} as const;

function keyOf(prefix: string, id: string): string {
  if (!UUID.test(id)) throw new Error(`atomic posting key needs a uuid, got a value of length ${String(id).length}`);
  return `${prefix}-${id}`;
}
export const atomicKeys = {
  outwardFee: (withdrawalId: string) => keyOf("outward-fee", withdrawalId),
  contributionFee: (contributionTransactionId: string) => keyOf("contribution-fee", contributionTransactionId),
  outwardReversal: (originalId: string) => keyOf("outward-reversal", originalId),
  recoveryReversal: (originalId: string) => keyOf("recovery-reversal", originalId),
  referralReward: (referralId: string) => keyOf("referral-reward", referralId),
  feeReversal: (feeTransactionId: string) => keyOf("fee-reversal", feeTransactionId),
  suspenseRefund: (suspenseTransactionId: string) => keyOf("suspense-refund", suspenseTransactionId),
};

/** What the database did for this key. `posted`: new transaction posted now. `replay`: already complete, nothing posted again. `finished`: a pending row that already had its ledger entries was completed.
 *  `resumed`: a pending or failed row without entries was posted now. Any other string is passed through so a new database outcome is never silently mapped to success. */
export type AtomicOutcome = "posted" | "replay" | "finished" | "resumed" | (string & {});

/** `balanceAfter` is the account balance after a posting made NOW (outcomes `posted`, `resumed`), and `null` when nothing was posted now (`replay`, `finished`): NULL is never zero. */
export type AtomicPostingResult = { transactionId: string; outcome: AtomicOutcome; balanceAfter: number | null };

/** Database error codes this family raises (see the migration): CG040 key reused for a different request, CG041 inconsistent state (reported, never repaired), CG042 invalid input, key or account,
 *  CG043 the original already has a reversal (or refund) posted. */
export type AtomicPostingCode = "CG040" | "CG041" | "CG042" | "CG043";

export class AtomicPostingError extends LedgerCallError {
  /** Set when the database answered with one of this family's codes: a DEFINITIVE refusal (the function ran and rolled back). Undefined means a lost or unreadable answer: the posting may or may not have happened, retry with the SAME key. */
  atomicCode?: AtomicPostingCode;
  constructor(message: string, source?: { code?: string | null }) {
    super(message, source);
    this.name = "AtomicPostingError";
    const c = source?.code ? String(source.code) : "";
    if (c === "CG040" || c === "CG041" || c === "CG042" || c === "CG043") this.atomicCode = c;
  }
}

async function call(fn: string, args: Record<string, unknown>): Promise<AtomicPostingResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc(fn, args);
  if (error) throw new AtomicPostingError(`${fn} failed: ${error.message}`, error);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.transaction_id || typeof row.outcome !== "string") throw new AtomicPostingError(`${fn} returned no usable result`);
  const raw = row.balance_after;
  let balanceAfter: number | null = null;
  if (raw !== null && raw !== undefined) {
    const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    if (!Number.isFinite(n)) throw new AtomicPostingError(`${fn} returned an unreadable balance`);
    balanceAfter = n;
  } else if (row.outcome === "posted" || row.outcome === "resumed") {
    // a posting made now always has a balance; NULL is legitimate only for replay and finish
    throw new AtomicPostingError(`${fn} reported a new posting without a balance`);
  }
  return { transactionId: String(row.transaction_id), outcome: row.outcome, balanceAfter };
}

type Common = { userId: string; amount: number; key: string; description: string; metadata?: Record<string, unknown>; reference?: string };

/** Fee charge: payer debit + operating credit. Keys: outwardFee / contributionFee (the uuid is the withdrawal / contribution the fee belongs to). */
export function postFeeCharge(p: Common & { payerAccountId: string; operatingAccountId: string }) {
  return call("post_fee_charge", { p_payer_account: p.payerAccountId, p_operating_account: p.operatingAccountId, p_user: p.userId, p_amount: p.amount, p_key: p.key, p_description: p.description, p_metadata: p.metadata ?? {}, p_reference: p.reference ?? null });
}
/** Reversal credit to the customer (one ledger entry). Keys: outwardReversal / recoveryReversal. `originalId` is the transaction being reversed and MUST equal the uuid in the key. */
export function postReversalCredit(p: Common & { accountId: string; originalId: string }) {
  return call("post_reversal_credit", { p_account: p.accountId, p_user: p.userId, p_amount: p.amount, p_key: p.key, p_original: p.originalId, p_description: p.description, p_metadata: p.metadata ?? {}, p_reference: p.reference ?? null });
}
/** Operating-funded credit: type `reversal` (admin reversal, key outwardReversal, `userId` is the acting administrator) or `reward` (referral reward, key referralReward, `userId` is the referrer). */
export function postOperatingCredit(p: Common & { type: "reversal" | "reward"; operatingAccountId: string; recipientAccountId: string }) {
  return call("post_operating_credit", { p_type: p.type, p_operating_account: p.operatingAccountId, p_recipient_account: p.recipientAccountId, p_user: p.userId, p_amount: p.amount, p_key: p.key, p_description: p.description, p_metadata: p.metadata ?? {}, p_reference: p.reference ?? null });
}
/** Fee reversal: payer credit + operating debit. Key: feeReversal (the uuid is the fee transaction). `userId` is the acting administrator. */
export function postFeeReversal(p: Common & { payerAccountId: string; operatingAccountId: string }) {
  return call("post_fee_reversal", { p_payer_account: p.payerAccountId, p_operating_account: p.operatingAccountId, p_user: p.userId, p_amount: p.amount, p_key: p.key, p_description: p.description, p_metadata: p.metadata ?? {}, p_reference: p.reference ?? null });
}
/** How a reversal credit ended. `already_reversed`: the database refused with CG043 because another path (inline, recovery or administrator, any key family, or a legacy keyless reversal) had already credited this original: nothing was posted now and nothing may be. */
export type ReversalCreditResult = { kind: "posted"; transactionId: string; outcome: AtomicOutcome; balanceAfter: number | null } | { kind: "already_reversed" };

/** Anything the DATABASE answered (an error code is present) is a definitive outcome: the function ran and rolled back, so repeating it cannot help. */
export function isDatabaseRefusal(e: unknown): boolean { return e instanceof LedgerCallError && !!e.dbCode; }

/** Posts a reversal credit with the rules of the family-1 writers (W3):
 *   - the SAME key is used for every attempt (never a new key): a lost or unreadable answer (no database code: timeout, dropped connection, gateway error) is retried, and the function replays, finishes or resumes, never posting twice;
 *   - CG043 is reported as `already_reversed` (the original has its credit; the caller reconciles, it does not flag a failure);
 *   - every other answer carrying a database code (CG040, CG041, CG042, CG024 or CG025 from the account guard, anything else) is thrown at once: a definitive refusal the caller must record and flag for manual review, never retried and never swallowed.
 * After the attempts are exhausted the last undecided error is thrown (the caller treats it as "stranded": the original stays debited and the recovery job decides from the ledger). */
export async function postReversalCreditResilient(p: Parameters<typeof postReversalCredit>[0], opts: { attempts?: number; delayMs?: number } = {}): Promise<ReversalCreditResult> {
  const attempts = Math.max(1, opts.attempts ?? 3); const delayMs = opts.delayMs ?? 250; let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await postReversalCredit(p);
      return { kind: "posted", transactionId: r.transactionId, outcome: r.outcome, balanceAfter: r.balanceAfter };
    } catch (e) {
      if (e instanceof AtomicPostingError && e.atomicCode === "CG043") return { kind: "already_reversed" };
      if (isDatabaseRefusal(e)) throw e;
      last = e;
      if (i < attempts - 1 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw last;
}

/** Runs one atomic call and retries ONLY an undecided answer (no database code: lost or unreadable) with the SAME arguments, hence the same key; any database answer is returned or thrown at once. */
async function retrySameKey<T>(run: () => Promise<T>, opts: { attempts?: number; delayMs?: number } = {}): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3); const delayMs = opts.delayMs ?? 250; let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try { return await run(); } catch (e) {
      if (isDatabaseRefusal(e)) throw e;
      last = e;
      if (i < attempts - 1 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw last;
}

/** Fee charge with the same-key retry rule (W3 Family 2). A replay returns balanceAfter null (nothing charged now): the caller keeps the balance it already knew. A database refusal (CG040, CG041, CG042, or the account guard's CG024/CG025) is thrown: the fee is not collected and NO row is left behind (the function rolls back whole). */
export function postFeeChargeResilient(p: Parameters<typeof postFeeCharge>[0], opts: { attempts?: number; delayMs?: number } = {}) { return retrySameKey(() => postFeeCharge(p), opts); }

/** Fee reversal with the same-key retry rule (W3 Family 3). A replay (outcome `replay`, balanceAfter null) means the fee was already reversed; CG043 (a legacy reversal found by the ledger) is thrown as a definitive refusal. */
export function postFeeReversalResilient(p: Parameters<typeof postFeeReversal>[0], opts: { attempts?: number; delayMs?: number } = {}) { return retrySameKey(() => postFeeReversal(p), opts); }

/** Operating-funded credit with the same-key retry rule (W3 Family 3): used by the referral reward and the administrator reversal. Replay is reported through `outcome`; every database refusal is thrown. */
export function postOperatingCreditResilient(p: Parameters<typeof postOperatingCredit>[0], opts: { attempts?: number; delayMs?: number } = {}) { return retrySameKey(() => postOperatingCredit(p), opts); }

/** Suspense refund-out debit. Call ONLY after the provider outcome is confirmed. Key: suspenseRefund (the uuid is the suspense item). */
export function postSuspenseRefundOut(p: Common & { suspenseAccountId: string }) {
  return call("post_suspense_refund_out", { p_suspense_account: p.suspenseAccountId, p_user: p.userId, p_amount: p.amount, p_key: p.key, p_description: p.description, p_metadata: p.metadata ?? {}, p_reference: p.reference ?? null });
}
