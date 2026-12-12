import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { testDb } from "../helpers/targetDb";
import { readFileSync } from "node:fs";
import net from "node:net";
import { supabase } from "../../src/lib/supabase";
import { ensureTreasuryAccounts, recordLiquidityEventDurable, processTreasuryEventOutbox, resetOutboxProbe } from "../../src/lib/treasury";

// OW-90 Stages 3 and 5. Treasury outbox ATOMICITY, claim/lease safety, mirror semantics, terminal states and recovery, proved on a real DISPOSABLE PostgreSQL (never Chiuba-dev).
// Process death is REAL where it matters: a session is opened, the transition is made inside an open transaction and the BACKEND IS TERMINATED before commit (pg_terminate_backend).
// Concurrency is REAL: several independent psql sessions race. Requires migrations 20261119100000 and 20261127100000 on the target database.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };
const pexec = promisify(execFile);
const sqlAsync = async (q: string): Promise<{ out: string; err: string }> => { try { const r = await pexec(PSQL, ARGS(q), { encoding: "utf8" }); return { out: r.stdout.replace(/\r/g, "").trim(), err: "" }; } catch (e) { return { out: "", err: String((e as { stderr?: unknown }).stderr ?? e) }; } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const rand = () => randomUUID().replace(/-/g, "").slice(0, 8);

const counter = () => Number(sql("select balance from treasury_accounts where account_type='float' and status='active' order by created_at limit 1"));
const mirrorId = () => sql("select id from accounts where account_type='mfb_mirror' limit 1");
const mirrorBal = () => Number(sql(`select balance from accounts where id='${mirrorId()}'`));
const events = (type: string, ref: string) => Number(sql(`select count(*) from liquidity_events where event_type='${type}' and reference_id='${ref}'`));
const mirrorEntries = (type: string, ref: string) => Number(sql(`select count(*) from ledger_entries where metadata->>'movement_key'='mfb_mirror:${type}:${ref}'`));
const intent = (ref: string) => JSON.parse(sql(`select coalesce((select row_to_json(o) from (select id, event_type, status, attempts, source, mirror_state, failure_class, claimed_by, claim_token, claimed_until, last_error, event_id from treasury_event_outbox where reference_id='${ref}') o)::text,'null')`)) as null | Record<string, any>;
const intents = (ref: string) => Number(sql(`select count(*) from treasury_event_outbox where reference_id='${ref}'`));

/** Fixture funding flips deposit/withdrawal rows to success, which would enqueue intents once the trigger exists: the trigger is paused ONLY around fixture funding (a no-op when it is not installed). */
const TRG = "trg_treasury_enqueue_intent";
const trig = (on: boolean) => sql("do $x$ begin if exists (select 1 from pg_trigger where tgname='" + TRG + "' and tgrelid='public.transactions'::regclass) then execute 'alter table public.transactions " + (on ? "enable" : "disable") + " trigger " + TRG + "'; end if; end $x$");
const quiet = <T,>(fn: () => T): T => { trig(false); try { return fn(); } finally { trig(true); } };
const setMirror = (target: number) => quiet(() => sql(setBalanceViaLedgerSql(mirrorId(), target)));

/** a real ledgered movement (customer debit or credit in the ledger) that is still PENDING: flipping it to success is the guarded transition under test */
function movement(amount: number, type = "withdrawal"): { tx: string; acct: string; user: string } {
  const id = randomUUID(); const n = rand(); const phone = `+234803${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
  sql(`insert into auth.users (id, email, phone, email_confirmed_at, created_at, updated_at) values ('${id}', 'zz-ow90-${n}@chiuba.test', '${phone}', now(), now(), now())`);
  sql(`select create_user_onboarding('${id}', '${phone}', 'zz-ow90-${n}@chiuba.test', 'ZZ_TEST_FIXTURE (ow90)', '${String(Math.floor(Math.random() * 9e9) + 1e9)}', 'ZOW-${n.toUpperCase()}')`);
  const acct = sql(`select id from accounts where owner_id='${id}' and account_type='user_main' limit 1`);
  quiet(() => sql(setBalanceViaLedgerSql(acct, amount + 1000)));
  const tx = randomUUID();
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${tx}', 'OW90-${tx.slice(0, 8)}', '${type}', 'pending', ${amount}, 'NGN', '${id}')`);
  if (type === "deposit" || type === "suspense_credit") sql(`select process_ledger_credit('${acct}','${tx}',${amount},'ow90 deposit credit')`);
  else sql(`select process_ledger_debit('${acct}','${tx}',${amount},'ow90 debit')`);
  return { tx, acct, user: id };
}
const flip = (tx: string) => sql(`update transactions set status='success' where id='${tx}'`);
const claim = (worker: string, lease = 120, limit = 50) => sql(`select coalesce(json_agg(row_to_json(c))::text,'[]') from claim_treasury_intents('${worker}', ${limit}, ${lease}, 0) c`);
/** Settle every leftover intent from earlier tests (back-offs elapsed, leases expired) so counter deltas in a test are caused by that test only: the suite does not depend on a pristine database. */
async function drain(): Promise<void> {
  sql("update treasury_event_outbox set next_attempt_at = now() - interval '1 second' where status in ('pending','blocked')");
  sql("update treasury_event_outbox set claimed_until = now() - interval '1 second' where status = 'claimed'");
  for (let i = 0; i < 10; i++) { const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 500 }); if (r.processed === 0 && r.failedNow === 0) return; }
}
async function injected<T>(table: string, event: string, whenSql: string, run: () => Promise<T>, errcode = "P0001"): Promise<T> {
  const n = `zz_inject_${rand()}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = '${errcode}'; end $f$; create trigger ${n} before ${event} on public.${table} for each row when (${whenSql}) execute function public.${n}()`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}
const elapse = (ref: string) => sql(`update treasury_event_outbox set next_attempt_at = now() - interval '1 second' where reference_id='${ref}'`);

beforeAll(async () => { if (!LOCAL) return; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); await ensureTreasuryAccounts(); resetOutboxProbe(); await drain(); });

d("A. atomic intent creation (process death)", () => {
  it("S1/S2 the guarded flip and the intent are one transaction: a rolled-back flip leaves NO intent and the transaction pending", () => {
    const m = movement(700);
    sql(`begin; update transactions set status='success' where id='${m.tx}'; rollback;`);
    expect(sql(`select status from transactions where id='${m.tx}'`)).toBe("pending"); expect(intents(m.tx)).toBe(0);
  });

  it("S2 REAL process death: the backend is terminated inside the open transaction after the flip: nothing committed (still pending, no intent)", async () => {
    const m = movement(710); const app = `ow90_die_${rand()}`;
    const child = spawn(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-c", `set application_name='${app}'; begin; update transactions set status='success' where id='${m.tx}'; select pg_sleep(30);`], { stdio: "ignore" });
    for (let i = 0; i < 40 && sql(`select count(*) from pg_stat_activity where application_name='${app}' and state='active'`) === "0"; i++) await sleep(150);
    expect(sql(`select count(pg_terminate_backend(pid)) from pg_stat_activity where application_name='${app}'`)).toBe("1"); child.kill();
    await sleep(300);
    expect(sql(`select status from transactions where id='${m.tx}'`)).toBe("pending"); expect(intents(m.tx)).toBe(0);
  }, 60000);

  it("S3 the process dies IMMEDIATELY after the commit (no application call at all): the intent already exists, durable and open, with the event not yet applied", () => {
    const m = movement(720); flip(m.tx);
    const i = intent(m.tx);
    expect(i).not.toBeNull(); expect(i!.status).toBe("pending"); expect(i!.event_type).toBe("withdrawal_processed"); expect(i!.source).toBe("trigger");
    expect(events("withdrawal_processed", m.tx)).toBe(0);
  });

  it("every covered family gets the right intent from the same flip; uncovered types get none", () => {
    for (const [type, ev] of [["withdrawal", "withdrawal_processed"], ["airtime", "utility_payment_processed"], ["data", "utility_payment_processed"], ["bill", "utility_payment_processed"]] as const) {
      const m = movement(730, type); flip(m.tx); expect(intent(m.tx)?.event_type, type).toBe(ev);
    }
    const dep = movement(740, "deposit"); flip(dep.tx); expect(intent(dep.tx)?.event_type).toBe("deposit_received");
    const sc = movement(750, "suspense_credit"); flip(sc.tx); expect(intent(sc.tx)?.event_type).toBe("deposit_received");
    const m = movement(100); const fee = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) values ('${fee}', 'OW90-F-${rand()}', 'fee', 'pending', 5, 'NGN', '${m.user}')`);
    expect(intents(fee)).toBe(0);
  });

  it("flipping to success twice (or any later status-column update) never creates a second intent", () => {
    const m = movement(760); flip(m.tx); sql(`update transactions set updated_at=now() where id='${m.tx}'`); expect(intents(m.tx)).toBe(1);
  });

  it("S1 when the application never calls the treasury, recovery still applies the event once (counter and mirror), because the intent already exists", async () => {
    await drain(); setMirror(100000); const m = movement(770); flip(m.tx); const c0 = counter(), m0 = mirrorBal();
    const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(r.processed).toBeGreaterThanOrEqual(1); expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 770); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(mirrorBal()).toBe(m0 - 770);
    expect(intent(m.tx)!.status).toBe("done"); expect(intent(m.tx)!.mirror_state).toBe("posted");
  }, 120000);
});

d("B. claim, lease, fencing and worker death", () => {
  it("S5 worker dies BEFORE claiming: the open intent is simply claimable by the next worker", async () => {
    await drain(); const m = movement(800); flip(m.tx); expect(intent(m.tx)!.status).toBe("pending");
    const got = JSON.parse(claim("w-next")); expect(got.some((x: any) => x.reference_id === m.tx)).toBe(true);
  });

  it("S6/S14 worker dies AFTER claiming (lease expires): another worker re-claims it, and the dead worker's late completion is REFUSED (fencing token)", async () => {
    await drain(); const m = movement(810); flip(m.tx);
    const a = JSON.parse(claim("w-a", 1)).find((x: any) => x.reference_id === m.tx); expect(a).toBeTruthy();
    expect(JSON.parse(claim("w-b", 120)).some((x: any) => x.reference_id === m.tx)).toBe(false);   // lease still valid: not claimable
    await sleep(1600);
    const b = JSON.parse(claim("w-b", 120)).find((x: any) => x.reference_id === m.tx); expect(b).toBeTruthy(); expect(b.claim_token).not.toBe(a.claim_token);
    expect(sql(`select complete_treasury_intent('${a.id}','${a.claim_token}', null, 'posted')`)).toBe("f");   // stale worker
    expect(intent(m.tx)!.status).toBe("claimed"); expect(intent(m.tx)!.claimed_by).toBe("w-b");
  }, 60000);

  it("S12 several independent sessions claim the same single intent at once: exactly ONE wins", async () => {
    await drain(); const m = movement(820); flip(m.tx);
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => sqlAsync(`select count(*) from claim_treasury_intents('w-${i}', 1, 120, 0)`)));
    expect(rs.filter(r => r.out === "1").length, JSON.stringify(rs)).toBe(1); expect(intent(m.tx)!.status).toBe("claimed");
  }, 60000);

  it("stale and wrong tokens change nothing: complete, block and fail with another claim's token are refused", async () => {
    await drain(); const m = movement(830); flip(m.tx); const c = JSON.parse(claim("w-x")).find((x: any) => x.reference_id === m.tx);
    const bad = randomUUID();
    expect(sql(`select complete_treasury_intent('${c.id}','${bad}', null, 'posted')`)).toBe("f");
    expect(sql(`select block_treasury_intent('${c.id}','${bad}', 'insufficient_liquidity', 'x', 60)`)).toBe("f");
    expect(sql(`select coalesce(fail_treasury_intent('${c.id}','${bad}', 'transient', 'x'),'REFUSED')`)).toBe("REFUSED");
    expect(intent(m.tx)!.status).toBe("claimed");
  });
});

d("C. execution, duplicates and recovery", () => {
  it("S7/S8 worker dies DURING processing after the atomic apply (before completion): recovery completes it; counter and mirror move exactly once", async () => {
    await drain(); setMirror(100000); const m = movement(840); flip(m.tx); const c0 = counter(), m0 = mirrorBal();
    const c = JSON.parse(claim("w-die", 1)).find((x: any) => x.reference_id === m.tx);
    sql(`select * from apply_treasury_event('${c.event_type}', ${c.amount}, '${c.reference_id}', 'transaction', null)`);   // the worker got this far, then died
    expect(counter()).toBe(c0 - 840); await sleep(1600);
    const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(r.processed).toBeGreaterThanOrEqual(1); expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 840); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(mirrorBal()).toBe(m0 - 840); expect(intent(m.tx)!.status).toBe("done");
  }, 120000);

  it("S13/S15 duplicate workers: three recovery passes at the same moment over one open intent produce ONE event, ONE counter move, ONE mirror entry", async () => {
    await drain(); setMirror(100000); const m = movement(850); flip(m.tx); const c0 = counter(), m0 = mirrorBal();
    await Promise.all([1, 2, 3].map(() => processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 })));
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 850); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(mirrorBal()).toBe(m0 - 850); expect(intent(m.tx)!.status).toBe("done");
  }, 120000);

  it("concurrent intent creation: the trigger's intent plus ten simultaneous application requests for the same key give ONE intent, one event, one counter move", async () => {
    await drain(); setMirror(100000); const m = movement(860); flip(m.tx); const c0 = counter();
    await Promise.all(Array.from({ length: 10 }, () => recordLiquidityEventDurable({ eventType: "withdrawal_processed", amount: 860, referenceId: m.tx, referenceType: "transaction" })));
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(intents(m.tx)).toBe(1); expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 860); expect(intent(m.tx)!.status).toBe("done");
  }, 120000);

  it("S16 duplicate liquidity-event insertion is refused by the DATABASE for rows after the cut-off, while a pre-cut-off duplicate (history) is untouched", () => {
    const m = movement(870); const acct = sql("select id from treasury_accounts where account_type='float' and status='active' limit 1");
    const ins = (ref: string, extra = "") => `insert into liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status${extra ? ", created_at" : ""}) values ('${acct}','withdrawal_processed',870,'${ref}','transaction','recorded'${extra})`;
    sql(ins(m.tx)); expect(sqlFails(ins(m.tx))).toMatch(/23505|duplicate key/);
    const h = movement(871).tx;
    sql(`insert into liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status, created_at) values ('${acct}','reversal_credit',871,'${h}','transaction','recorded','2026-08-05 14:01:55+00'), ('${acct}','reversal_credit',871,'${h}','transaction','recorded','2026-08-05 14:01:56+00')`);
    expect(events("reversal_credit", h)).toBe(2);
  });

  it("S9 the mirror has INSUFFICIENT LIQUIDITY: the event and counter land once, the intent is BLOCKED with its class (not failed, no false success, no mirror entry); once the mirror is funded, retry completes it once", async () => {
    await drain(); setMirror(50); const m = movement(900); flip(m.tx); const c0 = counter(); const mb = mirrorBal();
    const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    const i = intent(m.tx)!; expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 900);
    expect(i.status).toBe("blocked"); expect(i.failure_class).toBe("insufficient_liquidity"); expect(i.mirror_state).toBe("blocked_insufficient_liquidity"); expect(i.attempts).toBe(0);
    expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(0); expect(mirrorBal()).toBe(mb);
    expect(r.errors.join(" ")).toMatch(/blocked|insufficient/i);
    elapse(m.tx); setMirror(100000); await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 900); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(intent(m.tx)!.status).toBe("done");
  }, 180000);

  it("S10 a TRANSIENT mirror failure leaves the intent open (attempt counted, class transient), the event once; after the fault is removed recovery completes it once", async () => {
    await drain(); setMirror(100000); const m = movement(910); flip(m.tx); const c0 = counter();
    await injected("ledger_entries", "insert", `new.account_id = '${mirrorId()}'`, async () => { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); });
    const i = intent(m.tx)!; expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 910); expect(["pending", "blocked"]).toContain(i.status); expect(i.failure_class).toBe("transient"); expect(i.attempts).toBeGreaterThanOrEqual(1);
    elapse(m.tx); await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 910); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(intent(m.tx)!.status).toBe("done");
  }, 180000);

  it("S11 a PERMANENT failure (no active treasury account) fails the intent at once; nothing moves; an audited reset (actor and reason) re-opens it and recovery then completes it once", async () => {
    await drain(); setMirror(100000); const m = movement(920); flip(m.tx); const c0 = counter();
    sql("update treasury_accounts set status='inactive' where account_type='float'");
    try { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); } finally { sql("update treasury_accounts set status='active' where account_type='float'"); }
    const i = intent(m.tx)!; expect(i.status).toBe("failed"); expect(i.failure_class).toBe("permanent"); expect(events("withdrawal_processed", m.tx)).toBe(0); expect(counter()).toBe(c0);
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); expect(intent(m.tx)!.status).toBe("failed");   // never retried automatically
    expect(sqlFails(`select reset_failed_treasury_intent('${i.id}', '${randomUUID()}', 'short')`)).toMatch(/reason|CG/i);   // reason too short
    expect(sql(`select reset_failed_treasury_intent('${i.id}', '${randomUUID()}', 'cause removed: float account re-activated in test')`)).toBe("t");
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 920); expect(intent(m.tx)!.status).toBe("done");
    expect(Number(sql(`select reset_count from treasury_event_outbox where reference_id='${m.tx}'`))).toBe(1);
  }, 180000);
});

d("D. terminal states and privileges", () => {
  it("S18 done is final: no reopening, no payload edits, no delete; the API role cannot update the outbox directly at all", async () => {
    await drain(); setMirror(100000); const m = movement(930); flip(m.tx); await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    const i = intent(m.tx)!; expect(i.status).toBe("done");
    expect(sqlFails(`update treasury_event_outbox set status='pending' where id='${i.id}'`)).toMatch(/CG|final|terminal/i);
    expect(sqlFails(`update treasury_event_outbox set amount=1 where id='${i.id}'`)).toMatch(/CG|immutable|final|terminal/i);
    expect(sqlFails(`delete from treasury_event_outbox where id='${i.id}'`)).toMatch(/CG|delet/i);
    expect(sqlFails(`set role service_role; update treasury_event_outbox set status='failed' where id='${i.id}'`)).toMatch(/permission denied/i);
    expect(sqlFails(`set role anon; select 1 from treasury_event_outbox limit 1`)).toMatch(/permission denied/i);
    expect(intent(m.tx)!.status).toBe("done");
  }, 120000);

  it("failed leaves only through the audited reset; an illegal transition (pending straight to done) is refused even for the owner", async () => {
    await drain(); const m = movement(940); flip(m.tx); const i = intent(m.tx)!;
    expect(sqlFails(`update treasury_event_outbox set status='done' where id='${i.id}'`)).toMatch(/CG|transition/i);
    const c = JSON.parse(claim("w-t")).find((x: any) => x.reference_id === m.tx);
    expect(sql(`select coalesce(fail_treasury_intent('${c.id}','${c.claim_token}','permanent','test'),'X')`)).toBe("failed");
    expect(sqlFails(`update treasury_event_outbox set status='pending' where id='${i.id}'`)).toMatch(/CG|reset|transition/i);
  });
});

d("E. reconciliation and visibility without the scheduler", () => {
  it("S21 the health and stuck functions and the gap function expose expired claims and a success with NO intent (including suspense_credit), with no scheduler involved", async () => {
    await drain(); setMirror(100000);
    const lost = movement(950, "suspense_credit");
    quiet(() => flip(lost.tx)); expect(intents(lost.tx)).toBe(0);
    expect(sql(`select count(*) from treasury_event_gaps(now() - interval '1 hour') where transaction_id='${lost.tx}' and expected_event_type='deposit_received'`)).toBe("1");
    const exp = movement(951); flip(exp.tx); claim("w-exp", 1); await sleep(1500);
    const stuck = JSON.parse(sql("select coalesce(json_agg(row_to_json(s))::text,'[]') from treasury_outbox_stuck(interval '0 seconds') s"));
    expect(stuck.some((s: any) => s.reference_id === exp.tx && /expired/i.test(String(s.reason)))).toBe(true);
    expect(Array.isArray(JSON.parse(sql("select coalesce(json_agg(row_to_json(h))::text,'[]') from treasury_outbox_health() h")))).toBe(true);
    const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(r.gaps).toBeGreaterThanOrEqual(1);
  }, 180000);

  it("S19/S20 interruption and restart: the first pass fails midway (injected event-insert fault), a later pass after 'restart' completes everything once", async () => {
    await drain(); setMirror(100000); const a = movement(960), b = movement(961); flip(a.tx); flip(b.tx); const c0 = counter();
    await injected("liquidity_events", "insert", `new.reference_id = '${a.tx}'`, async () => { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); });
    expect(events("withdrawal_processed", b.tx)).toBe(1); expect(events("withdrawal_processed", a.tx)).toBe(0);
    resetOutboxProbe(); elapse(a.tx);
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", a.tx)).toBe(1); expect(events("withdrawal_processed", b.tx)).toBe(1); expect(counter()).toBe(c0 - 960 - 961);
    expect(intent(a.tx)!.status).toBe("done"); expect(intent(b.tx)!.status).toBe("done");
  }, 180000);
});

d("F. through the API role", () => {
  it("the service role (over PostgREST) can claim through the function, but cannot write the outbox table directly", async () => {
    await drain(); const m = movement(970); flip(m.tx);
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    const r = await client.rpc("claim_treasury_intents", { p_worker: "api-test", p_limit: 5, p_lease_seconds: 60, p_min_age_seconds: 0 });
    expect(r.error).toBeNull(); expect((r.data as any[]).some(x => x.reference_id === m.tx)).toBe(true);
    const direct = await client.from("treasury_event_outbox").update({ status: "done" }).eq("reference_id", m.tx); expect(direct.error).not.toBeNull();
  }, 60000);
});

d("G. worker engineering completion (OW-90 final): the ACTUAL TypeScript worker against a real disposable database", () => {
  it("G1 a DATABASE TIMEOUT-class error (SQLSTATE 57014, query_canceled) during the atomic apply is TRANSIENT: nothing moves, the intent stays open with back-off, and the retry completes it exactly once (the timeout is injected as the error class; a real wall-clock timeout is not exercised)", async () => {
    await drain(); setMirror(100000); const m = movement(930); flip(m.tx); const c0 = counter();
    await injected("liquidity_events", "insert", `new.reference_id = '${m.tx}'`, async () => { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); }, "57014");
    const i = intent(m.tx)!; expect(events("withdrawal_processed", m.tx)).toBe(0); expect(counter()).toBe(c0); expect(i.status).toBe("pending"); expect(i.failure_class).toBe("transient"); expect(i.attempts).toBeGreaterThanOrEqual(1);
    elapse(m.tx); await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 930); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(intent(m.tx)!.status).toBe("done");
  }, 180000);

  it("G2 LAZY TREASURY-ACCOUNT CREATION regression: when the first apply is refused with 'no active treasury account', the worker ensures the accounts ONCE and retries the same idempotent apply; the intent is NOT failed and completes exactly once", async () => {
    await drain(); setMirror(100000); const m = movement(940); flip(m.tx); const c0 = counter();
    const real = supabase.rpc.bind(supabase); let applyCalls = 0;
    const spy = vi.spyOn(supabase, "rpc").mockImplementation(((fn: string, args?: Record<string, unknown>) => {
      if (fn === "apply_treasury_event" && args?.p_reference_id === m.tx) { applyCalls++; if (applyCalls === 1) return Promise.resolve({ data: null, error: { code: "22023", message: "apply_treasury_event: no active treasury account of type float" } }); }
      return (real as any)(fn, args);
    }) as any);
    try { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); } finally { spy.mockRestore(); }
    expect(applyCalls, "one refusal, then exactly one retry").toBe(2);
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 940); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1);
    const i = intent(m.tx)!; expect(i.status).toBe("done"); expect(i.failure_class).toBeNull();
  }, 180000);

  it("G3 a SECOND refusal after the one lazy retry is PERMANENT and visible (no retry loop, nothing moves); an audited reset then lets the next pass complete it once", async () => {
    await drain(); setMirror(100000); const m = movement(950); flip(m.tx); const c0 = counter();
    const real = supabase.rpc.bind(supabase); let applyCalls = 0;
    const spy = vi.spyOn(supabase, "rpc").mockImplementation(((fn: string, args?: Record<string, unknown>) => {
      if (fn === "apply_treasury_event" && args?.p_reference_id === m.tx) { applyCalls++; return Promise.resolve({ data: null, error: { code: "22023", message: "apply_treasury_event: no active treasury account of type float" } }); }
      return (real as any)(fn, args);
    }) as any);
    try { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); } finally { spy.mockRestore(); }
    expect(applyCalls, "the refusal, the single lazy retry, then stop").toBe(2);
    const i = intent(m.tx)!; expect(i.status).toBe("failed"); expect(i.failure_class).toBe("permanent"); expect(events("withdrawal_processed", m.tx)).toBe(0); expect(counter()).toBe(c0);
    expect(sql(`select reset_failed_treasury_intent('${i.id}', '${randomUUID()}', 'cause removed: test stub no longer refusing')`)).toBe("t");
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    expect(events("withdrawal_processed", m.tx)).toBe(1); expect(counter()).toBe(c0 - 950); expect(intent(m.tx)!.status).toBe("done");
  }, 180000);

  it("G4 OVERLAPPING WORKERS over many intents: ten open intents, four worker passes started together (small batches), then a repeat pass: every intent has exactly ONE event, ONE mirror entry, status done; the counter moved by exactly the sum; the repeat pass changes nothing", async () => {
    await drain(); setMirror(1000000); const ms = Array.from({ length: 10 }, (_, k) => movement(100 + k)); for (const m of ms) flip(m.tx);
    const total = ms.reduce((a, _m, k) => a + 100 + k, 0); const c0 = counter();
    await Promise.all([1, 2, 3, 4].map(() => processTreasuryEventOutbox({ minAgeMs: 0, limit: 4 })));
    await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 });
    for (const m of ms) { expect(events("withdrawal_processed", m.tx)).toBe(1); expect(mirrorEntries("withdrawal_processed", m.tx)).toBe(1); expect(intent(m.tx)!.status).toBe("done"); }
    expect(counter()).toBe(c0 - total);
    const c1 = counter(); const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); expect(r.processed).toBe(0); expect(counter()).toBe(c1);
  }, 280000);

  it("G5 EXTERNAL PROVIDER BOUNDARY: a full worker pass touches only an allow-list of database functions and tables, opens no socket to any non-local host, and the worker module imports no payment-provider, outward-payment or utility module", async () => {
    await drain(); setMirror(100000); const m = movement(960); flip(m.tx);
    const rpcs = new Set<string>(); const tables = new Set<string>(); const remotes: string[] = [];
    const realRpc = supabase.rpc.bind(supabase); const realFrom = supabase.from.bind(supabase); const realConnect = net.Socket.prototype.connect;
    const r1 = vi.spyOn(supabase, "rpc").mockImplementation(((fn: string, args?: unknown) => { rpcs.add(fn); return (realRpc as any)(fn, args); }) as any);
    const r2 = vi.spyOn(supabase, "from").mockImplementation(((t: string) => { tables.add(t); return (realFrom as any)(t); }) as any);
    const r3 = vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (this: net.Socket, ...args: any[]) { const o = args[0]; const host = typeof o === "object" && o ? String(o.host ?? o.path ?? "") : ""; if (host && !/^(127\.0\.0\.1|localhost|::1)$/.test(host)) remotes.push(host); return (realConnect as any).apply(this, args); } as any);
    try { await processTreasuryEventOutbox({ minAgeMs: 0, limit: 50 }); } finally { r1.mockRestore(); r2.mockRestore(); r3.mockRestore(); }
    const allowedRpc = new Set(["apply_treasury_event", "claim_treasury_intents", "claim_treasury_intent", "complete_treasury_intent", "block_treasury_intent", "fail_treasury_intent", "treasury_outbox_health", "treasury_event_gaps", "treasury_event_gaps_extended", "process_ledger_credit", "process_ledger_debit", "process_platform_expense", "process_platform_fee_charge"]);
    expect(rpcs.has("apply_treasury_event"), "the pass really did the treasury work").toBe(true);
    expect([...rpcs].filter(x => !allowedRpc.has(x)), "no database function outside the treasury/ledger allow-list").toEqual([]);
    expect([...tables].filter(x => !/^(treasury_event_outbox|treasury_accounts|liquidity_events|accounts|ledger_entries|transactions)$/.test(x)), "no table outside the treasury/ledger set").toEqual([]);
    expect(remotes, "no socket to a non-local host").toEqual([]);
    expect(intent(m.tx)!.status).toBe("done");
    const src = readFileSync(path.join(__dirname, "..", "..", "src", "lib", "treasury.ts"), "utf8"); const imports = src.split("\n").filter(l => /^import\b/.test(l)).join("\n");
    expect(imports, "the treasury worker imports only ledger, platform-account, audit, alerting and intelligence modules").not.toMatch(/provider|vfd|paystack|outwardPayments|utilities|airtime|payments/i);
  }, 180000);
});
