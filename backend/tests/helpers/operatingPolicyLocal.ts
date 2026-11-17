import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testDb } from "./targetDb";

// Test-environment helper for the DISPOSABLE LOCAL database only (never Chiuba-dev, never production).
//
// Since D-MF-29 optional spending (a referral reward) is refused until a founder-approved floor and monthly budget exist AND the operating account can afford it. That is the product behaviour and the tests
// that prove it leave the policy unconfigured. Tests that need a reward to be PAID configure the disposable database the way the founder eventually will: set a floor and a budget, and put company money in
// through the funding path (propose -> founder approves -> a DIFFERENT controller approves -> post).
//
// WHAT THIS FILE IS NOT. mintLocalJwt and asActor SIMULATE signed-in staff for local tests. asActor connects as the database owner, switches to the "authenticated" role and sets the session claims by hand:
// that is NOT PostgREST verifying a signed token, and it is NOT proof that real Supabase Auth issues aal2 sessions or that two real people completed MFA. Those remain unverified external requirements.
// What these simulations do show: the funding functions take no identity parameter and act only on the session claims they are given.
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const db = () => testDb("twopin_rehearsal");   // resolved at call time; the built-in default is REFUSED (protected), so TEST_DB_NAME or TEST_POLICY_DB must name a disposable database

export const FOUNDER_ID = "00000000-0000-4000-8000-0000000f0001";
export const CONTROLLER_ID = "00000000-0000-4000-8000-0000000f0002";
export const PROPOSER_ID = "00000000-0000-4000-8000-0000000f0003";

/** Every helper below refuses to run unless this is the local throwaway stack and not production. */
function assertLocalOnly(): void {
  if (process.env.NODE_ENV === "production") throw new Error("local test helper refused: production");
  if (!/^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "")) throw new Error("local test helper refused: SUPABASE_URL is not the local stack (http://127.0.0.1...)");
}

export function localPsql(sqlText: string): string {
  assertLocalOnly();
  try { return execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", db(), "-At", "-v", "ON_ERROR_STOP=1", "-c", sqlText], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim(); }
  catch (e) { const x = e as { stderr?: Buffer | string; message: string; status?: number | null; code?: string }; const err = Object.assign(new Error(`${x.message}\n--- psql stderr: ${String(x.stderr ?? "").replace(/\r/g, "").trim() || "(empty)"}\n--- exit status: ${x.status ?? x.code ?? "?"}`), { stderr: x.stderr }); throw err; }
}

/** localPsql, asynchronous: for tests that need several database sessions overlapping in time (concurrent posts, a lock held by one session while another waits). Same local-only refusal; never throws, returns { out, err }. */
export function localPsqlAsync(sqlText: string): Promise<{ out: string; err: string }> {
  assertLocalOnly();
  return new Promise((resolve) => {
    execFile(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", db(), "-At", "-v", "ON_ERROR_STOP=1", "-c", sqlText], { encoding: "utf8" },
      (error, stdout, stderr) => resolve({ out: String(stdout).replace(/\r/g, "").trim(), err: error ? String(stderr || error.message).replace(/\r/g, "") : "" }));
  });
}

/**
 * A SIMULATED staff session token, signed with the local throwaway PostgREST secret, for exercising the local stack only. The secret is read here, at call time, from this machine's tools folder; it is never
 * printed, returned, logged or written anywhere. Real staff sessions are issued by Supabase Auth, which this does not exercise.
 */
export function mintLocalJwt(sub: string, opts: { role?: string; aal?: string | null } = {}): string {
  assertLocalOnly();
  const secret = fs.readFileSync(path.join(os.homedir(), "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const header = b64({ alg: "HS256", typ: "JWT" });
  const claims: Record<string, unknown> = { sub, role: opts.role ?? "authenticated", iss: "rehearsal-local", exp: Math.floor(Date.now() / 1000) + 3600 };
  if (opts.aal !== null) claims.aal = opts.aal ?? "aal2";                 // aal: null leaves the claim out (a session without the second factor)
  const payload = b64(claims);
  return `${header}.${payload}.${crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")}`;
}

/**
 * SIMULATES one signed-in person for one database call: inside a single transaction, switch to the API role and set the session claims PostgREST would set from a verified token, then run the SQL.
 * Returns the last output line. The identity is only ever the claims given here; no function in the funding path accepts a person as an argument.
 */
export function asActor(sub: string, sqlText: string, claims: { role?: string; aal?: string | null } = {}): string {
  const out = localPsql(actorSqlText(sub, sqlText, claims));
  const lines = out.split("\n").map((l) => l.trim()).filter((l) => l && l !== "COMMIT" && l !== "BEGIN" && l !== "SET");
  return lines[lines.length - 1] ?? "";
}

/** The SQL text asActor runs: one transaction, switch to the API role, set the session claims, run the statement. Exposed so a test can also run it asynchronously (concurrent calls). */
export function actorSqlText(sub: string, sqlText: string, claims: { role?: string; aal?: string | null } = {}): string {
  const role = claims.role === "service_role" ? "service_role" : claims.role === "anon" ? "anon" : "authenticated";
  const c: Record<string, unknown> = { sub, role };
  if (claims.aal !== null) c.aal = claims.aal ?? "aal2";
  const claimsJson = JSON.stringify(c).replace(/'/g, "''");
  return `begin; set local role ${role}; select set_config('request.jwt.claims', '${claimsJson}', true); ${sqlText} commit;`;
}

/** asActor, but a refusal is returned instead of thrown: { out, err } (err is the database's message, "" on success). Used where the refusal IS the thing being tested. */
export function trySqlAs(sub: string, sqlText: string, claims: { role?: string; aal?: string | null } = {}): { out: string; err: string } {
  try { return { out: asActor(sub, sqlText, claims), err: "" }; }
  catch (e) { const x = e as { stderr?: string; message: string }; return { out: "", err: String(x.stderr ?? x.message).replace(/\r/g, "") }; }
}

/**
 * Three test-only staff accounts (idempotent): a founder holding the explicit founder key, a Finance & Operations Controller designation holding the explicit controller key, and a proposer holding only
 * manage_operating_funds. These are fixtures in the disposable database, not people. Written as the database owner, which the grant guard allows (a direct administrator connection).
 */
export function ensureFundingStaffLocal(): void {
  localPsql(`do $$ declare org uuid; fr uuid; cr uuid; pr uuid; begin
    select org_id into org from public.admin_roles limit 1; if org is null then org := gen_random_uuid(); end if;
    select id into fr from public.admin_roles where name = 'ZZ_TEST Funding Founder'; if fr is null then insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST Funding Founder', '{"operating_funds_founder": true, "manage_operating_funds": true}') returning id into fr; end if;
    select id into cr from public.admin_roles where name = 'ZZ_TEST Funding Controller'; if cr is null then insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST Funding Controller', '{"operating_funds_controller": true, "manage_operating_funds": true}') returning id into cr; end if;
    select id into pr from public.admin_roles where name = 'ZZ_TEST Funding Proposer'; if pr is null then insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST Funding Proposer', '{"manage_operating_funds": true}') returning id into pr; end if;
    insert into public.admin_users (org_id, user_id, role_id, is_active) select org, '${FOUNDER_ID}', fr, true where not exists (select 1 from public.admin_users where user_id = '${FOUNDER_ID}');
    insert into public.admin_users (org_id, user_id, role_id, is_active) select org, '${CONTROLLER_ID}', cr, true where not exists (select 1 from public.admin_users where user_id = '${CONTROLLER_ID}');
    insert into public.admin_users (org_id, user_id, role_id, is_active) select org, '${PROPOSER_ID}', pr, true where not exists (select 1 from public.admin_users where user_id = '${PROPOSER_ID}');
  end $$;`);
}

export function setPolicyLocal(floor: number | null, budget: number, note: string): void {
  localPsql(`update public.operating_policy set operating_floor_naira = ${floor === null ? "null" : Math.trunc(floor)}, monthly_discretionary_budget_naira = ${Math.trunc(budget)}, note = '${note.replace(/'/g, "''")}' where id;`);
}

export function operatingBalanceLocal(): number { return Number(localPsql(`select balance from public.accounts where account_type = 'chiuba_operating' and account_status = 'active';`)); }

/** The governance mode in force on the disposable database. A database without the governance migration is treated as the stricter dual-approval mode. */
export function governanceModeLocal(): "sole_founder" | "dual_approval" {
  try { return localPsql("select public.operating_governance_mode()") === "sole_founder" ? "sole_founder" : "dual_approval"; } catch { return "dual_approval"; }
}

/**
 * Fund the operating account through the funding functions, each step a SEPARATE simulated session and none passing a person as an argument.
 *  - sole_founder mode: the founder proposes, approves (with the required written reason) and posts.
 *  - dual_approval mode: the proposer proposes, the founder approves, the controller (a different identity) approves, the proposer posts.
 */
export function fundOperatingLocal(amount: number): void {
  ensureFundingStaffLocal();
  const ref = `TESTBANK-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (governanceModeLocal() === "sole_founder") {
    const sid = asActor(FOUNDER_ID, `select public.propose_operating_funding(${Math.trunc(amount)}, '${ref}', 'test funding by the sole founder', 'test-fund-${ref}');`);
    asActor(FOUNDER_ID, `select public.approve_operating_funding('${sid}', 'founder', 'test funding approved by the sole founder');`);
    asActor(FOUNDER_ID, `select public.post_operating_funding('${sid}');`);
    return;
  }
  const rid = asActor(PROPOSER_ID, `select public.propose_operating_funding(${Math.trunc(amount)}, '${ref}', 'test funding through the two-approver path', 'test-fund-${ref}');`);
  asActor(FOUNDER_ID, `select public.approve_operating_funding('${rid}', 'founder');`);
  asActor(CONTROLLER_ID, `select public.approve_operating_funding('${rid}', 'controller');`);
  asActor(PROPOSER_ID, `select public.post_operating_funding('${rid}');`);
}

/** Make optional spending possible on the disposable database: a floor of 0, a generous budget and enough company funds (funded through the funding path, never by editing a balance). */
export function permitRewardsLocal(): void {
  setPolicyLocal(0, 100_000_000, "TEST ENVIRONMENT ONLY: configured so tests that must pay a reward can run");
  if (operatingBalanceLocal() < 500_000) fundOperatingLocal(Math.max(2_000_000, 600_000 - operatingBalanceLocal()));
}
