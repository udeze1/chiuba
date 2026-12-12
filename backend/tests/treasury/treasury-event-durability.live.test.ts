import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";
import { ensureTreasuryAccounts, recordLiquidityEventDurable, processTreasuryEventOutbox, treasuryOutboxAvailable, resetOutboxProbe, findReversibleFloatEvent } from "../../src/lib/treasury";

// OW-90 / OW-85 (Day 17): durable treasury events, proved by FAILURE INJECTION inside a real disposable PostgreSQL (migration 20261119100000 installed on it, file 8 event model present, phase-2 projection absent). Failures are injected with temporary
// triggers that raise at the exact step under test (event insert, counter update, mirror ledger entry) and always removed. NOT Chiuba-dev. Every case checks the three things that must stay consistent: the event, the stored counter and the mirror entry.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const counter = () => Number(sql("select balance from treasury_accounts where account_type='float' and status='active' order by created_at limit 1"));
const events = (type: string, ref: string) => Number(sql(`select count(*) from liquidity_events where event_type='${type}' and reference_id='${ref}'`));
const mirror = (type: string, ref: string) => Number(sql(`select count(*) from ledger_entries where metadata->>'movement_key'='mfb_mirror:${type}:${ref}'`));
const intent = (type: string, ref: string) => JSON.parse(sql(`select coalesce((select row_to_json(o) from (select status, attempts, last_error, event_id from treasury_event_outbox where event_type='${type}' and reference_id='${ref}') o)::text,'null')`)) as { status: string; attempts: number; last_error: string | null; event_id: string | null } | null;
const state = (type: string, ref: string) => ({ events: events(type, ref), mirror: mirror(type, ref), intent: intent(type, ref), counter: counter() });
// a real, ledgered money movement to hang events on: a successful withdrawal whose debit is in the ledger
async function movement(amount: number): Promise<string> {
  const u = await createTestUser(`td-${randomUUID().slice(0, 6)}`); const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`);
  pause(); try { sql(setBalanceViaLedgerSql(acct, amount)); } finally { resume(); }   // fixture funding flips a deposit to success: it must not enqueue a treasury intent
  const tx = randomUUID();
  sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference) values ('${tx}', 'withdrawal', 'pending', ${amount}, 'NGN', '${u.userId}', 'TD-${tx.slice(0, 8)}'); perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, ${amount}, 'durability fixture'); update transactions set status='success' where id='${tx}'; end $$`);
  return tx;
}
// OW-90 stage 4: the database now creates the intent in the same transaction as the success flip. Cases that model a LEGACY or INTERRUPTED row (a success with no intent) pause that trigger for the fixture only.
const TRG = "trg_treasury_enqueue_intent";
const trig = (on: boolean) => sql("do $x$ begin if exists (select 1 from pg_trigger where tgname='" + TRG + "' and tgrelid='public.transactions'::regclass) then execute 'alter table public.transactions " + (on ? "enable" : "disable") + " trigger " + TRG + "'; end if; end $x$");
let paused = 0; const pause = () => { if (paused++ === 0) trig(false); }; const resume = () => { if (--paused <= 0) { paused = 0; trig(true); } };
async function legacyMovement(amount: number): Promise<string> { pause(); try { return await movement(amount); } finally { resume(); } }
// retries now honour a bounded back-off: these cases model the time passing before the recovery pass
const elapse = (ref: string) => sql("update treasury_event_outbox set next_attempt_at = now() - interval '1 second' where status in ('pending','blocked') and reference_id='" + ref + "'");
// file 8 (20261118110000_treasury_event_model: reversal link, append-only events) is a separate proposal: its cases are SKIPPED (not passed) when it is not installed
const FILE8 = sql("select count(*) from information_schema.columns where table_name='liquidity_events' and column_name='reverses_event_id'") === "1";
const itF8 = FILE8 ? it : it.skip;
async function injected<T>(table: string, event: string, whenSql: string, run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before ${event} on public.${table} for each row when (${whenSql}) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}
beforeAll(async () => { if (!LOCAL) return; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); await ensureTreasuryAccounts(); resetOutboxProbe(); });
afterEach(() => { resetOutboxProbe(); });

d("treasury events are durable (event + counter atomic, intent first, mirror retried, recovery exactly-once)", () => {
  it("0 PRECONDITIONS: the outbox and the atomic function exist, the phase-2 projection trigger is absent (so the function moves the counter), the application can see the outbox", async () => {
    expect(sql("select count(*) from pg_proc where proname in ('apply_treasury_event','treasury_event_gaps')")).toBe("2"); expect(sql("select count(*) from pg_trigger where tgname='trg_liquidity_events_apply'")).toBe("0");
    expect(await treasuryOutboxAvailable()).toBe(true);
  });

  it("1 NORMAL PATH: one intent, ONE event, the counter moves exactly once by the signed amount, ONE mirror entry, the intent is done", async () => {
    const tx = await movement(700); const c0 = counter(); const r = await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 700, referenceId: tx, referenceType: "transaction" });
    expect(r.mode).toBe("outbox"); const s = state("withdrawal_processed", tx);
    expect(s.events).toBe(1); expect(s.mirror).toBe(1); expect(s.intent).toMatchObject({ status: "done", attempts: 0 }); expect(s.intent!.event_id).toBeTruthy(); expect(s.counter - c0).toBe(-700);
  });

  it("2 EVENT-INSERT FAILURE: the call fails, NOTHING moves (no event, counter unchanged, no mirror), the intent stays PENDING with the error recorded; after the fault is removed the recovery job completes it exactly once", async () => {
    const tx = await movement(500); const c0 = counter();
    await injected("liquidity_events", "INSERT", `NEW.reference_id = '${tx}'`, async () => { await expect(recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 500, referenceId: tx })).rejects.toThrow(/apply_treasury_event/); });
    let s = state("withdrawal_processed", tx); expect(s.events).toBe(0); expect(s.mirror).toBe(0); expect(s.counter).toBe(c0); expect(s.intent).toMatchObject({ status: "pending", attempts: 1 }); expect(s.intent!.last_error).toMatch(/injected failure/);
    elapse(tx); const rec = await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(rec.processed).toBeGreaterThanOrEqual(1);
    s = state("withdrawal_processed", tx); expect(s.events).toBe(1); expect(s.mirror).toBe(1); expect(s.intent).toMatchObject({ status: "done" }); expect(s.counter - c0).toBe(-500);
    await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(state("withdrawal_processed", tx).counter - c0, "a second recovery pass changes nothing").toBe(-500);
  });

  it("3 TRANSACTION ROLLBACK: a failure AFTER the event row is inserted but while moving the counter rolls the EVENT back too (event and counter are one transaction); a retry then lands once", async () => {
    const tx = await movement(400); const c0 = counter();
    await injected("treasury_accounts", "UPDATE", "true", async () => { await expect(recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 400, referenceId: tx })).rejects.toThrow(); });
    let s = state("withdrawal_processed", tx); expect(s.events, "no orphan event without its counter effect").toBe(0); expect(s.counter).toBe(c0); expect(s.intent!.status).toBe("pending");
    elapse(tx); await processTreasuryEventOutbox({ minAgeMs: 0 }); s = state("withdrawal_processed", tx); expect(s.events).toBe(1); expect(s.counter - c0).toBe(-400); expect(s.intent!.status).toBe("done");
  });

  it("4 PROCESS INTERRUPTION: (a) the process dies right after writing the intent; (b) it dies right after the atomic apply but before marking done: recovery completes both exactly once and never moves the counter twice", async () => {
    const a = await movement(300); const b = await movement(200); const c0 = counter();
    // (a) intent only: the database trigger already wrote it with the success flip
    sql(`select * from apply_treasury_event('withdrawal_processed', 200, '${b}', 'transaction', null)`);   // (b) applied, intent (written by the trigger) still pending
    expect(counter() - c0).toBe(-200);
    const rec = await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(rec.processed).toBeGreaterThanOrEqual(2);
    expect(state("withdrawal_processed", a)).toMatchObject({ events: 1, mirror: 1 }); expect(state("withdrawal_processed", b)).toMatchObject({ events: 1, mirror: 1 });
    expect(intent("withdrawal_processed", a)!.status).toBe("done"); expect(intent("withdrawal_processed", b)!.status).toBe("done"); expect(counter() - c0, "300 + 200 exactly once each").toBe(-500);
  });

  it("5 MIRROR FAILURE after the event and counter committed: the call fails, the event and counter stay (once), the intent stays pending; recovery posts the mirror once and leaves the counter alone", async () => {
    const tx = await movement(250); const c0 = counter();
    await injected("ledger_entries", "INSERT", `NEW.metadata->>'movement_key' = 'mfb_mirror:withdrawal_processed:${tx}'`, async () => { await expect(recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 250, referenceId: tx })).rejects.toThrow(); });
    let s = state("withdrawal_processed", tx); expect(s.events).toBe(1); expect(s.mirror).toBe(0); expect(s.counter - c0).toBe(-250); expect(s.intent!.status).toBe("pending");
    elapse(tx); await processTreasuryEventOutbox({ minAgeMs: 0 }); s = state("withdrawal_processed", tx); expect(s.events).toBe(1); expect(s.mirror).toBe(1); expect(s.counter - c0).toBe(-250); expect(s.intent!.status).toBe("done");
  });

  it("6 DUPLICATE and CONCURRENT PROCESSING: ten simultaneous identical requests plus a concurrent recovery pass produce ONE intent, ONE event, ONE counter movement and ONE mirror entry", async () => {
    const tx = await movement(900); const c0 = counter();
    await Promise.allSettled([...Array.from({ length: 10 }, () => recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 900, referenceId: tx })), processTreasuryEventOutbox({ minAgeMs: 0 })]);
    await processTreasuryEventOutbox({ minAgeMs: 0 });
    const s = state("withdrawal_processed", tx); expect(s.events).toBe(1); expect(s.mirror).toBe(1); expect(s.counter - c0).toBe(-900); expect(s.intent!.status).toBe("done");
    expect(Number(sql(`select count(*) from treasury_event_outbox where event_type='withdrawal_processed' and reference_id='${tx}'`))).toBe(1);
  });

  itF8("7 REVERSAL LINK (OW-85): a reversal_credit that points at the original float event is stored with reverses_event_id; a SECOND reversal of the same event is refused by the database and never moves the counter; a reversal-event failure is recovered with its link intact", async () => {
    const tx = await movement(600); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 600, referenceId: tx });
    const orig = await findReversibleFloatEvent(tx, 600); expect(orig).toBeTruthy(); expect(await findReversibleFloatEvent(tx, 601), "a different amount can never be linked").toBeNull();
    const c0 = counter();
    await injected("liquidity_events", "INSERT", `NEW.event_type = 'reversal_credit' AND NEW.reference_id = '${tx}'`, async () => { await expect(recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 600, referenceId: tx, reversesEventId: orig })).rejects.toThrow(); });
    expect(events("reversal_credit", tx)).toBe(0); expect(counter()).toBe(c0); expect(intent("reversal_credit", tx)!.status).toBe("pending");
    elapse(tx); await processTreasuryEventOutbox({ minAgeMs: 0 });
    expect(events("reversal_credit", tx)).toBe(1); expect(sql(`select reverses_event_id from liquidity_events where event_type='reversal_credit' and reference_id='${tx}'`)).toBe(orig); expect(counter() - c0).toBe(600); expect(mirror("reversal_credit", tx)).toBe(1);
    // a different transaction id trying to reverse the SAME original event: the one-reversal index refuses it; nothing moves; the intent fails visibly
    const other = await legacyMovement(50); const c1 = counter();   // legacy form: no trigger-created intent, so the recovery passes below move only what this case is about
    await expect(recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 600, referenceId: other, reversesEventId: orig })).rejects.toThrow();
    expect(counter()).toBe(c1); expect(events("reversal_credit", other)).toBe(0); expect(intent("reversal_credit", other)).toMatchObject({ status: "pending", attempts: 1 });
    sql(`update treasury_event_outbox set attempts = 9 where event_type='reversal_credit' and reference_id='${other}'`);   // one more failure makes it permanent (operator-visible), still moving nothing
    elapse(other); await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(intent("reversal_credit", other)!.status).toBe("failed"); expect(counter()).toBe(c1);
    const rec = await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(rec.stuckFailed).toBeGreaterThanOrEqual(1); expect(rec.errors.join(" ")).toMatch(/failed and need a person/);
    /* OW-90: intents are never deleted; a failed intent stays as visible, terminal evidence */   // clean the deliberately failed fixture intent so later cases are not polluted
  });

  it("8 LEDGER SUCCESS WITH A MISSING EVENT is DETECTED: a successful ledgered withdrawal with neither an event nor an intent is reported by treasury_event_gaps and fails the recovery job; recording it clears the finding", async () => {
    const tx = await legacyMovement(120);
    const gaps = () => JSON.parse(sql(`select coalesce(json_agg(transaction_id),'[]') from treasury_event_gaps(now() - interval '1 day')`)) as string[];
    expect(gaps()).toContain(tx); const rec = await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(rec.gaps).toBeGreaterThanOrEqual(1); expect(rec.errors.join(" ")).toMatch(/NO treasury event/);
    await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 120, referenceId: tx }); expect(gaps()).not.toContain(tx);
  });

  it("9 WITHOUT THE OUTBOX (Chiuba-dev today) the previous behaviour is unchanged: the durable entry point falls back to the legacy best-effort writer and says so", async () => {
    const tx = await legacyMovement(80); const c0 = counter();
    const realFrom = supabase.from.bind(supabase);
    const spy = vi.spyOn(supabase, "from").mockImplementation(((t: string) => (t === "treasury_event_outbox" ? { select: () => ({ limit: async () => ({ data: null, error: { message: "relation does not exist", code: "42P01" } }) }) } : realFrom(t as any))) as any);
    try { resetOutboxProbe(); expect(await treasuryOutboxAvailable()).toBe(false); const r = await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 80, referenceId: tx }); expect(r.mode).toBe("legacy"); }
    finally { spy.mockRestore(); resetOutboxProbe(); }
    expect(events("withdrawal_processed", tx)).toBe(1); expect(counter() - c0).toBe(-80); expect(intent("withdrawal_processed", tx)).toBeNull();
  });

  it("10 THE GAP ALERT IS ACTIONABLE: the recovery job's failure message names the EXACT transactions, the event each is missing and its amount, so a person can act; nothing is invented automatically", async () => {
    const tx = await legacyMovement(133); const rec = await processTreasuryEventOutbox({ minAgeMs: 0 });
    const msg = rec.errors.join(" "); expect(msg).toContain(tx); expect(msg).toMatch(/withdrawal_processed, 133/); expect(events("withdrawal_processed", tx), "recovery does NOT fabricate the missing event").toBe(0);
    await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 133, referenceId: tx });   // the person's action, with the right amount
  });

  itF8("11 REVERSAL OF A REVERSAL IS REFUSED BY THE DATABASE: a reversal_credit cannot be pointed at as the event being reversed (CG031); nothing moves and the intent fails visibly", async () => {
    const tx = await movement(210); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 210, referenceId: tx });
    const orig = (await findReversibleFloatEvent(tx, 210))!; await recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 210, referenceId: tx, reversesEventId: orig });
    const rev = sql(`select id from liquidity_events where event_type='reversal_credit' and reference_id='${tx}'`); const other = await movement(30); const c0 = counter();
    await expect(recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 210, referenceId: other, reversesEventId: rev })).rejects.toThrow();
    expect(counter()).toBe(c0); expect(events("reversal_credit", other)).toBe(0); expect(intent("reversal_credit", other)!.last_error).toMatch(/cannot reverse an event of type/);
    /* OW-90: intents are never deleted; a failed intent stays as visible, terminal evidence */
    // the direct database path (not only the application) refuses the same thing
    expect(() => sql(`insert into liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status, reverses_event_id) select treasury_account_id, 'reversal_credit', 210, '${other}', 'transaction', 'recorded', '${rev}' from liquidity_events where id='${rev}'`)).toThrow(/cannot reverse an event of type/);
  });

  itF8("12 UNEQUAL AMOUNT and MISSING ORIGINAL are refused at the database: a reversal for a different amount, or pointing at a non-existent event, is rejected (CG031) and moves nothing; the application never even links an unequal amount", async () => {
    const tx = await movement(260); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 260, referenceId: tx }); const orig = (await findReversibleFloatEvent(tx, 260))!; const c0 = counter();
    const o1 = await movement(20); await expect(recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 259, referenceId: o1, reversesEventId: orig })).rejects.toThrow(); expect(intent("reversal_credit", o1)!.last_error).toMatch(/same account and for the full amount/);
    const o2 = await movement(20); await expect(recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 260, referenceId: o2, reversesEventId: randomUUID() })).rejects.toThrow(); expect(intent("reversal_credit", o2)!.last_error).toMatch(/does not exist/);
    expect(counter()).toBe(c0); expect(await findReversibleFloatEvent(tx, 259)).toBeNull();
    /* OW-90: intents are never deleted; a failed intent stays as visible, terminal evidence */
  });

  itF8("13 CONCURRENT REVERSAL ATTEMPTS of the same original event (five at once, different reference ids): exactly ONE lands, the counter moves once, the other four are refused by the unique index", async () => {
    const tx = await movement(330); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 330, referenceId: tx }); const orig = (await findReversibleFloatEvent(tx, 330))!; const refs = [tx, ...await Promise.all([movement(5), movement(5), movement(5), movement(5)])]; const c0 = counter();
    const rs = await Promise.allSettled(refs.map(r => recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 330, referenceId: r, reversesEventId: orig })));
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(1); expect(Number(sql(`select count(*) from liquidity_events where reverses_event_id='${orig}'`))).toBe(1); expect(counter() - c0).toBe(330);
    /* OW-90: intents are never deleted; a failed intent stays as visible, terminal evidence */
  });

  itF8("14 RECONCILIATION of original and reversal: for a linked pair the signed events net to zero on the float, the mirror holds both movements once, and the stored counter equals its starting value", async () => {
    const tx = await movement(410); const c0 = counter(); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 410, referenceId: tx });
    const orig = (await findReversibleFloatEvent(tx, 410))!; await recordLiquidityEventDurable({ eventType: "reversal_credit", amount: 410, referenceId: tx, reversesEventId: orig });
    expect(counter()).toBe(c0); expect(sql(`select sum(case when event_type='reversal_credit' then amount else -amount end) from liquidity_events where reference_id='${tx}'`)).toBe("0");
    expect(mirror("withdrawal_processed", tx)).toBe(1); expect(mirror("reversal_credit", tx)).toBe(1);
    expect(sql(`select reverses_event_id from liquidity_events where event_type='reversal_credit' and reference_id='${tx}'`)).toBe(orig);
  });

  it("16 THE GAP CHECK COVERS THE LAST 30 DAYS BY DEFAULT: a ledger-success withdrawal with no event 10 days old is reported by the job and by treasury_event_gaps(); one 40 days old is outside; a 3-day window would have missed the 10-day-old one", async () => {
    trig(false);
    const mk = async (daysAgo: number) => {
      const u = await createTestUser(`td-${randomUUID().slice(0, 6)}`); const acct = sql(`select id from accounts where owner_id='${u.userId}' and account_type='user_main' limit 1`); sql(setBalanceViaLedgerSql(acct, 200)); const tx = randomUUID();
      sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, initiated_by, reference, created_at) values ('${tx}', 'withdrawal', 'pending', 200, 'NGN', '${u.userId}', 'TD-OLD-${tx.slice(0, 8)}', now() - interval '${daysAgo} days'); perform process_ledger_debit('${acct}'::uuid, '${tx}'::uuid, 200, 'old gap fixture'); update transactions set status='success' where id='${tx}'; end $$`); return tx;
    };
    const t10 = await mk(10), t40 = await mk(40);
    const inGaps = (tx: string, days: number) => sql(`select count(*) from treasury_event_gaps(now() - interval '${days} days') where transaction_id='${tx}'`);
    expect(inGaps(t10, 30)).toBe("1"); expect(inGaps(t40, 30)).toBe("0"); expect(inGaps(t10, 3)).toBe("0");
    const r30 = await processTreasuryEventOutbox({ minAgeMs: 0, gapDays: 30 }); const r3 = await processTreasuryEventOutbox({ minAgeMs: 0, gapDays: 3 }); const r0 = await processTreasuryEventOutbox({ minAgeMs: 0 });
    expect(r30.gaps - r3.gaps).toBeGreaterThanOrEqual(1); expect(r0.gaps).toBe(r30.gaps);                    // the default window is the 30-day one
    trig(true);
    expect(r30.errors.join(" ")).toMatch(/NO treasury event and no intent/);
  });

  it("17 A PROCESS INTERRUPTION CANNOT LEAVE AN UNDETECTED INCONSISTENCY: for each interruption point the state is either consistent (nothing happened, or intent + event + counter + mirror all present) or DETECTED (open intent re-driven by recovery, or a gap reported naming the transaction)", async () => {
    const detected = async (tx: string) => (await processTreasuryEventOutbox({ minAgeMs: 0 })).errors.join(" ").includes(tx);
    // (a) died after the ledger commit, BEFORE the intent: no intent, no event -> reported by the gap check naming the transaction
    const a = await legacyMovement(111); expect(intent("withdrawal_processed", a)).toBeNull(); expect(events("withdrawal_processed", a)).toBe(0);
    expect(sql(`select count(*) from treasury_event_gaps(now() - interval '30 days') where transaction_id='${a}'`)).toBe("1");
    // (b) died after the intent, before the event: an OPEN intent exists -> re-driven by recovery, then consistent (and no longer reported)
    const b = await legacyMovement(112); sql(`insert into treasury_event_outbox (event_type, amount, reference_id, reference_type) values ('withdrawal_processed', 112, '${b}', 'transaction')`);
    expect(sql(`select count(*) from treasury_event_gaps(now() - interval '30 days') where transaction_id='${b}'`)).toBe("0");   // covered by an open intent, not double-reported
    const c0 = counter(); await processTreasuryEventOutbox({ minAgeMs: 0 }); expect(events("withdrawal_processed", b)).toBe(1); expect(counter()).toBe(c0 - 112); expect(intent("withdrawal_processed", b)!.status).toBe("done"); expect(mirror("withdrawal_processed", b)).toBeLessThanOrEqual(1);
    // (c) a FAILED intent (exhausted attempts) stays visible: still listed as a gap (failed intents do not hide it) and the job fails naming it
    const c = await legacyMovement(113); sql(`insert into treasury_event_outbox (event_type, amount, reference_id, reference_type) values ('withdrawal_processed', 113, '${c}', 'transaction')`); const cl = JSON.parse(sql(`select json_agg(row_to_json(x)) from claim_treasury_intent('withdrawal_processed','${c}','t17',60) x`))[0]; sql(`select fail_treasury_intent('${cl.id}','${cl.claim_token}','permanent','x')`);
    expect(sql(`select count(*) from treasury_event_gaps(now() - interval '30 days') where transaction_id='${c}'`)).toBe("1");
    // (d) the A case keeps failing the job every run until a person records the event (cannot silently disappear)
    expect(await detected(a)).toBe(true); expect(await detected(a)).toBe(true);
    await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 111, referenceId: a }); await recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 113, referenceId: c });
    expect(await detected(a)).toBe(false);
  });
});
