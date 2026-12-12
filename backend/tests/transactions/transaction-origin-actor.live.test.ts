import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// DAY 104, STAGE D (DR-TL3) on the DISPOSABLE database (refused anywhere else): origin and actor are additive, constrained, write-once, legacy-safe and enforceable from a cutover; the database writers set them.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const run = (q: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const code = (q: string): string => { try { run(q); return "OK"; } catch (e) { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String((e as { stderr?: unknown }).stderr ?? e)); return m ? m[1] : "ERR"; } };
const here = (f: string) => path.resolve(__dirname, "../../../supabase/proposed", f);
const file = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const USER = () => run("select user_id from profiles order by user_id limit 1");
const ADMIN = randomUUID();
const ins = (type: string, cols = "", vals = "") => { const id = randomUUID(); return { id, sql: `insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by${cols}) values ('${id}', 'OA-${id.slice(0, 8)}', '${type}', 'pending', 100, 'NGN', '${USER()}'${vals})` }; };
// the cutover instant is a constant inside the trigger function; activating the requirement is a CREATE OR REPLACE of that one function
const GUARD_BODY = (ts: string) => "create or replace function public.guard_transaction_origin_required() returns trigger language plpgsql set search_path = pg_catalog, public as $f$ declare required_from constant timestamptz := '" + ts + "'; begin if new.origin is null and now() >= required_from then raise exception 'a new transaction must record its origin (customer, group, system or admin)' using errcode = 'CG035'; end if; return new; end $f$";
const setRequiredFrom = (ts: string) => run(GUARD_BODY(ts));

beforeAll(() => { if (LOCAL && Number(run("select count(*) from information_schema.columns where table_name='transactions' and column_name='origin'")) === 0) file(here("20261128120000_transaction_origin_actor.sql")); });
afterAll(() => { if (LOCAL) setRequiredFrom("infinity"); });

d("DR-TL3: origin and actor columns", () => {
  it("additive: nullable columns exist; the legacy rows are untouched and stay NULL (no backfill); the guard triggers are in place", () => {
    expect(run("select string_agg(column_name||':'||is_nullable, ',' order by column_name) from information_schema.columns where table_name='transactions' and column_name in ('origin','actor_id')")).toBe("actor_id:YES,origin:YES");
    expect(Number(run("select count(*) from transactions where origin is not null and created_at < now() - interval '1 hour'"))).toBe(0);
    expect(Number(run("select count(*) from transactions where created_at < now() - interval '1 hour'"))).toBeGreaterThan(0);
    expect(run("select count(*) from pg_trigger where tgrelid='public.transactions'::regclass and tgname in ('trg_transactions_facts_immutable','trg_transactions_origin_required') and tgenabled='O'")).toBe("2");
  });

  it("values: customer and admin need an actor; system and group must not have one; legacy NULL/NULL is valid; anything else is refused (23514), including a NULL origin with an actor", () => {
    for (const [o, a] of [["customer", `'${USER()}'`], ["admin", `'${ADMIN}'`], ["system", "NULL"], ["group", "NULL"], [null, "NULL"]] as const) {
      expect(code(ins("transfer", ", origin, actor_id", `, ${o ? `'${o}'` : "NULL"}, ${a}`).sql), `${o}/${a}`).toBe("OK");
    }
    for (const [o, a] of [["customer", "NULL"], ["admin", "NULL"], ["system", `'${ADMIN}'`], ["group", `'${ADMIN}'`], ["robot", "NULL"], [null, `'${ADMIN}'`]] as const) {
      expect(code(ins("transfer", ", origin, actor_id", `, ${o ? `'${o}'` : "NULL"}, ${a}`).sql), `${o}/${a}`).toBe("23514");
    }
  });

  it("WRITE-ONCE: origin and actor cannot be changed or filled in later, for new rows and for legacy rows (CG032 for every role); other updates still work", () => {
    const r = ins("transfer", ", origin, actor_id", `, 'system', NULL`); run(r.sql);
    expect(code(`update transactions set origin='admin', actor_id='${ADMIN}' where id='${r.id}'`)).toBe("CG032");
    expect(code(`update transactions set origin='customer' where id='${r.id}'`)).toMatch(/CG032|23514/);
    const legacy = run("select id from transactions where origin is null and created_at < now() - interval '1 hour' limit 1");
    expect(code(`update transactions set origin='system' where id='${legacy}'`)).toBe("CG032");
    expect(code(`update transactions set actor_id='${ADMIN}', origin='admin' where id='${legacy}'`)).toBe("CG032");
    expect(code(`update transactions set metadata = metadata || '{"note":"still updatable"}'::jsonb where id='${r.id}'`)).toBe("OK");
    expect(run(`select origin || '|' || coalesce(actor_id::text,'null') from transactions where id='${r.id}'`)).toBe("system|null");
  });

  it("CUTOVER: before it a row without origin is accepted; after it a new row without origin is refused (CG035), a row with origin is accepted, legacy rows and other updates are unaffected; restored afterwards", () => {
    setRequiredFrom("infinity"); expect(code(ins("transfer").sql)).toBe("OK");
    setRequiredFrom("2000-01-01T00:00:00Z");
    try {
      expect(code(ins("transfer").sql)).toBe("CG035");
      expect(code(ins("transfer", ", origin, actor_id", `, 'customer', '${USER()}'`).sql)).toBe("OK");
      const legacy = run("select id from transactions where origin is null and created_at < now() - interval '1 hour' limit 1");
      expect(code(`update transactions set metadata = metadata || '{"x":1}'::jsonb where id='${legacy}'`)).toBe("OK");
    } finally { setRequiredFrom("infinity"); }
    expect(code(ins("transfer").sql)).toBe("OK");
  });

  it("database writers: the fee, reversal and operating-credit functions create SYSTEM rows by default and ADMIN rows (with the administrator) when asked; invalid origins are refused (CG042)", () => {
    const [aid, uid] = run("select a.id || '|' || a.owner_id from accounts a where a.owner_type='user' and a.account_type='user_main' and a.account_status::text='active' and a.balance >= 5000 order by a.id limit 1").split("|");
    const op = run("select id from accounts where account_type='chiuba_operating' limit 1");
    const orig = randomUUID(); run(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, origin, actor_id, metadata) values ('${orig}','OA-W-${orig.slice(0, 6)}','withdrawal','pending',1000,'NGN','${uid}','customer','${uid}', '{}')`);
    run(`select public.process_ledger_debit('${aid}'::uuid, '${orig}'::uuid, 1000, 'debit', null, 'withdrawal', '{}'::jsonb)`);
    run(`select * from public.post_reversal_credit('${aid}'::uuid, '${uid}'::uuid, 1000, 'outward-reversal-${orig}', '${orig}'::uuid, 'r', jsonb_build_object('originalTransactionId','${orig}'))`);
    expect(run(`select origin || '|' || coalesce(actor_id::text,'null') from transactions where idempotency_key='outward-reversal-${orig}'`)).toBe("system|null");
    run(`select * from public.post_fee_charge('${aid}'::uuid, '${op}'::uuid, '${uid}'::uuid, 10, 'outward-fee-${orig}', 'fee', jsonb_build_object('originalTransactionId','${orig}'))`);
    expect(run(`select origin || '|' || coalesce(actor_id::text,'null') from transactions where idempotency_key='outward-fee-${orig}'`)).toBe("system|null");
    const adminKeyId = randomUUID(); run(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, origin, actor_id, metadata) values ('${adminKeyId}','OA-A-${adminKeyId.slice(0, 6)}','withdrawal','pending',500,'NGN','${uid}','customer','${uid}','{}')`);
    run(`select public.process_ledger_debit('${aid}'::uuid, '${adminKeyId}'::uuid, 500, 'debit', null, 'withdrawal', '{}'::jsonb)`); run(`update transactions set status='success' where id='${adminKeyId}'`);
    run(`select * from public.post_operating_credit('reversal', '${op}'::uuid, '${aid}'::uuid, '${uid}'::uuid, 500, 'outward-reversal-${adminKeyId}', 'admin reversal', jsonb_build_object('originalTransactionId','${adminKeyId}','_origin','admin','_actorId','${ADMIN}'))`);
    expect(run(`select origin || '|' || coalesce(actor_id::text,'null') from transactions where idempotency_key='outward-reversal-${adminKeyId}'`)).toBe("admin|" + ADMIN);
    expect(code(`select * from public.post_operating_credit('reward', '${op}'::uuid, '${aid}'::uuid, '${uid}'::uuid, 50, 'referral-reward-${randomUUID()}', 'x', jsonb_build_object('_origin','customer','_actorId','${ADMIN}'))`)).toBe("CG042");
  });
});
