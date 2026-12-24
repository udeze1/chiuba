import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

// FG-41 (founder-authorised 11 December 2026): the PROPOSED, UNAPPLIED new-device cap migration can no longer be bypassed by inserting a payment directly as 'processing' or by moving a payment back into flight with a status change; its markers and DOWN safety.
// Evidence class: LOCAL IN-MEMORY ENGINE (one connection; NOT a disposable database, NOT hosted, NOT the real schema). The fingerprint placeholders are replaced with values computed on THIS in-memory baseline only, never the real project's.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const OLD = read("supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql");
const UP_RAW = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.sql");
const DOWN = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.down.sql");
const U = "11111111-1111-4111-8111-111111111111";
const FN_FP = `SELECT md5(regexp_replace(pg_get_functiondef(p.oid), '\\mextensions\\.', '', 'g')) AS h FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='enforce_new_device_outflow_cap'`;
const TRG_FP = `SELECT md5(regexp_replace(pg_get_triggerdef(t.oid), '\\mextensions\\.', '', 'g') || '|' || t.tgenabled::text) AS h FROM pg_trigger t WHERE t.tgrelid='public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname='transactions_new_device_outflow_cap'`;
let db: PGlite;
const one = async (d: PGlite, q: string) => ((await d.query<{ h: string }>(q)).rows[0] as { h: string }).h;
const upSql = async (d: PGlite) => UP_RAW.replace("@@FG41_FUNCTION_FINGERPRINT@@", await one(d, FN_FP)).replace("@@FG41_TRIGGER_FINGERPRINT@@", await one(d, TRG_FP));
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const objects = async (d: PGlite) => (await d.query<{ n: string }>("SELECT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace UNION ALL SELECT t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1")).rows.map(r => r.n);

async function baseline(applyUp: boolean): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiated_by uuid, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.devices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, is_bound boolean NOT NULL DEFAULT true, activation_kind text, activated_at timestamptz NOT NULL DEFAULT now());
    INSERT INTO public.devices (user_id, is_bound, activation_kind, activated_at) VALUES ('${U}', true, 'replacement', now() - interval '1 hour');`);
  await d.exec(OLD); await d.exec("REVOKE ALL ON FUNCTION public.enforce_new_device_outflow_cap() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO service_role;");
  if (applyUp) expect(await tryRun(d, await upSql(d))).toBeNull();
  return d;
}
/** Seed history with every user trigger off so it can be any shape; the row ids are returned by label through the key column. */
const seed = (d: PGlite, rows: { key: string; type?: string; status: string; amount: number; hoursAgo?: number }[]) =>
  d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; ${rows.map(r => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key, created_at) VALUES ('${U}', '${r.type ?? "withdrawal"}', '${r.status}', ${r.amount}, '${r.key}', now() - interval '${(r.hoursAgo ?? 1) * 60} minutes');`).join("\n")} ALTER TABLE public.transactions ENABLE TRIGGER USER;`);
const refused = async (d: PGlite, sql: string) => { try { await d.exec(sql); return false; } catch (e) { if (/NEW_DEVICE_CAP_EXCEEDED/.test((e as Error).message)) return true; throw e; } };
const insert = (status: string, amount: number, type = "withdrawal", key: string | null = null) => `INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, idempotency_key) VALUES ('${U}', '${type}', '${status}', ${amount}, ${key ? `'${key}'` : "NULL"})`;
const move = (key: string, to: string) => `UPDATE public.transactions SET status = '${to}' WHERE idempotency_key = '${key}'`;

beforeEach(async () => { db = await baseline(true); });

describe("a payment inserted directly as 'processing'", () => {
  it("BEFORE the change (historical trigger) it bypassed the cap entirely; AFTER it is checked like pending and success", async () => {
    const old = await baseline(false); expect(await refused(old, insert("processing", 25_000))).toBe(false);      // the defect: the historical WHEN clause never fired for 'processing'
    expect(await refused(db, insert("processing", 25_000))).toBe(true); expect(await refused(db, insert("processing", 20_000))).toBe(false);
  });
  it("an in-flight 'processing' payment counts toward later requests", async () => { await db.exec(insert("processing", 15_000)); expect(await refused(db, insert("pending", 6_000))).toBe(true); expect(await refused(db, insert("pending", 5_000))).toBe(false); });
});

describe("status transitions back into flight", () => {
  it("failed or reversed -> pending or processing is checked and refused when it would pass the cap (the payment's own amount is counted once, not twice)", async () => {
    await seed(db, [{ key: "a", status: "failed", amount: 15_000 }, { key: "b", status: "reversed", amount: 15_000 }, { key: "c", status: "pending", amount: 10_000 }]);
    expect(await refused(db, move("a", "pending"))).toBe(true); expect(await refused(db, move("a", "processing"))).toBe(true); expect(await refused(db, move("b", "pending"))).toBe(true);
    expect((await db.query("SELECT status FROM public.transactions WHERE idempotency_key = 'a'")).rows[0]).toEqual({ status: "failed" });             // refused: nothing changed
  });
  it("the same move is allowed when it fits, with its own amount excluded from the sum (5,000 counted + 15,000 returning = exactly 20,000)", async () => {
    await seed(db, [{ key: "a", status: "failed", amount: 15_000 }, { key: "c", status: "pending", amount: 5_000 }]); expect(await refused(db, move("a", "pending"))).toBe(false);
    await seed(db, [{ key: "d", status: "failed", amount: 1 }]); expect(await refused(db, move("d", "processing"))).toBe(true);         // now 20,000 counted + 1 > cap
  });
  it("a replay key on the row does NOT switch the check off for an UPDATE (the old shortcut would have)", async () => {
    await seed(db, [{ key: "a", status: "failed", amount: 25_000 }]); expect(await refused(db, move("a", "pending"))).toBe(true);
  });
  it("moves between counted states, and into 'success' from an uncounted state, are not refused (the money is already in flight or has already left, and the record must say so); the amount then counts", async () => {
    await seed(db, [{ key: "p", status: "pending", amount: 18_000 }, { key: "f", status: "failed", amount: 18_000 }]);
    expect(await refused(db, move("p", "processing"))).toBe(false); expect(await refused(db, move("p", "success"))).toBe(false);
    expect(await refused(db, move("f", "success"))).toBe(false);                                         // a late provider confirmation: 36,000 now counts
    expect(await refused(db, insert("pending", 1))).toBe(true);
  });
  it("moves out of flight (to failed or reversed) are never refused, and free the amount", async () => {
    await seed(db, [{ key: "p", status: "pending", amount: 20_000 }]); expect(await refused(db, insert("pending", 1))).toBe(true);
    expect(await refused(db, move("p", "failed"))).toBe(false); expect(await refused(db, insert("pending", 20_000))).toBe(false);
  });
  it("types the cap does not cover (contribution, deposit, payout) and customers with no replacement device are never checked on a move", async () => {
    await seed(db, [{ key: "c", type: "contribution", status: "failed", amount: 90_000 }]); expect(await refused(db, move("c", "pending"))).toBe(false);
    const d = await baseline(true); await d.exec(`DELETE FROM public.devices`); await seed(d, [{ key: "a", status: "failed", amount: 90_000 }]); expect(await refused(d, move("a", "pending"))).toBe(false);
  });
  it("only a change of the status column can fire the update trigger", async () => { await seed(db, [{ key: "a", status: "failed", amount: 25_000 }]); await db.exec("UPDATE public.transactions SET total_amount = 26000 WHERE idempotency_key = 'a'"); });
});

describe("markers, guards and exact-object DOWN safety", () => {
  it("UP marks the function and both triggers fg41:v1", async () => {
    expect((await db.query<{ c: string }>("SELECT obj_description('public.enforce_new_device_outflow_cap()'::regprocedure, 'pg_proc') AS c")).rows[0].c).toBe("fg41:v1");
    expect((await db.query<{ n: string; c: string }>("SELECT tgname AS n, obj_description(oid, 'pg_trigger') AS c FROM pg_trigger WHERE tgname LIKE 'transactions_new_device_outflow_cap%' ORDER BY 1")).rows).toEqual([{ n: "transactions_new_device_outflow_cap", c: "fg41:v1" }, { n: "transactions_new_device_outflow_cap_update", c: "fg41:v1" }]);
  });
  it("an existing update trigger of that exact name is refused before anything changes", async () => {
    const d = await baseline(false); await d.exec("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER transactions_new_device_outflow_cap_update BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()");
    const before = await one(d, FN_FP); expect(await tryRun(d, await upSql(d))).toMatch(/transactions_new_device_outflow_cap_update already exists/); expect(await one(d, FN_FP)).toBe(before);
  });
  it("DOWN restores the historical objects, and unrelated triggers and functions survive UP then DOWN", async () => {
    const d = await baseline(false); await d.exec("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_other BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()");
    const before = await objects(d), fn = await one(d, FN_FP), trg = await one(d, TRG_FP); expect(await tryRun(d, await upSql(d))).toBeNull(); expect(await tryRun(d, DOWN)).toBeNull();
    expect(await objects(d)).toEqual(before); expect(await one(d, FN_FP)).toBe(fn); expect(await one(d, TRG_FP)).toBe(trg);
  });
  it("DOWN REFUSES and changes nothing when the function or a trigger is unmarked, or marked but altered", async () => {
    const check = async (sql: string, re: RegExp) => { const d = await baseline(true); await d.exec(sql); const b = await objects(d), f = await one(d, FN_FP), t = await one(d, TRG_FP); expect(await tryRun(d, DOWN)).toMatch(re); expect(await objects(d)).toEqual(b); expect(await one(d, FN_FP)).toBe(f); expect(await one(d, TRG_FP)).toBe(t); };
    await check("COMMENT ON FUNCTION public.enforce_new_device_outflow_cap() IS NULL", /the function has no fg41:v1 marker/);
    await check("COMMENT ON TRIGGER transactions_new_device_outflow_cap ON public.transactions IS 'other'", /trigger transactions_new_device_outflow_cap has no fg41:v1 marker/);
    await check("COMMENT ON TRIGGER transactions_new_device_outflow_cap_update ON public.transactions IS NULL", /_update has no fg41:v1 marker/);
    await check("CREATE OR REPLACE FUNCTION public.enforce_new_device_outflow_cap() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$", /carries the marker but its definition is not the expected one/);
    await check("DROP TRIGGER transactions_new_device_outflow_cap_update ON public.transactions; CREATE TRIGGER transactions_new_device_outflow_cap_update AFTER UPDATE OF status ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.enforce_new_device_outflow_cap(); COMMENT ON TRIGGER transactions_new_device_outflow_cap_update ON public.transactions IS 'fg41:v1'", /_update carries the marker but its definition/);
  });
  it("DOWN REFUSES on a database where UP was never applied (the original objects carry no marker) and on one with the update trigger missing", async () => {
    const d = await baseline(false); const b = await objects(d); expect(await tryRun(d, DOWN)).toMatch(/refused; nothing was changed/); expect(await objects(d)).toEqual(b);
    const e = await baseline(true); await e.exec("DROP TRIGGER transactions_new_device_outflow_cap_update ON public.transactions"); expect(await tryRun(e, DOWN)).toMatch(/an expected object is missing/);
  });
  it("the body hash embedded in DOWN equals the hash of the function body in UP and of what the engine stores (they must change together)", async () => {
    const body = /AS \$\$([\s\S]*?)\$\$;/.exec(UP_RAW)![1]; const h = crypto.createHash("md5").update(body.replace(/\r/g, "")).digest("hex");
    expect(DOWN).toContain(`'${h}'`); expect((await db.query<{ h: string }>("SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE proname = 'enforce_new_device_outflow_cap'")).rows[0].h).toBe(h);
  });
  it("lock order: both families of triggers sort so the daily-limit lock is always taken before the new-device lock", () => {
    for (const [daily, device] of [["transactions_daily_outflow_limit", "transactions_new_device_outflow_cap"], ["transactions_daily_outflow_limit_update", "transactions_new_device_outflow_cap_update"]]) expect(daily < device).toBe(true);
  });
});

describe("founder decision, W26 (11 December 2026): a genuine provider confirmation takes precedence over the cap, and opens no other door", () => {
  it("failed -> success and reversed -> success are NOT refused even when they put the customer over the cap, and the confirmed amount then counts exactly once", async () => {
    await seed(db, [{ key: "f", status: "failed", amount: 15_000 }, { key: "r", status: "reversed", amount: 15_000 }, { key: "p", status: "pending", amount: 10_000 }]);
    expect(await refused(db, move("f", "success"))).toBe(false); expect(await refused(db, move("r", "success"))).toBe(false);
    expect((await db.query("SELECT status FROM public.transactions WHERE idempotency_key IN ('f','r') ORDER BY idempotency_key")).rows).toEqual([{ status: "success" }, { status: "success" }]);
    expect(await refused(db, insert("pending", 1))).toBe(true);                                      // 40,000 now counts: nothing new fits
  });
  it("counted once: after one confirmation the remaining budget is exactly the cap minus that amount", async () => {
    await seed(db, [{ key: "f", status: "failed", amount: 12_000 }]); expect(await refused(db, move("f", "success"))).toBe(false);
    expect(await refused(db, insert("pending", 8_000))).toBe(false); expect(await refused(db, insert("pending", 1))).toBe(true);
  });
  it("it opens no door for a NEW customer-initiated payment: a payment inserted directly as success (or pending, or processing) is still checked", async () => {
    for (const status of ["success", "pending", "processing"]) expect(await refused(db, insert(status, 25_000)), status).toBe(true);
  });
  it("it opens no door for a duplicate ledger movement: the trigger function reads transactions and devices and writes nothing (no INSERT, UPDATE, DELETE or other table)", () => {
    const body = /AS \$\$([\s\S]*?)\$\$;/.exec(UP_RAW)![1].split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(body).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+public|DELETE\s+FROM|TRUNCATE)\b/i); expect(body).not.toMatch(/ledger|accounts/i);
  });
});
