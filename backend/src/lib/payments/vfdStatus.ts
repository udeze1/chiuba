// ── VFD status codes -> CHiUBA outcomes (pure; NOT wired into any live path) ─────────────────────────────────────────────────────────
// The real VFD provider is still mock-only (VFDPaymentProvider.ts: every live method is a TODO and VFD_MOCK_MODE stays true). This file is the first piece of
// real-mode logic that needs no provider at all: the documented status codes, turned into the three outcomes the rest of the engine already understands
// (outwardPayments.ts: success / failed / unknown). It calls nothing, reads nothing and changes nothing; wiring it in is gated on decision D-S1-06 and VFD access.
//
// Sources, nothing invented:
//   * transfers: docs/VFD_API_REFERENCE.md section 4 (the full status-code table copied from VFD's documentation)
//   * bills:     docs/VFD_PROVIDER_TRANSACTION_PROTECTION.md section 1 ("00 success, 09 pending, 99 failed, 108 request did not reach VFD (meaning VERBAL)")
//   * the handling rule: VFD's own guide, "FAILED -> run TSQ to confirm -> treat as failed once confirmed; PENDING -> keep polling TSQ; SUCCESS (direct or via TSQ)
//     -> successful; undocumented or unclear -> TSQ first, then escalate". The conservative reading used here (design point 3): CHiUBA debits first, so the only
//     way to lose money is to refund a customer for a payment the provider actually made. A failure is therefore acted on ONLY after a status query confirms it.
//
// Three rules that hold for every input (and are tested as properties):
//   1. a code is "success" only for 00 / 26 (transfers) or 00 (bills);
//   2. a pending, undocumented, missing or contradictory answer is UNKNOWN, never failed;
//   3. a failed answer is "failed" only when it came from a status query; the same code straight from the transfer response is "unknown, confirm first".

export type ChiubaOutcome = "success" | "failed" | "unknown";
export type VfdCategory = "success" | "pending" | "failed" | "unknown";
export type VfdReversal = "required" | "none_possible" | "not_debited" | "not_applicable" | "unspecified";

export type VfdClassification = {
  /** The code as VFD sent it, trimmed; null when absent. */
  code: string | null;
  /** True when the code is in VFD's documented table. */
  documented: boolean;
  /** VFD's own category for the code. */
  category: VfdCategory;
  /** What VFD's table says about reversal (documentation, not an instruction to CHiUBA). */
  reversal: VfdReversal;
  /** VFD's "TSQ required" column. */
  vfdStatusQueryRequired: boolean;
  /** CHiUBA's stricter rule: anything that is not a success must be confirmed with a status query before money is returned. */
  confirmationRequired: boolean;
  /** Fraud / security style declines that VFD will not reverse: a person must look before anything else happens. */
  needsHuman: boolean;
  /** The outcome CHiUBA may act on right now. */
  outcome: ChiubaOutcome;
  reason: string;
};

type Row = { category: VfdCategory; reversal: VfdReversal; tsq: boolean; needsHuman?: boolean };
const R = (category: VfdCategory, reversal: VfdReversal, tsq: boolean, needsHuman = false): Row => ({ category, reversal, tsq, needsHuman });

function range(from: number, to: number): string[] { const out: string[] = []; for (let n = from; n <= to; n++) out.push(String(n).padStart(2, "0")); return out; }

// docs/VFD_API_REFERENCE.md section 4, row by row. The test parses that table and fails if this map and the document ever disagree.
const TRANSFER: Record<string, Row> = {};
const put = (codes: string[], row: Row) => { for (const c of codes) TRANSFER[c] = row; };
put(["00", "26"], R("success", "not_applicable", false));
put(["01", "02", "09", "25", "94", "96", "500"], R("pending", "not_applicable", true));
put(["03", "05", "06", "07", "08", ...range(12, 18), "21", "30", "57", "58", "61", "65", ...range(68, 71), "81", "92", "97"], R("failed", "required", false));
put(["91"], R("failed", "required", true));
put(["34", "35", "63"], R("failed", "none_possible", false, true));
put(["51", "99"], R("failed", "not_debited", false));
put(["98"], R("failed", "not_debited", true));
const NULL_ROW = R("failed", "required", true);   // the documented "null" code: "Failed with reversal", TSQ required

const ABSENT = Symbol("absent");
// null (an explicit JSON null, or the text "null") is VFD's documented "null" code. An ABSENT field, a blank string or anything else that is not a documented code is NOT that row: it is unknown.
const normalise = (code: unknown): string | null | typeof ABSENT => {
  if (code === null) return null;
  if (code === undefined) return ABSENT;
  const s = String(code).trim();
  if (s === "") return ABSENT;
  return s.toLowerCase() === "null" ? null : s;
};

function build(code: string | null, row: Row | undefined, documented: boolean, fromStatusQuery: boolean): VfdClassification {
  if (!row) {
    return { code, documented: false, category: "unknown", reversal: "unspecified", vfdStatusQueryRequired: true, confirmationRequired: true, needsHuman: false, outcome: "unknown", reason: "undocumented_code_confirm_with_status_query_then_escalate" };
  }
  const outcome: ChiubaOutcome = row.category === "success" ? "success" : row.category === "failed" && fromStatusQuery ? "failed" : "unknown";
  const reason = row.category === "success" ? "documented_success"
    : row.category === "pending" ? "pending_poll_status_query"
    : fromStatusQuery ? "failure_confirmed_by_status_query" : "failure_not_yet_confirmed_do_not_reverse";
  return { code, documented, category: row.category, reversal: row.reversal, vfdStatusQueryRequired: row.tsq, confirmationRequired: row.category !== "success", needsHuman: !!row.needsHuman, outcome, reason };
}

/** Classify a transfer status code. `fromStatusQuery` is true only when the code came from VFD's transaction-status query, never from the original transfer response or a webhook. */
export function classifyVfdTransferStatus(code: unknown, opts: { fromStatusQuery?: boolean } = {}): VfdClassification {
  const c = normalise(code);
  if (c === ABSENT) return build(null, undefined, false, !!opts.fromStatusQuery);
  if (c === null) return build(null, NULL_ROW, true, !!opts.fromStatusQuery);
  return build(c, Object.prototype.hasOwnProperty.call(TRANSFER, c) ? TRANSFER[c] : undefined, true, !!opts.fromStatusQuery);
}

// Bills (airtime, data, electricity, TV, betting): VFD documents 00 / 09 / 99 and the verbal 108. There is no TSQ column for bills in the table.
const BILL: Record<string, Row> = {
  "00": R("success", "not_applicable", false),
  "09": R("pending", "not_applicable", true),
  "99": R("failed", "unspecified", true),     // who reverses a 99 is UNCONFIRMED (VFD question Q7): CHiUBA must not assume VFD returns the money
  "108": R("unknown", "unspecified", true),   // "the request did not reach VFD" is a verbal answer (Q9): treated as unknown, never as proof that nothing was sent
};
export function classifyVfdBillStatus(code: unknown, opts: { fromStatusQuery?: boolean } = {}): VfdClassification {
  const c = normalise(code);
  if (c === ABSENT || c === null) return build(null, undefined, false, !!opts.fromStatusQuery);
  return build(c, Object.prototype.hasOwnProperty.call(BILL, c) ? BILL[c] : undefined, true, !!opts.fromStatusQuery);
}

// ── Contradictory or repeated evidence ──────────────────────────────────────────────────────────────────────────────────────────────
export type EvidenceSource = "response" | "webhook" | "status_query";
export type Evidence = { source: EvidenceSource; outcome: ChiubaOutcome };
export type CombinedVerdict = { outcome: ChiubaOutcome; state: "agree" | "dispute" | "inconclusive"; reason: string };

/**
 * Combine everything the provider has said about one payment (the original response, one or more webhooks, status queries).
 * success and failed together is a DISPUTE: nothing is acted on and a person investigates (settlement dispute, same as webhooks.ts). A success is accepted from any source
 * (VFD: "SUCCESS, direct or via TSQ"); a failure only from a status query; everything else stays unknown. Order and repetition do not matter (duplicate and out-of-order callbacks).
 */
export function combineProviderEvidence(items: Evidence[]): CombinedVerdict {
  const success = items.some(i => i.outcome === "success");
  const failed = items.some(i => i.outcome === "failed");
  if (success && failed) return { outcome: "unknown", state: "dispute", reason: "contradictory_provider_evidence_investigate" };
  if (success) return { outcome: "success", state: "agree", reason: "provider_success" };
  if (items.some(i => i.outcome === "failed" && i.source === "status_query")) return { outcome: "failed", state: "agree", reason: "failure_confirmed_by_status_query" };
  if (failed) return { outcome: "unknown", state: "inconclusive", reason: "failure_reported_but_not_confirmed_by_status_query" };
  return { outcome: "unknown", state: "inconclusive", reason: items.length === 0 ? "no_provider_evidence" : "provider_outcome_not_known" };
}

export type AmountAssessment =
  | { status: "match"; confirmed: number }
  | { status: "lower" | "higher"; confirmed: number; difference: number }
  | { status: "missing"; confirmed: null }
  | { status: "invalid"; confirmed: null; raw: unknown };

/**
 * Judge the amount a provider CONFIRMED against the amount CHiUBA expected, before any money is credited or any payment is completed.
 * `parsed` is what the adapter extracted (a finite number or undefined); `raw` is the field exactly as the provider sent it, so a malformed value ("abc", "-5", "") is told apart from an absent one.
 * Only an exact match is accepted. Lower, higher, missing and invalid are all refused: the requested amount is never substituted for what the provider confirmed.
 */
export function assessConfirmedAmount(requested: number, parsed: number | undefined, raw: unknown): AmountAssessment {
  const rawPresent = raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "");
  if (parsed === undefined || parsed === null) return rawPresent ? { status: "invalid", confirmed: null, raw } : { status: "missing", confirmed: null };
  if (!Number.isFinite(parsed) || parsed <= 0) return { status: "invalid", confirmed: null, raw };
  if (parsed === requested) return { status: "match", confirmed: parsed };
  return { status: parsed < requested ? "lower" : "higher", confirmed: parsed, difference: parsed - requested };
}

/** Does a provider amount agree with what CHiUBA asked for? A different amount is never auto-accepted. */
export function compareProviderAmount(requested: number, confirmed: number | null | undefined): { match: boolean; difference: number | null } {
  if (confirmed === null || confirmed === undefined || !Number.isFinite(confirmed)) return { match: false, difference: null };
  return { match: confirmed === requested, difference: confirmed - requested };
}

// ── VFD webhook payloads (documented shapes, docs/VFD_API_REFERENCE.md section 6) ───────────────────────────────────────────────────────────
// Three shapes are documented: the SETTLED inward credit (no status field; account_number + originator_*), the optional PRE-SETTLEMENT inward credit (same plus `initialCreditRequest: true`),
// and the transfer outcome { status: "00", event: "payout.success" | "payout.failed", data: { reference, ... } } whose failure variant carries only `reference` and `batchId`.
// This classifier reads them WITHOUT trusting any of them blindly. Nothing here is wired in (VFDPaymentProvider.parseWebhookEvent is unchanged); it exists so the real-mode adapter can be written against a tested rule.
// Rules: a pre-settlement credit is never "settled"; a payout failure from a webhook is reported but stays unknown until a status query confirms it (same rule as every other failure); contradictory fields are unknown.
export type VfdWebhookKind = "inward_credit" | "payout_outcome" | "unrecognised";
export type VfdWebhookClassification = {
  kind: VfdWebhookKind;
  reference: string | null;
  /** The amount as a finite number, or null. VFD sends numeric strings ("1000"). */
  amount: number | null;
  /** True only for a whole number of naira (the ledger holds whole naira; kobo is staged in Suspense, never rounded). */
  amountIsWholeNaira: boolean;
  accountNumber: string | null;
  sessionId: string | null;
  /** True for the opt-in pre-settlement notice: money has NOT settled. */
  preSettlement: boolean;
  /** Only fields VFD actually supplies. Personal data: mask before storing (audit redaction) and keep within the retention policy. */
  originator: { accountNumber: string | null; accountName: string | null; bank: string | null; narration: string | null } | null;
  /** What the webhook claims, before CHiUBA's policy. */
  reported: ChiubaOutcome;
  /** What CHiUBA may act on from this webhook alone. */
  outcome: ChiubaOutcome;
  reason: string;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const amountOf = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function classifyVfdWebhookPayload(payload: unknown): VfdWebhookClassification {
  const empty = { reference: null, amount: null, amountIsWholeNaira: false, accountNumber: null, sessionId: null, preSettlement: false, originator: null } as const;
  if (!isObj(payload)) return { kind: "unrecognised", ...empty, reported: "unknown", outcome: "unknown", reason: "not_an_object" };

  const ev = typeof payload.event === "string" ? payload.event.toLowerCase() : null;
  if (ev === "payout.success" || ev === "payout.failed") {
    const data = isObj(payload.data) ? payload.data : {};
    const reference = str(data.reference);
    const amount = amountOf(data.amount);
    const codeClass = classifyVfdTransferStatus(payload.status, { fromStatusQuery: false });
    const claimsSuccess = ev === "payout.success";
    // the event name and the status code must agree: success needs 00/26, failure must not carry a success code
    const contradictory = claimsSuccess ? codeClass.category !== "success" : codeClass.category === "success";
    // a webhook that names no reference cannot be matched to any payment, so it proves nothing
    const reported: ChiubaOutcome = contradictory || !reference ? "unknown" : claimsSuccess ? "success" : "failed";
    const outcome: ChiubaOutcome = reported === "success" ? "success" : "unknown";      // a webhook failure is never acted on without a status query
    return { kind: "payout_outcome", reference, amount, amountIsWholeNaira: amount !== null && Number.isInteger(amount), accountNumber: str(data.account_number), sessionId: str(data.session_id), preSettlement: false,
      originator: null, reported, outcome,
      reason: !reference ? "payout_webhook_without_reference" : contradictory ? "event_and_status_code_disagree" : claimsSuccess ? "payout_success" : "payout_failure_reported_confirm_with_status_query" };
  }

  // inward credit: a reference, an amount and the virtual account that was credited; VFD sends no status field for it
  const reference = str(payload.reference);
  const accountNumber = str(payload.account_number);
  if (reference && accountNumber && payload.status === undefined && payload.event === undefined) {
    const amount = amountOf(payload.amount);
    const pre = payload.initialCreditRequest === true;
    const usable = amount !== null && amount > 0;
    return { kind: "inward_credit", reference, amount, amountIsWholeNaira: amount !== null && Number.isInteger(amount), accountNumber, sessionId: str(payload.session_id), preSettlement: pre,
      originator: { accountNumber: str(payload.originator_account_number), accountName: str(payload.originator_account_name), bank: str(payload.originator_bank), narration: str(payload.originator_narration) },
      reported: usable ? "success" : "unknown", outcome: usable && !pre ? "success" : "unknown",
      reason: !usable ? "inward_credit_without_usable_amount" : pre ? "pre_settlement_notice_not_settled" : "settled_inward_credit" };
  }
  return { kind: "unrecognised", ...empty, reference, accountNumber, reported: "unknown", outcome: "unknown", reason: "unrecognised_webhook_shape" };
}
