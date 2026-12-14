import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

// SECURITY finding of 2026-11-06 (individual database-object audit): on Chiuba-dev the API roles hold ALL privileges on 151 of 166 public tables. Row level security is on, but 14 policies let a logged-in
// customer change their OWN row with no column restriction, so a customer could raise profiles.kyc_tier, mark KYC verified, un-freeze their account, reactivate users.status and replace
// authentication.recovery_email. This test reproduces that on a database built from the baseline (real PostgreSQL engine, no hosted system involved) and proves the proposed migration closes it
// without touching the backend's own access.
const ROOT = path.join(__dirname, "..", "..", "..", "supabase");
const BASELINE = fs.readdirSync(path.join(ROOT, "baseline")).filter(f => /^chiuba_schema_baseline_.*\.sql$/.test(f)).sort().pop()!;
const FIX = path.join(ROOT, "migrations", "20261106100000_revoke_api_role_table_writes.sql");   // (was proposed; reviewed and applied to Chiuba-dev)
const U = "11111111-1111-4111-8111-111111111111";

let db: PGlite;
afterAll(async () => { await db?.close(); });
async function build(applyFix: boolean): Promise<PGlite> {
  const d = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await d.exec(fs.readFileSync(path.join(ROOT, "baseline", "fresh_database_prerequisites.sql"), "utf8"));
  await d.exec(fs.readFileSync(path.join(ROOT, "baseline", BASELINE), "utf8"));
  // The state Chiuba-dev had on 2026-11-06: Supabase's default grants (ALL to the API roles). Set explicitly so this test does not depend on whether the baseline was regenerated after the fix.
  await d.exec("GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;");
  if (applyFix) await d.exec(fs.readFileSync(FIX, "utf8"));
  await d.exec(`insert into auth.users(id,email) values ('${U}','t@chiuba.test');
    insert into public.users(id,phone_number,email,status,identity_state) values ('${U}','+2340000000000','t@chiuba.test','suspended','unverified');
    insert into public.profiles(user_id,phone_number,kyc_tier,kyc_status,account_status) values ('${U}','+2340000000000',0,'pending','frozen');
    insert into public.authentication(user_id,otp_enabled,recovery_email) values ('${U}',true,'owner@chiuba.test');`);
  return d;
}
const asCustomer = async (d: PGlite, sql: string) => { await d.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${U}',false), set_config('request.jwt.claim.role','authenticated',false);`); try { await d.exec(sql); return null; } catch (e) { return (e as Error).message; } finally { await d.exec("RESET ROLE"); } };
const state = async (d: PGlite) => (await d.query<any>(`select p.kyc_tier, p.kyc_status, p.account_status::text account_status, u.status, u.identity_state, a.otp_enabled, a.recovery_email from public.profiles p join public.users u on u.id=p.user_id join public.authentication a on a.user_id=p.user_id`)).rows[0];
const ATTACKS = [
  `update public.profiles set kyc_tier = 3, kyc_status = 'verified', account_status = 'active' where user_id = '${U}'`,
  `update public.users set status = 'active', identity_state = 'verified' where id = '${U}'`,
  `update public.authentication set otp_enabled = false, recovery_email = 'attacker@evil.test' where user_id = '${U}'`,
];

describe("BEFORE the fix (the state Chiuba-dev had): a logged-in customer can rewrite their own KYC tier, account status and recovery contact", () => {
  it("reproduces the finding", async () => {
    db = await build(false);
    expect(await state(db)).toMatchObject({ kyc_tier: 0, kyc_status: "pending", account_status: "frozen", status: "suspended", identity_state: "unverified", otp_enabled: true, recovery_email: "owner@chiuba.test" });
    for (const a of ATTACKS) expect(await asCustomer(db, a), a).toBeNull();                                  // every attack succeeds
    expect(await state(db)).toMatchObject({ kyc_tier: 3, kyc_status: "verified", account_status: "active", status: "active", identity_state: "verified", otp_enabled: false, recovery_email: "attacker@evil.test" });
    await db.close();
  }, 120_000);
});

describe("AFTER the proposed migration", () => {
  it("every one of those attacks is refused and nothing changes", async () => {
    db = await build(true);
    for (const a of ATTACKS) expect(await asCustomer(db, a), a).toMatch(/permission denied for table/);
    expect(await state(db)).toMatchObject({ kyc_tier: 0, kyc_status: "pending", account_status: "frozen", status: "suspended", identity_state: "unverified", otp_enabled: true, recovery_email: "owner@chiuba.test" });
  }, 120_000);
  it("inserts and deletes through the Data API are refused too", async () => {
    expect(await asCustomer(db, `insert into public.devices(user_id) values ('${U}')`)).toMatch(/permission denied/);
    expect(await asCustomer(db, `delete from public.profiles where user_id='${U}'`)).toMatch(/permission denied/);
    expect(await asCustomer(db, `insert into public.identity_documents(user_id) values ('${U}')`)).toMatch(/permission denied/);
  });
  it("the backend role (service_role) keeps full access and can still do the legitimate change", async () => {
    await db.exec("SET ROLE service_role"); await db.exec(`update public.profiles set kyc_tier = 1 where user_id = '${U}'`); await db.exec("RESET ROLE");
    expect((await state(db)).kyc_tier).toBe(1);
  });
  it("reads through the Data API are closed as well (a customer could previously read their own sanctions / KYC check rows), while the backend still reads everything", async () => {
    await db.exec(`insert into auth.users(id,email) values ('22222222-2222-4222-8222-222222222222','o@chiuba.test'); insert into public.users(id,phone_number,email,status,identity_state) values ('22222222-2222-4222-8222-222222222222','+2340000000002','o@chiuba.test','active','unverified'); insert into public.profiles(user_id,phone_number,kyc_tier,kyc_status,account_status) values ('22222222-2222-4222-8222-222222222222','+2340000000002',0,'pending','active')`);
    expect(await asCustomer(db, "select user_id from public.profiles")).toMatch(/permission denied for table profiles/);
    expect(await asCustomer(db, "select * from public.sanctions_checks")).toMatch(/permission denied/);
    await db.exec("SET ROLE anon"); let anonErr = ""; try { await db.exec("select 1 from public.profiles"); } catch (e) { anonErr = (e as Error).message; } await db.exec("RESET ROLE"); expect(anonErr).toMatch(/permission denied/);
    await db.exec("SET ROLE service_role"); const seen = (await db.query<any>("select user_id from public.profiles order by user_id")).rows.map(r => r.user_id); await db.exec("RESET ROLE"); expect(seen.length).toBe(2);
  });
  it("anon and authenticated hold NO privilege at all on any public table, view or sequence", async () => {
    const r = await db.query<any>(`select grantee::regrole::text g, string_agg(distinct privilege_type,',' order by privilege_type) p from (
      select a.grantee, a.privilege_type from pg_class c join pg_namespace n on n.oid=c.relnamespace, aclexplode(c.relacl) a where n.nspname='public' and c.relkind in ('r','p','v','S')) x where grantee::regrole::text in ('anon','authenticated') group by 1`);
    expect(r.rows).toEqual([]);
  });
  it("new tables no longer hand the API roles anything by default", async () => {
    await db.exec("create table public.zz_new_table (id int primary key)");
    const p = (await db.query<any>("select has_table_privilege('anon','public.zz_new_table','SELECT') a, has_table_privilege('authenticated','public.zz_new_table','UPDATE') u, has_table_privilege('authenticated','public.zz_new_table','SELECT') s")).rows[0];
    expect(p).toEqual({ a: false, u: false, s: false });
  });
  it("the backend functions are unaffected: the money RPCs stay executable by service_role only", async () => {
    const r = (await db.query<any>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('process_ledger_credit','process_ledger_debit','process_wallet_transfer') and has_function_privilege('service_role',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE')")).rows[0];
    expect(r.n).toBe(3);
  });
});

describe("source guards", () => {
  const sql = () => fs.readFileSync(FIX, "utf8");
  it("the migration changes privileges only (no table, policy, function or data statement) and states where it is applied", () => {
    const code = sql().split("\n").filter(l => !l.trim().startsWith("--")).join("\n").replace(/DO \$\$[\s\S]*?END \$\$;/g, "");
    expect(/\b(CREATE|DROP|ALTER TABLE|INSERT|UPDATE|DELETE|TRUNCATE TABLE)\b/i.test(code.replace(/ALTER DEFAULT PRIVILEGES/gi, ""))).toBe(false);
    expect(sql()).toMatch(/Applied to Chiuba-dev ONLY/); expect(sql()).toMatch(/B-SEC-01/); expect(fs.existsSync(path.join(ROOT, "proposed", "20261106100000_revoke_api_role_table_writes.sql"))).toBe(false);
  });
  it("a rollback exists", () => { expect(fs.existsSync(path.join(ROOT, "proposed", "20261106100000_revoke_api_role_table_writes.down.sql"))).toBe(true); });
});
