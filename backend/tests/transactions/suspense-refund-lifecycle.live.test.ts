import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, mkUser, fund, SUSP, rand } from "../helpers/w0Sql";

// R-01 (Day 106) LIVE test of the corrected suspense refund lifecycle on a DISPOSABLE PostgreSQL (the w0Sql helpers and testDb() refuse anything else): the REAL store, the REAL attempt logging and the REAL database
// function post_suspense_refund_out, with a SCRIPTED provider (synthetic responses: NOT evidence of real VFD behaviour). Chiuba-dev is never touched.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));

import { executeSuspenseRefund, resolveSuspenseRefund, supabaseRefundStore, type RefundInput } from "../../src/lib/suspenseRefund";
import { postSuspenseRefundOut } from "../../src/lib/atomicPosting";

const AMOUNT = 5000;
function scripted(script: Array<"ok" | "fail" | "pending" | "throw"> = ["ok"]) {
  let i = 0; const transfers: string[] = []; const statusAnswers: any[] = [];
  const provider: any = {
    nameEnquiry: async () => ({ success: true, accountName: "T", accountNumber: "1", bankCode: "058" }),
    transfer: async (p: any) => { transfers.push(p.reference); const s = script[Math.min(i++, script.length - 1)];
      if (s === "ok") return { success: true, status: "success", reference: p.reference, providerReference: `PR-${rand()}`, message: "ok" };
      if (s === "fail") return { success: false, status: "failed", reference: p.reference, providerReference: "", message: "declined" };
      if (s === "pending") return { success: false, status: "pending", reference: p.reference, providerReference: "PR-P", message: "queued" };
      throw new Error("timeout"); },
    checkStatus: async () => statusAnswers.shift() ?? { success: false, status: "pending", reference: "", providerReference: "", message: "processing" },
  };
  return { provider, transfers, statusAnswers };
}
type W = { admin: string; susp: string; item: string };
function world(): W {
  const admin = mkUser("rf-admin").user; const susp = SUSP(); const item = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, metadata) values ('${item}', 'SUSP-${rand()}', 'suspense_credit', 'pending', ${AMOUNT}, 'NGN', '{"resolutionStatus":"pending"}'::jsonb)`);
  sql(`select process_ledger_credit('${susp}'::uuid, '${item}'::uuid, ${AMOUNT}, 'staged unmatched credit')`);
  sql(`update transactions set status='success' where id='${item}'`);
  return { admin, susp, item };
}
const input = (w: W, o: Partial<RefundInput> = {}): RefundInput => ({ suspenseTransactionId: w.item, suspenseAccountId: w.susp, amount: AMOUNT, adminId: w.admin, reason: "unmatched credit", bankCode: "058", bankAccountNumber: "0123456789", ...o });
const key = (w: W) => `suspense-refund-${w.item}`;
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const row = (w: W) => sql(`select status||'|'||coalesce(metadata->>'providerOutcome','')||'|'||coalesce(metadata->>'attempt','') from transactions where idempotency_key='${key(w)}'`);
const rowId = (w: W) => sql(`select id from transactions where idempotency_key='${key(w)}'`);
const debits = (w: W) => Number(sql(`select count(*) from ledger_entries where transaction_id=(select id from transactions where idempotency_key='${key(w)}') and entry_type='debit' and account_id='${w.susp}'`));
const entries = (w: W) => Number(sql(`select count(*) from ledger_entries where transaction_id=(select id from transactions where idempotency_key='${key(w)}')`));
const derivable = (a: string) => sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${a}'`) === "true";
const deps = (p: any, extra: Record<string, unknown> = {}) => ({ provider: p, store: supabaseRefundStore(), ...extra });

d("suspense refund lifecycle on a real database", () => {
  it("SUCCESS: intent first, one provider call, then ONE ledger debit of the suspense account and success together; origin admin with the administrator as actor; books derivable", async () => {
    const w = world(); const p = scripted(["ok"]); const before = bal(w.susp);
    const r = await executeSuspenseRefund(deps(p.provider), input(w));
    expect(r.kind).toBe("posted"); expect(p.transfers).toEqual([`SUSREF-${w.item}-1`]);
    expect(row(w)).toBe("success|confirmed_success|1"); expect(debits(w)).toBe(1); expect(entries(w)).toBe(1); expect(bal(w.susp)).toBe(before - AMOUNT);
    expect(sql(`select origin||'|'||actor_id::text from transactions where idempotency_key='${key(w)}'`)).toBe(`admin|${w.admin}`);
    expect(derivable(w.susp)).toBe(true);
  });
  it("PROVIDER FAILURE: no ledger entry and no balance change; row failed; the retry is attempt 2 with a new provider reference and posts once", async () => {
    const w = world(); const p = scripted(["fail", "ok"]); const before = bal(w.susp);
    expect((await executeSuspenseRefund(deps(p.provider), input(w))).kind).toBe("provider_failed");
    expect(row(w)).toBe("failed|confirmed_failure|1"); expect(entries(w)).toBe(0); expect(bal(w.susp)).toBe(before);
    expect((await executeSuspenseRefund(deps(p.provider), input(w))).kind).toBe("posted");
    expect(p.transfers).toEqual([`SUSREF-${w.item}-1`, `SUSREF-${w.item}-2`]); expect(row(w)).toBe("success|confirmed_success|2"); expect(debits(w)).toBe(1); expect(bal(w.susp)).toBe(before - AMOUNT);
  });
  it("AMBIGUOUS (timeout): held with no ledger entry; three repeat requests never resend (one transfer); a definite status answer then posts exactly once", async () => {
    const w = world(); const p = scripted(["throw"]); const before = bal(w.susp);
    expect((await executeSuspenseRefund(deps(p.provider), input(w))).kind).toBe("awaiting_provider_outcome");
    for (let i = 0; i < 3; i++) expect((await executeSuspenseRefund(deps(p.provider), input(w))).kind).toBe("awaiting_provider_outcome");
    expect(p.transfers).toHaveLength(1); expect(row(w)).toBe("pending|unknown|1"); expect(entries(w)).toBe(0); expect(bal(w.susp)).toBe(before);
    p.statusAnswers.push({ success: true, status: "success", reference: "", providerReference: "PR-S", message: "paid" });
    expect((await resolveSuspenseRefund(deps(p.provider), input(w))).kind).toBe("posted");
    expect(p.transfers).toHaveLength(1); expect(debits(w)).toBe(1); expect(bal(w.susp)).toBe(before - AMOUNT); expect(row(w)).toBe("success|confirmed_success|1");
  });
  it("AMBIGUOUS then a definite FAILURE answer: closed as failed, nothing posted, nothing resent", async () => {
    const w = world(); const p = scripted(["pending"]); const before = bal(w.susp);
    expect((await executeSuspenseRefund(deps(p.provider), input(w))).kind).toBe("awaiting_provider_outcome");
    p.statusAnswers.push({ success: false, status: "failed", reference: "", providerReference: "", message: "declined" });
    expect((await resolveSuspenseRefund(deps(p.provider), input(w))).kind).toBe("provider_failed");
    expect(row(w)).toBe("failed|confirmed_failure|1"); expect(entries(w)).toBe(0); expect(bal(w.susp)).toBe(before); expect(p.transfers).toHaveLength(1);
  });
  it("LATE SUCCESS after a recorded failure: flagged for an operator, never auto-posted, never resent", async () => {
    const w = world(); const p = scripted(["fail"]); const before = bal(w.susp);
    await executeSuspenseRefund(deps(p.provider), input(w));
    p.statusAnswers.push({ success: true, status: "success", reference: "", providerReference: "PR-LATE", message: "paid" });
    const r = await resolveSuspenseRefund(deps(p.provider), input(w));
    expect(r).toMatchObject({ kind: "awaiting_provider_outcome", state: "late_success_after_failure" });
    expect(entries(w)).toBe(0); expect(bal(w.susp)).toBe(before); expect(p.transfers).toHaveLength(1);
    expect(sql(`select metadata->>'requiresOperator' from transactions where idempotency_key='${key(w)}'`)).toBe("true");
  });
  it("DUPLICATE and CONCURRENT requests: one provider call, one ledger debit, one success", async () => {
    const w = world(); const p = scripted(["ok"]); const before = bal(w.susp);
    const rs = await Promise.all([1, 2, 3, 4, 5, 6].map(() => executeSuspenseRefund(deps(p.provider), input(w))));
    expect(p.transfers).toHaveLength(1); expect(rs.every((r) => ["posted", "in_progress", "awaiting_provider_outcome"].includes(r.kind))).toBe(true);
    const again = await executeSuspenseRefund(deps(p.provider), input(w));
    expect(again).toMatchObject({ kind: "posted", replay: true });
    expect(debits(w)).toBe(1); expect(entries(w)).toBe(1); expect(bal(w.susp)).toBe(before - AMOUNT); expect(row(w).startsWith("success|")).toBe(true); expect(derivable(w.susp)).toBe(true);
  });
  it("LEDGER POSTING FAILURE after a confirmed provider success: posting_incomplete (never success), no ledger entry yet; the retry posts exactly once and does NOT send again", async () => {
    const w = world(); const p = scripted(["ok"]); const before = bal(w.susp); let first = true;
    const flaky = async (args: Parameters<typeof postSuspenseRefundOut>[0]) => { if (first) { first = false; throw new Error("simulated lost database connection"); } return postSuspenseRefundOut(args); };
    const a = await executeSuspenseRefund(deps(p.provider, { post: flaky }), input(w));
    expect(a.kind).toBe("posting_incomplete"); expect(row(w)).toBe("pending|confirmed_success|1"); expect(entries(w)).toBe(0); expect(bal(w.susp)).toBe(before);
    const b = await executeSuspenseRefund(deps(p.provider, { post: flaky }), input(w));
    expect(b.kind).toBe("posted"); expect(p.transfers).toHaveLength(1); expect(debits(w)).toBe(1); expect(bal(w.susp)).toBe(before - AMOUNT); expect(row(w)).toBe("success|confirmed_success|1");
  });
  it("the database refuses what the application must never do: a direct success insert without a ledger entry (W5 guard), and posting more than the suspense item", async () => {
    const w = world();
    // the fee-like insert guard (migration 20261120130000) is installed on Chiuba-dev; this disposable copy may not have it, so the assertion applies only where the trigger exists
    if (sql("select count(*) from pg_trigger where tgname='trg_transactions_fee_like_insert'") === "1") {
      let refused = false; try { sql(`insert into transactions (reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('SUSREF-X-${rand()}','refund','success',${AMOUNT},'NGN','${w.admin}','suspense-refund-${randomUUID()}','{}')`); } catch { refused = true; }
      expect(refused).toBe(true);
    }
    let over = ""; try { sql(`select * from post_suspense_refund_out('${w.susp}'::uuid,'${w.admin}'::uuid,${AMOUNT + 1},'${key(w)}','x','{}'::jsonb)`); } catch (e) { over = String((e as Error).message); }
    expect(over).toMatch(/exceeds the suspense item/);
  });
});
