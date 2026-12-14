import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// W58: the migration tests for K2, K3, K5 and K6 (K1, K4, K7 and K8 are in kyc-stage3-migrations-k1-k4-k7-k8). The files are PROPOSED copies that the KYC records say are installed on the hosted Chiuba-dev database;
// hosted state is NOT verified here and nothing is applied anywhere. PostgreSQL ENGINE (PGlite), one in-memory instance rebuilt from SYNTHETIC scaffolds. Evidence class: LOCAL IN-MEMORY ENGINE.
// NOT a disposable database, NOT hosted, NOT the real schema, roles, data or the real Stage 2 function (a stub stands in for prerequisites the real migrations create).
const roots = [path.resolve(__dirname, "../../.."), "C:/Users/DELL/chiuba"];
const find = (name: string): string => { for (const r of roots) { const p = path.join(r, "supabase", "proposed", name); if (fs.existsSync(p)) return fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"); } throw new Error("not found: " + name); };
const K2 = find("20261203110000_kyc_tier23_and_assignment_guards.sql"), K2D = find("20261203110000_kyc_tier23_and_assignment_guards.down.sql");
const K3 = find("20261203120000_sanctions_hold_guard.sql"), K3D = find("20261203120000_sanctions_hold_guard.down.sql");
const K5 = find("20261203140000_identity_hash_versioning.sql"), K5D = find("20261203140000_identity_hash_versioning.down.sql");
const K6 = find("20261203150000_kyc_verification_quality.sql"), K6D = find("20261203150000_kyc_verification_quality.down.sql");

const ROLES = `DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;`;
const S23 = `${ROLES}
CREATE TABLE public.profiles (user_id uuid PRIMARY KEY, kyc_tier int, kyc_status text);
CREATE TABLE public.kyc_profiles (user_id uuid PRIMARY KEY, kyc_tier int, kyc_status text, submitted_at timestamptz, approved_at timestamptz, rejected_at timestamptz, rejection_reason text, updated_at timestamptz);
CREATE TABLE public.kyc_actions (id serial PRIMARY KEY, kyc_id uuid, org_id uuid, action_type text, actor_id uuid, notes text, idempotency_key text, tier_before int, tier_after int, status_before text, status_after text);
CREATE TABLE public.identity_claims (id serial PRIMARY KEY, user_id uuid, identifier_type text, identifier_hash text, status text, source text);
CREATE TABLE public.identity_conflict_cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, claimant_user_id uuid, identifier_type text, identifier_hash text, outcome text, resolved_at timestamptz, resolved_by uuid, resolution_reason text);
CREATE TABLE public.audit_logs (id serial PRIMARY KEY, action text, user_id uuid, entity_id uuid, entity_type text, metadata jsonb, created_at timestamptz);`;
const S5 = `${ROLES}
CREATE TABLE public.profiles (user_id uuid PRIMARY KEY, full_name text, bvn_hash text, nin_hash text, address text, date_of_birth date, occupation text, profile_image_url text, updated_at timestamptz);
CREATE TABLE public.identity_claims (id serial PRIMARY KEY, user_id uuid, identifier_type text, identifier_hash text, status text, source text);
CREATE TABLE public.identity_conflict_cases (id serial PRIMARY KEY, identifier_type text, identifier_hash text, status text);
CREATE TABLE public.bvn_checks (id serial PRIMARY KEY, user_id uuid, bvn_hash text, match_score numeric, provider text, status text);
CREATE TABLE public.nin_checks (id serial PRIMARY KEY, user_id uuid, nin_hash text, match_score numeric, provider text, status text);
CREATE TABLE public.audit_logs (id serial PRIMARY KEY, action text, user_id uuid, entity_id integer, entity_type text, metadata jsonb, created_at timestamptz);
CREATE TABLE public.users (id uuid PRIMARY KEY, email text, phone_number text, status text, deleted_at timestamptz);
CREATE TABLE public.accounts (id serial PRIMARY KEY, owner_id uuid, account_status text, updated_at timestamptz);
CREATE FUNCTION public.claim_identity(p_user_id uuid, p_type text, p_hash text, p_source text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE c public.identity_claims%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_hash;
  IF FOUND THEN RETURN CASE WHEN c.user_id = p_user_id THEN jsonb_build_object('outcome', 'already_yours') ELSE jsonb_build_object('outcome', 'under_review') END; END IF;
  INSERT INTO public.identity_claims (user_id, identifier_type, identifier_hash, status, source) VALUES (p_user_id, p_type, p_hash, 'active', p_source);
  RETURN jsonb_build_object('outcome', 'claimed');
END $f$;
CREATE FUNCTION public.delete_user_account(p_user_id uuid, p_tombstone_phone text) RETURNS void LANGUAGE sql AS $f$ SELECT 1 $f$;`;
const S6 = `${ROLES}
CREATE TABLE public.profiles (user_id uuid PRIMARY KEY, full_name text, date_of_birth date, updated_at timestamptz);
CREATE TABLE public.kyc_profiles (user_id uuid PRIMARY KEY, kyc_tier int);
CREATE TABLE public.identity_verification (user_id uuid PRIMARY KEY, bvn_verified boolean, nin_verified boolean, selfie_verified boolean);`;

let db: PGlite;
const err = async (sql: string): Promise<string | null> => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const one = async <T = Record<string, any>>(sql: string): Promise<T> => (await db.query<T>(sql)).rows[0] as T;
const n = async (sql: string) => Number((await one<{ n: number }>(sql)).n);
const fresh = async (scaffold: string) => { await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await db.exec(scaffold); };
const T = 120_000;
beforeAll(async () => { db = new PGlite(); }, T);

const U = "00000000-0000-0000-0000-0000000000a1", ACTOR = "00000000-0000-0000-0000-0000000000b1", ORG = "00000000-0000-0000-0000-0000000000c1";
const decide = async (action: string, tier: number | null, key: string, actor: string | null = ACTOR, notes: string | null = "reviewed notes") => {
  const q = `SELECT public.apply_kyc_decision('${U}'::uuid, '${action}', ${tier === null ? "NULL::int" : tier}, ${actor ? `'${actor}'::uuid` : "NULL::uuid"}, '${ORG}'::uuid, ${notes === null ? "NULL" : `'${notes}'`}, '${key}') AS r`;
  try { return { r: (await one<{ r: any }>(q)).r, e: null as string | null }; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none */ } return { r: null, e: (e as Error).message }; }
};
const seed23 = async () => { await db.exec(`INSERT INTO public.profiles (user_id, kyc_tier, kyc_status) VALUES ('${U}', 0, 'not_started')`); };

describe("K2 kyc_tier23_and_assignment_guards (replaces apply_kyc_decision and resolve_identity_conflict)", () => {
  it("approving Tier 2 or Tier 3 is refused (tier_not_enabled); Tier 1 is applied to both copies with one action row; the same key replays without a second row", async () => {
    await fresh(S23); expect(await err(K2)).toBeNull(); await seed23();
    expect((await decide("approve", 2, "key-tier-2a")).e).toMatch(/tier_not_enabled/); expect((await decide("approve", 3, "key-tier-3a")).e).toMatch(/tier_not_enabled/);
    const ok = await decide("approve", 1, "key-tier-1a"); expect(ok.e).toBeNull(); expect(ok.r).toMatchObject({ outcome: "applied", tier_after: 1, status_after: "approved" });
    expect(await one("SELECT kyc_tier AS t, kyc_status AS s FROM public.profiles")).toEqual({ t: 1, s: "approved" }); expect(await one("SELECT kyc_tier AS t, kyc_status AS s FROM public.kyc_profiles")).toEqual({ t: 1, s: "approved" });
    const again = await decide("approve", 1, "key-tier-1a"); expect(again.r).toMatchObject({ replayed: true }); expect(await n("SELECT count(*)::int AS n FROM public.kyc_actions")).toBe(1);
  }, T);
  it("input rules: a short key, an unknown action, a missing actor or notes, and a non-Tier-1 self-serve verification are refused with nothing written", async () => {
    await fresh(S23); await run(K2); await seed23();
    expect((await decide("approve", 1, "short")).e).toMatch(/idempotency key/); expect((await decide("bogus", 1, "key-bogus-1")).e).toMatch(/unknown KYC action/); expect((await decide("approve", 1, "key-noactor", null)).e).toMatch(/needs an actor/);
    expect((await decide("reject", null, "key-rej-note", ACTOR, "no")).e).toMatch(/needs written notes/); expect((await decide("verify_cleared", 2, "key-vc-tier2")).e).toMatch(/tier 1 only/);
    expect(await n("SELECT count(*)::int AS n FROM public.kyc_actions")).toBe(0); expect(await n("SELECT count(*)::int AS n FROM public.kyc_profiles")).toBe(0);
  }, T);
  it("a self-serve verification sets Tier 1 once; a second one reports already_verified and changes nothing", async () => {
    await fresh(S23); await run(K2); await seed23(); expect((await decide("verify_cleared", 1, "key-vc-first1")).r).toMatchObject({ outcome: "applied", status_after: "tier1_verified" });
    expect((await decide("verify_cleared", 1, "key-vc-second")).r).toMatchObject({ outcome: "already_verified", changed: false }); expect(await n("SELECT count(*)::int AS n FROM public.kyc_actions")).toBe(1);
  }, T);
  it("resolve_identity_conflict: assigning a disputed identity is refused for everyone; keep_existing resolves once with an audit row; self-review, a short reason and a replay are refused", async () => {
    await fresh(S23); await run(K2); const CASE = "00000000-0000-0000-0000-0000000000d1";
    await db.exec(`INSERT INTO public.identity_conflict_cases (id, status, claimant_user_id, identifier_type, identifier_hash) VALUES ('${CASE}', 'open', '${U}', 'BVN', 'h')`);
    const call = async (reviewer: string | null, outcome: string, reason: string | null) => (await one<{ r: any }>(`SELECT public.resolve_identity_conflict('${CASE}'::uuid, ${reviewer ? `'${reviewer}'::uuid` : "NULL::uuid"}, '${outcome}', ${reason === null ? "NULL" : `'${reason}'`}) AS r`)).r;
    expect(await call(ACTOR, "assign_held_to_claimant", "a sufficient reason")).toMatchObject({ outcome: "independent_review_required" }); expect(await call(ACTOR, "bogus", "a sufficient reason")).toMatchObject({ outcome: "invalid_outcome" });
    expect(await call(null, "keep_existing", "a sufficient reason")).toMatchObject({ outcome: "reviewer_required" }); expect(await call(ACTOR, "keep_existing", "short")).toMatchObject({ outcome: "reason_required" }); expect(await call(U, "keep_existing", "a sufficient reason")).toMatchObject({ outcome: "self_review_forbidden" });
    expect(await call(ACTOR, "keep_existing", "a sufficient reason")).toMatchObject({ outcome: "resolved" }); expect(await call(ACTOR, "keep_existing", "a sufficient reason")).toMatchObject({ outcome: "already_resolved" });
    expect(await n("SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'identity_conflict_resolved'")).toBe(1);
  }, T);
  it("only the backend role may execute the two functions; the rollback restores the earlier behaviour (Tier 2 approvable again)", async () => {
    await fresh(S23); await run(K2); await seed23();
    expect(await n("SELECT has_function_privilege('anon', 'public.apply_kyc_decision(uuid,text,integer,uuid,uuid,text,text)', 'EXECUTE')::int AS n")).toBe(0); expect(await n("SELECT has_function_privilege('service_role', 'public.apply_kyc_decision(uuid,text,integer,uuid,uuid,text,text)', 'EXECUTE')::int AS n")).toBe(1);
    expect(await n("SELECT has_function_privilege('authenticated', 'public.resolve_identity_conflict(uuid,uuid,text,text)', 'EXECUTE')::int AS n")).toBe(0);
    expect(await err(K2D)).toBeNull(); expect((await decide("approve", 2, "key-after-down")).e).toBeNull();
  }, T);
});

async function run(sql: string) { const e = await err(sql); if (e) throw new Error(e); }

describe("K3 sanctions_hold_guard (replaces apply_kyc_decision again; needs K2 first)", () => {
  it("a customer under sanctions review cannot be approved or verified, whichever copy carries the hold; a rejection and a repeated hold still work", async () => {
    await fresh(S23); await run(K2); await run(K3); await seed23();
    expect((await decide("sanctions_hold", null, "key-hold-001", null, null)).r).toMatchObject({ status_after: "sanctions_review" });
    expect((await decide("approve", 1, "key-appr-held")).e).toMatch(/sanctions_hold_active/); expect((await decide("verify_cleared", 1, "key-vc-held01")).e).toMatch(/sanctions_hold_active/);
    expect((await decide("sanctions_hold", null, "key-hold-002", null, null)).e).toBeNull(); expect((await decide("reject", null, "key-rej-held1", ACTOR, "rejected after review")).r).toMatchObject({ status_after: "rejected" });
    await fresh(S23); await run(K2); await run(K3); await seed23(); await db.exec(`INSERT INTO public.kyc_profiles (user_id, kyc_tier, kyc_status) VALUES ('${U}', 0, 'not_started')`); await db.exec("UPDATE public.profiles SET kyc_status = 'sanctions_review'");
    expect((await decide("approve", 1, "key-appr-copy")).e).toMatch(/sanctions_hold_active/);
  }, T);
  it("without a hold K3 behaves like K2 (Tier 1 approval works, Tier 2 still refused); the rollback restores K2's body, so a held customer could be approved again (the guard is gone)", async () => {
    await fresh(S23); await run(K2); await run(K3); await seed23(); expect((await decide("approve", 2, "key-t2-nohold")).e).toMatch(/tier_not_enabled/); expect((await decide("approve", 1, "key-t1-nohold")).e).toBeNull();
    await fresh(S23); await run(K2); await run(K3); await seed23(); await decide("sanctions_hold", null, "key-hold-003", null, null); expect(await err(K3D)).toBeNull(); expect((await decide("approve", 1, "key-appr-after")).e).toBeNull();
  }, T);
});

describe("K5 identity_hash_versioning (needs claim_identity and delete_user_account)", () => {
  const H1 = "a".repeat(64), H2 = "b".repeat(64), H3 = "c".repeat(64);
  const P = "00000000-0000-0000-0000-0000000000e1";
  it("refuses without its prerequisites; adds version columns defaulting to 1 and rewrites no existing row", async () => {
    await fresh(S5); await db.exec("DROP FUNCTION public.claim_identity(uuid, text, text, text)"); expect(await err(K5)).toMatch(/prerequisite missing/);
    await fresh(S5); await db.exec(`INSERT INTO public.profiles (user_id, full_name, bvn_hash) VALUES ('${P}', 'A', '${H1}')`); expect(await err(K5)).toBeNull();
    expect(await one("SELECT bvn_hash_version AS v, nin_hash_version AS w, bvn_hash AS h FROM public.profiles")).toEqual({ v: 1, w: 1, h: H1 });
  }, T);
  it("the profile guard refuses hash writes outside the identity functions (insert and update) but allows other columns", async () => {
    await fresh(S5); await run(K5);
    expect(await err(`INSERT INTO public.profiles (user_id, bvn_hash) VALUES ('${P}', '${H1}')`)).toMatch(/profile_hash_protected/); await db.exec(`INSERT INTO public.profiles (user_id, full_name) VALUES ('${P}', 'A')`);
    expect(await err(`UPDATE public.profiles SET bvn_hash = '${H1}'`)).toMatch(/profile_hash_protected/); expect(await err("UPDATE public.profiles SET nin_hash_version = 2")).toMatch(/profile_hash_protected/); expect(await err("UPDATE public.profiles SET full_name = 'B'")).toBeNull();
  }, T);
  it("record_identity_evidence writes the check row and the profile hash once, and rejects malformed input", async () => {
    await fresh(S5); await run(K5); await db.exec(`INSERT INTO public.profiles (user_id, full_name) VALUES ('${P}', 'A')`);
    expect((await one<{ r: any }>(`SELECT public.record_identity_evidence('${P}'::uuid, 'BVN', '${H1}', 2::smallint, 0.9) AS r`)).r).toMatchObject({ outcome: "recorded" });
    expect((await one<{ r: any }>(`SELECT public.record_identity_evidence('${P}'::uuid, 'BVN', '${H1}', 2::smallint, 0.9) AS r`)).r).toMatchObject({ outcome: "recorded" }); expect(await n("SELECT count(*)::int AS n FROM public.bvn_checks")).toBe(1);
    expect(await one("SELECT bvn_hash AS h, bvn_hash_version AS v FROM public.profiles")).toEqual({ h: H1, v: 2 });
    expect((await one<{ r: any }>(`SELECT public.record_identity_evidence('${P}'::uuid, 'XYZ', '${H1}', 2::smallint, 0.9) AS r`)).r).toMatchObject({ outcome: "invalid" }); expect((await one<{ r: any }>(`SELECT public.record_identity_evidence('${P}'::uuid, 'NIN', 'short', 2::smallint, 0.9) AS r`)).r).toMatchObject({ outcome: "invalid" });
    expect(await err(`UPDATE public.profiles SET bvn_hash = '${H3}'`)).toMatch(/profile_hash_protected/);   // the writer setting is reset after the function
  }, T);
  it("claim_identity_dual: a new version claims the new hash; an existing legacy claim of the same person is upgraded in place (claim, open cases, profile) with an audit row; version 1 uses the legacy hash", async () => {
    await fresh(S5); await run(K5); await db.exec(`INSERT INTO public.profiles (user_id, full_name) VALUES ('${P}', 'A')`);
    const dual = async (hash: string, legacy: string, v: number) => (await one<{ r: any }>(`SELECT public.claim_identity_dual('${P}'::uuid, 'BVN', '${hash}', '${legacy}', ${v}::smallint) AS r`)).r;
    expect(await dual(H1, H1, 1)).toMatchObject({ outcome: "claimed" }); expect(await one("SELECT identifier_hash AS h, hash_version AS v FROM public.identity_claims")).toEqual({ h: H1, v: 1 });
    await run(`SET chiuba.identity_writer = 'claim_identity_dual'; UPDATE public.profiles SET bvn_hash = '${H1}'; RESET chiuba.identity_writer;`);
    await db.exec(`INSERT INTO public.identity_conflict_cases (identifier_type, identifier_hash, status) VALUES ('BVN', '${H1}', 'open')`);
    expect(await dual(H2, H1, 2)).toMatchObject({ outcome: "already_yours", upgraded: true });
    expect(await one("SELECT identifier_hash AS h, hash_version AS v FROM public.identity_claims")).toEqual({ h: H2, v: 2 }); expect(await one("SELECT identifier_hash AS h FROM public.identity_conflict_cases")).toEqual({ h: H2 }); expect(await one("SELECT bvn_hash AS h, bvn_hash_version AS v FROM public.profiles")).toEqual({ h: H2, v: 2 });
    expect(await n("SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'identity_hash_upgraded'")).toBe(1);
    expect((await one<{ r: any }>(`SELECT public.claim_identity_dual('${P}'::uuid, 'BVN', 'bad', '${H1}', 2::smallint) AS r`)).r).toMatchObject({ outcome: "invalid" });
  }, T);
  it("delete_user_account (replaced) scrubs the profile including the hashes and resets the writer setting; the rollback removes the new functions, trigger and leaves rows intact", async () => {
    await fresh(S5); await run(K5); await db.exec(`INSERT INTO public.profiles (user_id, full_name) VALUES ('${P}', 'A')`); await db.exec(`INSERT INTO public.users (id, email, phone_number, status) VALUES ('${P}', 'x@y', '1', 'active')`);
    await run(`SET chiuba.identity_writer = 'record_identity_evidence'; UPDATE public.profiles SET bvn_hash = '${H1}'; RESET chiuba.identity_writer;`);
    await db.exec(`SELECT public.delete_user_account('${P}'::uuid, 'tomb')`); expect(await one("SELECT full_name AS f, bvn_hash AS h FROM public.profiles")).toEqual({ f: "Deleted User", h: null }); expect(await one("SELECT status AS s, phone_number AS p FROM public.users")).toEqual({ s: "deleted", p: "tomb" });
    expect(await err(K5D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('claim_identity_dual', 'record_identity_evidence', 'profile_identity_hash_guard')")).toBe(0); expect(await n("SELECT count(*)::int AS n FROM public.profiles")).toBe(1);
  }, T);
});

describe("K6 kyc_verification_quality (liveness evidence, tier evidence guard, verified-identity guard, corrections)", () => {
  const A = "00000000-0000-0000-0000-0000000000f1", B = "00000000-0000-0000-0000-0000000000f2";
  const corr = async (user: string, field: string, value: string, actor: string, key: string, reason = "document check done", ev = "ref-1234") => { try { return { r: (await one<{ r: any }>(`SELECT public.correct_verified_identity('${user}'::uuid, '${field}', '${value}', '${actor}'::uuid, '${reason}', '${ev}', '${key}') AS r`)).r, e: null as string | null }; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none */ } return { r: null, e: (e as Error).message }; } };
  it("refuses without its prerequisite tables; adds the two columns; the liveness evidence table is append-only with a constrained provider mode", async () => {
    await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); expect(await err(K6)).toMatch(/prerequisite missing/);
    await fresh(S6); expect(await err(K6)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'identity_verification' AND column_name IN ('match_score', 'liveness_provider_mode')")).toBe(2);
    await db.exec(`INSERT INTO public.identity_liveness_evidence (user_id, provider_mode, passed) VALUES ('${A}', 'mock', true)`); expect(await err("UPDATE public.identity_liveness_evidence SET passed = false")).toMatch(/append-only/); expect(await err("DELETE FROM public.identity_liveness_evidence")).toMatch(/append-only/);
    expect(await err(`INSERT INTO public.identity_liveness_evidence (user_id, provider_mode, passed) VALUES ('${A}', 'other', true)`)).toMatch(/check/i);
  }, T);
  it("a tier of 1 or more needs a verified BVN or NIN and a verified selfie; lowering or staying needs nothing", async () => {
    await fresh(S6); await run(K6); await db.exec(`INSERT INTO public.kyc_profiles (user_id, kyc_tier) VALUES ('${A}', 0)`);
    expect(await err("UPDATE public.kyc_profiles SET kyc_tier = 1")).toMatch(/tier_evidence_required/);
    await db.exec(`INSERT INTO public.identity_verification (user_id, bvn_verified, selfie_verified) VALUES ('${A}', true, false)`); expect(await err("UPDATE public.kyc_profiles SET kyc_tier = 1")).toMatch(/tier_evidence_required/);
    await db.exec("UPDATE public.identity_verification SET selfie_verified = true"); expect(await err("UPDATE public.kyc_profiles SET kyc_tier = 1")).toBeNull(); expect(await err("UPDATE public.kyc_profiles SET kyc_tier = 0")).toBeNull();
  }, T);
  it("a verified customer's name and date of birth change only through correct_verified_identity; an unverified customer's profile is unrestricted", async () => {
    await fresh(S6); await run(K6); await db.exec(`INSERT INTO public.profiles (user_id, full_name) VALUES ('${A}', 'Old Name'), ('${B}', 'Free Name')`); await db.exec(`INSERT INTO public.identity_verification (user_id, bvn_verified) VALUES ('${A}', true)`);
    expect(await err(`UPDATE public.profiles SET full_name = 'New' WHERE user_id = '${A}'`)).toMatch(/verified_identity_protected/); expect(await err(`UPDATE public.profiles SET full_name = 'Other' WHERE user_id = '${B}'`)).toBeNull();
    expect((await corr(A, "full_name", "Corrected Name", A, "key-self-0001")).e).toMatch(/cannot correct their own/); expect((await corr(A, "full_name", "Corrected Name", B, "key-ok-000001", "short", "ref-1234")).e).toMatch(/reason_evidence_and_key_required/);
    const ok = await corr(A, "full_name", "Corrected Name", B, "key-ok-000002"); expect(ok.r).toMatchObject({ outcome: "corrected" }); expect((await one<{ f: string }>(`SELECT full_name AS f FROM public.profiles WHERE user_id = '${A}'`)).f).toBe("Corrected Name");
    expect((await corr(A, "full_name", "Corrected Name", B, "key-ok-000002")).r).toMatchObject({ outcome: "replayed" }); expect((await corr(A, "full_name", "A Different Name", B, "key-ok-000002")).e).toMatch(/idempotency_key_reused/);
    expect((await corr(A, "full_name", "Corrected Name", B, "key-ok-000003")).r).toMatchObject({ outcome: "unchanged" }); expect(await n("SELECT count(*)::int AS n FROM public.profile_corrections")).toBe(1); expect(await err("DELETE FROM public.profile_corrections")).toMatch(/append-only/);
    expect((await corr(A, "address", "x", B, "key-ok-000004")).e).toMatch(/unsupported_field/);
  }, T);
  it("the rollback removes the guards and tables when no evidence or correction exists, and REFUSES (keeping everything) once any exists", async () => {
    await fresh(S6); await run(K6); expect(await err(K6D)).toBeNull(); expect(await n("SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('identity_liveness_evidence', 'profile_corrections')")).toBe(0);
    await fresh(S6); await run(K6); await db.exec(`INSERT INTO public.identity_liveness_evidence (user_id, provider_mode, passed) VALUES ('${A}', 'live', true)`); expect(await err(K6D)).toMatch(/they are kept/); expect(await n("SELECT count(*)::int AS n FROM public.identity_liveness_evidence")).toBe(1);
  }, T);
});
