import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED: no database and no network. Two kinds of evidence, labelled honestly:
//  (1) TEXT ANALYSIS of the proposed migration (what it says it grants, revokes and guards). It proves what the file states, NOT how a database behaves once it is applied. The behavioural proof is the live
//      file tests/security/operating-funding-identity.live.test.ts, which needs the migration applied to the disposable local database (not done yet).
//  (2) BEHAVIOUR of lib/userScopedClient.ts with a mocked client: the caller's own token is forwarded, never the service key, and no identity is passed as an argument.

const ROOT = path.join(__dirname, "..", "..", "..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261113120000_operating_account_controls.sql"), "utf8");
const R053 = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261031120000_restrict_function_execute.sql"), "utf8");
const ALLOW = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "security", "intentional_authenticated_functions.json"), "utf8")) as {
  functions: string[]; helpersNotExecutableByAnyApiRole: string[]; triggerFunctionsNotExecutableByAnyApiRole: string[]; serviceRoleOnlyFunctions: string[]; mustNotBeExecutableBy: string[]; nameFamilyPattern: string;
};
/** Remove comments so a comment that merely MENTIONS a function name is not mistaken for a call. */
// R-01 (Day 107): in JavaScript "." does not match a carriage return, so on a CRLF checkout the line-comment pattern below stopped stripping; normalise line endings first.
const stripTsComments = (s: string) => s.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/(^|\s)\/\/.*$/, "")).join("\n");
const nameOf = (sig: string) => sig.replace(/^public\./, "").replace(/\(.*$/, "");
const DEV_FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "security", "exposed_functions_chiuba_dev_2026-10-31.json"), "utf8")) as { functions: Array<{ name: string }> };
const stripComments = (s: string) => s.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");
const CODE = stripComments(SQL);
const norm = (s: string) => s.replace(/\s+/g, "").replace(/public\./g, "public.");
const FIVE = ["propose_operating_funding", "approve_operating_funding", "post_operating_funding", "reject_operating_funding", "cancel_operating_funding"];

describe("TEXT: grants and revokes in the proposed migration (R-053 exception list)", () => {
  it("exactly the five funding actions are granted to authenticated, and nothing else in the file grants EXECUTE to authenticated, anon or PUBLIC", () => {
    const grants = [...CODE.matchAll(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+([\s\S]*?)\s+TO\s+([a-z_,\s]+);/gi)];
    const toAuth = grants.filter((g) => /\bauthenticated\b/i.test(g[2]));
    expect(toAuth).toHaveLength(1);
    const sigs = toAuth[0][1].split(/,\s*(?=public\.)/).map((x) => norm(x));
    expect(sigs.sort()).toEqual(ALLOW.functions.map((f) => norm(f)).sort());
    for (const g of grants) { expect(g[2], g[0]).not.toMatch(/\banon\b|\bPUBLIC\b/i); }
    // every other grant in the file goes to service_role only
    for (const g of grants.filter((x) => x !== toAuth[0])) expect(g[2].trim().toLowerCase()).toBe("service_role");
  });

  it("each of the five is explicitly REVOKED from PUBLIC, anon and service_role (so a service-key caller has no EXECUTE)", () => {
    for (const f of FIVE) {
      const re = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${f}\\([^)]*\\)\\s+FROM\\s+([a-z_,\\s]+);`, "i");
      const m = CODE.match(re); expect(m, f).not.toBeNull();
      const from = m![1].toLowerCase();
      for (const role of ALLOW.mustNotBeExecutableBy) expect(from, `${f} revoked from ${role}`).toContain(role.toLowerCase());
    }
  });

  it("internal helpers AND trigger functions are revoked from ALL four API roles and granted to nobody (not callable by any API route)", () => {
    expect(ALLOW.helpersNotExecutableByAnyApiRole.map(nameOf).sort()).toEqual(["assert_discretionary_spend_allowed", "is_discretionary_expense_type", "operating_active_key_holders", "operating_actor", "operating_funding_audit", "operating_funds_holds_key", "operating_governance_mode", "operating_governance_mode_locked", "operating_is_sole_founder"]);
    expect(ALLOW.triggerFunctionsNotExecutableByAnyApiRole.map(nameOf).sort()).toEqual(["guard_operating_funding_request", "guard_operating_governance", "guard_operating_policy", "guard_protected_funding_grants"]);
    for (const sig of [...ALLOW.helpersNotExecutableByAnyApiRole, ...ALLOW.triggerFunctionsNotExecutableByAnyApiRole]) {
      const h = nameOf(sig);
      const m = CODE.match(new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${h}\\([^)]*\\)\\s+FROM\\s+([a-z_,\\s]+);`, "i")); expect(m, h).not.toBeNull();
      for (const role of ["public", "anon", "authenticated", "service_role"]) expect(m![1].toLowerCase(), `${h} ${role}`).toContain(role);
      expect(CODE, `${h} must not be granted to anyone`).not.toMatch(new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${h}\\(`, "i"));
    }
  });

  it("is_discretionary_expense_type is called ONLY from inside SECURITY DEFINER functions of the migration (so no API role needs EXECUTE on it)", () => {
    // split the file into one block per function; every block that CALLS it (other than its own definition) must be a SECURITY DEFINER function
    const blocks = CODE.split(/(?=CREATE OR REPLACE FUNCTION\s+public\.)/i).filter((b) => /^CREATE OR REPLACE FUNCTION/i.test(b));
    const callers = blocks.filter((b) => !/^CREATE OR REPLACE FUNCTION\s+public\.is_discretionary_expense_type\(/i.test(b) && /public\.is_discretionary_expense_type\(/.test(b));
    expect(callers.map((b) => b.match(/FUNCTION\s+public\.(\w+)\(/i)![1]).sort()).toEqual(["operating_spend_context", "process_platform_expense"]);
    for (const b of callers) expect(b.slice(0, 700), b.slice(0, 60)).toMatch(/SECURITY\s+DEFINER/i);
    // and nothing in the application or the other tests calls it directly
    for (const dir of [path.join(ROOT, "backend", "src")]) {
      const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);
      for (const f of walk(dir)) expect(stripTsComments(fs.readFileSync(f, "utf8")), f).not.toMatch(/is_discretionary_expense_type|guard_operating_policy|guard_operating_funding_request|guard_protected_funding_grants/);
    }
  });

  it("service-role-only functions: granted to service_role and revoked from PUBLIC, anon and authenticated, exactly as classified", () => {
    expect(ALLOW.serviceRoleOnlyFunctions.map(nameOf).sort()).toEqual(["list_operating_funding_requests", "operating_spend_context"]);
    for (const sig of ALLOW.serviceRoleOnlyFunctions) {
      const h = nameOf(sig);
      const rev = CODE.match(new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${h}\\([^)]*\\)\\s+FROM\\s+([a-z_,\\s]+);`, "i")); expect(rev, h).not.toBeNull();
      for (const role of ["public", "anon", "authenticated"]) expect(rev![1].toLowerCase(), `${h} ${role}`).toContain(role);
      const gr = CODE.match(new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${h}\\([^)]*\\)\\s+TO\\s+([a-z_,\\s]+);`, "i")); expect(gr, h).not.toBeNull();
      expect(gr![1].trim().toLowerCase(), h).toBe("service_role");
    }
  });

  it("COMPLETENESS: every function the migration defines is in exactly one privilege class and has an explicit REVOKE (a new, unclassified function fails this test)", () => {
    const defined = [...new Set([...CODE.matchAll(/CREATE OR REPLACE FUNCTION\s+public\.(\w+)\(/gi)].map((m) => m[1]))];
    const classes: Record<string, string[]> = {
      authenticatedActions: ALLOW.functions.map(nameOf), helpers: ALLOW.helpersNotExecutableByAnyApiRole.map(nameOf),
      triggers: ALLOW.triggerFunctionsNotExecutableByAnyApiRole.map(nameOf), serviceOnly: ALLOW.serviceRoleOnlyFunctions.map(nameOf),
    };
    const all = Object.values(classes).flat();
    expect(new Set(all).size, "no function appears in two classes").toBe(all.length);
    const EXISTING_WITH_PRESERVED_ACL = ["process_platform_expense"];                      // replaced in place by CREATE OR REPLACE: its existing privileges are kept, not redefined here
    for (const fn of defined) {
      if (EXISTING_WITH_PRESERVED_ACL.includes(fn)) continue;
      expect(all, `function ${fn} is not classified in intentional_authenticated_functions.json`).toContain(fn);
      expect(CODE, `function ${fn} has no explicit REVOKE`).toMatch(new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\(`, "i"));
    }
    for (const fn of all) expect(defined, `${fn} is classified but not defined by the migration`).toContain(fn);
  });

  it("the funding tables and the policy are closed to every API role, with row-level security on", () => {
    for (const t of ["operating_policy", "operating_funding_requests", "operating_governance"]) {
      expect(CODE).toMatch(new RegExp(`REVOKE\\s+ALL\\s+ON\\s+public\\.${t}\\s+FROM\\s+PUBLIC,\\s*anon,\\s*authenticated,\\s*service_role`, "i"));
      expect(CODE).toMatch(new RegExp(`ALTER\\s+TABLE\\s+public\\.${t}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i"));
    }
  });

  it("every SECURITY DEFINER function in the file pins its search_path", () => {
    const defs = [...CODE.matchAll(/CREATE OR REPLACE FUNCTION\s+(public\.\w+)[\s\S]*?(?=CREATE OR REPLACE FUNCTION|$)/gi)];
    const definers = defs.filter((d) => /SECURITY\s+DEFINER/i.test(d[0].slice(0, 700)));
    expect(definers.length).toBeGreaterThanOrEqual(12);
    for (const d of definers) expect(d[0].slice(0, 900), d[1]).toMatch(/SET\s+search_path/i);
  });
});

describe("TEXT: no funding action accepts a person as an argument", () => {
  it("none of the five signatures has an actor, approver, initiator or user parameter", () => {
    for (const f of FIVE) {
      const m = CODE.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${f}\\(([^)]*)\\)`, "i")); expect(m, f).not.toBeNull();
      expect(m![1], f).not.toMatch(/p_actor|p_approver|p_initiator|p_user|p_by\b/i);
    }
  });
  it("the old identity-as-parameter signatures are dropped so no callable overload survives", () => {
    for (const sig of ["propose_operating_funding(uuid, bigint, text, text, text)", "approve_operating_funding(uuid, uuid, text)", "reject_operating_funding(uuid, uuid, text)", "cancel_operating_funding(uuid, uuid)"]) {
      expect(CODE.replace(/\s+/g, " ")).toContain(`DROP FUNCTION IF EXISTS public.${sig}`);
    }
  });
  it("operating_actor requires role authenticated and aal2, rejects a missing subject, and reads the verified claims, not an argument", () => {
    const body = CODE.slice(CODE.indexOf("FUNCTION public.operating_actor()"), CODE.indexOf("REVOKE ALL ON FUNCTION public.operating_actor()"));
    expect(body).toMatch(/request\.jwt\.claims/);
    expect(body).toMatch(/<>\s*'authenticated'/);
    expect(body).toMatch(/<>\s*'aal2'/);
    expect(body).toMatch(/c IS NULL/);
    expect(body).not.toMatch(/service_role'\s*THEN\s*RETURN/i);
  });
  it("each action calls operating_actor() first and checks the actor's explicit key via operating_funds_holds_key (wildcards do not count)", () => {
    for (const f of FIVE) { const b = CODE.slice(CODE.indexOf(`FUNCTION public.${f}(`)); expect(b.slice(0, 600), f).toMatch(/public\.operating_actor\(\)/); }
    expect(CODE).toMatch(/\(r\.permissions ->> p_key\) = 'true'/);
    expect(CODE).not.toMatch(/permissions\s*\?\s*'\*'/);
  });
  it("approval rules in the database: same person in both slots, proposer as controller, replay, and posting without two approvals are all refused; the request facts are immutable", () => {
    expect(CODE).toMatch(/the same person cannot give both approvals/);
    expect(CODE).toMatch(/the person who proposed the funding cannot be the controller/);
    expect(CODE).toMatch(/the founder approval is already recorded/);
    expect(CODE).toMatch(/the controller approval is already recorded/);
    expect(CODE).toMatch(/funding can be posted only after two different explicit approvals/);
    expect(CODE).toMatch(/CONSTRAINT operating_funding_two_different_approvers CHECK/);
    expect(CODE).toMatch(/CONSTRAINT operating_funding_controller_not_initiator CHECK/);
    expect(CODE).toMatch(/the facts of a funding request cannot be changed/);
    expect(CODE).toMatch(/an approval or posting, once recorded, cannot be changed/);
    expect(CODE).toMatch(/operating-funding-' \|\| r\.id::text/);                        // one transaction per request: the idempotency key
  });
});

// ───────── EFFECTIVE EXECUTE RIGHTS, computed from the SQL statements (a model of PostgreSQL's REVOKE/GRANT rules, in file order) ─────────
// Starting point for a NEW function depends on the database's default privileges:
//   "local-style":  PUBLIC, anon, authenticated and service_role may all execute it (what the disposable local database does today);
//   "R-053-style":  only service_role may (what migration 20261031120000's default privileges give on a hardened database).
// REVOKE ... FROM PUBLIC removes only the PUBLIC grant; anon/authenticated/service_role entries are separate and must each be revoked. The owner always keeps EXECUTE and is not an API role.
type Env = { name: string; initial: string[] };
const ENVS: Env[] = [{ name: "local-style defaults", initial: ["public", "anon", "authenticated", "service_role"] }, { name: "R-053-style defaults", initial: ["service_role"] }];
function effectiveGrantees(env: Env): Map<string, Set<string>> {
  const flat = CODE.replace(/\s+/g, " ");
  const created = [...new Set([...flat.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(([^)]*)\)/gi)].filter((m) => m[1] !== "process_platform_expense").map((m) => `${m[1]}(${argTypes(m[2])})`))];   // replaced in place: existing privileges kept, not modelled as new
  const acl = new Map<string, Set<string>>(created.map((c) => [c, new Set(env.initial)]));
  const keyOf = (sig: string) => { const m = sig.trim().match(/^public\.(\w+)\(([^)]*)\)$/i)!; return `${m[1]}(${argTypes(m[2])})`; };
  const stmts = [...flat.matchAll(/(REVOKE ALL ON FUNCTION|GRANT EXECUTE ON FUNCTION) (.+?) (FROM|TO) ([a-z_, ]+);/gi)];
  for (const s of stmts) {
    const sigs = s[2].split(/,\s*(?=public\.)/).map(keyOf); const roles = s[4].split(",").map((r) => r.trim().toLowerCase());
    for (const sig of sigs) { const set = acl.get(sig); if (!set) continue; for (const r of roles) { if (/^REVOKE/i.test(s[1])) set.delete(r); else set.add(r); } }
  }
  return acl;
}
/** "uuid, text DEFAULT NULL" / "p_limit int DEFAULT 100" -> just the types, so a CREATE signature and a GRANT/REVOKE signature compare equal. */
function argTypes(args: string): string {
  return args.split(",").map((a) => a.replace(/\s+DEFAULT\s+.*$/i, "").trim()).filter(Boolean).map((a) => a.split(/\s+/).pop()!.replace(/^integer$/, "int")).join(",");
}
const sigKey = (sig: string) => { const m = sig.match(/^public\.(\w+)\(([^)]*)\)$/)!; return `${m[1]}(${m[2].replace(/integer/g, "int")})`; };
const API_ROLES = ["public", "anon", "authenticated", "service_role"];

describe("EFFECTIVE EXECUTE RIGHTS (modelled from the SQL, in file order) for every function the migration creates", () => {
  it.each(ENVS)("under $name every migration-created function ends with EXACTLY the API-role execute rights of its class", (env) => {
    const acl = effectiveGrantees(env);
    const expected = new Map<string, string[]>();
    for (const s of ALLOW.functions) expected.set(sigKey(s), ["authenticated"]);
    for (const s of [...ALLOW.helpersNotExecutableByAnyApiRole, ...ALLOW.triggerFunctionsNotExecutableByAnyApiRole]) expected.set(sigKey(s), []);
    for (const s of ALLOW.serviceRoleOnlyFunctions) expected.set(sigKey(s), ["service_role"]);
    const gotKeys = [...acl.keys()];                                                                  // process_platform_expense is replaced in place (existing privileges kept) and is not modelled as new
    const unclassified = gotKeys.filter((k) => !expected.has(k));
    expect(unclassified, `created by the migration but not classified in the fixture (${env.name})`).toEqual([]);
    for (const [sig, want] of expected) {
      const got = acl.get(sig); expect(got, `${sig} is created by the migration`).toBeDefined();
      expect(API_ROLES.filter((r) => got!.has(r)).sort(), `${sig} under ${env.name}`).toEqual([...want].sort());
    }
  });

  it.each(ENVS)("under $name NO function the migration creates is executable by PUBLIC or anon, and only the five actions are executable by authenticated", (env) => {
    const acl = effectiveGrantees(env);
    const exposed = [...acl.entries()].filter(([, s]) => s.has("public") || s.has("anon")).map(([k]) => k);
    expect(exposed).toEqual([]);
    const authenticated = [...acl.entries()].filter(([, s]) => s.has("authenticated")).map(([k]) => k.replace(/\(.*$/, "")).sort();
    expect(authenticated).toEqual(["approve_operating_funding", "cancel_operating_funding", "post_operating_funding", "propose_operating_funding", "reject_operating_funding"]);
  });
});

describe("assert_discretionary_spend_allowed: internal only, no external call path", () => {
  const sig = "assert_discretionary_spend_allowed(uuid,uuid,numeric)";
  it.each(ENVS)("under $name it cannot be directly executed by PUBLIC, anon, authenticated or service_role", (env) => {
    const got = effectiveGrantees(env).get(sig); expect(got).toBeDefined();
    for (const r of API_ROLES) expect(got!.has(r), `${r} must not execute ${sig} (${env.name})`).toBe(false);
  });
  it("its only caller is process_platform_expense, a SECURITY DEFINER function; nothing in the application, tests or fixtures calls it", () => {
    const blocks = CODE.split(/(?=CREATE OR REPLACE FUNCTION\s+public\.)/i).filter((b) => /^CREATE OR REPLACE FUNCTION/i.test(b));
    const callers = blocks.filter((b) => !/^CREATE OR REPLACE FUNCTION\s+public\.assert_discretionary_spend_allowed\(/i.test(b) && /assert_discretionary_spend_allowed\(/.test(b));
    expect(callers.map((b) => b.match(/FUNCTION\s+public\.(\w+)\(/i)![1])).toEqual(["process_platform_expense"]);
    expect(callers[0].slice(0, 700)).toMatch(/SECURITY\s+DEFINER/i);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === "node_modules" ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);
    for (const f of [...walk(path.join(ROOT, "backend", "src")), ...walk(path.join(ROOT, "backend", "scripts"))]) expect(stripTsComments(fs.readFileSync(f, "utf8")), f).not.toMatch(/assert_discretionary_spend_allowed/);
    // the tests that mention it are the classification tests themselves (this file) and nothing that executes it
    for (const f of walk(path.join(ROOT, "backend", "tests")).filter((x) => !/operating-funding-grants\.isolated\.test\.ts$/.test(x))) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/assert_discretionary_spend_allowed/);
  });
  it("the SQL grants it to nobody, and the application's pre-check uses operating_spend_context instead", () => {
    expect(CODE).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.assert_discretionary_spend_allowed/i);
    expect(ALLOW.helpersNotExecutableByAnyApiRole).toContain("public.assert_discretionary_spend_allowed(uuid,uuid,numeric)");
    expect(ALLOW.serviceRoleOnlyFunctions).not.toContain("public.assert_discretionary_spend_allowed(uuid,uuid,numeric)");
    expect(fs.readFileSync(path.join(ROOT, "backend", "src", "lib", "operatingPolicy.ts"), "utf8")).toMatch(/rpc\("operating_spend_context"/);
  });
});

describe("TEXT (F1): the grant guard fires only when authority INCREASES; revocation and reduction stay possible", () => {
  const guard = CODE.slice(CODE.indexOf("FUNCTION public.guard_protected_funding_grants()"), CODE.indexOf("REVOKE ALL ON FUNCTION public.guard_protected_funding_grants()"));
  it("a database administrator connection (not an API session user) is never blocked", () => { expect(guard).toMatch(/session_user NOT IN \('authenticator', 'anon', 'authenticated', 'service_role'\) THEN RETURN NEW/); });
  it("admin_roles: blocks only when a protected key is true in the NEW row and was not true in the OLD row (key removal and unrelated edits are not blocked)", () => {
    expect(guard).toMatch(/v_new ->> 'operating_funds_founder'.*= 'true'\s+AND COALESCE\(v_old ->> 'operating_funds_founder', ''\) <> 'true'/s);
    expect(guard).toMatch(/v_new ->> 'operating_funds_controller'.*= 'true'\s+AND COALESCE\(v_old ->> 'operating_funds_controller', ''\) <> 'true'/s);
    expect(guard).not.toMatch(/\|\|\s*COALESCE\(to_jsonb\(OLD\.permissions\)/);          // the earlier OLD-wins merge that made removal look like retention is gone
  });
  it("admin_users: blocks only an ACTIVE assignment that is new, moved into the role, re-pointed at another account, or re-activated; deactivation is not blocked", () => {
    expect(guard).toMatch(/v_grants := COALESCE\(NEW\.is_active, false\) AND \(/);
    expect(guard).toMatch(/TG_OP = 'INSERT'/);
    expect(guard).toMatch(/NEW\.role_id IS DISTINCT FROM OLD\.role_id/);
    expect(guard).toMatch(/NEW\.user_id IS DISTINCT FROM OLD\.user_id/);
    expect(guard).toMatch(/NOT COALESCE\(OLD\.is_active, false\)/);
  });
  it("EFFECTIVE POLICY is database-administrator-only: the refusal says so, and the founder-session branch is documented as RESERVED and unreachable (no founder-session grant route is claimed)", () => {
    expect(guard).toMatch(/can only be granted by a database administrator; they cannot be granted through the API'\s+USING ERRCODE = '42501'/);
    expect(guard).not.toMatch(/granted by the founder/i);                                     // the old message promised a founder route that does not exist
    expect(SQL).toMatch(/RESERVED and NOT REACHABLE today/);
    expect(SQL).toMatch(/No founder-session grant route exists or has been proved/);
    expect(SQL).toMatch(/has no write privilege on admin_users\s*--?\s*or admin_roles|no write privilege on admin_users/);
    expect(guard).toMatch(/operating_funds_holds_key\(v_actor, 'operating_funds_founder'\)[\s\S]*RETURN NEW/);   // the reserved branch still exists in the code
    expect(guard).toMatch(/session_user NOT IN \('authenticator', 'anon', 'authenticated', 'service_role'\) THEN RETURN NEW/);
  });
  it("the triggers cover INSERT and UPDATE on both admin tables", () => {
    expect(CODE).toMatch(/CREATE TRIGGER trg_guard_funding_grants_roles BEFORE INSERT OR UPDATE ON public\.admin_roles/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_guard_funding_grants_users BEFORE INSERT OR UPDATE ON public\.admin_users/);
  });
});

describe("TEXT (F2): relationship to the R-053 matrix and the exposed-functions fixture", () => {
  it("R-053's sweep revokes authenticated on EVERY public function: re-running it would strip the five grants (documented hazard, fail closed)", () => {
    expect(R053).toMatch(/REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
    expect(SQL).toMatch(/Re-running the R-053 sweep would strip these grants/);
  });
  it("the Chiuba-dev snapshot behind the 43-function matrix contains none of the new functions (the matrix remains valid and unchanged for its 43)", () => {
    expect(DEV_FIXTURE.functions).toHaveLength(43);
    const names = new Set(DEV_FIXTURE.functions.map((f) => f.name));
    for (const f of [...FIVE, "operating_actor", "operating_funds_holds_key", "guard_protected_funding_grants", "operating_funding_audit"]) expect(names.has(f), f).toBe(false);
  });
  it("the pinned exception list is exactly the five actions", () => { expect(ALLOW.functions.map((f) => f.replace(/\(.*/, "").replace("public.", "")).sort()).toEqual([...FIVE].sort()); });
});

// ───────────────────────── BEHAVIOUR of lib/userScopedClient.ts (mocked client) ─────────────────────────
const created: Array<{ url: string; key: string; opts: { global?: { headers?: Record<string, string> } } }> = [];
const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: string, key: string, opts: { global?: { headers?: Record<string, string> } }) => { created.push({ url, key, opts }); return { rpc: async (fn: string, args: Record<string, unknown>) => { rpcCalls.push({ fn, args }); return { data: "ok", error: null }; } }; },
}));

describe("BEHAVIOUR: rpcAsCaller forwards the CALLER's token and never supplies an identity", () => {
  beforeEach(() => { created.length = 0; rpcCalls.length = 0; process.env.SUPABASE_URL = "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key-placeholder"; delete process.env.SUPABASE_ANON_KEY; });
  const req = (authorization?: string) => ({ headers: authorization === undefined ? {} : { authorization } }) as never;

  it("forwards the caller's bearer token as the Authorization header and passes the arguments through unchanged", async () => {
    const { rpcAsCaller } = await import("../../src/lib/userScopedClient");
    const out = await rpcAsCaller(req("Bearer caller-token-abc"), "approve_operating_funding", { p_request_id: "r1", p_slot: "founder" });
    expect(out.error).toBeNull();
    expect(created[0].opts.global?.headers?.Authorization).toBe("Bearer caller-token-abc");
    expect(rpcCalls[0]).toEqual({ fn: "approve_operating_funding", args: { p_request_id: "r1", p_slot: "founder" } });
  });
  it("never puts the service key in the Authorization header (it is only the gateway api key) and prefers the anon key for that when present", async () => {
    const { rpcAsCaller } = await import("../../src/lib/userScopedClient");
    await rpcAsCaller(req("Bearer t1"), "post_operating_funding", { p_request_id: "r" });
    expect(created[0].opts.global?.headers?.Authorization).not.toContain("service-key-placeholder");
    process.env.SUPABASE_ANON_KEY = "anon-key-placeholder"; created.length = 0;
    await rpcAsCaller(req("Bearer t2"), "post_operating_funding", { p_request_id: "r" });
    expect(created[0].key).toBe("anon-key-placeholder");
  });
  it("without a bearer token it refuses (42501) and does not call the database at all", async () => {
    const { rpcAsCaller } = await import("../../src/lib/userScopedClient");
    for (const r of [req(), req(""), req("Bearer "), req("Bearer    ")]) {
      const out = await rpcAsCaller(r, "approve_operating_funding", { p_request_id: "r", p_slot: "founder" });
      expect(out.error?.code).toBe("42501");
    }
    expect(rpcCalls).toHaveLength(0);
  });
  it("the admin route passes no identity argument: no actor/approver/initiator key appears in any call it makes to rpcAsCaller", () => {
    const route = fs.readFileSync(path.join(ROOT, "backend", "src", "routes", "adminOperatingFunds.ts"), "utf8");
    const calls = [...route.matchAll(/rpcAsCaller\(req,\s*"(\w+)",\s*\{([^}]*)\}/g)];
    expect(calls.map((c) => c[1]).sort()).toEqual(["approve_operating_funding", "cancel_operating_funding", "post_operating_funding", "propose_operating_funding", "reject_operating_funding"]);
    for (const c of calls) expect(c[2], c[1]).not.toMatch(/p_actor|p_approver|p_initiator|req\.userId/);
    expect(route).not.toMatch(/rpc\("(propose|approve|reject|cancel|post)_operating_funding"/);   // the old service-role call path is gone
  });
});
