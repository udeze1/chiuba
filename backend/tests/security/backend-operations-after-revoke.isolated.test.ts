import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

// B-SEC-01 launch check: after the API-role revoke, LEGITIMATE backend operations must keep working. The backend connects only as service_role (every client in backend/src uses the service-role key), so this
// runs a realistic sequence AS service_role on a database built from the baseline plus the proposed fix: registration rows, KYC update, wallet funding, a wallet-to-wallet transfer through the money RPCs,
// a group with members, an admin action, and the append-only protections. It then proves customers (authenticated) and the public key (anon) still cannot touch any of it. Real PostgreSQL engine; no hosted system.
const ROOT = path.join(__dirname, "..", "..", "..", "supabase");
const BASELINE = fs.readdirSync(path.join(ROOT, "baseline")).filter(f => /^chiuba_schema_baseline_.*\.sql$/.test(f)).sort().pop()!;
const FIX = path.join(ROOT, "migrations", "20261106100000_revoke_api_role_table_writes.sql");
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", TX1 = "11111111-1111-4111-8111-000000000001", TX2 = "11111111-1111-4111-8111-000000000002";
const ACC_A = "cccccccc-cccc-4ccc-8ccc-00000000000a", ACC_B = "cccccccc-cccc-4ccc-8ccc-00000000000b", GRP = "dddddddd-dddd-4ddd-8ddd-000000000001";

let db: PGlite;
afterAll(async () => { await db?.close(); });
const asRole = async (role: string, fn: () => Promise<unknown>) => { await db.exec(`SET ROLE ${role}`); try { return await fn(); } finally { await db.exec("RESET ROLE"); } };
const denied = async (role: string, sql: string) => { await db.exec(`SET ROLE ${role}`); try { await db.exec(sql); return null; } catch (e) { return (e as Error).message; } finally { await db.exec("RESET ROLE"); } };
const bal = async (id: string) => Number((await db.query<any>("select balance from public.accounts where id=$1", [id])).rows[0].balance);

describe("the backend (service_role) keeps full working access after the revoke", () => {
  it("builds from the baseline + the proposed revoke", async () => {
    db = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
    await db.exec(fs.readFileSync(path.join(ROOT, "baseline", "fresh_database_prerequisites.sql"), "utf8"));
    await db.exec(fs.readFileSync(path.join(ROOT, "baseline", BASELINE), "utf8"));
    await db.exec(fs.readFileSync(FIX, "utf8"));
    const open = (await db.query<any>("select count(*)::int n from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')")).rows[0].n;
    expect(open).toBe(0);
  }, 120_000);

  it("registration and onboarding writes work: user, profile, KYC update, wallet account, device, admin audit row", async () => {
    await asRole("service_role", async () => {
      await db.exec(`insert into auth.users(id,email) values ('${A}','a@chiuba.test'),('${B}','b@chiuba.test')`);   // (Auth itself is outside public; the stand-in is created by its owner in real life)
    }).catch(async () => { await db.exec(`insert into auth.users(id,email) values ('${A}','a@chiuba.test'),('${B}','b@chiuba.test')`); });
    await asRole("service_role", async () => {
      await db.exec(`insert into public.users(id,phone_number,email,status,identity_state) values ('${A}','+2340000000001','a@chiuba.test','active','unverified'),('${B}','+2340000000002','b@chiuba.test','active','unverified')`);
      await db.exec(`insert into public.profiles(user_id,phone_number,kyc_tier,kyc_status,account_status) values ('${A}','+2340000000001',0,'pending','active'),('${B}','+2340000000002',0,'pending','active')`);
      await db.exec(`update public.profiles set kyc_tier = 2, kyc_status = 'verified' where user_id = '${A}'`);                          // the BACKEND may change KYC (e.g. after real verification)
      await db.exec(`insert into public.devices(user_id, device_fingerprint) values ('${A}', 'fp-test-a')`);
      await db.exec(`insert into public.transactions(id,transaction_type,total_amount) values ('${TX1}','deposit',500000),('${TX2}','transfer',200000)`);
    });
    // Since migration 20261116120000 the backend credential can no longer INSERT accounts: an account is created EMPTY by a database function running as the owner, so the fixture does the same.
    await db.exec(`insert into public.accounts(id,owner_id,owner_type,account_type,account_number) values ('${ACC_A}','${A}','user','user_main','2300000001'),('${ACC_B}','${B}','user','user_main','2300000002')`);
    expect((await db.query<any>("select kyc_tier, kyc_status from public.profiles where user_id=$1", [A])).rows[0]).toMatchObject({ kyc_tier: 2, kyc_status: "verified" });
  });

  it("money movement works through the RPCs: fund a wallet, transfer between wallets, balances and ledger agree", async () => {
    await asRole("service_role", async () => {
      await db.query("select * from public.process_ledger_credit($1::uuid,$2::uuid,$3::numeric,'test funding')", [ACC_A, TX1, 500000]);
      await db.query("select * from public.process_wallet_transfer($1::uuid,$2::uuid,$3::uuid,$4::numeric,'test transfer')", [ACC_A, ACC_B, TX2, 200000]);
    });
    expect(await bal(ACC_A)).toBe(300000); expect(await bal(ACC_B)).toBe(200000);
    const entries = (await db.query<any>("select count(*)::int n, sum(case when entry_type::text='credit' then amount else -amount end)::numeric s from public.ledger_entries")).rows[0];
    expect(entries.n).toBe(3); expect(Number(entries.s)).toBe(500000);   // +500000 funding; the transfer is one debit and one credit of 200000 (net zero)
  });

  it("the ledger stays append-only for the backend too (the protection is a trigger, not a privilege)", async () => {
    // refused either by the immutability trigger (baseline before migration 20261116120000) or, once that migration is in the baseline, first by privilege (service_role no longer holds UPDATE on the ledger)
    expect(await denied("service_role", "update public.ledger_entries set amount = 1")).toMatch(/immutable|cannot|not allowed|append|permission denied/i);
    expect(await denied("service_role", "delete from public.ledger_entries")).not.toBeNull();
  });

  it("group savings rows are written by the backend", async () => {
    await asRole("service_role", async () => {
      await db.exec(`insert into public.groups(id,name,created_by,contribution_amount,contribution_frequency,start_date) values ('${GRP}','Test Ajo','${A}',500000,'weekly','2026-11-01')`);
      await db.exec(`insert into public.group_members(group_id,user_id) values ('${GRP}','${A}'),('${GRP}','${B}')`);
    });
    expect((await db.query<any>("select count(*)::int n from public.group_members where group_id=$1", [GRP])).rows[0].n).toBe(2);
  });

  it("and customers / the public key still cannot touch any of it (reads, writes, money functions)", async () => {
    await db.exec(`SELECT set_config('request.jwt.claim.sub','${A}',false), set_config('request.jwt.claim.role','authenticated',false)`);
    for (const role of ["authenticated", "anon"]) {
      expect(await denied(role, `update public.profiles set kyc_tier = 3 where user_id='${A}'`), role + " kyc").toMatch(/permission denied/);
      expect(await denied(role, "select * from public.accounts"), role + " read accounts").toMatch(/permission denied/);
      expect(await denied(role, `select * from public.process_ledger_credit('${ACC_A}'::uuid,'${TX1}'::uuid,1::numeric,'x')`), role + " money rpc").toMatch(/permission denied/);
      expect(await denied(role, `update public.accounts set balance = 999999999 where id='${ACC_A}'`), role + " balance").toMatch(/permission denied/);
    }
    expect(await bal(ACC_A)).toBe(300000);
  });
});
