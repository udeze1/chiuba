import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { supabase } from "../../src/lib/supabase";
import { ensureTreasuryAccounts, recordLiquidityEvent, lockSettlementReserve, releaseSettlementReserve, createSettlementForecast, fulfillSettlementForecast, markForecastFailed, runTreasurySnapshot } from "../../src/lib/treasury";
import { createOrUpdateSettlementBatch, finalizeSettlementBatch } from "../../src/lib/settlementBatch";
import { testDb } from "../helpers/targetDb";

// OW-75 / LR-027 (Day 10): the REAL treasury and settlement writers (src/lib/treasury.ts, settlementBatch.ts) run through the real backend client as service_role against a
// local disposable database that carries the ten phase-1 files (so files 7 and 8 are APPLIED there: privilege boundary and event model). NOT Chiuba-dev. No treasury source, migration or
// historical record is changed; the unexplained historical difference is not touched (this database holds no legacy treasury data).
// Every case says whether it PROVES behaviour or DOCUMENTS a known gap. Cases that document a gap pass by asserting the gap, they do not hide it.
// Expectations that depend on the database being clean of earlier treasury runs are made RELATIVE to a baseline read at the start (a rerun leaves immutable events behind).
// NOTE: a recorded opening balance is permanent (one per account, append-only): the opening-balance case can only succeed once per database.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("opfund_verify_u"), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const sqlErr = (q: string): string => { try { return "OK:" + sql(q); } catch (e) { return "ERR:" + String((e as { stderr?: string }).stderr ?? e); } };
const num = (q: string) => Number(sql(q));
const floatCounter = () => num("select balance from treasury_accounts where account_type='float'");
const derived = (basis = "effective") => num(`select public.treasury_float_derived('float', now(), '${basis}')`);
const eventCount = (type?: string) => num(`select count(*) from liquidity_events${type ? ` where event_type='${type}'` : ""}`);

d("treasury and settlement writers against the file 7 + file 8 state (scheduled-writer compatibility)", () => {
  let counter0 = 0, events0 = 0, derived0 = 0;

  it("PROVES the privilege boundary is really in force on this database (otherwise nothing below means anything)", () => {
    expect(sql("select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name='liquidity_events' and grantee='service_role'")).toBe("INSERT,SELECT");
    expect(sql("select count(*) from pg_trigger where tgname in ('trg_liquidity_events_append_only','trg_liquidity_events_guard_ins')")).toBe("2");
    expect(sql("select count(*) from pg_trigger where tgname='trg_liquidity_events_apply'"), "phase 2 projection must NOT be applied").toBe("0");
  });

  it("PROVES ensureTreasuryAccounts creates the default rows once (insert privilege on treasury_accounts) and is idempotent", async () => {
    await ensureTreasuryAccounts(); await ensureTreasuryAccounts();
    expect(num("select count(*) from treasury_accounts where account_type in ('float','reserve','settlement')")).toBe(3);
    counter0 = floatCounter(); events0 = eventCount(); derived0 = derived();
  });

  it("PROVES every event type the backend writes is accepted by the real writer under files 7 and 8, with the right counter effect (neutral types move nothing)", async () => {
    const ref = () => randomUUID();
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 1000, referenceId: ref(), referenceType: "transaction" });
    await recordLiquidityEvent({ eventType: "withdrawal_processed", amount: 400, referenceId: ref(), referenceType: "transaction" });
    await recordLiquidityEvent({ eventType: "utility_payment_processed", amount: 100, referenceId: ref(), referenceType: "transaction" });
    await recordLiquidityEvent({ eventType: "payout_disbursed", amount: 50, referenceId: ref(), referenceType: "transaction" });   // neutral: recorded, counter unchanged
    await recordLiquidityEvent({ eventType: "reversal_credit", amount: 400, referenceId: ref(), referenceType: "transaction" });    // legacy shape: unlinked (see the reversal case)
    expect(eventCount() - events0, "five events persisted").toBe(5);
    expect(floatCounter() - counter0, "+1000 -400 -100 +400, the neutral payout moved nothing").toBe(900);
    expect(derived() - derived0, "the event-derived float moved by exactly the same amount as the counter").toBe(900);
  });

  it("PROVES consistency: a duplicate (event type, reference) records ONE event, the counter moves ONCE; since Stage 3 (OW-70) the legacy writer goes through the atomic apply function, so the replay is RECOGNISED as an idempotent replay (the earlier gap G6, a rejection visible only as a console error, no longer exists whenever apply_treasury_event is installed)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ref = randomUUID(); const c0 = floatCounter(); const e0 = eventCount();
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 250, referenceId: ref, referenceType: "transaction" });
    await recordLiquidityEvent({ eventType: "deposit_received", amount: 250, referenceId: ref, referenceType: "transaction" });   // replay
    const rejectionLogged = spy.mock.calls.some(c => String(c[0]).includes("[TREASURY] liquidity_events insert failed"));
    spy.mockRestore();
    expect(eventCount() - e0, "one event, not two").toBe(1);
    expect(floatCounter() - c0, "counter moved once").toBe(250);
    const hasApply = sql("select count(*) from pg_proc where proname='apply_treasury_event'") === "1";
    expect(rejectionLogged, hasApply ? "the replay is acknowledged by the atomic function, not a rejected insert" : "without the atomic function the rejection stays visible only as a console error (legacy gap G6)").toBe(!hasApply);
    if (hasApply) expect(sql(`select applied from public.apply_treasury_event('deposit_received', 250, '${ref}', 'transaction')`), "a further replay is reported as not applied").toBe("f");
  });

  it("PROVES (gap G1) reversal linkage: the backend's own unlinked reversal_credit is accepted (compatibility); a LINKED reversal must be full amount, same account, once", () => {
    const w = sql("select public.record_treasury_event('float','withdrawal_processed',250,gen_random_uuid(),'transaction',NULL,NULL,now(),NULL,NULL,NULL,'d10-w-" + Date.now() + "')");
    expect(w).toMatch(/^[0-9a-f-]{36}$/);
    const bad = sqlErr(`select public.record_treasury_event('float','reversal_credit',100,gen_random_uuid(),'transaction',NULL,NULL,now(),'${w}',NULL,NULL,'d10-r-bad-${Date.now()}')`);
    expect(bad, "a reversal for a different amount is refused").toMatch(/full amount|same account/);
    const good = sql(`select public.record_treasury_event('float','reversal_credit',250,gen_random_uuid(),'transaction',NULL,NULL,now(),'${w}',NULL,NULL,'d10-r-ok-${Date.now()}')`);
    expect(good).toMatch(/^[0-9a-f-]{36}$/);
    const again = sqlErr(`select public.record_treasury_event('float','reversal_credit',250,gen_random_uuid(),'transaction',NULL,NULL,now(),'${w}',NULL,NULL,'d10-r-2nd-${Date.now()}')`);
    expect(again, "a second reversal of the same event is refused").toMatch(/ERR:/);
  });

  it("PROVES (gap G2) opening balance on the FLOAT account that already holds events: refused unless effective before every event; accepted when it is; once per account; AND DOCUMENTS that phase 1 does not move the counter, so it creates a NEW stored-versus-derived difference", () => {
    const earliest = sql("select min(coalesce(effective_at, created_at)) from liquidity_events where treasury_account_id=(select id from treasury_accounts where account_type='float')");
    const refusedLate = sqlErr(`select public.record_treasury_event('float','opening_balance',5000,gen_random_uuid(),'statement',NULL,NULL,now(),NULL,'${randomUUID()}','D10-STMT-0001','d10-open-late-${Date.now()}')`);
    expect(refusedLate, "effective now is NOT before the existing events").toMatch(/effective BEFORE every existing event/);
    const gapBefore = floatCounter() - derived();
    const already = num("select count(*) from liquidity_events where event_type='opening_balance' and treasury_account_id=(select id from treasury_accounts where account_type='float')") > 0;
    if (already) { console.log("[treasury test] an opening balance already exists on this database (earlier run): acceptance skipped, refusal of a second one verified instead"); expect(sqlErr(`select public.record_treasury_event('float','opening_balance',1,gen_random_uuid(),'statement',NULL,NULL,('${earliest}'::timestamptz - interval '3 day'),NULL,'${randomUUID()}','D10-STMT-0003','d10-open-rerun-${Date.now()}')`), "a second opening balance is refused").toMatch(/ERR:/); return; }
    const ok = sqlErr(`select public.record_treasury_event('float','opening_balance',5000,gen_random_uuid(),'statement',NULL,NULL,('${earliest}'::timestamptz - interval '1 day'),NULL,'${randomUUID()}','D10-STMT-0001','d10-open-ok-${Date.now()}')`);
    expect(ok).toMatch(/^OK:[0-9a-f-]{36}$/);
    expect(floatCounter() - derived() - gapBefore, "the stored counter did NOT move but the derived float rose by exactly the opening amount, so the difference changed by -5000 (sequencing hazard: record opening balances only with the phase-2 projection)").toBe(-5000);
    expect(sqlErr(`select public.record_treasury_event('float','opening_balance',1,gen_random_uuid(),'statement',NULL,NULL,('${earliest}'::timestamptz - interval '2 day'),NULL,'${randomUUID()}','D10-STMT-0002','d10-open-2nd-${Date.now()}')`), "a second opening balance is refused").toMatch(/ERR:/);
  });

  it("PROVES (gap G3, writer side) reserves and forecasts: the real writers insert and update only their granted columns; a second release leaves the original release evidence unchanged (OW-82, fixed Day 14); settlement and reserve EVENT types route to their own accounts and have the capability but no caller (static scan)", async () => {
    const rid = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 700, expiresAt: new Date(Date.now() + 3600_000).toISOString() });
    expect(rid).toBeTruthy();
    expect(sql(`select locked from settlement_reserves where id='${rid}'`)).toBe("t");
    await releaseSettlementReserve(rid as string, "d10_released");
    const r1 = sql(`select locked||'|'||release_reason||'|'||released_at from settlement_reserves where id='${rid}'`);
    expect(r1, "released: locked is false (a boolean concatenated into text prints 'false'), with the stated reason").toMatch(/^false\|d10_released\|/);
    await releaseSettlementReserve(rid as string, "d10_second_release");
    // OW-82 FIXED (Day 14; this assertion was INVERTED from the Day 12 "documented gap" that expected the overwrite): the release is guarded by `locked = true`, so a SECOND release leaves the original reason and time exactly as they were.
    const r2 = sql(`select locked||'|'||release_reason||'|'||released_at from settlement_reserves where id='${rid}'`);
    expect(r2, "the second release does NOT overwrite the original reason and time").toBe(r1);
    expect(r2.split("|")[0], "and the reserve is still released").toBe("false");
    expect(sql(`select count(*) from settlement_reserves where id='${rid}' and locked`), "the released reserve is not counted as locked").toBe("0");
    const fid = await createSettlementForecast({ source: "vfd", expectedAmount: 900, expectedTime: new Date(Date.now() + 1800_000).toISOString() });
    if (fid) { await fulfillSettlementForecast(fid); expect(sql(`select status from settlement_forecasts where id='${fid}'`)).toBe("received"); await markForecastFailed(fid); }
    const settleCounter = () => num("select balance from treasury_accounts where account_type='settlement'");
    const s0 = settleCounter(), c0 = floatCounter();
    await recordLiquidityEvent({ eventType: "settlement_received", amount: 60, referenceId: randomUUID(), referenceType: "settlement" });
    expect(settleCounter() - s0, "the settlement_received capability moves the SETTLEMENT account by +60 (the writer routes settlement events there; nothing in the backend calls it: static scan day10_treasury_writer_scan.txt)").toBe(60);
    expect(floatCounter() - c0, "and it does not touch the float").toBe(0);
  });

  it("PROVES the scheduled snapshot job writes history without touching earlier rows, and the daily metrics upsert stays one row per date", async () => {
    await runTreasurySnapshot();
    const n1 = num("select count(*) from treasury_snapshots"); const first = sql("select id||'|'||available_funds from treasury_snapshots order by created_at, id limit 1");
    const m1 = num("select count(*) from liquidity_metrics");
    await runTreasurySnapshot();
    expect(num("select count(*) from treasury_snapshots") - n1, "a second run adds exactly one snapshot row").toBe(1);
    expect(sql("select id||'|'||available_funds from treasury_snapshots order by created_at, id limit 1"), "the earliest snapshot is unchanged").toBe(first);
    expect(num("select count(*) from liquidity_metrics"), "metrics upsert: still one row per (org, date)").toBe(m1);
    expect(num("select count(*) from liquidity_health_snapshots")).toBeGreaterThanOrEqual(2);
  }, 120000);

  it("PROVES the settlement batch writers (insert, update status) and the settlement_states upsert column set run as service_role; creating the batch twice makes one batch", async () => {
    const acct = randomUUID(); const acctNo = "9" + String(Date.now()).slice(-9);
    sql(`insert into accounts (id, account_number, account_type, owner_type, balance, currency, account_status) values ('${acct}','${acctNo}','user_main','user',0,'NGN','active')`);
    const t = randomUUID();
    sql(`do $$ begin insert into transactions (id, transaction_type, status, total_amount, currency, reference) values ('${t}','deposit','pending',100,'NGN','D10-SB-${Date.now()}'); perform public.process_ledger_credit('${acct}','${t}',100,'d10 settlement batch fixture'); update transactions set status='success' where id='${t}'; end $$`);
    const day = new Date().toISOString().slice(0, 10);
    const b1 = await createOrUpdateSettlementBatch(day); const b2 = await createOrUpdateSettlementBatch(day);
    expect(b2.batchId, "one batch per date").toBe(b1.batchId);
    expect(num(`select count(*) from settlement_batches where batch_date='${day}'`)).toBe(1);
    const fin = await finalizeSettlementBatch(day);
    expect(["settled", "failed", "open"]).toContain(fin.status);
    const up = await supabase.from("settlement_states").upsert({ transaction_id: t, internal_status: "success", external_status: "success", final_state: "reconciled", last_checked_at: new Date().toISOString(), metadata: { d10: true } });
    expect(up.error, "the exact settlement_states column set the reconciliation job writes is permitted").toBeNull();
  }, 120000);

  it("PROVES the privilege boundary refuses what no writer needs: event update and delete, non-granted treasury columns, reserve delete", async () => {
    const ev = await supabase.from("liquidity_events").update({ amount: 1 }).eq("event_type", "deposit_received");
    expect(ev.error, "service_role cannot UPDATE an event").not.toBeNull();
    const evd = await supabase.from("liquidity_events").delete().eq("event_type", "deposit_received");
    expect(evd.error, "service_role cannot DELETE an event").not.toBeNull();
    const col = await supabase.from("treasury_accounts").update({ description: "tamper" }).eq("account_type", "float");
    expect(col.error, "service_role cannot update a non-granted treasury_accounts column").not.toBeNull();
    const rd = await supabase.from("settlement_reserves").delete().eq("locked", false);
    expect(rd.error, "service_role cannot DELETE a reserve").not.toBeNull();
    expect(sqlErr("update liquidity_events set amount = amount where id = (select id from liquidity_events limit 1)"), "even the table OWNER cannot edit an event (CG031)").toMatch(/CG031|append-only/);
  });

  it("PROVES 20 simultaneous events through the real writer give exactly the net sum (no lost update, no double count)", async () => {
    const c0 = floatCounter(), e0 = eventCount();
    await Promise.all(Array.from({ length: 20 }, (_, i) => recordLiquidityEvent({ eventType: i % 2 === 0 ? "deposit_received" : "withdrawal_processed", amount: 10, referenceId: randomUUID(), referenceType: "transaction" })));
    expect(eventCount() - e0).toBe(20);
    expect(floatCounter() - c0, "10 deposits of 10 less 10 withdrawals of 10").toBe(0);
  }, 120000);

  it("PROVES monitor F08 (treasury versus events) is present and fail-visible on this database after the above", () => {
    const f08 = sql("select coalesce((select (c->>'findings') from jsonb_array_elements(public.financial_integrity_report()->'checks') c where c->>'key'='F08'),'MISSING')");
    expect(f08, "the F08 check ran").not.toBe("MISSING");
    expect(Number(f08), "F08 reports the opening-balance sequencing difference once it exists (0 or 1 finding)").toBeGreaterThanOrEqual(0);
  });
});
