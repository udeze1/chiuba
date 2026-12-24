// D-MF-15: a deposit the provider confirmed for a DIFFERENT amount than the one we expected.
//
// Internally it stays exactly as it is (closed `failed`, the confirmed money staged in Suspense, the first provider evidence kept). This module only decides
//   (1) what the CUSTOMER is told ("held for review", never a bare "failed", because real money may have arrived),
//   (2) which internal fields must never reach a customer response, and
//   (3) what staff must prove BEFORE the staged money is released to the customer's wallet.
// Pure functions: no database, no money movement.

type Meta = Record<string, unknown>;
type Verification = { status?: string; reason?: string; requestedAmount?: number; confirmedAmount?: number; providerReference?: string; resolution?: unknown } & Meta;

const verificationOf = (md: unknown): Verification | null => {
  const v = (md as Meta | null | undefined)?.amountVerification;
  return v && typeof v === "object" ? (v as Verification) : null;
};

/** True while a mismatched deposit is waiting for staff: quarantined, and neither released nor refunded yet. */
export function isHeldForAmountReview(tx: { status?: string | null; metadata?: unknown }): boolean {
  if (tx.status !== "failed" && tx.status !== "pending" && tx.status !== "processing") return false;
  const v = verificationOf(tx.metadata);
  return !!v && v.status === "quarantined" && !v.resolution;
}

/** True once staff released or refunded it: the credited deposit (if any) is its own ledger-backed entry, so this row is hidden from the customer's history. */
export function isResolvedAmountReview(tx: { metadata?: unknown }): boolean {
  const v = verificationOf(tx.metadata);
  return !!v && !!v.resolution;
}

export function heldForReviewMessage(md: unknown): string {
  const v = verificationOf(md);
  const confirmed = typeof v?.confirmedAmount === "number" ? v.confirmedAmount : null;
  const asked = typeof v?.requestedAmount === "number" ? v.requestedAmount : null;
  if ((v?.reason === "amount_lower" || v?.reason === "amount_higher") && confirmed !== null && asked !== null) {
    return `Held for review: we received ₦${confirmed.toLocaleString("en-NG")} instead of ₦${asked.toLocaleString("en-NG")}. Our team will confirm it and credit the amount we received.`;
  }
  return "Held for review: the bank confirmation did not state a clear amount. Our team will confirm it before anything is credited.";
}

/** A transaction as a CUSTOMER may see it: the same row, with provider evidence and internal staging pointers removed, plus a display status. */
export function customerSafeTransaction<T extends { status?: string | null; metadata?: unknown }>(tx: T): T & { displayStatus: string; displayMessage?: string } {
  const held = isHeldForAmountReview(tx);
  const md = { ...((tx.metadata as Meta | null) ?? {}) };
  if (md.amountVerification) {
    const v = { ...(md.amountVerification as Verification) };
    delete v.providerEvidence; delete v.providerAmountRaw; delete v.suspenseTransactionId;
    md.amountVerification = v;
  }
  // DR-TL3: actor_id is the administrator for an admin-originated row: it never reaches a customer (origin itself is shown).
  const { actor_id: _actor, ...visible } = tx as T & { actor_id?: string | null; origin?: string | null };
  const safe = (visible.origin === "customer" ? { ...visible, actor_id: _actor } : visible) as T;
  return { ...safe, metadata: md, displayStatus: held ? "held_for_review" : String(tx.status ?? "unknown"), ...(held ? { displayMessage: heldForReviewMessage(tx.metadata) } : {}) };
}

export type ReleaseEvidence = { fundsConfirmed?: boolean; confirmationSource?: string; confirmedAmount?: number };
export type ReleaseCheckInput = {
  suspense: { total_amount: number; currency?: string | null; metadata: unknown; providerReference?: string | null };
  deposit: { id: string; initiated_by: string | null; total_amount: number; currency?: string | null; metadata: unknown } | null;
  destinationUserId: string;
  evidence: ReleaseEvidence;
  providerMock: boolean;
};

/** Everything that must be true before staged mismatch money is released. Returns the list of problems; empty means every check passed. */
export function checkMismatchRelease(i: ReleaseCheckInput): { ok: boolean; problems: string[]; mockEvidence: boolean } {
  const problems: string[] = [];
  const mm = (i.suspense.metadata as Meta | null)?.amountMismatch as { depositTransactionId?: string; confirmedAmount?: number } | undefined;
  if (!mm) return { ok: true, problems: [], mockEvidence: false };                         // not a mismatch item: the ordinary suspense rules apply
  const v = verificationOf(i.deposit?.metadata);
  if (!i.deposit || i.deposit.id !== mm.depositTransactionId) problems.push("the original deposit this money belongs to cannot be found");
  if (!v) problems.push("the original deposit carries no recorded provider confirmation");
  if (i.deposit && i.deposit.initiated_by !== i.destinationUserId) problems.push("the destination is not the customer who made the deposit");
  const confirmed = v?.confirmedAmount;
  if (typeof confirmed !== "number") problems.push("the provider's confirmed amount is not recorded");
  else {
    if (Number(i.suspense.total_amount) !== confirmed) problems.push(`the staged amount ₦${i.suspense.total_amount} is not the provider-confirmed amount ₦${confirmed}`);
    if (typeof i.evidence.confirmedAmount !== "number" || i.evidence.confirmedAmount !== confirmed) problems.push("the amount entered from the provider's own record does not match the confirmed amount");
  }
  if ((i.suspense.currency ?? "NGN") !== "NGN" || (i.deposit?.currency ?? "NGN") !== "NGN") problems.push("the currency is not NGN");
  if (v?.providerReference && i.suspense.providerReference && v.providerReference !== i.suspense.providerReference) problems.push("the provider reference on the staged money differs from the one on the deposit");
  if (i.evidence.fundsConfirmed !== true) problems.push("staff have not confirmed that the funds actually arrived and are available to CHiUBA");
  if (!i.evidence.confirmationSource || i.evidence.confirmationSource.trim().length < 8) problems.push("the source of that confirmation (for example the settlement statement line) is not stated");
  return { ok: problems.length === 0, problems, mockEvidence: i.providerMock };
}
