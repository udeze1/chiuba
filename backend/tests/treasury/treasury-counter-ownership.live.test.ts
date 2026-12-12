import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { testDb } from "../helpers/targetDb";
import { supabase } from "../../src/lib/supabase";
import { ensureTreasuryAccounts, recordLiquidityEvent, applyTreasuryDelta } from "../../src/lib/treasury";

// OW-70 PHASE 2, counter ownership (Stage 3). Runs ONLY against a disposable database that carries files 20261117130000, 20261118110000, 20261118110500 and the OW-90 migrations.
// It is the phase-2 counterpart of the pre-phase-2 assertions (the atomicity suite's "projection trigger is absent" precondition and the writers-compat "phase 2 must NOT be applied" guard,
// both left unchanged for the pre-phase-2 state). PRISTINE DATABASE REQUIRED: P11 records a permanent opening balance, so run it once per fresh disposable copy (listed in pristine_database_required). It proves that the database trigger is the ONLY thing that moves treasury_accounts.balance and that every event moves it exactly once.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const acct = (t: string) => `(select id from treasury_accounts where account_type='${t}' and status='active' order by created_at limit 1)`;
const counter = (t = "float") => Number(sql(`select balance from treasury_accounts where id=${acct(t)}`));
const derived = (t = "float") => Number(sql(`select public.treasury_float_derived('${t}', now() + interval '1 minute', 'recorded')`));
const gap = (t = "float") => counter(t) - derived(t);
const evCount = () => Number(sql("select count(*) from liquidity_events"));

d("OW-70 phase 2: the database trigger is the single owner of the treasury counter; every event moves it exactly once", () => {
  it("P0 PRECONDITIONS: phase 2 is installed (trigger present, the API credential cannot write the counter), the atomic function and file 8 exist; otherwise nothing below means anything", async () => {
    await ensureTreasuryAccounts();
    expect(sql("select count(*) from pg_trigger where tgname='trg_liquidity_events_apply' and not tgisinternal")).toBe("1");
    expect(sql("select has_column_privilege('service_role','public.treasury_accounts','balance','UPDATE')::text || has_table_privilege('service_role','public.treasury_accounts','UPDATE')::text")).toBe("falsefalse");
    expect(sql("select count(*) from pg_proc where proname in ('apply_treasury_event','treasury_float_derived','liquidity_event_sign')")).toBe("3");
  });

  it("P1 the legacy entry point (recordLiquidityEvent, no reference) records the event AND moves the counter exactly once per event: credit +700, debit -300, neutral payout 0", async () => {
    const g0 = gap(), c0 = counter(), e0 = evCount();
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 700 });
    expect(counter()).toBe(c0 + 700); expect(evCount()).toBe(e0 + 1);
    await recordLiquidityEvent({ eventType: "withdrawal_processed", amount: 300 });
    expect(counter()).toBe(c0 + 400); expect(evCount()).toBe(e0 + 2);
    await recordLiquidityEvent({ eventType: "payout_disbursed", amount: 500 });
    expect(counter()).toBe(c0 + 400); expect(evCount()).toBe(e0 + 3);   // neutral: recorded, no cash moved
    expect(gap()).toBe(g0);                                              // the stored-versus-derived difference did not move by a single naira
  });

  it("P2 reserve and settlement event types move their own account only", async () => {
    const f0 = counter("float"), r0 = counter("reserve"), s0 = counter("settlement");
    await recordLiquidityEvent({ eventType: "reserve_funded", amount: 200 });
    await recordLiquidityEvent({ eventType: "settlement_received", amount: 90 });
    await recordLiquidityEvent({ eventType: "settlement_sent", amount: 40 });
    expect([counter("float") - f0, counter("reserve") - r0, counter("settlement") - s0]).toEqual([0, 200, 50]);
  });

  it("P3 the old compare-and-set writer can no longer touch the counter: it is refused and the counter is unchanged (so a double count is impossible, not merely avoided)", async () => {
    const c0 = counter();
    const id = sql(`select ${acct("float")}`);
    await expect(applyTreasuryDelta(id, 5)).rejects.toThrow(/permission denied/i);
    expect(counter()).toBe(c0);
  });

  it("P4 idempotent replay: the same (event type, reference) applied twice changes the counter once and stores one event", async () => {
    const ref = randomUUID(); const c0 = counter(), e0 = evCount();
    const first = sql(`select applied from public.apply_treasury_event('deposit_received', 125, '${ref}', 'transaction')`);
    const second = sql(`select applied from public.apply_treasury_event('deposit_received', 125, '${ref}', 'transaction')`);
    expect([first, second]).toEqual(["t", "f"]);
    expect(counter()).toBe(c0 + 125); expect(evCount()).toBe(e0 + 1);
    expect(sql(`select count(*) from liquidity_events where reference_id='${ref}'`)).toBe("1");
  });

  it("P5 a refused event is atomic: nothing is stored and the counter does not move (database function and application entry point)", async () => {
    const c0 = counter(), e0 = evCount();
    expect(sqlFails("select * from public.apply_treasury_event('deposit_received', 0, gen_random_uuid(), 'transaction')")).toMatch(/must be positive|22023/);
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 0 });            // the writer logs and returns; it must not throw or half-apply
    await recordLiquidityEvent({ eventType: "deposit_received", amount: -50 });
    expect(counter()).toBe(c0); expect(evCount()).toBe(e0);
  });

  it("P6 rollback: an event applied inside a transaction that is rolled back leaves neither the event nor the counter movement", async () => {
    const c0 = counter(), e0 = evCount();
    sql("begin; select * from public.apply_treasury_event('withdrawal_processed', 999, gen_random_uuid(), 'transaction'); rollback");
    expect(counter()).toBe(c0); expect(evCount()).toBe(e0);
  });

  it("P7 concurrency: 20 concurrent deposits of 10 and 20 concurrent withdrawals of 4 move the counter by exactly +120 and add exactly 40 events; the gap is unchanged", async () => {
    const g0 = gap(), c0 = counter(), e0 = evCount();
    await Promise.all([
      ...Array.from({ length: 20 }, () => recordLiquidityEvent({ eventType: "deposit_received", amount: 10 })),
      ...Array.from({ length: 20 }, () => recordLiquidityEvent({ eventType: "withdrawal_processed", amount: 4 })),
    ]);
    expect(counter() - c0).toBe(120); expect(evCount() - e0).toBe(40); expect(gap()).toBe(g0);
  });

  it("P8 the file-8 write path (record_treasury_event) also moves the counter through the trigger: one event, one movement, replay by idempotency key moves nothing", async () => {
    const c0 = counter(), key = "p8-" + randomUUID(), ref = randomUUID();
    const q = `select public.record_treasury_event('float','deposit_received',60,'${ref}','transaction',NULL,NULL,NULL,NULL,NULL,NULL,'${key}')`;
    const a = sql(q), b = sql(q);
    expect(a).toBe(b); expect(counter()).toBe(c0 + 60);
  });

  it("P10 (OW-85, Stage 4) reversal linkage under phase 2: the linked reversal credit moves the counter ONCE and points at its original; a second reversal, an unequal amount, a reversal of a reversal and a reversal of the wrong kind are refused and leave the counter and the event count unchanged", async () => {
    const tx = randomUUID(); const rtx = randomUUID();
    const w = sql(`select event_id from public.apply_treasury_event('withdrawal_processed', 400, '${tx}', 'transaction')`);
    const c1 = counter(), e1 = evCount();
    const r = sql(`select event_id from public.apply_treasury_event('reversal_credit', 400, '${rtx}', 'transaction', '${w}')`);
    expect(counter()).toBe(c1 + 400); expect(evCount()).toBe(e1 + 1);
    expect(sql(`select reverses_event_id from liquidity_events where id='${r}'`)).toBe(w);
    const c2 = counter(), e2 = evCount();
    // a second reversal of the same original (new reference so the reference index does not decide it): refused by the one-reversal index
    expect(sqlFails(`select * from public.apply_treasury_event('reversal_credit', 400, gen_random_uuid(), 'transaction', '${w}')`)).toMatch(/liquidity_events_one_reversal|duplicate key|23505/);
    // an unequal amount, a reversal of the reversal itself, and a reversal that points at a deposit (wrong kind): refused by the guard (CG031)
    const w2 = sql(`select event_id from public.apply_treasury_event('withdrawal_processed', 100, gen_random_uuid(), 'transaction')`);
    const c3 = counter(), e3 = evCount();
    expect(sqlFails(`select * from public.apply_treasury_event('reversal_credit', 60, gen_random_uuid(), 'transaction', '${w2}')`)).toMatch(/CG031|full amount/);
    expect(sqlFails(`select * from public.apply_treasury_event('reversal_credit', 400, gen_random_uuid(), 'transaction', '${r}')`)).toMatch(/CG031|cannot reverse/);
    expect([counter() - c3, evCount() - e3], "the refused unequal and reversal-of-reversal attempts changed nothing").toEqual([0, 0]);
    const dep = sql(`select event_id from public.apply_treasury_event('deposit_received', 100, gen_random_uuid(), 'transaction')`);
    const c4 = counter(), e4 = evCount();
    expect(sqlFails(`select * from public.apply_treasury_event('reversal_credit', 100, gen_random_uuid(), 'transaction', '${dep}')`)).toMatch(/CG031|cannot reverse/);
    expect([counter() - c4, evCount() - e4]).toEqual([0, 0]);
    expect([c2 - c1 - 400, e2 - e1 - 1, c3 - c2 + 100 /* the w2 withdrawal itself */, e3 - e2 - 1]).toEqual([0, 0, 0, 0]);
  });

  it("P11 (OW-81, Stage 5) opening balance under phase 2: recorded once, evidenced, before every existing event; the counter and the derived total move by the same amount (the difference does NOT change); a duplicate, a late, a future and an unevidenced opening are refused", async () => {
    const g0 = gap("settlement"), c0 = counter("settlement"), e0 = evCount();
    const before = sql(`select to_char(min(coalesce(effective_at, created_at)) - interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from liquidity_events where treasury_account_id=${acct("settlement")}`);
    const mk = (amt: number, eff: string, ev: string, key: string) => `select public.record_treasury_event('settlement','opening_balance',${amt},NULL,'opening',NULL,NULL,${eff},NULL,gen_random_uuid(),${ev},'${key}')`;
    expect(sqlFails(mk(5000, "now() + interval '2 days'", "'OW81-evidence'", "p11-future-" + randomUUID()))).toMatch(/CG031|future/);
    expect(sqlFails(mk(5000, "now()", "'OW81-evidence'", "p11-late-" + randomUUID()))).toMatch(/CG031|BEFORE every existing event/);
    expect(sqlFails(mk(5000, `'${before}'::timestamptz`, "NULL", "p11-noevidence-" + randomUUID()))).toMatch(/liquidity_events_evidenced_types|check constraint/);
    expect([counter("settlement") - c0, evCount() - e0]).toEqual([0, 0]);          // every refusal wrote nothing
    const key = "p11-ok-" + randomUUID();
    const id1 = sql(mk(5000, `'${before}'::timestamptz`, "'OW81-evidence'", key)), id2 = sql(mk(5000, `'${before}'::timestamptz`, "'OW81-evidence'", key));
    expect(id1).toBe(id2);                                                          // replay by key: the same event, nothing more
    expect(counter("settlement") - c0).toBe(5000); expect(evCount() - e0).toBe(1);
    expect(gap("settlement")).toBe(g0);                                             // counter and derived moved together: no new reconciliation difference
    expect(sqlFails(mk(7000, `'${before}'::timestamptz`, "'OW81-evidence'", "p11-second-" + randomUUID()))).toMatch(/liquidity_events_one_opening_per_account|duplicate key|23505|CG031|BEFORE every existing event/);   // refused by the guard (the first opening is already an earlier event) or, as a second line of defence, by the once-per-account index
    expect(counter("settlement") - c0).toBe(5000);
  });

  it("P9 the owner-side trigger is not reachable by an API role: service_role cannot disable it, update the counter directly or edit/delete an event", async () => {
    const c0 = counter();
    for (const q of ["alter table public.liquidity_events disable trigger trg_liquidity_events_apply", "update public.treasury_accounts set balance = 1", "update public.liquidity_events set amount = amount", "delete from public.liquidity_events"]) {
      expect(sqlFails(`set role service_role; ${q}`), q).toMatch(/permission denied|must be owner/i);
    }
    const viaApi = await supabase.from("treasury_accounts").update({ balance: 1 }).eq("account_type", "float");
    expect(viaApi.error?.message ?? "").toMatch(/permission denied/i);
    expect(counter()).toBe(c0);
  });
});
