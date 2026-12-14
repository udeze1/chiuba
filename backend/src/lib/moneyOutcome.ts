import { failTransactionIfNoLedger } from "./ledger";
import { inspectLedgerEntries, flagLedgerStateUnknown, type ExpectedEntry, type PostedEntry } from "./ledgerInspection";

// Deciding what a THROWN ledger call means (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §16).
//
// A money movement that threw has one of three outcomes, and the thrown error alone never decides which:
//   SUCCEEDED   the immutable ledger shows every expected entry for the transaction: the money moved, carry on as if the call had returned.
//   FAILED      the ledger shows NO entry AND the error is a definitive database refusal (the function ran and rolled back): nothing moved.
//   UNKNOWN     anything else (a lost or unreadable answer, a partial or unreadable ledger): keep the claim and the pending transaction, flag it,
//               never repeat the movement, and let lib/groupMoneyReconciliation.ts settle it from the ledger once no statement can still commit.
// This is the rule transfers and withdrawals already follow (lib/ledgerInspection.ts); this file adds the error classification and the verdict
// used by group contributions, payouts and Emergency Fund movements.

export type ErrorClass = "definitive" | "unknown";

/** Messages the ledger wrappers raise ONLY for a refusal the database itself made. */
const DEFINITIVE_MESSAGES = new Set(["Insufficient funds", "Debt already fully repaid"]);

/**
 * PostgreSQL SQLSTATE codes after which a statement may nevertheless have committed (or whose fate is unknowable): connection failures (08),
 * server shutdown or crash (57P01-57P03), system and I/O errors (58, XX), plus PostgREST's own errors (PGRST*), which are not database answers.
 */
const UNKNOWN_CODE = /^(08|58|XX|57P0[123]|PGRST|CG003)/;   // CG003: the transaction is held for manual review because its money state is already unresolved

export function classifyThrownMoneyError(err: unknown): ErrorClass {
  const e = err as { message?: string; dbCode?: string } | null;
  if (e?.message && DEFINITIVE_MESSAGES.has(e.message)) return "definitive";
  const code = e?.dbCode;
  if (!code || !/^[0-9A-Z]{5}$|^PGRST/.test(code)) return "unknown";      // no database code: a timeout, a dropped connection, a gateway error
  return UNKNOWN_CODE.test(code) ? "unknown" : "definitive";               // a coded answer means the function ran and was rolled back (incl. 57014 timeout, 40xxx, 53xxx)
}

export type MoneyVerdict =
  | { kind: "succeeded"; entries: PostedEntry[] }
  | { kind: "failed" }
  | { kind: "unknown"; reason: string };

export async function decideMoneyOutcome(transactionId: string, expected: ExpectedEntry[], err: unknown): Promise<MoneyVerdict> {
  const inspected = await inspectLedgerEntries(transactionId, expected);
  if (inspected.state === "posted") return { kind: "succeeded", entries: inspected.entries };
  if (inspected.state === "partial" || inspected.state === "unreadable") return { kind: "unknown", reason: `ledger ${inspected.state}: ${inspected.detail}` };
  if (classifyThrownMoneyError(err) === "definitive") return { kind: "failed" };
  return { kind: "unknown", reason: `no ledger entry yet, but the answer was lost or unreadable (${(err as Error)?.message ?? "unknown error"}); a statement may still be in flight` };
}

export type CloseOutcome = { kind: "failed" } | { kind: "moved" } | { kind: "already_closed" } | { kind: "error"; error: string };

/**
 * Marks a transaction failed after a confirmed failure verdict, atomically: under the transaction row lock the ledger is read AGAIN, so a delayed
 * statement that committed (or is committing) after the verdict makes this refuse ("moved"). Callers must then treat the outcome as UNKNOWN/posted:
 * keep claims, release nothing, never retry. "already_closed" means another decision (the reconciler) got there first. Retried once on a database error.
 */
export async function closeAsFailedUnlessMoved(transactionId: string): Promise<CloseOutcome> {
  let last = "";
  for (let i = 1; i <= 2; i++) {
    try {
      const r = await failTransactionIfNoLedger(transactionId);
      return r === "failed" ? { kind: "failed" } : r === "has_ledger" ? { kind: "moved" } : { kind: "already_closed" };
    } catch (e) { last = (e as Error)?.message ?? String(e); }
    if (i < 2) await new Promise(r => setTimeout(r, 100));
  }
  return { kind: "error", error: last };
}

export { flagLedgerStateUnknown };
