import { describe, it, expect, vi, beforeEach } from "vitest";

// Wave 8: lockout fairness, cancelling never-debited utility holds, second recovery contact. The REAL libraries; SIMULATED: the database (filters applied), Supabase Auth, audit, outcomes.
const h = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, fail: "" as string, user: null as any, audits: [] as any[] }));
vi.mock("../../src/lib/supabase", () => {
  const val = (row: any, col: string) => (col.includes("->>") ? String(row[col.split("->>")[0]]?.[col.split("->>")[1]]) : row[col]);
  const from = (t: string) => {
    const filters: ((r: any) => boolean)[] = []; let patch: any = null;
    const result = () => {
      if (h.fail === t) return { data: null, error: { message: "down" } };
      const found = (h.tables[t] ?? []).filter(r => filters.every(f => f(r)));
      if (patch) found.forEach(r => Object.assign(r, patch));
      return { data: found, error: null };
    };
    const q: any = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      if (m === "maybeSingle") return async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; };
      if (m === "eq") return (c: string, v: unknown) => { filters.push(r => val(r, c) === v); return q; };
      if (m === "in") return (c: string, v: unknown[]) => { filters.push(r => v.includes(val(r, c))); return q; };
      if (m === "gt") return (c: string, v: string) => { filters.push(r => !!val(r, c) && val(r, c) > v); return q; };
      if (m === "update") return (row: any) => { patch = row; return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from, auth: { admin: { getUserById: async () => (h.fail === "auth" ? { data: null, error: { message: "down" } } : { data: { user: h.user }, error: null }) } } } };
});
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: any) => { h.audits.push(a); } }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));

import { protectedByLockout } from "../../src/lib/lockoutProtection";
import { cancelHeldUtilityPayment } from "../../src/lib/heldUtilityCancellation";
import { requireRecoveryContact, recoveryContactRequired } from "../../src/middleware/requireRecoveryContact";

const now = new Date("2026-12-20T05:00:00Z");
const day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
const graceEnded = day(-1);
const kase = (over: Record<string, unknown> = {}) => (h.tables.account_recovery_cases ??= []).push({ user_id: "u", kind: "forgot_pin", status: "pending", opened_at: day(-3), expires_at: day(4), approval_valid_until: null, completed_at: null, applied_at: null, checks: null, ...over });
const locked = () => protectedByLockout("u", graceEnded, now);
beforeEach(() => { h.tables = {}; h.fail = ""; h.audits = []; h.user = null; delete process.env.RECOVERY_CONTACT_REQUIRED; });

describe("lockout fairness", () => {
  it("no recovery case: not protected", async () => { expect(await locked()).toBe(false); });
  it("an open request defers the miss", async () => { kase(); expect(await locked()).toBe(true); });
  it("not if the Login PIN has been proven since the request (not actually locked out)", async () => { kase(); h.tables.auth_session_proofs = [{ user_id: "u", pin_verified_at: day(-2) }]; expect(await locked()).toBe(false); });
  it.each([["rejected", { status: "rejected" }], ["expired", { expires_at: day(-1) }], ["raised after grace had already ended", { opened_at: day(-0.5) }], ["a Transaction PIN case", { kind: "forgot_transaction_pin" }], ["someone else's", { user_id: "x" }]])("not protected: %s", async (_n, over) => { kase(over); expect(await locked()).toBe(false); });
  it("approved and still usable: protected", async () => { kase({ status: "approved", approval_valid_until: day(0.5) }); expect(await locked()).toBe(true); });
  it.each([[-1, true], [-3, true], [-3.1, false]])("restored %s days ago: the 3-day grace runs again (%s)", async (d, expected) => { kase({ status: "completed", opened_at: day(-10), completed_at: day(d), checks: { policy_evidence: {} } }); expect(await locked()).toBe(expected); });
  it("a completed case with no review evidence does not count", async () => { kase({ status: "completed", completed_at: day(-1) }); expect(await locked()).toBe(false); });
  it.each(["account_recovery_cases", "auth_session_proofs"])("unreadable %s throws, so no miss is recorded", async (t) => { kase(); h.fail = t; await expect(locked()).rejects.toThrow(); });
});

describe("cancelling a held utility payment", () => {
  const held = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => { h.tables.transactions = [{ id: "t", status: "pending", transaction_type: "bill", total_amount: 100, metadata: { requiresManualReview: true, manualReviewReason: "large amount", ...meta }, ...over }]; };
  const cancel = () => cancelHeldUtilityPayment("t", "staff", "cannot be released");
  const row = () => h.tables.transactions[0];
  it("closes a never-debited hold, keeping history and who did it", async () => {
    held(); await cancel(); expect(row().status).toBe("failed"); expect(row().metadata).toMatchObject({ cancelledBy: "staff", cancellationBasis: "held_never_debited", manualReviewReason: "large amount" }); expect(h.audits.map((x: any) => x.action)).toEqual(["utility_hold_cancellation_attempted", "utility_hold_cancelled"]);   // FG-25 interim: attempted BEFORE the claim, completed AFTER
  });
  it.each([["a withdrawal", { transaction_type: "withdrawal" }, {}], ["already resolved", { status: "success" }, {}], ["not held", {}, { requiresManualReview: false }], ["money state unknown", {}, { manualReviewReason: "debit_state_unknown" }], ["a failed reversal", {}, { manualReviewReason: "reversal_failed_after_provider_failure" }]])("refuses %s", async (_n, over, meta) => {
    held(over, meta); const before = row().status; await expect(cancel()).rejects.toThrow(/Nothing was changed/); expect(row().status).toBe(before);
  });
  it.each(["ledger_entries", "transaction_attempts"])("refuses when %s exist, or cannot be read", async (t) => {
    held(); h.tables[t] = [{ id: "e", transaction_id: "t" }]; await expect(cancel()).rejects.toThrow(); h.tables[t] = []; h.fail = t; await expect(cancel()).rejects.toThrow(); expect(row().status).toBe("pending");
  });
});

describe("second recovery contact before money features", () => {
  const call = async () => { let status = 200, passed = false; const res: any = { status: (s: number) => { status = s; return res; }, json: () => res }; await requireRecoveryContact({ userId: "u" } as any, res, () => { passed = true; }); return { status, passed }; };
  it("is required in production and when switched on, not otherwise", () => { expect(recoveryContactRequired({ NODE_ENV: "production" })).toBe(true); expect(recoveryContactRequired({ RECOVERY_CONTACT_REQUIRED: "true" })).toBe(true); expect(recoveryContactRequired({ NODE_ENV: "test" })).toBe(false); });
  it("passes when off", async () => { expect((await call()).passed).toBe(true); });
  it.each([["no email", { email: null }], ["the generated address", { email: "2348@chiuba.local", email_confirmed_at: "x" }], ["unconfirmed", { email: "a@b.com" }]])("refuses %s", async (_n, user) => { process.env.RECOVERY_CONTACT_REQUIRED = "true"; h.user = user; expect(await call()).toEqual({ status: 403, passed: false }); });
  it("passes with a confirmed email", async () => { process.env.RECOVERY_CONTACT_REQUIRED = "true"; h.user = { email: "a@b.com", email_confirmed_at: "x" }; expect((await call()).passed).toBe(true); });
  it("fails closed when it cannot check", async () => { process.env.RECOVERY_CONTACT_REQUIRED = "true"; h.fail = "auth"; expect(await call()).toEqual({ status: 503, passed: false }); });
});
