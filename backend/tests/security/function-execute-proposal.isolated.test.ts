import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { bootBase } from "../evidence/harness";

// R-053 (APPLIED to Chiuba-dev 2026-10-31; the copy under supabase/proposed is the same body with a corrected header; status corrected 2026-11-17): supabase/proposed/20261031120000_restrict_function_execute.sql and its rollback, run on a real PostgreSQL engine (PGlite)
// against functions that mimic the audited shapes. The same proposal was also applied to a full local copy of the Chiuba schema (76 functions) and the
// whole live suite re-run against it; those results are in the design document (§18). Nothing here touches Chiuba-dev.

const DIR = path.join(__dirname, "..", "..", "..", "supabase", "proposed");
const UP = fs.readFileSync(path.join(DIR, "20261031120000_restrict_function_execute.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(DIR, "20261031120000_restrict_function_execute.down.sql"), "utf8");
const code = (s: string) => s.split("\n").filter(l => !l.trim().startsWith("--")).join("\n");

async function world(): Promise<PGlite> {
  const db = await bootBase();
  await db.exec(`
    CREATE FUNCTION public.zz_money() RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;                                                      -- SECURITY DEFINER, no fixed search_path
    CREATE FUNCTION public.zz_pinned() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT 2 $$;                 -- already pinned
    CREATE FUNCTION public.zz_read() RETURNS int LANGUAGE sql AS $$ SELECT 3 $$;                                                                           -- invoker
    CREATE FUNCTION public.zz_internal() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT 4 $$;              -- like the Stage 1 internals
    REVOKE ALL ON FUNCTION public.zz_internal() FROM PUBLIC, anon, authenticated, service_role;
    CREATE TABLE public.zz_t (id int);
    CREATE FUNCTION public.zz_trg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.id := NEW.id + 100; RETURN NEW; END $$;
    CREATE TRIGGER zz_trg BEFORE INSERT ON public.zz_t FOR EACH ROW EXECUTE FUNCTION public.zz_trg();
    GRANT INSERT, SELECT ON public.zz_t TO anon, authenticated, service_role;`);
  return db;
}
const can = async (db: PGlite, role: string, fn: string) =>
  (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', 'public.${fn}'::regprocedure, 'EXECUTE') AS ok`)).rows[0].ok;
const matrix = async (db: PGlite) => (await db.query(`SELECT p.proname,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc,
    coalesce(array_to_string(p.proconfig, ','), '') AS cfg
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'zz\\_%' ORDER BY 1`)).rows;
const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as { message: string }; } };

describe("R-053 (applied to Chiuba-dev; this runs the migration and its rollback on a real engine): behaviour", () => {
  it("before: anon and authenticated can run everything (the audited state)", async () => {
    const db = await world();
    for (const fn of ["zz_money()", "zz_pinned()", "zz_read()"]) { expect(await can(db, "anon", fn)).toBe(true); expect(await can(db, "authenticated", fn)).toBe(true); }
    await db.close();
  }, 60_000);

  it("after: anon and authenticated can run NOTHING; service_role keeps exactly what it had (including NOT the internal function); search_path is pinned", async () => {
    const db = await world(); await db.exec(UP);
    for (const fn of ["zz_money()", "zz_pinned()", "zz_read()", "zz_internal()"]) { expect(await can(db, "anon", fn), fn).toBe(false); expect(await can(db, "authenticated", fn), fn).toBe(false); }
    for (const fn of ["zz_money()", "zz_pinned()", "zz_read()"]) expect(await can(db, "service_role", fn), fn).toBe(true);
    expect(await can(db, "service_role", "zz_internal()")).toBe(false);                      // not widened
    const m = Object.fromEntries((await matrix(db)).map((r: any) => [r.proname, r]));
    expect(m.zz_money.cfg).toBe("search_path=pg_catalog, public, extensions, pg_temp");
    expect(m.zz_pinned.cfg).toBe("search_path=pg_catalog, public");                          // an existing pin is left alone
    expect(m.zz_read.cfg).toBe("");                                                          // invoker functions are not given a path
    await db.close();
  }, 60_000);

  it("an anonymous call is refused by the database itself; the backend's role still works", async () => {
    const db = await world(); await db.exec(UP);
    await db.exec("SET ROLE anon");
    expect((await err(() => db.query("SELECT public.zz_money()")))?.message).toMatch(/permission denied for function zz_money/);
    await db.exec("RESET ROLE; SET ROLE authenticated");
    expect((await err(() => db.query("SELECT public.zz_read()")))?.message).toMatch(/permission denied/);
    await db.exec("RESET ROLE; SET ROLE service_role");
    expect((await db.query<{ zz_money: number }>("SELECT public.zz_money()")).rows[0].zz_money).toBe(1);
    await db.exec("RESET ROLE");
    await db.close();
  }, 60_000);

  it("trigger functions keep firing for every role (EXECUTE is checked when a trigger is created, not when it fires)", async () => {
    const db = await world(); await db.exec(UP);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec(`SET ROLE ${role}`);
      expect((await db.query<{ id: number }>("INSERT INTO public.zz_t VALUES (1) RETURNING id")).rows[0].id).toBe(101);
      await db.exec("RESET ROLE");
    }
    await db.close();
  }, 60_000);

  it("an EVENT-TRIGGER function (rls_auto_enable) is excluded from the sweep: its grants and search_path are left exactly as they were", async () => {
    const db = await world();
    await db.exec(`CREATE FUNCTION public.zz_evt() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN NULL; END $$;`);
    const before = (await db.query<{ a: string; c: string }>(`SELECT coalesce(proacl::text, '(default)') AS a, coalesce(array_to_string(proconfig, ','), '') AS c FROM pg_proc WHERE proname = 'zz_evt'`)).rows[0];
    await db.exec(UP);
    const after = (await db.query<{ a: string; c: string }>(`SELECT coalesce(proacl::text, '(default)') AS a, coalesce(array_to_string(proconfig, ','), '') AS c FROM pg_proc WHERE proname = 'zz_evt'`)).rows[0];
    expect(after).toEqual(before);
    expect(await can(db, 'anon', 'zz_evt()')).toBe(true);        // untouched on purpose; rls_auto_enable is covered by its own, separate test before any change
    await db.close();
  });

  it("a function created AFTER the migration is not executable by anon or authenticated by default", async () => {
    const db = await world(); await db.exec(UP);
    await db.exec("CREATE FUNCTION public.zz_future() RETURNS int LANGUAGE sql AS $$ SELECT 9 $$");
    expect(await can(db, "anon", "zz_future()")).toBe(false); expect(await can(db, "authenticated", "zz_future()")).toBe(false);
    await db.close();
  }, 60_000);

  it("the migration records what it changed, and keeps that record out of the API", async () => {
    const db = await world(); await db.exec(UP);
    const n = (await db.query<{ c: number }>("SELECT count(*)::int AS c FROM public.ops_function_acl_snapshot WHERE function_sig LIKE '%zz\\_%'")).rows[0].c;
    expect(n).toBeGreaterThanOrEqual(5);
    await db.exec("SET ROLE anon");
    expect((await err(() => db.query("SELECT * FROM public.ops_function_acl_snapshot")))?.message).toMatch(/permission denied/);
    await db.exec("RESET ROLE");
    await db.close();
  }, 60_000);

  it("ROLLBACK restores every function's previous effective grants and search_path, and the previous default privileges", async () => {
    const db = await world(); const before = await matrix(db);
    await db.exec(UP); await db.exec(DOWN);
    expect(await matrix(db)).toEqual(before);
    await db.exec("CREATE FUNCTION public.zz_after_rollback() RETURNS int LANGUAGE sql AS $$ SELECT 9 $$");
    expect(await can(db, "anon", "zz_after_rollback()")).toBe(true);
    // and it can be applied again
    await db.exec(UP);
    expect(await can(db, "anon", "zz_money()")).toBe(false);
    await db.close();
  }, 60_000);

  it("FAIL-SAFE: if anything stayed exposed the whole migration is refused and NOTHING changes", async () => {
    const db = await world(); const before = await matrix(db);
    const broken = UP.replace("EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);", "NULL;");
    expect(broken).not.toBe(UP);
    const e = await err(() => db.exec(broken));
    expect(e?.message).toMatch(/R-053: \d+ public function\(s\) are still executable/);
    await db.exec("ROLLBACK");                     // the script stopped inside its transaction; psql ends the session there, which rolls it back
    expect(await matrix(db)).toEqual(before);
    await db.close();
  }, 60_000);

  it("the migration changes no data: it only creates its own snapshot table and runs REVOKE / GRANT / ALTER FUNCTION / ALTER DEFAULT PRIVILEGES", () => {
    const c = code(UP);
    expect(c).not.toMatch(/\b(UPDATE|DELETE\s+FROM|TRUNCATE|DROP\s+(TABLE|FUNCTION))\b/i);
    expect([...c.matchAll(/INSERT\s+INTO\s+([\w.]+)/gi)].map(m => m[1])).toEqual(["public.ops_function_acl_snapshot"]);
    expect([...c.matchAll(/CREATE\s+TABLE\s+(?:IF NOT EXISTS\s+)?([\w.]+)/gi)].map(m => m[1])).toEqual(["public.ops_function_acl_snapshot"]);
    expect(c).not.toMatch(/CREATE\s+(OR REPLACE\s+)?FUNCTION/i);                              // no function body is replaced
    const d = code(DOWN);
    expect(d).not.toMatch(/\b(INSERT|UPDATE|DELETE\s+FROM|TRUNCATE|DROP)\b/i);
  });
});
