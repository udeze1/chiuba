import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// WS4: the five PROPOSED, UNAPPLIED migrations applied TOGETHER on one in-memory PostgreSQL ENGINE (PGlite), in the order they would be rehearsed: FG-41 (new-device cap, replacing the 20261108120000 function and trigger), the daily-outflow reservation, the confirmed-outflow evidence guard, and FG-04
// (record protection). Each is tested alone elsewhere; this file proves they coexist: no object collides, trigger firing order is the intended one, their checks compose, and the DOWN files remove only their own objects in any order.
// Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT the real schema, grants or data. The FG-41 fingerprints are computed on THIS baseline only (the real ones are not reproduced).
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const OLD = read("supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql");
const M41 = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.sql"), D41 = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.down.sql");
const M30 = read("supabase/proposed/20261210110000_daily_outflow_reservation.sql"), D30 = read("supabase/proposed/20261210110000_daily_outflow_reservation.down.sql");
const ME = read("supabase/proposed/20261211100000_confirmed_outflow_evidence_guard.sql"), DE = read("supabase/proposed/20261211100000_confirmed_outflow_evidence_guard.down.sql");
const M04 = read("supabase/proposed/20261214130000_fg04_record_protection.sql"), D04 = read("supabase/proposed/20261214130000_fg04_record_protection.down.sql");
const U = "11111111-1111-4111-8111-111111111111", ADMIN = "22222222-2222-4222-8222-222222222222";
const FN_FP = `SELECT md5(regexp_replace(pg_get_functiondef(p.oid), '\\mextensions\\.', '', 'g')) AS h FROM pg_proc p WHERE p.proname='enforce_new_device_outflow_cap'`;
const TRG_FP = `SELECT md5(regexp_replace(pg_get_triggerdef(t.oid), '\\mextensions\\.', '', 'g') || '|' || t.tgenabled::text) AS h FROM pg_trigger t WHERE t.tgname='transactions_new_device_outflow_cap'`;
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const soon = () => new Date(Date.now() + 60_000).toISOString();
const flag = (over: Record<string, unknown> = {}) => ({ successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: soon(), ...over } });
let db: PGlite;
const one = async (q: string) => ((await db.query<{ h: string }>(q)).rows[0]).h;
const objects = async () => (await db.query<{ n: string }>("SELECT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace UNION ALL SELECT t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1")).rows.map(r => r.n);
const run = async (sql: string) => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const seed = (sql: string) => db.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; ${sql}; ALTER TABLE public.transactions ENABLE TRIGGER USER`);
const ins = (status: string, amount: number, type = "withdrawal", key: string | null = null) => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', '${type}', '${status}', ${amount}, ${key ? `'${key}'` : "NULL"})`;
const outcome = async (sql: string) => { const m = await run(sql); return m === null ? "ok" : /DAILY_LIMIT_EXCEEDED/.test(m) ? "daily" : /NEW_DEVICE_CAP_EXCEEDED/.test(m) ? "device" : /cannot|evidence/.test(m) ? "evidence" : `error: ${m}`; };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiated_by uuid, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.devices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, is_bound boolean NOT NULL DEFAULT true, activation_kind text, activated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.kyc_profiles (user_id uuid PRIMARY KEY, kyc_tier int);
    CREATE TABLE public.risk_signals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, signal_type text NOT NULL, severity int NOT NULL DEFAULT 1, metadata jsonb DEFAULT '{}'::jsonb);
    CREATE TABLE public.fraud_flags (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, flag_type text NOT NULL, status text DEFAULT 'open', metadata jsonb DEFAULT '{}'::jsonb);
    CREATE TABLE public.str_reports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, reason text, details jsonb DEFAULT '{}'::jsonb, status text DEFAULT 'draft', created_at timestamptz NOT NULL DEFAULT now(), reviewed_by uuid, reviewed_at timestamptz, review_notes text, submitted_by uuid, submitted_at timestamptz, submission_reference text);
    INSERT INTO public.kyc_profiles VALUES ('${U}', 1);
    INSERT INTO public.devices (user_id, is_bound, activation_kind, activated_at) VALUES ('${U}', true, 'replacement', now() - interval '30 minutes');
    INSERT INTO public.risk_signals (user_id, signal_type) VALUES ('${U}', 'velocity'); INSERT INTO public.fraud_flags (user_id, flag_type) VALUES ('${U}', 'velocity'); INSERT INTO public.str_reports (id, user_id, reason) VALUES ('${ADMIN}', '${U}', 'structuring');`);
  await db.exec(OLD); await db.exec("REVOKE ALL ON FUNCTION public.enforce_new_device_outflow_cap() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO service_role;");
  const fp = await one(FN_FP), tp = await one(TRG_FP);
  expect(await run(M41.replace("@@FG41_FUNCTION_FINGERPRINT@@", fp).replace("@@FG41_TRIGGER_FINGERPRINT@@", tp))).toBeNull();
  expect(await run(M30)).toBeNull(); expect(await run(ME)).toBeNull(); expect(await run(M04)).toBeNull();
}, 120_000);

describe("the proposed migrations coexist", () => {
  it("all of their objects exist side by side, each marked by its own migration, with no collision", async () => {
    const marked = (await db.query<{ n: string; c: string }>("SELECT proname AS n, obj_description(oid,'pg_proc') AS c FROM pg_proc WHERE pronamespace='public'::regnamespace UNION ALL SELECT tgname, obj_description(oid,'pg_trigger') FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1")).rows;
    const by = (m: string) => marked.filter(r => r.c === m).map(r => r.n);
    expect(by("fg41:v1")).toEqual(["enforce_new_device_outflow_cap", "transactions_new_device_outflow_cap", "transactions_new_device_outflow_cap_update"]);
    expect(by("fg30:v1")).toEqual(["enforce_daily_outflow_limit", "transactions_daily_outflow_limit", "transactions_daily_outflow_limit_update"]);
    expect(by("fg30e:v1")).toEqual(["guard_confirmed_outflow_evidence", "trg_transactions_confirmed_outflow_evidence_insert", "trg_transactions_confirmed_outflow_evidence_update"]);
    expect(by("fg04:v1")).toHaveLength(10); expect(marked.filter(r => !r.c)).toEqual([]);
  });
  it("trigger order on transactions is the intended one (name order): daily limit, then new-device cap, then the evidence guard, on insert and on update", async () => {
    const trg = async (type: number) => (await db.query<{ n: string }>(`SELECT tgname AS n FROM pg_trigger WHERE tgrelid = 'public.transactions'::regclass AND NOT tgisinternal AND (tgtype & 28) = ${type} ORDER BY tgname`)).rows.map(r => r.n);
    expect(await trg(4)).toEqual(["transactions_daily_outflow_limit", "transactions_new_device_outflow_cap", "trg_transactions_confirmed_outflow_evidence_insert"]);
    expect(await trg(16)).toEqual(["transactions_daily_outflow_limit_update", "transactions_new_device_outflow_cap_update", "trg_transactions_confirmed_outflow_evidence_update"]);
  });
  it("their checks compose on one payment: the daily limit answers first when both would refuse; the device cap still refuses inside the daily limit; the evidence guard does not interfere with ordinary payments", async () => {
    expect(await outcome(ins("pending", 15_000))).toBe("ok");
    expect(await outcome(ins("pending", 6_000))).toBe("device");                            // 21,000 > the new-device cap of 20,000, within the daily 50,000
    expect(await outcome(ins("pending", 5_000))).toBe("ok");                                // exactly 20,000
    await seed("UPDATE public.devices SET activated_at = now() - interval '48 hours'");    // no restriction now: only the daily limit applies
    expect(await outcome(ins("pending", 25_000))).toBe("ok"); expect(await outcome(ins("pending", 6_000))).toBe("daily");   // 45,000 + 6,000 > 50,000
    await seed("UPDATE public.devices SET activated_at = now() - interval '30 minutes'"); expect(await outcome(ins("pending", 60_000))).toBe("daily");   // both would refuse: the daily trigger fires first
  });
  it("a provider-confirmed reversed outflow counts in BOTH caps through the same flag; the evidence guard accepts the application's own write; a return needs a request and a different approver", async () => {
    await db.exec("DELETE FROM public.transactions WHERE TRUE"); await seed(`INSERT INTO public.transactions (id, initiated_by, transaction_type, status, total_amount, metadata) VALUES ('33333333-3333-4333-8333-333333333333', '${U}', 'withdrawal', 'reversed', 15000, '{}'::jsonb)`);
    await db.exec(`UPDATE public.transactions SET metadata = '${JSON.stringify(flag())}'::jsonb WHERE id = '33333333-3333-4333-8333-333333333333'`);                   // allowed by the guard: the application's shape
    expect(await outcome(ins("pending", 6_000))).toBe("device");                                                                                                          // 15,000 confirmed + 6,000 > 20,000
    await seed("UPDATE public.devices SET activated_at = now() - interval '48 hours'"); expect(await outcome(ins("pending", 36_000))).toBe("daily");                      // 15,000 + 36,000 > 50,000
    expect(await outcome(`UPDATE public.transactions SET metadata = metadata - 'successAfterReversal' WHERE id = '33333333-3333-4333-8333-333333333333'`)).toBe("evidence");   // the evidence cannot be removed
    const request = { requestedBy: "staff-a", requestedAt: ago(0), reason: "funds returned to CHiUBA", evidenceReference: "STMT-2026-12-11-001" }, returned = { at: ago(0), by: "staff-b", requestedBy: "staff-a", reason: request.reason, approvalNote: "statement checked", evidenceReference: request.evidenceReference };
    const add = (k: string, v: unknown) => `UPDATE public.transactions SET metadata = metadata || '${JSON.stringify({ [k]: v })}'::jsonb WHERE id = '33333333-3333-4333-8333-333333333333'`;
    expect(await outcome(add("outflowReturned", returned))).toBe("evidence");                                                                                             // no request yet
    expect(await outcome(add("outflowReturnRequest", request))).toBe("ok"); expect(await outcome(add("outflowReturned", { ...returned, by: "staff-a" }))).toBe("evidence"); expect(await outcome(add("outflowReturned", returned))).toBe("ok");
    expect(await outcome(ins("pending", 36_000))).toBe("ok");                                                                                                             // returned: the 15,000 stops counting
  });
  it("a payment moving back into flight is checked by both update triggers (device cap while restricted, daily limit always); a late confirmation into success is not refused", async () => {
    await db.exec("DELETE FROM public.transactions WHERE TRUE"); await seed("UPDATE public.devices SET activated_at = now() - interval '30 minutes'");
    await seed(`INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', 'withdrawal', 'failed', 25000, 'f1'), ('${U}', 'withdrawal', 'failed', 25000, 'f2'), ('${U}', 'withdrawal', 'failed', 100, 'f3')`);
    expect(await outcome("UPDATE public.transactions SET status = 'pending' WHERE idempotency_key = 'f1'")).toBe("device");        // 25,000 is within the daily 50,000 but past the new-device 20,000
    await seed("UPDATE public.devices SET activated_at = now() - interval '48 hours'");                                           // restriction over
    expect(await outcome("UPDATE public.transactions SET status = 'pending' WHERE idempotency_key = 'f1'")).toBe("ok"); expect(await outcome("UPDATE public.transactions SET status = 'processing' WHERE idempotency_key = 'f2'")).toBe("ok");
    expect(await outcome("UPDATE public.transactions SET status = 'pending' WHERE idempotency_key = 'f3'")).toBe("daily");         // 50,000 already in flight
    expect(await outcome("UPDATE public.transactions SET status = 'success' WHERE idempotency_key = 'f3'")).toBe("ok");             // a late provider confirmation is recorded, never refused
    expect(await outcome(ins("pending", 1))).toBe("daily");                                                                       // and it now counts
  });
  it("record protection still works beside them (the STR lifecycle and the TRUNCATE refusal)", async () => {
    expect(await run(`UPDATE public.str_reports SET status = 'closed' WHERE id = '${ADMIN}'`)).toMatch(/status transition draft -> closed is not permitted/);
    expect(await run("TRUNCATE public.fraud_flags")).toMatch(/TRUNCATE refused/); expect(await run(`UPDATE public.risk_signals SET severity = 9`)).toMatch(/only the decision fields/);
  });
  it("applying any of them a second time is refused by its own exact-object collision check, and changes nothing", async () => {
    const before = await objects(); const fp = await one(FN_FP), tp = await one(TRG_FP);
    expect(await run(M41.replace("@@FG41_FUNCTION_FINGERPRINT@@", fp).replace("@@FG41_TRIGGER_FINGERPRINT@@", tp))).toMatch(/FG-41 guard/); expect(await run(M30)).toMatch(/already exists/); expect(await run(ME)).toMatch(/already exists/); expect(await run(M04)).toMatch(/already exist/);
    expect(await objects()).toEqual(before);
  });
});

describe("the DOWN files remove only their own objects, in any order", () => {
  it("rolling back the reservation, then the evidence guard, then FG-04, then FG-41 leaves exactly the pre-migration objects, and each step leaves the others working", async () => {
    const after = await objects();
    expect(await run(D30)).toBeNull(); expect((await objects()).filter(n => /daily_outflow/.test(n))).toEqual([]); expect(await objects()).toContain("transactions_new_device_outflow_cap_update");
    expect(await run(DE)).toBeNull(); expect((await objects()).filter(n => /confirmed_outflow_evidence/.test(n))).toEqual([]);
    expect(await run(D04)).toBeNull(); expect((await objects()).filter(n => /protect_risk_record|str_reports_lifecycle|trg_(risk|fraud|str)/.test(n))).toEqual([]);
    expect(await run(D41)).toBeNull();
    expect(await objects()).toEqual(["enforce_new_device_outflow_cap", "transactions_new_device_outflow_cap"]);                  // the historical function and trigger are back
    expect(after.length).toBeGreaterThan(10);
  });
});
