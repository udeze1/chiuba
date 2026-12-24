import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// W57: the migration tests the KYC Stage 3-6 migrations K1, K4, K7 and K8 never had in the repository (their checks existed only as scratch evidence documents).
// The files are PROPOSED copies that the KYC records say are installed on the hosted Chiuba-dev database; hosted state is NOT verified here and nothing is applied anywhere.
// PostgreSQL ENGINE (PGlite), one in-memory instance, rebuilt from a SYNTHETIC scaffold before each test. Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT hosted, NOT the real schema, roles or data.
// NOT covered here (still needing their own tests): K2 and K3 (they replace apply_kyc_decision and need the Stage 2 function and its tables), K5 (identity hash versioning) and K6 (verification quality).
// The proposed copies live in the main checkout's supabase/proposed; this test reads them from there, or from supabase/proposed after consolidation.
const roots = [path.resolve(__dirname, "../../.."), "C:/Users/DELL/chiuba"];
const find = (name: string): string => { for (const r of roots) { const p = path.join(r, "supabase", "proposed", name); if (fs.existsSync(p)) return fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"); } throw new Error("not found: " + name); };
const K1 = find("20261203100000_identity_record_protection.sql"), K1D = find("20261203100000_identity_record_protection.down.sql");
const K4 = find("20261203130000_audit_reliability.sql"), K4D = find("20261203130000_audit_reliability.down.sql");
const K7 = find("20261203160000_liveness_rule_definition_seed.sql"), K7D = find("20261203160000_liveness_rule_definition_seed.down.sql");
const K8 = find("20261203170000_group_rule_definitions_seed.sql"), K8D = find("20261203170000_group_rule_definitions_seed.down.sql");

const SCAFFOLD = `
DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
CREATE TABLE public.profiles (id serial PRIMARY KEY, full_name text, kyc_tier int, kyc_status text);
CREATE TABLE public.kyc_profiles (id serial PRIMARY KEY, v text);
CREATE TABLE public.identity_verification (user_id text PRIMARY KEY, phone_verified boolean, bvn_verified boolean, nin_verified boolean, selfie_verified boolean, address_verified boolean);
CREATE TABLE public.identity_documents (id serial PRIMARY KEY, status text, reviewed_at timestamptz, document_number text);
CREATE TABLE public.consent_records (id serial PRIMARY KEY, consent_type text, withdrawn_at timestamptz, updated_at timestamptz);
CREATE TABLE public.aml_cases (id serial PRIMARY KEY, note text);
CREATE TABLE public.kyc_actions (id serial PRIMARY KEY, v text);
CREATE TABLE public.identity_audit_logs (id serial PRIMARY KEY, v text);
CREATE TABLE public.bvn_checks (id serial PRIMARY KEY, v text);
CREATE TABLE public.nin_checks (id serial PRIMARY KEY, v text);
CREATE TABLE public.sanctions_checks (id serial PRIMARY KEY, v text);
CREATE TABLE public.admin_actions (id serial PRIMARY KEY, action_type text);
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
CREATE FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text) RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION public.audit_block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append_only_stub' USING ERRCODE = 'AU002'; END $$;
CREATE TABLE public.rule_definitions (id uuid PRIMARY KEY, event_type text, outcome_status text, scope text, priority int, risk_severity text, min_kyc_tier int, max_transaction_limit numeric, signal_core text, signal_value numeric, description text, is_active boolean);
CREATE TABLE public.rule_execution_log (id serial PRIMARY KEY, rule_id uuid);
CREATE TABLE public.rule_appeals (id serial PRIMARY KEY, rule_id uuid);
CREATE TABLE public.behavioral_signals (id serial PRIMARY KEY, rule_id uuid);
`;
let db: PGlite;
const run = async (sql: string): Promise<string | null> => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const n = async (sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0].n);
async function fresh() { await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await db.exec(SCAFFOLD); }
beforeAll(async () => { db = new PGlite(); }, 120_000);
const T = 120_000;

describe("K1 identity_record_protection (proposed copy; hosted Chiuba-dev state unverified)", () => {
  it("refuses to apply when its prerequisites are missing (apply_kyc_decision, audit_block_mutation) and changes nothing", async () => {
    await fresh(); await db.exec("DROP FUNCTION public.audit_block_mutation()"); expect(await run(K1)).toMatch(/prerequisite missing: audit_block_mutation/); expect(await n("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'identity_block_hard_delete'")).toBe(0);
    await fresh(); await db.exec("DROP FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text)"); expect(await run(K1)).toMatch(/prerequisite missing: 20261118100000/);
  }, T);
  it("hard deletes and truncates are refused on the five identity tables; ordinary inserts and reads still work", async () => {
    await fresh(); expect(await run(K1)).toBeNull();
    for (const t of ["kyc_profiles", "identity_documents", "consent_records", "aml_cases"]) {
      await db.exec(`INSERT INTO public.${t} DEFAULT VALUES`); expect(await run(`DELETE FROM public.${t}`), t).toMatch(/identity_record_protected/); expect(await run(`TRUNCATE public.${t}`), t).toMatch(/identity_record_protected/); expect(await n(`SELECT count(*)::int AS n FROM public.${t}`), t).toBe(1);
    }
    await db.exec("INSERT INTO public.identity_verification (user_id, phone_verified) VALUES ('u1', true)"); expect(await run("DELETE FROM public.identity_verification")).toMatch(/identity_record_protected/);
  }, T);
  it("the five audit-style tables become append-only (update, delete, truncate go through the audit block function)", async () => {
    await fresh(); await run(K1);
    for (const t of ["kyc_actions", "identity_audit_logs", "bvn_checks", "nin_checks", "sanctions_checks"]) {
      await db.exec(`INSERT INTO public.${t} (v) VALUES ('a')`); expect(await run(`UPDATE public.${t} SET v = 'b'`), t).toMatch(/append_only_stub/); expect(await run(`DELETE FROM public.${t}`), t).toMatch(/append_only_stub/); expect(await run(`TRUNCATE public.${t}`), t).toMatch(/append_only_stub/);
    }
  }, T);
  it("a verified flag can only move forward: true to false is refused, false to true is allowed", async () => {
    await fresh(); await run(K1); await db.exec("INSERT INTO public.identity_verification (user_id, bvn_verified, selfie_verified) VALUES ('u1', true, false)");
    expect(await run("UPDATE public.identity_verification SET bvn_verified = false")).toMatch(/cannot be set back to false/); expect(await run("UPDATE public.identity_verification SET selfie_verified = true")).toBeNull();
  }, T);
  it("an identity document may change only status and reviewed_at; a consent record can only be withdrawn, once", async () => {
    await fresh(); await run(K1); await db.exec("INSERT INTO public.identity_documents (status, document_number) VALUES ('pending', 'X1')");
    expect(await run("UPDATE public.identity_documents SET document_number = 'X2'")).toMatch(/only status and reviewed_at/); expect(await run("UPDATE public.identity_documents SET status = 'approved', reviewed_at = now()")).toBeNull();
    await db.exec("INSERT INTO public.consent_records (consent_type) VALUES ('terms')");
    expect(await run("UPDATE public.consent_records SET consent_type = 'other'")).toMatch(/can only be withdrawn/); expect(await run("UPDATE public.consent_records SET withdrawn_at = now()")).toBeNull(); expect(await run("UPDATE public.consent_records SET withdrawn_at = now() + interval '1 day'")).toMatch(/can only be withdrawn/);
  }, T);
  it("the backend role loses direct writes to kyc_profiles and to profiles.kyc_tier and kyc_status, and keeps the other profile columns", async () => {
    await fresh(); await run(K1);
    expect(await n("SELECT has_table_privilege('service_role', 'public.kyc_profiles', 'INSERT')::int AS n")).toBe(0);
    expect(await n("SELECT has_column_privilege('service_role', 'public.profiles', 'kyc_tier', 'UPDATE')::int AS n")).toBe(0); expect(await n("SELECT has_column_privilege('service_role', 'public.profiles', 'kyc_status', 'UPDATE')::int AS n")).toBe(0); expect(await n("SELECT has_column_privilege('service_role', 'public.profiles', 'full_name', 'UPDATE')::int AS n")).toBe(1);
  }, T);
  it("applying it twice is safe, and the rollback removes the protections and restores the grants, losing no row", async () => {
    await fresh(); expect(await run(K1)).toBeNull(); expect(await run(K1)).toBeNull(); await db.exec("INSERT INTO public.kyc_profiles (v) VALUES ('keep')");
    expect(await run(K1D)).toBeNull(); expect(await run("DELETE FROM public.identity_documents")).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'identity_block_hard_delete'")).toBe(0); expect(await n("SELECT count(*)::int AS n FROM public.kyc_profiles")).toBe(1);
    expect(await n("SELECT has_column_privilege('service_role', 'public.profiles', 'kyc_tier', 'UPDATE')::int AS n")).toBe(1);
  }, T);
});

describe("K4 audit_reliability (needs K1; proposed copy)", () => {
  it("refuses without K1 (its hard-delete function)", async () => { await fresh(); expect(await run(K4)).toMatch(/prerequisite missing: 20261203100000/); expect(await n("SELECT count(*)::int AS n FROM pg_class WHERE relname = 'admin_audit_fallback'")).toBe(0); }, T);
  it("adds a partial unique idempotency key to admin_actions (many nulls allowed, a repeated key refused)", async () => {
    await fresh(); await run(K1); expect(await run(K4)).toBeNull();
    await db.exec("INSERT INTO public.admin_actions (action_type) VALUES ('a'), ('b')"); await db.exec("INSERT INTO public.admin_actions (action_type, idempotency_key) VALUES ('c', 'k1')"); expect(await run("INSERT INTO public.admin_actions (action_type, idempotency_key) VALUES ('d', 'k1')")).toMatch(/duplicate key|unique/i);
  }, T);
  it("the fallback table is append-only: only replay bookkeeping changes, replayed_at is set once, rows and the table cannot be deleted or truncated, and the tier is constrained", async () => {
    await fresh(); await run(K1); await run(K4); await db.exec("INSERT INTO public.admin_audit_fallback (tier, action_type, payload) VALUES ('B', 'x', '{}'::jsonb)");
    expect(await run("UPDATE public.admin_audit_fallback SET action_type = 'y'")).toMatch(/audit_fallback_protected/); expect(await run("UPDATE public.admin_audit_fallback SET replayed_at = now(), replay_attempts = 1")).toBeNull();
    expect(await run("UPDATE public.admin_audit_fallback SET replayed_at = now() + interval '1 day'")).toMatch(/audit_fallback_protected/); expect(await run("DELETE FROM public.admin_audit_fallback")).toMatch(/identity_record_protected/); expect(await run("TRUNCATE public.admin_audit_fallback")).toMatch(/identity_record_protected/);
    expect(await run("INSERT INTO public.admin_audit_fallback (tier, action_type, payload) VALUES ('Z', 'x', '{}'::jsonb)")).toMatch(/check/i);
  }, T);
  it("the backend role can only read, insert and update the two bookkeeping columns", async () => {
    await fresh(); await run(K1); await run(K4);
    expect(await n("SELECT has_table_privilege('service_role', 'public.admin_audit_fallback', 'INSERT')::int AS n")).toBe(1); expect(await n("SELECT has_table_privilege('service_role', 'public.admin_audit_fallback', 'DELETE')::int AS n")).toBe(0);
    expect(await n("SELECT has_column_privilege('service_role', 'public.admin_audit_fallback', 'replayed_at', 'UPDATE')::int AS n")).toBe(1); expect(await n("SELECT has_column_privilege('service_role', 'public.admin_audit_fallback', 'payload', 'UPDATE')::int AS n")).toBe(0);
  }, T);
  it("applying twice is safe; the rollback REFUSES while unreplayed evidence exists and succeeds once every row is replayed", async () => {
    await fresh(); await run(K1); expect(await run(K4)).toBeNull(); expect(await run(K4)).toBeNull(); await db.exec("INSERT INTO public.admin_audit_fallback (tier, action_type, payload) VALUES ('C', 'x', '{}'::jsonb)");
    expect(await run(K4D)).toMatch(/unreplayed audit fallback/); expect(await n("SELECT count(*)::int AS n FROM pg_class WHERE relname = 'admin_audit_fallback'")).toBe(1);
    await db.exec("UPDATE public.admin_audit_fallback SET replayed_at = now(), replay_attempts = 1"); expect(await run(K4D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM pg_class WHERE relname = 'admin_audit_fallback'")).toBe(0);
  }, T);
});

describe("K7 and K8: rule-definition seeds", () => {
  const id7 = "b1c2d3e4-0020-0000-0000-000000000020"; const ids8 = ["b1c2d3e4-0014-0000-0000-000000000014", "b1c2d3e4-0015-0000-0000-000000000015", "b1c2d3e4-0016-0000-0000-000000000016"];
  it("K7 inserts its one rule, is idempotent, never overwrites an existing row with the same id, and its rollback keeps a rule that has been used", async () => {
    await fresh(); expect(await run(K7)).toBeNull(); expect(await run(K7)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM public.rule_definitions")).toBe(1);
    await fresh(); await db.exec(`INSERT INTO public.rule_definitions (id, description) VALUES ('${id7}', 'pre-existing text')`); expect(await run(K7)).toBeNull(); expect((await db.query<{ d: string }>("SELECT description AS d FROM public.rule_definitions")).rows[0].d).toBe("pre-existing text");
    await fresh(); await run(K7); await db.exec(`INSERT INTO public.rule_execution_log (rule_id) VALUES ('${id7}')`); expect(await run(K7D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM public.rule_definitions")).toBe(1);
    await fresh(); await run(K7); expect(await run(K7D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM public.rule_definitions")).toBe(0);
  }, T);
  it("K8 inserts exactly rules 0014 to 0016, is idempotent, and its rollback REFUSES while a log, appeal or signal row references any of them", async () => {
    await fresh(); expect(await run(K8)).toBeNull(); expect(await run(K8)).toBeNull(); expect((await db.query<{ id: string }>("SELECT id FROM public.rule_definitions ORDER BY id")).rows.map(r => r.id)).toEqual(ids8);
    for (const t of ["rule_execution_log", "rule_appeals", "behavioral_signals"]) { await fresh(); await run(K8); await db.exec(`INSERT INTO public.${t} (rule_id) VALUES ('${ids8[1]}')`); expect(await run(K8D), t).toMatch(/kept/); expect(await n("SELECT count(*)::int AS n FROM public.rule_definitions"), t).toBe(3); }
    await fresh(); await run(K8); expect(await run(K8D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM public.rule_definitions")).toBe(0);
  }, T);
});
