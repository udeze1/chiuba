import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

// FRESH-ENVIRONMENT REPRODUCIBILITY. The tracked migrations alone do not rebuild the live schema (49 legacy files have untrackable letter-suffixed versions; older files describe columns later renamed
// directly in the live database). The baseline (supabase/baseline/*.sql) is generated from the live catalog. This test builds a brand-new database from prerequisites + baseline on a real PostgreSQL
// engine (PGlite) and requires its catalog FINGERPRINT to equal the fingerprint captured from Chiuba-dev (columns, constraints, indexes, functions, triggers, RLS, policies, enums, grants).
// Refresh the committed fingerprint with: supabase db query --linked -f supabase/baseline/schema_fingerprint.sql -o json (see supabase/baseline/README.md).
const BASE = path.join(__dirname, "..", "..", "..", "supabase", "baseline");
const read = (f: string) => fs.readFileSync(path.join(BASE, f), "utf8");
const BASELINE = fs.readdirSync(BASE).filter(f => /^chiuba_schema_baseline_.*\.sql$/.test(f)).sort().pop()!;
const FINGERPRINT = fs.readdirSync(BASE).filter(f => /^chiuba_schema_fingerprint_.*\.json$/.test(f)).sort().pop()!;

let db: PGlite;
afterAll(async () => { await db?.close(); });

async function build(): Promise<PGlite> {
  const d = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await d.exec("SET TIME ZONE 'UTC'");   // index predicates with timestamptz literals render in the session zone; the committed fingerprint comes from a UTC session
  await d.exec(read("fresh_database_prerequisites.sql"));
  await d.exec(read(BASELINE));
  return d;
}
const fp = async (d: PGlite): Promise<Map<string, string>> => {
  const r = await d.query<{ kind: string; key: string; h: string }>(read("schema_fingerprint.sql").replace(/;\s*$/, ""));
  return new Map(r.rows.map(x => [`${x.kind}|${x.key}`, x.h]));
};

describe("a fresh database built from the baseline equals Chiuba-dev", () => {
  it("builds without error from prerequisites + baseline", async () => { db = await build(); expect((await db.query<{ n: number }>("select count(*)::int n from pg_tables where schemaname='public'")).rows[0].n).toBeGreaterThan(150); }, 120_000);

  it("its catalog fingerprint is identical to the fingerprint captured from Chiuba-dev (no missing, extra or different object)", async () => {
    const live = new Map((JSON.parse(read(FINGERPRINT)) as [string, string, string][]).map(([k, key, h]) => [`${k}|${key}`, h]));
    const fresh = await fp(db);
    const missing = [...live.keys()].filter(k => !fresh.has(k)); const extra = [...fresh.keys()].filter(k => !live.has(k)); const different = [...live.keys()].filter(k => fresh.has(k) && fresh.get(k) !== live.get(k));
    const summary = (xs: string[]) => xs.slice(0, 15);
    expect({ liveObjects: live.size, freshObjects: fresh.size, missing: summary(missing), extra: summary(extra), different: summary(different) }).toEqual({ liveObjects: live.size, freshObjects: live.size, missing: [], extra: [], different: [] });
  }, 120_000);

  it("the baseline is schema-only: no data statements and no secret-looking content", () => {
    const sql = read(BASELINE);
    const outsideBodies = sql.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/g, "");   // INSERT inside a function body is code, not data
    expect(/^\s*(INSERT|COPY)\b/im.test(outsideBodies)).toBe(false);
    expect(/eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}|sk_(live|test)_|BEGIN [A-Z ]*PRIVATE KEY|service_role_key/i.test(sql)).toBe(false);
  });

  it("the money-protection essentials exist in the fresh database: the ledger-immutability trigger fires, and anon cannot call a money function", async () => {
    const trg = (await db.query<{ n: number }>("select count(*)::int n from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname='ledger_entries' and not t.tgisinternal")).rows[0].n; expect(trg).toBeGreaterThan(0);
    const anon = (await db.query<{ n: number }>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('process_ledger_credit','process_ledger_debit','process_wallet_transfer') and has_function_privilege('anon', p.oid, 'EXECUTE')")).rows[0].n; expect(anon).toBe(0);
    const svc = (await db.query<{ n: number }>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('process_ledger_credit','process_ledger_debit','process_wallet_transfer') and has_function_privilege('service_role', p.oid, 'EXECUTE')")).rows[0].n; expect(svc).toBe(3);
  });
});
