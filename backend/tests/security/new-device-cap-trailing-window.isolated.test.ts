import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FG-41 (founder-approved 10 December 2026): the new-device cap in the DATABASE measures the trailing 24 hours, like lib/rules.ts. The UNAPPLIED, PROPOSED migration supabase/proposed/20261210100000 (and its DOWN file; moved out of supabase/migrations on 10 December 2026 so fresh builds are not blocked by its placeholders) run on an in-memory real PostgreSQL ENGINE (PGlite)
// over the historical 20261108120000 function and trigger. Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT hosted, NOT the real project's schema, grants or data.
// The two fingerprint placeholders in the migration are replaced here by fingerprints computed (with the repository's exact expressions) on THIS in-memory baseline; the real values are NOT claimed reproduced.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const OLD = read("supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql");
const UP_RAW = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.sql");
const DOWN = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.down.sql");
const U = "11111111-1111-4111-8111-111111111111";
const FN_FP = `SELECT md5(regexp_replace(pg_get_functiondef(p.oid), '\\mextensions\\.', '', 'g')) AS h FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='enforce_new_device_outflow_cap'`;
const TRG_FP = `SELECT md5(regexp_replace(pg_get_triggerdef(t.oid), '\\mextensions\\.', '', 'g') || '|' || t.tgenabled::text) AS h FROM pg_trigger t WHERE t.tgrelid='public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname='transactions_new_device_outflow_cap'`;
let db: PGlite;
const one = async (q: string) => ((await db.query<{ h: string }>(q)).rows[0] as { h: string }).h;
const upSql = async () => UP_RAW.replace("@@FG41_FUNCTION_FINGERPRINT@@", await one(FN_FP)).replace("@@FG41_TRIGGER_FINGERPRINT@@", await one(TRG_FP));
const tryRun = async (sql: string) => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none open */ } return (e as Error).message; } };
const tx = (type: string, amount: number, hoursAgo: number, status = "success", key: string | null = null) =>
  `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key, created_at) VALUES ('${U}', '${type}', '${status}', ${amount}, ${key ? `'${key}'` : "NULL"}, now() - interval '${hoursAgo} hours')`;
const insertNow = (type: string, amount: number, status = "pending", key: string | null = null) => db.exec(tx(type, amount, 0, status, key));
const device = (kind: string, hoursAgo: number, bound = true) => `INSERT INTO public.devices (user_id, is_bound, activation_kind, activated_at) VALUES ('${U}', ${bound}, '${kind}', now() - interval '${hoursAgo} hours')`;

async function baseline(): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiated_by uuid, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.devices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, is_bound boolean NOT NULL DEFAULT true, activation_kind text, activated_at timestamptz NOT NULL DEFAULT now());`);
  await d.exec(OLD);                                                                                                // the historical function and trigger
  await d.exec(`REVOKE ALL ON FUNCTION public.enforce_new_device_outflow_cap() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO service_role;`);
  return d;
}
beforeEach(async () => { db = await baseline(); });

describe("the trailing 24-hour window (the FG-41 defect and its correction)", () => {
  // Device A, then B (replacement) with 15,000 spent; an hour ago the account was replaced again, to C.
  const scenario = async () => { await db.exec(`${device("replacement", 3, false)}; ${tx("withdrawal", 15_000, 2)}; ${device("replacement", 1)};`); };
  it("BEFORE the change (historical function): the second replacement resets the count and 10,000 more is accepted, so 25,000 leaves in 24 hours (the defect)", async () => {
    await scenario(); await insertNow("withdrawal", 10_000); expect(Number((await db.query<{ s: string }>("SELECT sum(total_amount) s FROM public.transactions")).rows[0].s)).toBe(25_000);
  });
  it("AFTER the change: the same 10,000 is refused with NEW_DEVICE_CAP_EXCEEDED, and 5,000 is still accepted", async () => {
    await scenario(); expect(await tryRun(await upSql())).toBeNull();
    await expect(insertNow("withdrawal", 10_000)).rejects.toThrow(/NEW_DEVICE_CAP_EXCEEDED/); await insertNow("withdrawal", 5_000);
  });
  it("exactly 20,000 is accepted and 20,001 is refused (trailing 24 hours, five covered types together)", async () => {
    await db.exec(`${device("replacement", 1)}; ${tx("transfer", 12_000, 5)}; ${tx("airtime", 3_000, 20)}`); expect(await tryRun(await upSql())).toBeNull();
    await expect(insertNow("bill", 5_001)).rejects.toThrow(/NEW_DEVICE_CAP_EXCEEDED/); await insertNow("bill", 5_000); await expect(insertNow("data", 1)).rejects.toThrow(/NEW_DEVICE_CAP_EXCEEDED/);
  });
  it("spending older than 24 hours no longer counts (the window really trails)", async () => {
    await db.exec(`${device("replacement", 1)}; ${tx("withdrawal", 19_000, 25)}`); expect(await tryRun(await upSql())).toBeNull(); await insertNow("withdrawal", 20_000);
  });
  it("an idempotent replay of an already-recorded request is not refused by the cap (unchanged behaviour)", async () => {
    await db.exec(`${device("replacement", 1)}; ${tx("withdrawal", 19_000, 1, "success", "k1")}`); expect(await tryRun(await upSql())).toBeNull(); await insertNow("withdrawal", 19_000, "pending", "k1");
    await expect(insertNow("withdrawal", 19_000, "pending", "k2")).rejects.toThrow(/NEW_DEVICE_CAP_EXCEEDED/);
  });
  it("failed and reversed transactions are not counted; pending, processing and success are (the same three states as the daily limit)", async () => {
    await db.exec(`${device("replacement", 1)}; ${tx("withdrawal", 9_000, 2, "failed")}; ${tx("withdrawal", 9_000, 2, "reversed")}; ${tx("withdrawal", 4_000, 2, "pending")}; ${tx("withdrawal", 3_000, 2, "processing")}; ${tx("withdrawal", 3_000, 2, "success")}`);
    expect(await tryRun(await upSql())).toBeNull(); await insertNow("withdrawal", 10_000); await expect(insertNow("withdrawal", 1)).rejects.toThrow(/NEW_DEVICE_CAP_EXCEEDED/);
  });
  it("contributions, payouts and deposits neither count nor are limited", async () => {
    await db.exec(`${device("replacement", 1)}; ${tx("contribution", 50_000, 2)}; ${tx("payout", 50_000, 2)}; ${tx("deposit", 50_000, 2)}`); expect(await tryRun(await upSql())).toBeNull();
    await insertNow("withdrawal", 20_000); for (const t of ["contribution", "payout", "deposit"]) await insertNow(t, 90_000);
  });
  it("no restriction (no bound replacement device in the last 24 hours): no cap", async () => {
    await db.exec(`${device("replacement", 30)}; ${tx("withdrawal", 19_000, 1)}`); expect(await tryRun(await upSql())).toBeNull(); await insertNow("withdrawal", 50_000);
  });
});

describe("the migration's guards abort safely and change nothing", () => {
  const unchanged = async (before: string) => { expect(await one(FN_FP)).toBe(before); };
  it("with the fingerprint placeholders still in place the migration refuses (it cannot be applied by accident)", async () => {
    const before = await one(FN_FP); expect(await tryRun(UP_RAW)).toMatch(/FG-41 guard: function fingerprint/); await unchanged(before);
  });
  it("a drifted function body is refused", async () => {
    const up = await upSql(); await db.exec(`CREATE OR REPLACE FUNCTION public.enforce_new_device_outflow_cap() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`);
    const before = await one(FN_FP); expect(await tryRun(up)).toMatch(/function fingerprint/); await unchanged(before);
  });
  it("a drifted trigger (disabled) is refused", async () => {
    const up = await upSql(); await db.exec("ALTER TABLE public.transactions DISABLE TRIGGER transactions_new_device_outflow_cap"); const before = await one(FN_FP);
    expect(await tryRun(up)).toMatch(/trigger fingerprint/); await unchanged(before);
  });
  it.each([
    ["PUBLIC holds EXECUTE", "GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO PUBLIC", /PUBLIC holds|anon has|authenticated has/],
    ["anon holds EXECUTE", "GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO anon", /unexpected grantee/],
    ["authenticated holds EXECUTE", "GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO authenticated", /unexpected grantee/],
    ["service_role lost EXECUTE", "REVOKE EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() FROM service_role", /service_role must hold EXECUTE/],
    ["an unexpected role holds EXECUTE", "CREATE ROLE intruder NOLOGIN; GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO intruder", /unexpected grantee/],
  ])("ACL drift (%s) is refused", async (_n, sql, re) => {
    const up = await upSql(); await db.exec(sql); const before = await one(FN_FP); expect(await tryRun(up)).toMatch(re); await unchanged(before);
  });
  it("an ACL stripped down to the owner alone (service_role lost its access entirely) is refused; a literal NULL ACL cannot be recreated here, so that guard line is source-reviewed only", async () => {
    const up = await upSql(); await db.exec("REVOKE ALL ON FUNCTION public.enforce_new_device_outflow_cap() FROM PUBLIC, service_role"); const before = await one(FN_FP);
    expect(await tryRun(up)).toMatch(/FG-41 guard/); await unchanged(before);
  });
  it("a missing function or trigger is refused", async () => {
    const up = await upSql(); await db.exec("DROP TRIGGER transactions_new_device_outflow_cap ON public.transactions"); expect(await tryRun(up)).toMatch(/exactly one non-internal trigger/);
    await db.exec("DROP FUNCTION public.enforce_new_device_outflow_cap() CASCADE"); expect(await tryRun(up)).toMatch(/exactly one public\.enforce_new_device_outflow_cap/);
  });
});

describe("the DOWN file", () => {
  it("restores the EXACT 20261108120000 function AND insert trigger (same fingerprints as before the UP), removes the update trigger, clears the markers, and leaves the ACL alone", async () => {
    const fnBefore = await one(FN_FP), trgBefore = await one(TRG_FP); const aclBefore = JSON.stringify((await db.query("SELECT proacl::text FROM pg_proc WHERE proname='enforce_new_device_outflow_cap'")).rows);
    expect(await tryRun(await upSql())).toBeNull(); expect(await one(FN_FP)).not.toBe(fnBefore); expect(await one(TRG_FP)).not.toBe(trgBefore);
    expect(await tryRun(DOWN)).toBeNull(); expect(await one(FN_FP)).toBe(fnBefore); expect(await one(TRG_FP)).toBe(trgBefore);
    expect((await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'transactions_new_device_outflow_cap_update'")).rows[0]).toEqual({ n: 0 });
    expect((await db.query("SELECT obj_description('public.enforce_new_device_outflow_cap()'::regprocedure, 'pg_proc') AS c")).rows[0]).toEqual({ c: null });
    expect(JSON.stringify((await db.query("SELECT proacl::text FROM pg_proc WHERE proname='enforce_new_device_outflow_cap'")).rows)).toBe(aclBefore);
  });
  it("the UP changes what it says and nothing else of the function: window, states, self-exclusion and insert-only replay; the cap, the lock key, the covered types, the restriction condition and the refusal text are kept", () => {
    const code = UP_RAW.split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(code).toContain("AND created_at >= now() - interval '24 hours';"); expect(code).toContain("AND status::text IN ('pending', 'processing', 'success')"); expect(code).toContain("AND metadata -> 'successAfterReversal' ->> 'source' IN ('webhook', 'poller')"); expect(code).toContain("AND NOT (metadata ? 'outflowReturned')"); expect(code).toContain("AND updated_at >= now() - interval '24 hours' - interval '10 minutes'"); expect(code).toContain("AND id <> NEW.id");
    expect(code.match(/IF TG_OP = 'INSERT' AND NEW.idempotency_key IS NOT NULL/g)).toHaveLength(2);
    for (const kept of ["c_cap       CONSTANT numeric := 20000;", "hashtextextended('new_device_outflow_cap:' || NEW.initiated_by::text, 0)", "AND activation_kind = 'replacement'", "AND activated_at > now() - interval '24 hours';", "RAISE EXCEPTION 'NEW_DEVICE_CAP_EXCEEDED'", "format('used=%s requested=%s cap=%s', v_used, NEW.total_amount, c_cap)"]) expect(code, kept).toContain(kept);
    expect(code).not.toContain("v_activated;");
  });
  it("the UP changes no table, grant or unrelated object: its only DROP is the one trigger it replaces", () => {
    const code = UP_RAW.split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/ALTER TABLE|GRANT |REVOKE |TRUNCATE|DELETE FROM|DROP FUNCTION|CASCADE/i); expect(code.match(/DROP TRIGGER/g)).toHaveLength(1);
  });
});
