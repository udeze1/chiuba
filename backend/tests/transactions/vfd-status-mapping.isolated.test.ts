import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { classifyVfdTransferStatus, classifyVfdBillStatus, combineProviderEvidence, compareProviderAmount, type VfdCategory, type VfdReversal } from "../../src/lib/payments/vfdStatus";

// The VFD status mapping is checked against VFD's own table, which is parsed out of docs/VFD_API_REFERENCE.md (section 4) so that the code and the document cannot drift apart silently.
// Nothing here calls VFD. The classifier is pure and not wired into any live path.
const DOC = fs.readFileSync(path.resolve(__dirname, "../../../docs/VFD_API_REFERENCE.md"), "utf8");
const section = DOC.slice(DOC.indexOf("## 4. Transfer status codes"), DOC.indexOf("## 5. Test data"));

type DocRow = { codes: string[]; category: VfdCategory; reversal: string; tsq: boolean };
function expand(cell: string): string[] {
  const out: string[] = [];
  for (const raw of cell.split(",").map(s => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(\d+)\s*[–-]\s*(\d+)$/);
    if (m) for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(String(n).padStart(2, "0"));
    else out.push(raw);
  }
  return out;
}
const rows: DocRow[] = section.split("\n").filter(l => /^\|\s*(null|\d)/.test(l)).map(l => {
  const cells = l.split("|").map(c => c.trim()); // ["", codes, meaning, category, reversal, tsq, ""]
  return { codes: expand(cells[1]), category: cells[3].toLowerCase() as VfdCategory, reversal: cells[4], tsq: /^yes/i.test(cells[5]) };
});
const REVERSAL_MAP: Record<string, VfdReversal | "any_applicable"> = { "No": "not_applicable", "Reversal": "required", "No debit": "not_debited", "No reversal": "none_possible" };
const normCategory = (c: string): VfdCategory => (c === "successful" ? "success" : c) as VfdCategory;

describe("the document table was parsed", () => {
  it("found the rows and a sane number of codes", () => {
    expect(rows.length).toBeGreaterThanOrEqual(25);
    const all = rows.flatMap(r => r.codes);
    for (const must of ["00", "26", "01", "09", "25", "94", "96", "500", "97", "98", "99", "51", "34", "35", "63", "91", "12", "18", "68", "71", "null"]) expect(all, must).toContain(must);
  });
});

describe("every documented transfer code classifies exactly as VFD's table says", () => {
  for (const r of rows) for (const code of r.codes) {
    it(`code ${code}: ${r.category}, reversal "${r.reversal}", TSQ ${r.tsq}`, () => {
      const c = classifyVfdTransferStatus(code === "null" ? null : code);
      expect(c.documented).toBe(true);
      expect(c.category).toBe(normCategory(r.category));
      expect(c.vfdStatusQueryRequired).toBe(r.tsq);
      expect(c.reversal).toBe(REVERSAL_MAP[r.reversal]);
    });
  }
});

describe("rules that hold for every code (properties)", () => {
  const documented = rows.flatMap(r => r.codes).map(c => (c === "null" ? null : c));
  const unknownCodes = ["", "  ", "abc", "100", "10", "04", "11", "19", "20", "999", "0", "success", "OK", undefined as unknown as string];

  it("success only for 00 and 26", () => {
    for (const code of [...documented, ...unknownCodes]) {
      const c = classifyVfdTransferStatus(code as string | null, { fromStatusQuery: true });
      expect(c.outcome === "success", String(code)).toBe(code === "00" || code === "26");
    }
  });
  it("a pending code is never failed, even from a status query", () => {
    for (const code of ["01", "02", "09", "25", "94", "96", "500"]) {
      expect(classifyVfdTransferStatus(code).outcome).toBe("unknown");
      expect(classifyVfdTransferStatus(code, { fromStatusQuery: true }).outcome).toBe("unknown");
      expect(classifyVfdTransferStatus(code).confirmationRequired).toBe(true);
    }
  });
  it("a failed code is NOT acted on straight from the transfer response, and becomes failed only from a status query", () => {
    for (const r of rows.filter(r => normCategory(r.category) === "failed")) for (const code of r.codes) {
      const k = code === "null" ? null : code;
      expect(classifyVfdTransferStatus(k).outcome, `${code} direct`).toBe("unknown");
      expect(classifyVfdTransferStatus(k).reason).toBe("failure_not_yet_confirmed_do_not_reverse");
      expect(classifyVfdTransferStatus(k, { fromStatusQuery: true }).outcome, `${code} via TSQ`).toBe("failed");
    }
  });
  it("undocumented, empty and unexpected codes are unknown (TSQ first, then escalate), never failed or success", () => {
    for (const code of unknownCodes) {
      const c = classifyVfdTransferStatus(code, { fromStatusQuery: true });
      expect(c.outcome, String(code)).toBe("unknown"); expect(c.documented).toBe(false); expect(c.confirmationRequired).toBe(true);
    }
  });
  it("numbers and padded strings do not slip through as other codes", () => {
    expect(classifyVfdTransferStatus(0).outcome).toBe("unknown");          // a bare number 0 is not the documented string "00"
    expect(classifyVfdTransferStatus(" 00 ").outcome).toBe("success");      // whitespace is trimmed, nothing else is guessed
    expect(classifyVfdTransferStatus("00 ").category).toBe("success");
    expect(classifyVfdTransferStatus(26).outcome).toBe("success");   // the number 26 is exactly the documented code "26"
  });
  it("fraud and security declines (34, 35, 63) need a person and are not reversible by VFD", () => {
    for (const code of ["34", "35", "63"]) { const c = classifyVfdTransferStatus(code, { fromStatusQuery: true }); expect(c.needsHuman).toBe(true); expect(c.reversal).toBe("none_possible"); }
    expect(classifyVfdTransferStatus("97").needsHuman).toBe(false);
  });
  it("'transaction exists' (98) and 'duplicate' (94) are never treated as a fresh failure or a fresh success", () => {
    expect(classifyVfdTransferStatus("94").outcome).toBe("unknown");
    expect(classifyVfdTransferStatus("98").outcome).toBe("unknown");
    expect(classifyVfdTransferStatus("98", { fromStatusQuery: true }).reversal).toBe("not_debited");
  });
  it("a timeout (97) is documented as failed-with-reversal but is unknown until a status query says so", () => {
    expect(classifyVfdTransferStatus("97").outcome).toBe("unknown");
    expect(classifyVfdTransferStatus("97", { fromStatusQuery: true }).outcome).toBe("failed");
  });
});

describe("bill status codes: 00 / 09 / 99 / 108", () => {
  it("00 is success, 09 is pending, 99 is failed only after a status query, 108 is unknown", () => {
    expect(classifyVfdBillStatus("00").outcome).toBe("success");
    expect(classifyVfdBillStatus("09").outcome).toBe("unknown");
    expect(classifyVfdBillStatus("09", { fromStatusQuery: true }).outcome).toBe("unknown");
    expect(classifyVfdBillStatus("99").outcome).toBe("unknown");
    expect(classifyVfdBillStatus("99", { fromStatusQuery: true }).outcome).toBe("failed");
    expect(classifyVfdBillStatus("108").outcome).toBe("unknown");
    expect(classifyVfdBillStatus("108", { fromStatusQuery: true }).outcome).toBe("unknown");
  });
  it("who reverses a 99 is unconfirmed, so no reversal is promised", () => { expect(classifyVfdBillStatus("99", { fromStatusQuery: true }).reversal).toBe("unspecified"); });
  it("anything else, including transfer-only codes, is unknown for a bill", () => {
    for (const code of ["26", "01", "97", "", null, "abc"]) expect(classifyVfdBillStatus(code as string | null, { fromStatusQuery: true }).outcome, String(code)).toBe("unknown");
  });
});

describe("contradictory, duplicate and out-of-order evidence", () => {
  const e = (source: "response" | "webhook" | "status_query", outcome: "success" | "failed" | "unknown") => ({ source, outcome });
  it("success and failure together is a dispute: nothing is acted on", () => {
    const v = combineProviderEvidence([e("webhook", "success"), e("status_query", "failed")]);
    expect(v).toMatchObject({ outcome: "unknown", state: "dispute" });
  });
  it("order and repetition do not matter (five identical webhooks equal one; reversed order equals forward order)", () => {
    const a = combineProviderEvidence([e("webhook", "success"), e("webhook", "success"), e("webhook", "success"), e("webhook", "success"), e("webhook", "success")]);
    expect(a).toEqual(combineProviderEvidence([e("webhook", "success")]));
    const seq = [e("response", "unknown"), e("webhook", "failed"), e("status_query", "failed")];
    expect(combineProviderEvidence(seq)).toEqual(combineProviderEvidence([...seq].reverse()));
  });
  it("a failure reported only by a webhook or a response stays unknown; a status query confirms it", () => {
    expect(combineProviderEvidence([e("webhook", "failed")])).toMatchObject({ outcome: "unknown", state: "inconclusive" });
    expect(combineProviderEvidence([e("response", "failed")])).toMatchObject({ outcome: "unknown" });
    expect(combineProviderEvidence([e("webhook", "failed"), e("status_query", "failed")])).toMatchObject({ outcome: "failed", state: "agree" });
  });
  it("a success is accepted from any source; no evidence is unknown, never failed", () => {
    for (const s of ["response", "webhook", "status_query"] as const) expect(combineProviderEvidence([e(s, "success")]).outcome).toBe("success");
    expect(combineProviderEvidence([]).outcome).toBe("unknown");
    expect(combineProviderEvidence([e("response", "unknown"), e("webhook", "unknown")]).outcome).toBe("unknown");
  });
  it("a delayed callback that arrives after a confirmed failure but says success becomes a dispute", () => {
    expect(combineProviderEvidence([e("status_query", "failed"), e("webhook", "success")]).state).toBe("dispute");
  });
});

// ── webhook payloads, exactly as documented (docs/VFD_API_REFERENCE.md section 6) ────────────────────────────────────────────────────────────
import { classifyVfdWebhookPayload } from "../../src/lib/payments/vfdStatus";
import { VFDPaymentProvider } from "../../src/lib/payments/VFDPaymentProvider";

const INWARD = { reference: "uniquevalue-1", amount: "1000", account_number: "1010123498", originator_account_number: "2910292882", originator_account_name: "AZUBUIKE MUSA DELE", originator_bank: "000004", originator_narration: "test", timestamp: "2021-01-11T09:34:55.879Z", transaction_channel: "EFT", session_id: "00001111222233334455" };
const PAYOUT_OK = { status: "00", message: "success", event: "payout.success", data: { reference: "R-1", amount: "1000", account_number: "0123456789", originator_account_number: "1", originator_account_name: "X", originator_bank: "000004", timestamp: "t", session_id: "S1", transfer_type: "intra", charge: "20", batchId: "B1" } };
const PAYOUT_FAIL = { status: "99", message: "failed", event: "payout.failed", data: { reference: "R-2", batchId: "B2" } };

describe("documented webhook shapes", () => {
  it("a settled inward credit is a success with the amount, account and only the originator fields VFD supplies", () => {
    const c = classifyVfdWebhookPayload(INWARD);
    expect(c).toMatchObject({ kind: "inward_credit", reference: "uniquevalue-1", amount: 1000, amountIsWholeNaira: true, accountNumber: "1010123498", preSettlement: false, outcome: "success", reason: "settled_inward_credit" });
    expect(c.originator).toEqual({ accountNumber: "2910292882", accountName: "AZUBUIKE MUSA DELE", bank: "000004", narration: "test" });
  });
  it("a PRE-SETTLEMENT inward credit is never treated as settled", () => {
    const c = classifyVfdWebhookPayload({ ...INWARD, initialCreditRequest: true });
    expect(c).toMatchObject({ preSettlement: true, outcome: "unknown", reason: "pre_settlement_notice_not_settled" });
  });
  it("kobo is flagged (the ledger holds whole naira); a zero, negative or missing amount is not a success", () => {
    expect(classifyVfdWebhookPayload({ ...INWARD, amount: "1000.50" })).toMatchObject({ amount: 1000.5, amountIsWholeNaira: false, outcome: "success" });
    for (const amount of ["0", "-5", "", "abc", undefined, null]) expect(classifyVfdWebhookPayload({ ...INWARD, amount }).outcome, String(amount)).toBe("unknown");
  });
  it("a payout success webhook (event payout.success, status 00, reference inside data) is a success", () => {
    expect(classifyVfdWebhookPayload(PAYOUT_OK)).toMatchObject({ kind: "payout_outcome", reference: "R-1", amount: 1000, reported: "success", outcome: "success", reason: "payout_success" });
  });
  it("a payout FAILURE webhook is reported but stays unknown until a status query confirms it", () => {
    expect(classifyVfdWebhookPayload(PAYOUT_FAIL)).toMatchObject({ kind: "payout_outcome", reference: "R-2", reported: "failed", outcome: "unknown", reason: "payout_failure_reported_confirm_with_status_query" });
  });
  it("contradictions (success event with a failure code, failure event with a success code) are unknown", () => {
    expect(classifyVfdWebhookPayload({ ...PAYOUT_OK, status: "99" })).toMatchObject({ outcome: "unknown", reason: "event_and_status_code_disagree" });
    expect(classifyVfdWebhookPayload({ ...PAYOUT_FAIL, status: "00" })).toMatchObject({ outcome: "unknown", reason: "event_and_status_code_disagree" });
    expect(classifyVfdWebhookPayload({ ...PAYOUT_OK, status: "09" }).outcome).toBe("unknown");     // a pending code with a success event is not success
  });
  it("anything else is unrecognised and unknown, never a default success", () => {
    for (const p of [null, undefined, 5, "x", [], {}, { reference: "r" }, { status: "success", reference: "r" }, { event: "payout.success" }, { event: "payout.success", data: {}, status: "00" }]) {
      expect(classifyVfdWebhookPayload(p as unknown).outcome === "success", JSON.stringify(p)).toBe(false);
    }
    expect(classifyVfdWebhookPayload({ event: "payout.success", data: {}, status: "00" }).reason).toBe("payout_webhook_without_reference");
  });
});

describe("the adapter parser against the documented VFD webhook shapes (G-18 fixed)", () => {
  const parser = new VFDPaymentProvider();
  const parse = (p: unknown) => parser.parseWebhookEvent(Buffer.from(typeof p === "string" ? p : JSON.stringify(p)));

  it("the documented payout SUCCESS webhook is understood: reference from `data`, status success, amount, event name kept", () => {
    expect(parse(PAYOUT_OK)).toMatchObject({ eventType: "payout.success", providerReference: "R-1", status: "success", amount: 1000 });
  });
  it("a payout webhook never carries a destinationAccountNumber (the beneficiary's account is not one of ours), so it can never be taken for money arriving", () => {
    expect(parse(PAYOUT_OK)?.destinationAccountNumber).toBeUndefined();
    expect(parse(PAYOUT_FAIL)?.destinationAccountNumber).toBeUndefined();
  });
  it("the payout FAILURE webhook is reported as failed (the route then confirms it with a status query before any refund)", () => {
    expect(parse(PAYOUT_FAIL)).toMatchObject({ eventType: "payout.failed", providerReference: "R-2", status: "failed" });
  });
  it("contradictory payout payloads are not acted on: pending", () => {
    expect(parse({ ...PAYOUT_OK, status: "99" })?.status).toBe("pending");
    expect(parse({ ...PAYOUT_FAIL, status: "00" })?.status).toBe("pending");
    expect(parse({ ...PAYOUT_OK, status: "09" })?.status).toBe("pending");
  });
  it("a payout webhook with no reference, malformed JSON, or an unknown shape is ignored (null), never a default success", () => {
    expect(parse({ ...PAYOUT_OK, data: {} })).toBeNull();
    expect(parse("{ not json")).toBeNull();
    expect(parse({ event: "payout.success" })).toBeNull();
    expect(parse({})).toBeNull();
    expect(parse([])).toBeNull();
  });
  it("it still understands the settled inward credit (the shape confirmed against VFD's DEV sandbox)", () => {
    expect(parse(INWARD)).toMatchObject({ providerReference: "uniquevalue-1", status: "success", amount: 1000, destinationAccountNumber: "1010123498" });
  });
  it("the PRE-SETTLEMENT inward credit (initialCreditRequest true) is pending, never success: it can never be credited as settled", () => {
    const e = parse({ ...INWARD, initialCreditRequest: true });
    expect(e).toMatchObject({ status: "pending", eventType: "inward_credit_pre_settlement", providerReference: "uniquevalue-1" });
  });
  it("the legacy / mock top-level shapes keep working unchanged", () => {
    expect(parse({ reference: "MOCK-1", status: "success", amount: 500 })).toMatchObject({ providerReference: "MOCK-1", status: "success", amount: 500 });
    expect(parse({ providerReference: "MOCK-2", status: "failed" })).toMatchObject({ providerReference: "MOCK-2", status: "failed" });
    expect(parse({ txnRef: "MOCK-3", status: "processing" })).toMatchObject({ providerReference: "MOCK-3", status: "pending" });
  });
});

import { assessConfirmedAmount } from "../../src/lib/payments/vfdStatus";
describe("assessConfirmedAmount (G-17): only an exact match is accepted", () => {
  it("exact match", () => { expect(assessConfirmedAmount(3000, 3000, "3000")).toEqual({ status: "match", confirmed: 3000 }); });
  it("lower and higher are refused, with the difference", () => {
    expect(assessConfirmedAmount(3000, 1000, "1000")).toEqual({ status: "lower", confirmed: 1000, difference: -2000 });
    expect(assessConfirmedAmount(3000, 5000, "5000")).toEqual({ status: "higher", confirmed: 5000, difference: 2000 });
  });
  it("kobo is a mismatch, never rounded to a match", () => { expect(assessConfirmedAmount(3000, 3000.5, "3000.50").status).toBe("higher"); expect(assessConfirmedAmount(3000, 2999.5, "2999.50").status).toBe("lower"); });
  it("missing is told apart from malformed", () => {
    for (const raw of [undefined, null, "", "   "]) expect(assessConfirmedAmount(3000, undefined, raw).status, String(raw)).toBe("missing");
    for (const raw of ["abc", "NaN", "12abc", {}, []]) expect(assessConfirmedAmount(3000, undefined, raw).status, JSON.stringify(raw)).toBe("invalid");
  });
  it("zero, negative and non-finite parsed amounts are invalid", () => { for (const n of [0, -1, -3000, Infinity, Number.NaN]) expect(assessConfirmedAmount(3000, n, String(n)).status, String(n)).toBe("invalid"); });
});

describe("amount confirmation", () => {
  it("an equal amount matches; a different, missing or non-numeric amount never does", () => {
    expect(compareProviderAmount(5000, 5000)).toEqual({ match: true, difference: 0 });
    expect(compareProviderAmount(5000, 4000)).toEqual({ match: false, difference: -1000 });
    expect(compareProviderAmount(5000, 6000).difference).toBe(1000);
    expect(compareProviderAmount(5000, null).match).toBe(false);
    expect(compareProviderAmount(5000, undefined).match).toBe(false);
    expect(compareProviderAmount(5000, Number.NaN).match).toBe(false);
  });
});
