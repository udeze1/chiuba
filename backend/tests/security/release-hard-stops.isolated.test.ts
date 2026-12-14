import { describe, it, expect, vi, beforeEach } from "vitest";

// Held-withdrawal release RE-CHECK (FG-01 / FG-06): see the note above the first describe.
// (mock header reused from held-withdrawal-rejection.isolated.test.ts, extended with an injectable read failure per table and an injectable audit failure)
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, moved: [] as string[], events: [] as any[], audits: [] as any[], afterRead: null as null | (() => void), errTable: "" as string, updateFails: false, sentRefs: [] as string[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  const from = (t: string) => {
    if (h.errTable === t) { const e: any = {}; for (const m of ["select", "eq", "neq", "in", "is", "limit", "order", "gte", "lte", "gt", "lt", "or", "contains"]) e[m] = () => e; e.maybeSingle = async () => ({ data: null, error: { message: "simulated read failure" } }); e.single = e.maybeSingle; e.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "simulated read failure" } }).then(r); return e; }
    const q = h.db.from(t) as any;
    if (t === "transactions") {
      const one = q.maybeSingle; q.maybeSingle = async () => { const r = await one(); h.afterRead?.(); h.afterRead = null; return r; };
      if (h.updateFails) q.update = () => { const f: any = { eq: () => f, select: async () => ({ data: null, error: { message: "write failed" } }) }; return f; };
    }
    return q;
  };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/ledger", () => ({ debitAccount: async () => { h.moved.push("debit"); return { balanceBefore: 100_000, balanceAfter: 50_000 }; } }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 0, ruleId: null }) }));
vi.mock("../../src/lib/treasury", () => ({ lockSettlementReserve: async () => "res-1", releaseSettlementReserve: async () => undefined, triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/outwardPayments", () => ({ callOutwardProvider: async (_id: string, send: () => Promise<unknown>) => ({ kind: "success", result: await send() }), markOutwardPaymentUnknown: async () => undefined }));
vi.mock("../../src/lib/atomicPosting", () => ({ atomicKeys: {}, postReversalCreditResilient: async () => { h.moved.push("reversal"); }, postFeeChargeResilient: async () => { h.moved.push("fee"); } }));
vi.mock("../../src/lib/payments", () => ({ paymentProvider: { name: "mock", nameEnquiry: async () => ({ success: true, accountName: "A Person" }), transfer: async (p: { reference: string }) => { h.moved.push("provider"); h.sentRefs.push(p.reference); return { success: true, reference: p.reference, providerReference: "P1", message: "ok" }; } } }));
vi.mock("../../src/lib/events", async (orig) => ({ ...(await orig<typeof import("../../src/lib/events")>()), emitEvent: async (e: any) => { h.events.push(e); return { id: "ev" }; } }));
vi.mock("../../src/lib/signals", async (orig) => ({ ...(await orig<typeof import("../../src/lib/signals")>()), emitSignal: async () => undefined }));
vi.mock("../../src/lib/outcomes", async (orig) => ({ ...(await orig<typeof import("../../src/lib/outcomes")>()), recordOutcome: async () => undefined }));
vi.mock("../../src/lib/failureAttribution", async (orig) => ({ ...(await orig<typeof import("../../src/lib/failureAttribution")>()), emitSignalIfMemberCaused: async () => undefined }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { if (h.errTable === "audit") throw new Error("audit unavailable"); h.audits.push(a); } }));

import { releaseHeldWithdrawal } from "../../src/lib/withdrawalRelease";

import fs from "node:fs";
import path from "node:path";
import { AML_UNDECIDED_STATUSES } from "../../src/lib/withdrawalReleaseChecks";

const held = () => h.db.rows("transactions").push({ id: "t1", transaction_type: "withdrawal", status: "pending", total_amount: 50_000, initiated_by: "u1", metadata: { requiresManualReview: true, account_id: "a1", bank_code: "999", bank_account_number: "0123456789" } });
const tx = () => h.db.rows("transactions")[0] as { status: string; reference?: string; metadata: Record<string, unknown> };
const cleanCustomer = () => { held(); h.db.rows("accounts").push({ id: "a1", balance: 100_000, owner_id: "u1", account_status: "active" }); h.db.rows("identity_verification").push({ user_id: "u1", selfie_verified: true }); };
beforeEach(() => { h.db.reset(); h.moved = []; h.events = []; h.audits = []; h.afterRead = null; h.updateFails = false; h.sentRefs = []; h.errTable = ""; });
const release = () => releaseHeldWithdrawal("t1", "staff-1");
/** A refusal: the withdrawal is exactly as it was (still held, no claim, no reference, no money moved) and the reason is recorded. */
async function expectRefused(stop: string) {
  await expect(release()).rejects.toThrow(/cannot be released.*stays held and nothing was debited/);
  expect(tx().status).toBe("pending"); expect(tx().metadata.requiresManualReview).toBe(true); expect(tx().metadata.releasedBy).toBeUndefined(); expect(tx().reference).toBeUndefined();
  expect(h.moved).toEqual([]); expect(h.events).toEqual([]);
  expect(h.audits.map(a => a.action)).toEqual(["withdrawal_release_refused"]); expect(h.audits[0].metadata.hardStop).toBe(stop); expect(h.audits[0].entityId).toBe("t1");
}

// Held-withdrawal release RE-CHECK (FG-01 / FG-06; founder-approved 10 December 2026; code only). The REAL lib/withdrawalRelease.ts and lib/withdrawalReleaseChecks.ts over an in-memory database; ledger, provider, fees and treasury are simulated.
// NOT shown: hosted behaviour. NOT provided: the ledger-level frozen-account guard (migration D-MF-35, not applied). The emergency-freeze table is deliberately not read.
describe("no hard stop: the release is unchanged", () => {
  it("a clean, verified, active customer is released exactly as before (debit then provider) with no refusal record", async () => {
    cleanCustomer(); const r = await release(); expect(r.success).toBe(true); expect(h.moved).toEqual(["debit", "provider"]); expect(h.audits.map(a => a.action)).not.toContain("withdrawal_release_refused"); expect(tx().metadata.releasedBy).toBe("staff-1");
  });
  it.each(["cleared", "closed"])("an AML case that is already DECIDED (%s) is not a hard stop", async (st) => { cleanCustomer(); h.db.rows("aml_cases").push({ user_id: "u1", case_status: st }); expect((await release()).success).toBe(true); });
  it("a sanctions screening that found NO match is not a hard stop", async () => { cleanCustomer(); h.db.rows("sanctions_checks").push({ user_id: "u1", result: "no_match" }); expect((await release()).success).toBe(true); });
  it("another customer's hard stops are not applied to this customer", async () => { cleanCustomer(); h.db.rows("sanctions_checks").push({ user_id: "u2", result: "match" }); h.db.rows("fraud_flags").push({ user_id: "u2", flag_type: "sanctions_match" }); h.db.rows("aml_cases").push({ user_id: "u2", case_status: "open" }); h.db.rows("risk_profiles").push({ user_id: "u2", risk_state: "restricted" }); expect((await release()).success).toBe(true); });
  it("two simultaneous releases of a clean withdrawal: still exactly one payment (the claim is unchanged)", async () => {
    cleanCustomer(); const r = await Promise.allSettled([release(), release()]); expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1); expect(h.moved).toEqual(["debit", "provider"]);
  });
});

describe("each current hard stop refuses the release, independently", () => {
  it("risk state restricted", async () => { cleanCustomer(); h.db.rows("risk_profiles").push({ user_id: "u1", risk_state: "restricted" }); await expectRefused("risk_restricted"); });
  it("identity verification (selfie) not complete", async () => { cleanCustomer(); h.db.rows("identity_verification")[0].selfie_verified = false; await expectRefused("liveness_required"); });
  it.each(["frozen", "closed"])("account status %s", async (st) => { cleanCustomer(); h.db.rows("accounts")[0].account_status = st; await expectRefused("account_not_active"); });
  it("an account that does not belong to this customer is not accepted (owner check)", async () => { cleanCustomer(); h.db.rows("accounts")[0].owner_id = "someone-else"; await expectRefused("account_not_active"); });
  it("a KYC / sanctions hold", async () => { cleanCustomer(); h.db.rows("kyc_profiles").push({ user_id: "u1", kyc_tier: 1, kyc_status: "sanctions_review" }); await expectRefused("kyc_hold"); });
  it("a sanctions_match FRAUD FLAG alone blocks the release even though NO sanctions check row exists (screening writes the flag even when its check row could not be saved)", async () => { cleanCustomer(); h.db.rows("fraud_flags").push({ user_id: "u1", flag_type: "sanctions_match" }); expect(h.db.rows("sanctions_checks")).toHaveLength(0); await expectRefused("sanctions_match"); });
  it("a match in BOTH sources blocks, and a fraud flag of another type does NOT", async () => { cleanCustomer(); h.db.rows("fraud_flags").push({ user_id: "u1", flag_type: "velocity" }); expect((await release()).success).toBe(true); });
  it("a match is still seen when ONE source cannot be read but the other holds it (the authoritative function answers true)", async () => { cleanCustomer(); h.db.rows("fraud_flags").push({ user_id: "u1", flag_type: "sanctions_match" }); h.errTable = "sanctions_checks"; await expectRefused("sanctions_match"); });
  it("a recorded sanctions match, even if a later screening found none (a match is sticky)", async () => { cleanCustomer(); h.db.rows("sanctions_checks").push({ user_id: "u1", result: "match" }, { user_id: "u1", result: "no_match" }); await expectRefused("sanctions_match"); });
  it.each(["open", "investigating", "escalated"])("an UNDECIDED AML case (%s) is a hard stop (founder decision 10 December 2026)", async (st) => { cleanCustomer(); h.db.rows("aml_cases").push({ user_id: "u1", case_status: st }); await expectRefused("aml_case_open"); });
});

describe("an unreadable check refuses (fail closed); a refusal can never debit, claim or report success", () => {
  it.each([
    ["risk_profiles", "spendability_unavailable"], ["identity_verification", "spendability_unavailable"], ["accounts", "account_unreadable"],
    ["kyc_profiles", "kyc_unreadable"], ["sanctions_checks", "sanctions_unreadable"], ["fraud_flags", "sanctions_unreadable"], ["aml_cases", "aml_unreadable"],
  ])("%s cannot be read -> %s", async (table, stop) => { cleanCustomer(); h.errTable = table; await expectRefused(stop); });
  it("if the refusal cannot be AUDITED it is still refused (the audit failure never turns a refusal into a release)", async () => {
    cleanCustomer(); h.db.rows("risk_profiles").push({ user_id: "u1", risk_state: "restricted" }); h.errTable = "audit";
    await expect(release()).rejects.toThrow(/cannot be released/); expect(tx().status).toBe("pending"); expect(tx().metadata.requiresManualReview).toBe(true); expect(h.moved).toEqual([]);
  });
  it("a refused release reports no success and can be retried once the stop is gone", async () => {
    cleanCustomer(); h.db.rows("aml_cases").push({ user_id: "u1", case_status: "open" }); await expect(release()).rejects.toThrow(); expect(h.moved).toEqual([]);
    h.db.rows("aml_cases")[0].case_status = "closed"; h.audits = []; const r = await release(); expect(r.success).toBe(true); expect(h.moved).toEqual(["debit", "provider"]);
  });
});

describe("definitions stay in step with the staff AML routes", () => {
  it("the 'undecided' AML statuses equal AML_UNDECIDED in routes/admin.ts (the same definition the case workflow uses)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/admin.ts"), "utf8"); const m = src.match(/const AML_UNDECIDED = \[([^\]]*)\]/); expect(m).not.toBeNull();
    const fromAdmin = m![1].split(",").map(x => x.trim().replace(/"/g, "")).filter(Boolean); expect([...AML_UNDECIDED_STATUSES]).toEqual(fromAdmin);
  });
  it("the re-check and the FG-05 rule use the AUTHORITATIVE function and do not query the sanctions tables themselves (no duplicated logic)", () => {
    for (const f of ["src/lib/withdrawalReleaseChecks.ts", "src/lib/rules.ts"]) { const code = fs.readFileSync(path.join(__dirname, "../../", f), "utf8").replace(/\/\/.*$/gm, ""); expect(code).toMatch(/hasRecordedSanctionsMatch\(userId\)/); expect(code).not.toMatch(/from\("sanctions_checks"\)/); expect(code).not.toMatch(/from\("fraud_flags"\)/); }
  });
  it("the emergency-freeze table is NOT read by the re-check (that freeze is not installed)", () => {
    expect(fs.readFileSync(path.join(__dirname, "../../src/lib/withdrawalReleaseChecks.ts"), "utf8").replace(/\/\/.*$/gm, "")).not.toMatch(/emergency_account_freezes/);
  });
});
