import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";


// FG-30 reservation: the PROPOSED, UNAPPLIED migration supabase/proposed/20261210110000_daily_outflow_reservation.sql (and its DOWN file) on an in-memory PostgreSQL ENGINE (PGlite), compared with the REAL application rule engine (lib/rules.ts, over a fake database).
// Evidence class: LOCAL IN-MEMORY ENGINE + simulated application read. NOT a disposable database, NOT hosted, NOT the real schema, grants or data. The engine has ONE connection, so it can show the lock is taken and held until the transaction ends and that the
// recheck sees committed rows, but it CANNOT show two real sessions waiting on each other: that needs a two-connection rehearsal on an authorised disposable database (an outstanding verification requirement).
const h = vi.hoisted(() => ({ tier: 1 as number | null, tx: [] as { initiated_by: string; total_amount: number; status: string; transaction_type: string; created_at: string; updated_at?: string; metadata?: Record<string, unknown> }[] }));
vi.mock("../../src/lib/supabase", () => {
  const b = (t: string) => {
    const f: ((r: any) => boolean)[] = []; const q: Record<string, unknown> = {};
    for (const m of ["select", "neq", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { f.push(r => r[c] === v); return q; }; q.in = (c: string, v: unknown[]) => { f.push(r => v.includes(r[c])); return q; }; q.gte = (c: string, v: string) => { f.push(r => r[c] >= v); return q; };
    const data = () => ({ kyc_profiles: h.tier === null ? null : { kyc_tier: h.tier }, risk_profiles: { risk_state: "normal" }, identity_verification: { selfie_verified: true }, accounts: { balance: 10_000_000 } } as Record<string, unknown>)[t] ?? null;
    const one = async () => ({ data: data(), error: null }); q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve(t === "transactions" ? { data: h.tx.filter(r => f.every(x => x(r))), error: null } : { data: data(), error: null }).then(res);
    return q;
  };
  return { supabase: { from: (t: string) => b(t), rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getRestrictedOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24 }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ requiresReview: false, reason: "" }) }));
import { enforceRules, CBN_LIMITS } from "../../src/lib/rules";

const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261210110000_daily_outflow_reservation.sql");
const DOWN = read("supabase/proposed/20261210110000_daily_outflow_reservation.down.sql");
const U = "11111111-1111-4111-8111-111111111111";
const ACTION_TYPE = { withdraw: "withdrawal", transfer: "transfer", airtime: "airtime", data: "data", bill: "bill" } as const;

let db: PGlite;
const objects = async (d: PGlite) => (await d.query<{ n: string }>("SELECT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace UNION ALL SELECT t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1")).rows.map(r => r.n);
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
async function bare(extra = ""): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiated_by uuid, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.kyc_profiles (user_id uuid PRIMARY KEY, kyc_tier int);`);
  if (extra) await d.exec(extra); return d;
}
const soon = <T,>(m: T): T => JSON.parse(JSON.stringify(m ?? {}).replace(/@ago:(\d+)/g, (_x, h) => new Date(Date.now() - Number(h) * 3_600_000).toISOString()).split("@soon").join(new Date(Date.now() + 60_000).toISOString()));   // "@ago:N" = N hours ago   // "@soon": one minute from now: after the payment was created, inside the 5-minute future tolerance
type HRow = { type: string; status: string; amount: number; daysAgo?: number; metadata?: Record<string, unknown>; expectCounted?: boolean };
const seed = (d: PGlite, rows: HRow[], tier: number | null) =>
  d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; DELETE FROM public.transactions; DELETE FROM public.kyc_profiles; ${tier === null ? "" : `INSERT INTO public.kyc_profiles VALUES ('${U}', ${tier});`}
    ${rows.map(r => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, metadata, created_at) VALUES ('${U}', '${r.type}', '${r.status}', ${r.amount}, '${JSON.stringify(soon(r.metadata ?? {}))}'::jsonb, now() - interval '${(r.daysAgo ?? 0) * 24} hours');`).join("\n")}
    ALTER TABLE public.transactions ENABLE TRIGGER USER;`);       // history is seeded with the trigger off so it can be any shape
const dbRefuses = async (d: PGlite, type: string, amount: number, status = "pending", key: string | null = null) => {
  try { await d.exec(`INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', '${type}', '${status}', ${amount}, ${key ? `'${key}'` : "NULL"})`); return false; }
  catch (e) { if (/DAILY_LIMIT_EXCEEDED/.test((e as Error).message)) return true; throw e; }
};
beforeEach(async () => { db = await bare(); expect(await tryRun(db, UP)).toBeNull(); });

describe("the trigger and the application rule engine agree (tiers, states, types, amounts)", () => {
  const CONFIRMED = { successAfterReversal: { source: "webhook", detectedAt: "@soon", transactionStatus: "reversed", providerReference: "P1" } };
  const histories: [string, HRow[]][] = [
    ["nothing spent", []],
    ["mixed states and types today; failed, reversed and earlier days ignored", [{ type: "withdrawal", status: "success", amount: 9_000 }, { type: "transfer", status: "pending", amount: 6_000 }, { type: "airtime", status: "processing", amount: 3_000 }, { type: "contribution", status: "success", amount: 2_000 }, { type: "withdrawal", status: "failed", amount: 90_000 }, { type: "withdrawal", status: "reversed", amount: 90_000 }, { type: "withdrawal", status: "success", amount: 90_000, daysAgo: 2 }]],
    ["a large in-flight payment", [{ type: "bill", status: "pending", amount: 45_000 }]],
    ["the date the money LEFT decides (daily window), not the creation date: created 3 days ago and confirmed now counts; confirmed 70 hours ago does not; invalid times fall back; no valid time never counts; held-payment flags count only when provider-sourced", [{ type: "withdrawal", status: "reversed", amount: 10_000, daysAgo: 3, expectCounted: true, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 90_000, daysAgo: 3, expectCounted: false, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: "@ago:70" } } }, { type: "withdrawal", status: "reversed", amount: 5_000, daysAgo: 3, expectCounted: true, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "garbage", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 90_000, daysAgo: 3, expectCounted: false, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "garbage", detectedAt: "garbage" } } }, { type: "withdrawal", status: "reversed", amount: 4_000, daysAgo: 3, expectCounted: true, metadata: { successAfterReversal: { source: "poller", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 90_000, daysAgo: 3, expectCounted: false, metadata: { successAfterReversal: { source: "ops", detectedAt: "@soon" } } }]],
    ["ISOLATED pre-creation rule: ONE flagged payment created 3 days ago whose confirmedAt is 80 hours ago (before it existed) falls back to detectedAt (now) and counts", [{ type: "withdrawal", status: "reversed", amount: 30_000, daysAgo: 3, expectCounted: true, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "@ago:80", detectedAt: "@soon" } } }]],
    ["ISOLATED future rule: ONE flagged payment whose confirmedAt is far in the future and whose detectedAt is 70 hours ago falls back to detectedAt (before today) and does NOT count", [{ type: "withdrawal", status: "reversed", amount: 30_000, daysAgo: 3, expectCounted: false, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "2999-01-01T00:00:00Z", detectedAt: "@ago:70" } } }]],
    ["provider-confirmed outflows of payments that stayed reversed count; an ordinary reversal and a returned one do not (founder decision, 11 December 2026)", [{ type: "withdrawal", status: "reversed", amount: 30_000, metadata: CONFIRMED }, { type: "withdrawal", status: "reversed", amount: 90_000 }, { type: "airtime", status: "reversed", amount: 90_000, metadata: { ...CONFIRMED, outflowReturned: { at: "2026-12-11T00:00:00Z" } } }, { type: "bill", status: "reversed", amount: 90_000, metadata: { successAfterReversal: { source: "ops", detectedAt: "@soon", note: "operator ruling: ambiguous, never counts" } } }, { type: "deposit", status: "reversed", amount: 90_000, metadata: CONFIRMED }]],
  ];
  for (const tier of [1, 2, 3, 0, null] as const) for (const [name, rows] of histories) {
    it(`tier ${tier}, ${name}: the same accept or refuse for every outward action at the boundary`, async () => {
      const d = await bare(); expect(await tryRun(d, UP)).toBeNull(); await seed(d, rows, tier);
      const limit = (tier && CBN_LIMITS[tier] ? CBN_LIMITS[tier] : CBN_LIMITS[1]).dailyLimit; const counted = rows.filter(r => r.expectCounted ?? (!r.daysAgo && ["transfer", "withdrawal", "contribution", "airtime", "bill", "data"].includes(r.type) && (["pending", "processing", "success"].includes(r.status) || (r.status === "reversed" && (r.metadata as { successAfterReversal?: { source?: string } } | undefined)?.successAfterReversal?.source === "webhook" && !(r.metadata && "outflowReturned" in r.metadata))))).reduce((s, r) => s + r.amount, 0); const remaining = limit - counted;
      h.tier = tier; h.tx = rows.map(r => ({ initiated_by: "u1", total_amount: r.amount, status: r.status, transaction_type: r.type, metadata: soon(r.metadata ?? {}), updated_at: new Date().toISOString(), created_at: new Date(Date.now() - (r.daysAgo ?? 0) * 86_400_000).toISOString() }));
      for (const [action, type] of Object.entries(ACTION_TYPE)) for (const amount of [Math.max(1, remaining - 1), Math.max(1, remaining), remaining + 1]) {
        const app = (await enforceRules("u1", action as keyof typeof ACTION_TYPE, { amount })).allowed; const refused = await dbRefuses(d, type, amount);
        expect(refused, `tier ${tier} ${action} ${amount} (remaining ${remaining}): application allowed=${app} database refused=${refused}`).toBe(!app);
        await d.exec(`DELETE FROM public.transactions WHERE total_amount = ${amount} AND status = 'pending' AND created_at >= now() - interval '1 minute' AND transaction_type = '${type}' AND NOT (total_amount = 45000 AND '${rows.length}' = '1')`);
      }
    });
  }
  it("the tier constants in the SQL are the application's CBN_LIMITS", () => {
    expect(CBN_LIMITS[2].dailyLimit).toBe(200_000); expect(CBN_LIMITS[3].dailyLimit).toBe(5_000_000); expect(CBN_LIMITS[1].dailyLimit).toBe(50_000);
    expect(UP).toContain("CASE COALESCE(v_tier, 1) WHEN 2 THEN 200000 WHEN 3 THEN 5000000 ELSE 50000 END");
  });
});

describe("the race the application cannot decide, and what the trigger does about it", () => {
  it("two requests that both read the history before either inserts BOTH pass the application check; the database admits the first and refuses the second", async () => {
    await seed(db, [{ type: "withdrawal", status: "success", amount: 30_000 }], 1); h.tier = 1; h.tx = [{ initiated_by: "u1", total_amount: 30_000, status: "success", transaction_type: "withdrawal", created_at: new Date().toISOString() }];
    const [a, b] = await Promise.all([enforceRules("u1", "withdraw", { amount: 15_000 }), enforceRules("u1", "withdraw", { amount: 15_000 })]);
    expect(a.allowed && b.allowed).toBe(true);                                                              // the application alone lets both through: 30,000 + 15,000 + 15,000 > 50,000
    expect(await dbRefuses(db, "withdrawal", 15_000)).toBe(false); expect(await dbRefuses(db, "withdrawal", 15_000)).toBe(true);
  });
  it("the per-customer advisory lock is taken by the insert and held until the transaction ends (the in-memory engine cannot show a second session waiting)", async () => {
    await seed(db, [], 1); await db.exec("BEGIN"); const before = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'")).rows[0].n;
    await db.exec(`INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount) VALUES ('${U}', 'withdrawal', 'pending', 1000)`);
    const during = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted")).rows[0].n; await db.exec("COMMIT");
    const after = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'")).rows[0].n;
    expect(before).toBe(0); expect(during).toBeGreaterThanOrEqual(1); expect(after).toBe(0);
  });
  it("a rolled-back request releases its reservation: nothing is counted and the budget is free again", async () => {
    await seed(db, [], 1); await db.exec("BEGIN"); await db.exec(`INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount) VALUES ('${U}', 'withdrawal', 'pending', 50000)`); await db.exec("ROLLBACK");
    expect(await dbRefuses(db, "withdrawal", 50_000)).toBe(false);
  });
});

describe("what the trigger leaves alone", () => {
  it("an idempotent replay is not refused even when the budget is spent", async () => { await seed(db, [{ type: "withdrawal", status: "success", amount: 50_000 }], 1); await db.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key, created_at) VALUES ('${U}', 'withdrawal', 'success', 1, 'k1', now() - interval '3 days'); ALTER TABLE public.transactions ENABLE TRIGGER USER`); expect(await dbRefuses(db, "withdrawal", 40_000, "pending", "k1")).toBe(false); expect(await dbRefuses(db, "withdrawal", 40_000, "pending", "k2")).toBe(true); });
  it("contribution, deposit, payout, fee and reversal are never refused, however large; a payment with no initiator is not checked", async () => {
    await seed(db, [{ type: "withdrawal", status: "success", amount: 50_000 }], 1); for (const t of ["contribution", "deposit", "payout", "fee", "reversal"]) expect(await dbRefuses(db, t, 9_000_000)).toBe(false);
    await db.exec("INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount) VALUES (NULL, 'withdrawal', 'pending', 9000000)");
  });
  it("a payment inserted as failed or reversed is not checked, and failed or reversed rows never count", async () => {
    await seed(db, [{ type: "withdrawal", status: "failed", amount: 50_000 }, { type: "withdrawal", status: "reversed", amount: 50_000 }], 1); expect(await dbRefuses(db, "withdrawal", 50_000)).toBe(false); expect(await dbRefuses(db, "withdrawal", 1, "failed")).toBe(false);
  });
  it("trigger names sort before the new-device cap triggers, so the two locks are always taken in the same order (insert and update)", () => { expect("transactions_daily_outflow_limit" < "transactions_new_device_outflow_cap").toBe(true); expect("transactions_daily_outflow_limit_update" < "transactions_new_device_outflow_cap_update").toBe(true); });
});

describe("markers, access and collision guards", () => {
  it("both objects carry fg30:v1; nobody but the owner and service_role can execute the function", async () => {
    expect((await db.query<{ c: string }>("SELECT obj_description('public.enforce_daily_outflow_limit()'::regprocedure, 'pg_proc') AS c")).rows[0].c).toBe("fg30:v1");
    expect((await db.query<{ c: string }>("SELECT obj_description(oid, 'pg_trigger') AS c FROM pg_trigger WHERE tgname = 'transactions_daily_outflow_limit'")).rows[0].c).toBe("fg30:v1");
    expect((await db.query<{ c: string }>("SELECT obj_description(oid, 'pg_trigger') AS c FROM pg_trigger WHERE tgname = 'transactions_daily_outflow_limit_update'")).rows[0].c).toBe("fg30:v1");
    const priv = async (r: string) => (await db.query<{ p: boolean }>(`SELECT has_function_privilege('${r}', 'public.enforce_daily_outflow_limit()', 'EXECUTE') AS p`)).rows[0].p;
    expect(await priv("anon")).toBe(false); expect(await priv("authenticated")).toBe(false);
  });
  it("an exact existing function or trigger is refused and nothing changes; unrelated triggers and overloads are allowed", async () => {
    const d1 = await bare("CREATE FUNCTION public.enforce_daily_outflow_limit() RETURNS int LANGUAGE sql AS 'SELECT 1'"); const b1 = await objects(d1); expect(await tryRun(d1, UP)).toMatch(/function public\.enforce_daily_outflow_limit\(\) already exists/); expect(await objects(d1)).toEqual(b1);
    const d2 = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER transactions_daily_outflow_limit BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()"); expect(await tryRun(d2, UP)).toMatch(/trigger transactions_daily_outflow_limit already exists/);
    const d3 = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_other BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o(); CREATE FUNCTION public.enforce_daily_outflow_limit(x int) RETURNS int LANGUAGE sql AS 'SELECT 1'"); expect(await tryRun(d3, UP)).toBeNull();
  });
  it("a missing column or table is refused before anything is created", async () => {
    for (const c of ["initiated_by", "transaction_type", "status", "total_amount", "created_at", "idempotency_key"]) { const d = await bare(`ALTER TABLE public.transactions DROP COLUMN ${c}`); const b = await objects(d); expect(await tryRun(d, UP), c).toMatch(/missing columns/); expect(await objects(d)).toEqual(b); }
    const d = await bare("ALTER TABLE public.kyc_profiles DROP COLUMN kyc_tier"); expect(await tryRun(d, UP)).toMatch(/kyc_profiles\(user_id, kyc_tier\) is missing/);
  });
  it("UP never uses CREATE OR REPLACE and never drops anything", () => { const code = UP.split("\n").filter(l => !l.trim().startsWith("--")).join(" "); expect(code).not.toMatch(/OR REPLACE|DROP /i); });
});

describe("the DOWN file", () => {
  it("drops exactly the three marked objects (function and both triggers) and nothing else; unrelated objects and every record survive", async () => {
    const d = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_other BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o(); INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount) VALUES (NULL, 'deposit', 'success', 5)");
    const before = await objects(d); expect(await tryRun(d, UP)).toBeNull(); expect((await objects(d)).filter(n => !before.includes(n)).sort()).toEqual(["enforce_daily_outflow_limit", "transactions_daily_outflow_limit", "transactions_daily_outflow_limit_update"]);
    expect(await tryRun(d, DOWN)).toBeNull(); expect(await objects(d)).toEqual(before); expect((await d.query("SELECT count(*)::int AS n FROM public.transactions")).rows[0]).toEqual({ n: 1 });
  });
  it("refuses an unmarked function or trigger, a marked-but-altered function body and a marked-but-altered trigger; changes nothing", async () => {
    await db.exec("COMMENT ON FUNCTION public.enforce_daily_outflow_limit() IS NULL"); let b = await objects(db); expect(await tryRun(db, DOWN)).toMatch(/refused; nothing was dropped: function enforce_daily_outflow_limit\(\) has no fg30:v1 marker/); expect(await objects(db)).toEqual(b);
    await db.exec("COMMENT ON FUNCTION public.enforce_daily_outflow_limit() IS 'fg30:v1'; COMMENT ON TRIGGER transactions_daily_outflow_limit ON public.transactions IS 'other'"); b = await objects(db); expect(await tryRun(db, DOWN)).toMatch(/trigger transactions_daily_outflow_limit has no fg30:v1 marker/); expect(await objects(db)).toEqual(b);
    await db.exec("COMMENT ON TRIGGER transactions_daily_outflow_limit ON public.transactions IS 'fg30:v1'; CREATE OR REPLACE FUNCTION public.enforce_daily_outflow_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$ BEGIN RETURN NEW; END $f$"); b = await objects(db); expect(await tryRun(db, DOWN)).toMatch(/carries the marker but its definition is not the expected one/); expect(await objects(db)).toEqual(b);
  });
  it("refuses a re-created marked trigger with different timing; a same-name object when the UP was never applied; and is a notice when nothing exists", async () => {
    await db.exec("DROP TRIGGER transactions_daily_outflow_limit ON public.transactions; CREATE TRIGGER transactions_daily_outflow_limit AFTER INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.enforce_daily_outflow_limit(); COMMENT ON TRIGGER transactions_daily_outflow_limit ON public.transactions IS 'fg30:v1'");
    expect(await tryRun(db, DOWN)).toMatch(/trigger transactions_daily_outflow_limit carries the marker but its definition/);
    const d = await bare("CREATE FUNCTION public.enforce_daily_outflow_limit() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'"); const b = await objects(d); expect(await tryRun(d, DOWN)).toMatch(/no fg30:v1 marker/); expect(await objects(d)).toEqual(b);
    const e = await bare(); const notes: string[] = []; await e.exec(DOWN, { onNotice: n => notes.push(n.message) }); expect(notes.join("\n")).toMatch(/nothing to roll back/);
  });
  it("the body hash embedded in DOWN equals the hash of the function body in UP and of what the engine stores", async () => {
    const m = /CREATE FUNCTION public\.enforce_daily_outflow_limit\(\)[^$]*\$f\$([\s\S]*?)\$f\$;/.exec(UP)!; const h5 = crypto.createHash("md5").update(m[1].replace(/\r/g, "")).digest("hex");
    expect(DOWN).toContain(`'${h5}'`); expect((await db.query<{ h: string }>("SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE proname = 'enforce_daily_outflow_limit'")).rows[0].h).toBe(h5);
  });
});

describe("a payment inserted directly as 'processing', and status transitions back into flight", () => {
  const key = (k: string, type: string, status: string, amount: number) => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', '${type}', '${status}', ${amount}, '${k}')`;
  const seedRows = (d: PGlite, rows: { k: string; type?: string; status: string; amount: number }[]) => d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; ${rows.map(r => key(r.k, r.type ?? "withdrawal", r.status, r.amount)).join("; ")}; ALTER TABLE public.transactions ENABLE TRIGGER USER`);
  const move = (k: string, to: string) => `UPDATE public.transactions SET status = '${to}' WHERE idempotency_key = '${k}'`;
  const moveRefused = async (d: PGlite, sql: string) => { try { await d.exec(sql); return false; } catch (e) { if (/DAILY_LIMIT_EXCEEDED/.test((e as Error).message)) return true; throw e; } };
  it("an insert with status 'processing' is checked and counted (Tier 1: 50,000)", async () => {
    await seed(db, [], 1); expect(await dbRefuses(db, "withdrawal", 60_000, "processing")).toBe(true); expect(await dbRefuses(db, "withdrawal", 30_000, "processing")).toBe(false); expect(await dbRefuses(db, "withdrawal", 20_001, "pending")).toBe(true);
  });
  it("failed or reversed -> pending or processing is refused when it would pass the limit, refused moves change nothing, and the payment's own amount is not counted twice", async () => {
    await seed(db, [], 1); await seedRows(db, [{ k: "a", status: "failed", amount: 30_000 }, { k: "b", status: "reversed", amount: 30_000 }, { k: "c", status: "pending", amount: 25_000 }]);
    expect(await moveRefused(db, move("a", "pending"))).toBe(true); expect(await moveRefused(db, move("b", "processing"))).toBe(true); expect((await db.query("SELECT status FROM public.transactions WHERE idempotency_key = 'a'")).rows[0]).toEqual({ status: "failed" });
    await seedRows(db, [{ k: "d", status: "failed", amount: 25_000 }]); expect(await moveRefused(db, move("d", "pending"))).toBe(false);                 // 25,000 counted + 25,000 returning = exactly the limit
  });
  it("a replay key on the row does not switch the check off for an update; moves between counted states, into 'success' from an uncounted state, and out of flight are never refused", async () => {
    await seed(db, [], 1); await seedRows(db, [{ k: "a", status: "failed", amount: 60_000 }, { k: "p", status: "pending", amount: 10_000 }, { k: "f", status: "failed", amount: 5_000 }]);
    expect(await moveRefused(db, move("a", "pending"))).toBe(true); expect(await moveRefused(db, move("p", "processing"))).toBe(false); expect(await moveRefused(db, move("p", "success"))).toBe(false); expect(await moveRefused(db, move("a", "success"))).toBe(false);   // a late confirmation: the amount then counts
    expect(await dbRefuses(db, "withdrawal", 1)).toBe(true); expect(await moveRefused(db, move("a", "failed"))).toBe(false);
  });
  it("types the limit does not cover are never checked on a move; a change to another column does not fire the update trigger", async () => {
    await seed(db, [], 1); await seedRows(db, [{ k: "c", type: "contribution", status: "failed", amount: 90_000 }, { k: "w", status: "failed", amount: 90_000 }]);
    expect(await moveRefused(db, move("c", "pending"))).toBe(false); await db.exec("UPDATE public.transactions SET total_amount = 91000 WHERE idempotency_key = 'w'");
  });
  it("an exact existing update trigger is refused before anything is created", async () => {
    const d = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER transactions_daily_outflow_limit_update BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()"); const b = await objects(d);
    expect(await tryRun(d, UP)).toMatch(/trigger transactions_daily_outflow_limit_update already exists/); expect(await objects(d)).toEqual(b);
  });
  it("DOWN refuses a marked update trigger that was re-created with different timing, and an unmarked one; nothing changes", async () => {
    await db.exec("DROP TRIGGER transactions_daily_outflow_limit_update ON public.transactions; CREATE TRIGGER transactions_daily_outflow_limit_update AFTER UPDATE OF status ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.enforce_daily_outflow_limit(); COMMENT ON TRIGGER transactions_daily_outflow_limit_update ON public.transactions IS 'fg30:v1'");
    let b = await objects(db); expect(await tryRun(db, DOWN)).toMatch(/transactions_daily_outflow_limit_update carries the marker but its definition/); expect(await objects(db)).toEqual(b);
    await db.exec("COMMENT ON TRIGGER transactions_daily_outflow_limit_update ON public.transactions IS NULL"); b = await objects(db); expect(await tryRun(db, DOWN)).toMatch(/transactions_daily_outflow_limit_update has no fg30:v1 marker/); expect(await objects(db)).toEqual(b);
  });
});

describe("the day boundary is the application's day (Africa/Lagos), traced, not assumed", () => {
  const DAY = Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" });
  it("evidence: the application pins its process time zone to Africa/Lagos before anything else, and the daily window is the process's local midnight", () => {
    const index = fs.readFileSync(path.join(root, "backend/src/index.ts"), "utf8"); expect(index).toMatch(/process\.env\.TZ = "Africa\/Lagos";/);
    const rules = fs.readFileSync(path.join(root, "backend/src/lib/rules.ts"), "utf8"); const fn = rules.slice(rules.indexOf("async function getDailyOutflow"), rules.indexOf("async function getUserWalletBalance")); expect(fn).toContain("startOfDay.setHours(0, 0, 0, 0)");
  });
  it("the SQL names Africa/Lagos explicitly and never UTC for the day start", () => { const code = UP.split(String.fromCharCode(10)).filter(l => !l.trim().startsWith("--")).join(" "); expect(code).toContain("date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'"); expect(code).not.toMatch(/'UTC'/); });
  it("the engine's day start equals the application's local midnight computed with the process time zone set to Africa/Lagos, right now", async () => {
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos";
    try { const d = new Date(); d.setHours(0, 0, 0, 0); const expr = /v_start := ([^;]+);/.exec(UP)![1];                                                         // the expression exactly as the migration writes it
      const sqlMs = Number((await db.query<{ ms: string }>(`SELECT (extract(epoch FROM (${expr})) * 1000)::bigint AS ms`)).rows[0].ms); expect(sqlMs).toBe(d.getTime()); expect(DAY.format(new Date(sqlMs))).toBe(DAY.format(new Date())); }
    finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it("decisions agree with the application at the boundary: a payment 1 minute before Lagos midnight is excluded and one 1 minute after is included, in both", async () => {
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos";
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0); const before = new Date(start.getTime() - 60_000).toISOString(), after = new Date(start.getTime() + 60_000).toISOString(); const afterIsPast = Date.parse(after) < Date.now();
      await db.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; DELETE FROM public.transactions; DELETE FROM public.kyc_profiles; INSERT INTO public.kyc_profiles VALUES ('${U}', 1); INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, created_at) VALUES ('${U}', 'withdrawal', 'success', 49000, '${before}'); ALTER TABLE public.transactions ENABLE TRIGGER USER`);
      h.tier = 1; h.tx = [{ initiated_by: "u1", total_amount: 49_000, status: "success", transaction_type: "withdrawal", created_at: before }];
      expect((await enforceRules("u1", "withdraw", { amount: 50_000 })).allowed).toBe(true); expect(await dbRefuses(db, "withdrawal", 50_000)).toBe(false);                      // yesterday's 49,000 does not count anywhere
      await db.exec("DELETE FROM public.transactions");
      if (afterIsPast) { await db.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, created_at) VALUES ('${U}', 'withdrawal', 'success', 49000, '${after}'); ALTER TABLE public.transactions ENABLE TRIGGER USER`); h.tx = [{ initiated_by: "u1", total_amount: 49_000, status: "success", transaction_type: "withdrawal", created_at: after }]; expect((await enforceRules("u1", "withdraw", { amount: 2_000 })).allowed).toBe(false); expect(await dbRefuses(db, "withdrawal", 2_000)).toBe(true); }
    } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
});

describe("founder decision, W26 (11 December 2026): a genuine provider confirmation takes precedence over the daily limit, and opens no other door", () => {
  const row = (k: string, type: string, status: string, amount: number) => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', '${type}', '${status}', ${amount}, '${k}')`;
  const put = (d: PGlite, rows: [string, string, number][]) => d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; ${rows.map(([k, st, a]) => row(k, "withdrawal", st, a)).join("; ")}; ALTER TABLE public.transactions ENABLE TRIGGER USER`);
  const to = async (d: PGlite, k: string, status: string) => { try { await d.exec(`UPDATE public.transactions SET status = '${status}' WHERE idempotency_key = '${k}'`); return false; } catch (e) { if (/DAILY_LIMIT_EXCEEDED/.test((e as Error).message)) return true; throw e; } };
  it("failed -> success and reversed -> success are not refused even over the limit, and the confirmed amount counts exactly once", async () => {
    await seed(db, [], 1); await put(db, [["f", "failed", 40_000], ["r", "reversed", 40_000], ["p", "pending", 10_000]]);
    expect(await to(db, "f", "success")).toBe(false); expect(await to(db, "r", "success")).toBe(false);
    expect((await db.query("SELECT status FROM public.transactions WHERE idempotency_key IN ('f','r') ORDER BY idempotency_key")).rows).toEqual([{ status: "success" }, { status: "success" }]);
    expect(await dbRefuses(db, "withdrawal", 1)).toBe(true);                                         // 90,000 now counts against a 50,000 limit: nothing new fits
  });
  it("counted once: after one confirmation the remaining budget is exactly the limit minus that amount", async () => {
    await seed(db, [], 1); await put(db, [["f", "failed", 30_000]]); expect(await to(db, "f", "success")).toBe(false); expect(await dbRefuses(db, "withdrawal", 20_000)).toBe(false); expect(await dbRefuses(db, "withdrawal", 1)).toBe(true);
  });
  it("it opens no door for a NEW customer-initiated payment: an insert as success, pending or processing is still checked; so is a move back into pending or processing", async () => {
    await seed(db, [], 1); for (const status of ["success", "pending", "processing"]) expect(await dbRefuses(db, "withdrawal", 60_000, status), status).toBe(true);
    await put(db, [["x", "failed", 60_000]]); expect(await to(db, "x", "pending")).toBe(true); expect(await to(db, "x", "processing")).toBe(true);
  });
  it("it opens no door for a duplicate ledger movement: the trigger function reads and writes nothing but its own check (no INSERT, UPDATE, DELETE or ledger and account table)", () => {
    const body = /\$f\$([\s\S]*?)\$f\$;/.exec(UP)![1].split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(body).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+public|DELETE\s+FROM|TRUNCATE)\b/i); expect(body).not.toMatch(/ledger|accounts/i);
  });
});
