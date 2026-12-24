import fs from "node:fs";
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// DAY 99: F-OW-1 correction, verified on the DISPOSABLE database only (refused anywhere else). Day 98 reproduced the defect: a late SUCCESS after the reversal credit was posted ended refunded AND completed.
// Two independent walls are tested: (1) the application refuses (lib/outwardPayments.ts: holdSuccessAfterReversal; the database wall is switched OFF for these tests) and (2) the database refuses
// (proposed migration 20261127100000_outward_no_success_after_reversal, CG034; direct SQL, no application). The migration is installed for the run and removed afterwards. Nothing touches Chiuba-dev.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { resolveOutwardPayment, flagSuccessOnReversedPayment } from "../../src/lib/outwardPayments";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const code = (q: string): string => { try { sql(q); return "OK"; } catch (e) { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String((e as { stderr?: unknown }).stderr ?? e)); return m ? m[1] : "ERR"; } };
// R-01 (Day 107): these two migrations are now TRACKED (supabase/migrations); only their .down files remain in supabase/proposed. Resolve the file from whichever folder holds it.
const here = (f: string) => { const p = path.resolve(__dirname, "../../../supabase/proposed", f); return fs.existsSync(p) ? p : path.resolve(__dirname, "../../../supabase/migrations", f); };
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasFn = (n: string) => Number(sql(`select count(*) from pg_proc where proname='${n}' and pronamespace='public'::regnamespace`)) === 1;
let e5Here = false; let guardHere = false;
beforeAll(() => {
  if (!LOCAL) return;
  if (!hasFn("_atomic_validate_original")) { psqlFile(here("20261126120000_atomic_reversal_original_validation.sql")); e5Here = true; }
  if (!hasFn("guard_no_success_after_reversal")) { psqlFile(here("20261127100000_outward_no_success_after_reversal.sql")); guardHere = true; }
});
afterAll(() => {
  if (!LOCAL) return;
  if (guardHere) psqlFile(here("20261127100000_outward_no_success_after_reversal.down.sql"));
  if (e5Here) psqlFile(here("20261126120000_atomic_reversal_original_validation.down.sql"));
});
afterEach(() => { vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

const AMOUNT = 1000;
const TRG = "trg_transactions_no_success_after_reversal";
const wallOff = () => sql(`alter table public.transactions disable trigger ${TRG}`);
const wallOn = () => sql(`alter table public.transactions enable trigger ${TRG}`);
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const status = (id: string) => sql(`select status from transactions where id='${id}'`);
const credits = (orig: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${orig}' and reference_type='reversal' and entry_type='credit'`));
const debits = (orig: string) => Number(sql(`select count(*) from ledger_entries where transaction_id='${orig}' and entry_type='debit'`));
const feeRows = (orig: string) => Number(sql(`select count(*) from transactions where transaction_type='fee' and metadata->>'originalTransactionId'='${orig}'`));
const meta = (id: string, k: string) => sql(`select coalesce(metadata->'${k}'::text, 'null'::jsonb)::text from transactions where id='${id}'`);
const clearClaim = (tx: string) => sql(`update transactions set metadata = metadata - 'resolutionClaimedAt' where id='${tx}'`);

type W = { user: string; acct: string; tx: string; start: number };
async function original(type = "withdrawal", extra: Record<string, unknown> = {}): Promise<W> {
  const u = await createTestUser(`ls-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const tx = randomUUID();
  const m = { account_id: acct.id, narration: "late success", providerOutcome: "unknown", providerOutcomeUnknownSince: new Date().toISOString(), providerReference: `PR-${tx.slice(0, 8)}`, ...extra };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${tx}', 'LS-${tx.slice(0, 8)}', '${type}', 'pending', ${AMOUNT}, 'NGN', '${u.userId}', '${JSON.stringify(m)}'::jsonb)`);
  await debitAccount({ accountId: acct.id, transactionId: tx, amount: AMOUNT, description: "outward payment", referenceType: type === "withdrawal" ? "withdrawal" : "transaction" });
  return { user: u.userId, acct: acct.id, tx, start: bal(acct.id) };
}
/** the half-done state: the reversal credit is posted (the resolver's own key) but the original was never closed */
const halfDoneReversal = (w: W) => sql(`select outcome from public.post_reversal_credit('${w.acct}'::uuid, '${w.user}'::uuid, ${AMOUNT}, 'outward-reversal-${w.tx}', '${w.tx}'::uuid, 'half done', jsonb_build_object('originalTransactionId', '${w.tx}'))`);
const resolve = (w: W, verdict: "success" | "failed", source: "poller" | "webhook" | "ops" = "webhook") => resolveOutwardPayment({ transactionId: w.tx, verdict, source, actorId: null });

d("F-OW-1 application wall (database wall OFF): a late success after the reversal credit never completes the payment", () => {
  it.each(["withdrawal", "airtime", "data", "bill"])("%s: success after the credit was posted is held for review: still pending/unknown, one credit, one debit, no fee, flagged once, nothing completed", async (type) => {
    wallOff();
    try {
      const w = await original(type); halfDoneReversal(w); const afterCredit = bal(w.acct); expect(afterCredit).toBe(w.start + AMOUNT);
      clearClaim(w.tx);                                                            // stale lease recovery: another resolver may take over
      const r1 = await resolve(w, "success"); expect(r1.result).toBe("held_for_review");
      expect(status(w.tx)).toBe("pending"); expect(meta(w.tx, "providerOutcome")).toBe('"unknown"'); expect(meta(w.tx, "successAfterReversal")).not.toBe("null");
      expect(credits(w.tx)).toBe(1); expect(debits(w.tx)).toBe(1); expect(feeRows(w.tx)).toBe(0); expect(bal(w.acct)).toBe(afterCredit);
      expect(sql(`select count(*) from transactions where id='${w.tx}' and metadata->>'providerOutcome' = 'resolved_success'`)).toBe("0");
      // repeated delivery: reported again, flagged ONCE, still nothing changed
      clearClaim(w.tx);
      const r2 = await resolve(w, "success", "poller"); expect(r2.result).toBe("held_for_review");
      expect(credits(w.tx)).toBe(1); expect(bal(w.acct)).toBe(afterCredit); expect(status(w.tx)).toBe("pending");
      expect(Number(sql(`select count(*) from audit_logs where entity_id='${w.tx}' and action='outward_payment_success_after_reversal'`))).toBe(1);
      // a later DEFINITE failure still closes it as reversed with NO second credit
      clearClaim(w.tx);
      expect(await resolve(w, "failed")).toEqual({ result: "reversed" }); expect(status(w.tx)).toBe("reversed"); expect(credits(w.tx)).toBe(1); expect(bal(w.acct)).toBe(afterCredit);
    } finally { wallOn(); }
  });

  it("concurrent success and failure callbacks on a half-done reversal: never refunded AND completed; one credit", async () => {
    wallOff();
    try {
      const w = await original(); halfDoneReversal(w); clearClaim(w.tx);
      await Promise.all([resolve(w, "success"), resolve(w, "failed", "poller"), resolve(w, "success", "ops")]);
      expect(credits(w.tx)).toBe(1); expect(status(w.tx)).not.toBe("success"); expect(bal(w.acct)).toBe(w.start + AMOUNT);
    } finally { wallOn(); }
  });

  it("flag is recorded for the review queue once: outcome and audit written, not repeated", async () => {
    wallOff();
    try {
      const w = await original(); halfDoneReversal(w); clearClaim(w.tx);
      await resolve(w, "success"); clearClaim(w.tx); await resolve(w, "success");
      expect(Number(sql(`select count(*) from audit_logs where entity_id='${w.tx}' and action='outward_payment_success_after_reversal'`))).toBe(1);
    } finally { wallOn(); }
  });
});

d("F-OW-1 database wall: pending to success is refused once a reversal credit exists (CG034)", () => {
  it("direct SQL (no application): refused with CG034 for all four types; the row, the credit and the balance are untouched", async () => {
    for (const type of ["withdrawal", "airtime", "data", "bill"]) {
      const w = await original(type); halfDoneReversal(w);
      expect(code(`update transactions set status='success' where id='${w.tx}'`)).toBe("CG034");
      expect(status(w.tx)).toBe("pending"); expect(credits(w.tx)).toBe(1); expect(bal(w.acct)).toBe(w.start + AMOUNT);
      expect(code(`update transactions set status='reversed' where id='${w.tx}'`)).toBe("OK");   // closing the half-done reversal stays allowed
      expect(status(w.tx)).toBe("reversed");
    }
  });

  it("through the application with BOTH walls on: success after the credit is held (the application answers first); the database never sees an update", async () => {
    const w = await original(); halfDoneReversal(w); clearClaim(w.tx);
    expect((await resolve(w, "success")).result).toBe("held_for_review"); expect(status(w.tx)).toBe("pending"); expect(credits(w.tx)).toBe(1);
  });

  it("legitimate paths are unchanged: a normal provider success completes (fee once, no credit), a normal confirmed failure reverses exactly once, a second failure verdict adds nothing", async () => {
    const ok = await original(); const r = await resolve(ok, "success"); expect(r.result).toBe("completed"); expect(status(ok.tx)).toBe("success"); expect(credits(ok.tx)).toBe(0); expect(debits(ok.tx)).toBe(1);
    const bad = await original(); expect(await resolve(bad, "failed")).toEqual({ result: "reversed" }); expect(status(bad.tx)).toBe("reversed"); expect(credits(bad.tx)).toBe(1); expect(bal(bad.acct)).toBe(bad.start + AMOUNT);
    clearClaim(bad.tx); expect((await resolve(bad, "failed")).result).toBe("already_resolved"); expect(credits(bad.tx)).toBe(1);
    expect(status(ok.tx)).toBe("success");
  });

  it("a successful original WITHOUT a reversal is never blocked, and a reversed original can never become success (existing CG030 still holds)", async () => {
    const w = await original(); expect(code(`update transactions set status='success' where id='${w.tx}'`)).toBe("OK");
    const v = await original(); halfDoneReversal(v); sql(`update transactions set status='reversed' where id='${v.tx}'`);
    expect(code(`update transactions set status='success' where id='${v.tx}'`)).toMatch(/CG03[04]/);
  });

  it("guard catalog: trigger enabled on public.transactions, function not executable by any API role", () => {
    expect(sql(`select tgenabled::text from pg_trigger where tgname='${TRG}'`)).toBe("O");
    expect(sql(`select has_function_privilege('service_role', oid, 'EXECUTE')::text||has_function_privilege('anon', oid, 'EXECUTE')::text||has_function_privilege('authenticated', oid, 'EXECUTE')::text from pg_proc where proname='guard_no_success_after_reversal'`)).toBe("falsefalsefalse");
  });
});

d("F-TL-1 on real PostgreSQL: a provider success for an already REVERSED payment is flagged exactly once and moves nothing", () => {
  it("reversed state kept; one flag under concurrent callbacks; no ledger, balance or fee change; repeats add nothing", async () => {
    const w = await original(); expect(await resolve(w, "failed")).toEqual({ result: "reversed" });
    const snap = () => JSON.stringify({ st: status(w.tx), cr: credits(w.tx), db: debits(w.tx), bal: bal(w.acct), fee: feeRows(w.tx), ledger: sql("select count(*) from ledger_entries") });
    const before = snap();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => flagSuccessOnReversedPayment({ transactionId: w.tx, providerReference: "PR-late" })));
    expect(rs.filter((r) => r.flagged)).toHaveLength(1);
    expect(snap()).toBe(before); expect(status(w.tx)).toBe("reversed"); expect(meta(w.tx, "successAfterReversal")).not.toBe("null");
    expect((await flagSuccessOnReversedPayment({ transactionId: w.tx })).flagged).toBe(false); expect(snap()).toBe(before);
    expect(Number(sql(`select count(*) from audit_logs where entity_id='${w.tx}' and action='outward_payment_success_after_reversal'`))).toBe(1);
    expect(code(`update transactions set status='success' where id='${w.tx}'`)).toMatch(/CG03[04]/);   // and the database still refuses success on it
  });
  it("a payment that is not reversed, or not an outward type, is never flagged by this path", async () => {
    const w = await original(); expect((await flagSuccessOnReversedPayment({ transactionId: w.tx })).flagged).toBe(false); expect(meta(w.tx, "successAfterReversal")).toBe("null");
  });
});

// DAY 101, F-OW-3 and F-OW-4 on real PostgreSQL (disposable database).
import { updateTransactionMetadata, retryUncollectedOutwardFees } from "../../src/lib/outwardPayments";

async function injectedFeeFailure<T>(w: { acct: string; tx: string }, run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_fee_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected fee failure' using errcode = 'P0001'; end $f$; create trigger ${n} before insert on public.ledger_entries for each row when (NEW.account_id = '${w.acct}'::uuid AND NEW.entry_type::text = 'debit' AND NEW.transaction_id <> '${w.tx}'::uuid) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.ledger_entries; drop function if exists public.${n}();`); }
}
const feeEntries = (orig: string) => Number(sql(`select count(*) from ledger_entries e join transactions f on f.id = e.transaction_id where f.transaction_type = 'fee' and f.metadata->>'originalTransactionId' = '${orig}'`));

d("F-OW-3 on real PostgreSQL: a fee that fails after a CONFIRMED withdrawal", () => {
  it("the withdrawal stays successful, the miss is recorded once, nothing is lost or doubled; later collection is OFF by default and, when switched on, collects exactly once (also under concurrent runs)", async () => {
    delete process.env.OUTWARD_FEE_RETRY_ENABLED;
    const w = await original("withdrawal", { feeAmount: 10 }); const start = bal(w.acct);
    await injectedFeeFailure(w, async () => { expect(await resolve(w, "success")).toEqual({ result: "completed" }); });
    expect(status(w.tx)).toBe("success"); expect(credits(w.tx)).toBe(0); expect(feeEntries(w.tx)).toBe(0); expect(bal(w.acct)).toBe(start);
    expect(JSON.parse(meta(w.tx, "feeCollection"))).toMatchObject({ status: "failed", amount: 10, attempts: 1 });
    expect(Number(sql(`select count(*) from audit_logs where entity_id='${w.tx}' and action='outward_fee_not_collected'`))).toBe(1);
    expect(Number(sql(`select count(*) from system_events_aggregated where event_type='outward_fee_not_collected' and entity_id='${w.tx}'`))).toBe(1);
    expect(await retryUncollectedOutwardFees()).toMatchObject({ collected: 0 });            // OFF by default: no wallet change
    expect(bal(w.acct)).toBe(start);
    process.env.OUTWARD_FEE_RETRY_ENABLED = "true";
    try {
      const rs = await Promise.all([retryUncollectedOutwardFees(), retryUncollectedOutwardFees(), retryUncollectedOutwardFees()]);
      expect(rs.reduce((n, r) => n + r.collected, 0)).toBe(1);
      expect(feeEntries(w.tx)).toBe(2); expect(bal(w.acct)).toBe(start - 10); expect(JSON.parse(meta(w.tx, "feeCollection")).status).toBe("collected"); expect(status(w.tx)).toBe("success");
      await retryUncollectedOutwardFees(); expect(feeEntries(w.tx)).toBe(2); expect(bal(w.acct)).toBe(start - 10);
    } finally { delete process.env.OUTWARD_FEE_RETRY_ENABLED; }
  });
});

d("F-OW-4 on real PostgreSQL: concurrent metadata writers keep every key", () => {
  it("twelve concurrent writers each add their own key; unrelated keys survive; a status flip and a flag written at the same time both survive", async () => {
    const w = await original();
    await Promise.all(Array.from({ length: 12 }, (_, i) => updateTransactionMetadata(w.tx, { [`k${i}`]: i })));
    for (let i = 0; i < 12; i++) expect(sql(`select metadata->>'k${i}' from transactions where id='${w.tx}'`)).toBe(String(i));
    expect(sql(`select metadata->>'narration' from transactions where id='${w.tx}'`)).toBe("late success"); expect(sql(`select metadata->>'providerOutcome' from transactions where id='${w.tx}'`)).toBe("unknown");
    const r = await Promise.all([
      updateTransactionMetadata(w.tx, { providerOutcome: "resolved_failed" }, { onlyStatus: "pending", extra: { status: "reversed" } }),
      updateTransactionMetadata(w.tx, { reviewFlag: true, note: "written at the same moment" }),
      updateTransactionMetadata(w.tx, { another: "flag" }),
    ]);
    expect(r.map((x) => x.updated)).toEqual([true, true, true]);
    expect(sql(`select status || '|' || coalesce(metadata->>'reviewFlag','') || '|' || coalesce(metadata->>'another','') || '|' || coalesce(metadata->>'providerOutcome','') from transactions where id='${w.tx}'`)).toBe("reversed|true|flag|resolved_failed");
  });
  it("a write expecting pending does nothing to a row that is no longer pending", async () => {
    const w = await original(); sql(`update transactions set status='reversed' where id='${w.tx}'`);
    expect(await updateTransactionMetadata(w.tx, { x: 1 }, { onlyStatus: "pending", extra: { status: "success" } })).toEqual({ updated: false });
    expect(status(w.tx)).toBe("reversed"); expect(meta(w.tx, "x")).toBe("null");
  });
});
