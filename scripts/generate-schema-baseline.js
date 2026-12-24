#!/usr/bin/env node
/**
 * Generates a SCHEMA-ONLY baseline of the public schema of a Supabase project from its live catalog (read-only queries through `supabase db query --linked`).
 *
 * WHY: the tracked migrations are not a complete, ordered description of the schema (49 legacy files have letter-suffixed versions the CLI cannot track, and older files describe columns that were later
 * renamed or replaced directly in the live database). A fresh database built only from the migrations therefore differs from Chiuba-dev. The catalog is the truth, so the baseline is generated from it.
 *
 * Usage:  node scripts/generate-schema-baseline.js <output.sql>        (needs `supabase login` and the project linked; READ-ONLY: only SELECTs on the catalog; no data is read)
 * Output is deterministic (sorted), contains no data, no secrets and no customer information.
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const out = process.argv[2];
if (!out) { console.error("usage: node scripts/generate-schema-baseline.js <output.sql>"); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "baseline-"));
let n = 0;
function rows(sql) {
  const f = path.join(tmp, `q${n++}.sql`); fs.writeFileSync(f, sql);
  const raw = execFileSync("supabase", ["db", "query", "--linked", "-f", f, "-o", "json"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
  return JSON.parse(raw.slice(raw.indexOf("{"))).rows;
}
const ident = s => '"' + String(s).replace(/"/g, '""') + '"';
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";
const qt = (schema, name) => `${ident(schema)}.${ident(name)}`;
const L = [];
const section = t => L.push("", `-- ${"=".repeat(100)}`, `-- ${t}`, `-- ${"=".repeat(100)}`);

// 0. identity of the source
const meta = rows(`select current_database() db, version() v, current_setting('server_version') sv`)[0];
L.push("-- CHiUBA schema baseline (SCHEMA ONLY: no data). Generated from a live catalog by scripts/generate-schema-baseline.js.",
  `-- Source server: ${meta.sv}. Do NOT run this against an existing environment: it is for building a FRESH database. Existing environments continue from their own migration history.`,
  "SET check_function_bodies = off;", "SET client_min_messages = warning;", "SET search_path = public, extensions, pg_catalog;");

// 1. extensions (names only; the fresh database must have them available)
section("Extensions");
// Fail-soft: a platform-only extension (pg_graphql, supabase_vault, pg_stat_statements) is simply not available on a local database; nothing in the public schema's tables depends on it.
for (const e of rows(`select extname, extnamespace::regnamespace::text sch from pg_extension where extname not in ('plpgsql') order by 1`)) L.push(`DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS ${ident(e.extname)} WITH SCHEMA ${ident(String(e.sch).replace(/"/g, ''))}; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'extension ${e.extname} not available here: %', SQLERRM; END $$;`);

// 2. enums
section("Enum types");
for (const e of rows(`select t.typname, string_agg(quote_literal(e.enumlabel), ', ' order by e.enumsortorder) labels from pg_type t join pg_enum e on e.enumtypid=t.oid join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' group by 1 order by 1`))
  L.push(`DO $$ BEGIN CREATE TYPE public.${ident(e.typname)} AS ENUM (${e.labels}); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);

// 3. standalone sequences (those not owned by a column)
section("Standalone sequences");
for (const s of rows(`select c.relname, format_type(s.seqtypid,null) t, s.seqstart st, s.seqincrement inc, s.seqmin mn, s.seqmax mx, s.seqcache ca, s.seqcycle cy from pg_sequence s join pg_class c on c.oid=s.seqrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not exists (select 1 from pg_depend d where d.objid=c.oid and d.deptype in ('a','i')) order by 1`))
  L.push(`CREATE SEQUENCE IF NOT EXISTS public.${ident(s.relname)} AS ${s.t} START ${s.st} INCREMENT ${s.inc} MINVALUE ${s.mn} MAXVALUE ${s.mx} CACHE ${s.ca} ${s.cy ? "CYCLE" : "NO CYCLE"};`);

// 4. tables
section("Tables (columns, defaults, nullability, identity, generated columns)");
const tables = rows(`select c.oid::bigint oid, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and not c.relispartition order by 2`);
const cols = rows(`select a.attrelid::bigint oid, a.attnum, a.attname, format_type(a.atttypid,a.atttypmod) typ, a.attnotnull nn, a.attidentity idn, a.attgenerated gen, pg_get_expr(d.adbin,d.adrelid) def,
  (select string_agg(quote_literal(x), ',') from unnest(coalesce((select array_agg(s.seqstart::text||'|'||s.seqincrement::text||'|'||s.seqmin::text||'|'||s.seqmax::text||'|'||s.seqcache::text) from pg_sequence s where s.seqrelid = pg_get_serial_sequence(quote_ident(c.relname), a.attname)::regclass and false), '{}'::text[])) x) unused
  from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
  where n.nspname='public' and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped order by 1,2`);
const byOid = new Map(); for (const c of cols) { (byOid.get(c.oid) ?? byOid.set(c.oid, []).get(c.oid)).push(c); }
for (const t of tables) {
  const defs = (byOid.get(t.oid) ?? []).map(c => {
    let s = `  ${ident(c.attname)} ${c.typ}`;
    if (c.idn === "a") s += " GENERATED ALWAYS AS IDENTITY"; else if (c.idn === "d") s += " GENERATED BY DEFAULT AS IDENTITY";
    else if (c.gen === "s") s += ` GENERATED ALWAYS AS (${c.def}) STORED`;
    else if (c.def != null) s += ` DEFAULT ${c.def}`;
    if (c.nn) s += " NOT NULL";
    return s;
  });
  L.push(`CREATE TABLE IF NOT EXISTS public.${ident(t.relname)} (`, defs.join(",\n"), ");");
}

// 5. constraints: primary/unique/check/exclusion first, foreign keys after every table exists
const cons = rows(`select c.conrelid::regclass::text tbl, c.conname, c.contype, pg_get_constraintdef(c.oid) def from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype in ('p','u','c','f','x') and c.conrelid <> 0 order by case c.contype when 'p' then 1 when 'u' then 2 when 'c' then 3 when 'x' then 4 else 5 end, 1, 2`);
section("Constraints (primary key, unique, check, exclusion)");
for (const c of cons.filter(x => x.contype !== "f")) L.push(`ALTER TABLE ONLY ${c.tbl} ADD CONSTRAINT ${ident(c.conname)} ${c.def};`);
section("Foreign keys");
for (const c of cons.filter(x => x.contype === "f")) L.push(`ALTER TABLE ONLY ${c.tbl} ADD CONSTRAINT ${ident(c.conname)} ${c.def};`);

// 6. indexes that do not back a constraint
section("Indexes (those not created by a constraint)");
for (const i of rows(`select i.indexname, i.indexdef from pg_indexes i where i.schemaname='public' and not exists (select 1 from pg_constraint c join pg_class ic on ic.oid=c.conindid where ic.relname=i.indexname and c.connamespace='public'::regnamespace) order by 1`))
  L.push(i.indexdef.replace(/^CREATE (UNIQUE )?INDEX /, "CREATE $1INDEX IF NOT EXISTS ") + ";");

// 7. views
section("Views");
for (const v of rows(`select viewname, definition from pg_views where schemaname='public' order by 1`)) L.push(`CREATE OR REPLACE VIEW public.${ident(v.viewname)} AS ${v.definition}`);

// 8. functions (non-extension), with owner-independent definition (includes SECURITY DEFINER and SET search_path)
section("Functions and procedures");
for (const f of rows(`select p.oid::bigint oid, pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by p.proname, pg_get_function_identity_arguments(p.oid)`))
  L.push(f.def.trim() + ";");

// 9. triggers (definition + enabled state)
section("Triggers");
for (const t of rows(`select c.relname tbl, t.tgname, pg_get_triggerdef(t.oid) def, t.tgenabled en from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal order by 1,2`)) {
  L.push(t.def + ";");
  if (t.en === "A") L.push(`ALTER TABLE public.${ident(t.tbl)} ENABLE ALWAYS TRIGGER ${ident(t.tgname)};`);
  else if (t.en === "R") L.push(`ALTER TABLE public.${ident(t.tbl)} ENABLE REPLICA TRIGGER ${ident(t.tgname)};`);
  else if (t.en === "D") L.push(`ALTER TABLE public.${ident(t.tbl)} DISABLE TRIGGER ${ident(t.tgname)};`);
}

// 10. row level security + policies
section("Row level security");
for (const r of rows(`select c.relname, c.relrowsecurity rls, c.relforcerowsecurity frs from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and (c.relrowsecurity or c.relforcerowsecurity) order by 1`)) {
  if (r.rls) L.push(`ALTER TABLE public.${ident(r.relname)} ENABLE ROW LEVEL SECURITY;`);
  if (r.frs) L.push(`ALTER TABLE public.${ident(r.relname)} FORCE ROW LEVEL SECURITY;`);
}
section("Policies");
for (const p of rows(`select tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname='public' order by 1,2`))
  L.push(`CREATE POLICY ${ident(p.policyname)} ON public.${ident(p.tablename)} AS ${p.permissive} FOR ${p.cmd} TO ${(Array.isArray(p.roles) ? p.roles : String(p.roles).replace(/[{}]/g, "").split(",")).join(", ")}${p.qual ? ` USING (${p.qual})` : ""}${p.with_check ? ` WITH CHECK (${p.with_check})` : ""};`);

// 11. grants (exact: revoke everything from the API roles first, then grant what the catalog shows)
section("Grants (exact)");
const ROLES = ["anon", "authenticated", "service_role"];
for (const t of tables) L.push(`REVOKE ALL ON TABLE public.${ident(t.relname)} FROM PUBLIC, ${ROLES.join(", ")};`);
L.push(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, ${ROLES.join(", ")};`);   // (a fresh database's default privileges would otherwise leave the API roles on every sequence)
for (const g of rows(`select c.relname, a.grantee::regrole::text grantee, string_agg(distinct a.privilege_type, ', ' order by a.privilege_type) privs from pg_class c join pg_namespace n on n.oid=c.relnamespace, aclexplode(c.relacl) a where n.nspname='public' and c.relkind in ('r','p','v') and a.grantee::regrole::text in ('anon','authenticated','service_role') group by 1,2 order by 1,2`))
  L.push(`GRANT ${g.privs} ON TABLE public.${ident(g.relname)} TO ${g.grantee};`);
for (const f of rows(`select p.proname, pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by 1,2`)) L.push(`REVOKE ALL ON FUNCTION public.${ident(f.proname)}(${f.args}) FROM PUBLIC, ${ROLES.join(", ")};`);
for (const g of rows(`select p.proname, pg_get_function_identity_arguments(p.oid) args, a.grantee::regrole::text grantee from pg_proc p join pg_namespace n on n.oid=p.pronamespace, aclexplode(p.proacl) a where n.nspname='public' and p.prokind in ('f','p') and a.privilege_type='EXECUTE' and a.grantee::regrole::text in ('anon','authenticated','service_role') order by 1,2,3`))
  L.push(`GRANT EXECUTE ON FUNCTION public.${ident(g.proname)}(${g.args}) TO ${g.grantee};`);
for (const g of rows(`select c.relname, a.grantee::regrole::text grantee, string_agg(distinct a.privilege_type, ', ') privs from pg_class c join pg_namespace n on n.oid=c.relnamespace, aclexplode(c.relacl) a where n.nspname='public' and c.relkind='S' and a.grantee::regrole::text in ('anon','authenticated','service_role') group by 1,2 order by 1,2`))
  L.push(`GRANT ${g.privs} ON SEQUENCE public.${ident(g.relname)} TO ${g.grantee};`);

fs.writeFileSync(out, L.join("\n") + "\n");
console.log(`wrote ${out}: ${tables.length} tables, ${cons.length} constraints, ${L.length} lines`);
