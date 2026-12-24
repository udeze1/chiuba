import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FG-37 / G4 (founder-approved narrow correction): the PROPOSED, UNAPPLIED migration supabase/proposed/20261212110000_recovery_rejection_per_phone.sql (+ DOWN). The cooldown after a REJECTED recovery request becomes per customer, kind AND requesting phone.
// The PREVIOUS function is loaded from the real applied migration text (20261109110000_transaction_authorisation.sql), so the before/after comparison is of the real SQL. PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE; NOT a disposable database, NOT hosted, NOT the real schema or roles.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261212110000_recovery_rejection_per_phone.sql");
const DOWN = read("supabase/proposed/20261212110000_recovery_rejection_per_phone.down.sql");
const HIST = (() => { const s = read("supabase/migrations/20261109110000_transaction_authorisation.sql"); const a = s.indexOf("CREATE OR REPLACE FUNCTION public.open_account_recovery_case"); const t = "\n$$;"; return s.slice(a, s.indexOf(t, a) + t.length); })();
const SIG = "public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid)";
const U = "11111111-1111-1111-1111-111111111111", A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
let db: PGlite;
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
async function previous(): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(`CREATE TABLE public.users (id uuid PRIMARY KEY, phone_number text);
    CREATE TABLE public.audit_logs (id serial PRIMARY KEY, action text, user_id uuid, entity_id uuid, entity_type text, metadata jsonb, created_at timestamptz);
    CREATE TABLE public.account_recovery_cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, kind text NOT NULL, status text NOT NULL DEFAULT 'pending', opened_by_admin uuid, session_id uuid, device_id uuid, device_established_in_session boolean, required_approvals int, expires_at timestamptz, phone_at_open text, approval_valid_until timestamptz, decided_at timestamptz);
    INSERT INTO public.users VALUES ('${U}', '+2348031234567');`);
  await d.exec(HIST); return d;
}
const open = async (d: PGlite, dev: string | null, kind = "forgot_pin") => ((await d.query<{ r: { outcome: string } }>(`SELECT public.open_account_recovery_case('${U}', '${kind}', NULL, ${dev ? `'${dev}'` : "NULL"}, true, NULL) AS r`)).rows[0].r.outcome);
const reject = (d: PGlite) => d.exec(`UPDATE public.account_recovery_cases SET status = 'rejected', decided_at = now() WHERE status IN ('pending','approved')`);
const hash = async (d: PGlite) => (await d.query<{ h: string }>(`SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE oid = to_regprocedure('${SIG}')`)).rows[0].h;
const comment = async (d: PGlite) => (await d.query<{ c: string | null }>(`SELECT obj_description(to_regprocedure('${SIG}'), 'pg_proc') AS c`)).rows[0].c;

beforeEach(async () => { db = await previous(); });

describe("before the migration (the real previous function): the defect", () => {
  it("a rejection of one phone's request blocks a DIFFERENT phone for 24 hours", async () => { expect(await open(db, B)).toBe("opened"); await reject(db); expect(await open(db, A)).toBe("recently_rejected"); });
});

describe("after the migration", () => {
  beforeEach(async () => { expect(await tryRun(db, UP)).toBeNull(); });
  it("the rejected phone stays on cooldown; a different phone may open its own case", async () => {
    expect(await open(db, B)).toBe("opened"); await reject(db); expect(await open(db, B)).toBe("recently_rejected"); expect(await open(db, A)).toBe("opened");
  });
  it("everything else is as before: one open case per customer and kind answers existing (competing phones still compete), another kind is independent, the cooldown still ends after 24 hours", async () => {
    expect(await open(db, B)).toBe("opened"); expect(await open(db, A)).toBe("existing"); expect(await open(db, A, "forgot_transaction_pin")).toBe("opened");
    await reject(db); await db.exec("UPDATE public.account_recovery_cases SET decided_at = now() - interval '25 hours'"); expect(await open(db, B)).toBe("opened");
  });
  it("a request with no phone (lost-number style, NULL device) behaves as before: a prior rejection with no phone still blocks it; a rejection with a phone does not", async () => {
    expect(await open(db, null, "lost_number")).toBe("opened"); await reject(db); expect(await open(db, null, "lost_number")).toBe("recently_rejected");
    const e = await previous(); await tryRun(e, UP); expect(await open(e, B, "lost_number")).toBe("opened"); await reject(e); expect(await open(e, null, "lost_number")).toBe("opened");
  });
  it("a request still writes its audit row, required approvals and 7-day expiry exactly as before", async () => {
    await open(db, A); const c = (await db.query<{ ra: number; days: number }>("SELECT required_approvals AS ra, round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM public.account_recovery_cases")).rows[0]; expect(c).toEqual({ ra: 1, days: 7 });
    expect((await db.query("SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'account_recovery_opened'")).rows[0]).toEqual({ n: 1 });
  });
  it("the function is marked", async () => { expect(await comment(db)).toBe("g4:v1"); });
});

describe("collision, precheck and rollback", () => {
  it("applying twice is refused (already marked) and changes nothing", async () => { await tryRun(db, UP); const h = await hash(db); expect(await tryRun(db, UP)).toMatch(/already carries a comment/); expect(await hash(db)).toBe(h); });
  it("refuses when the function is not the expected previous body, or is missing", async () => {
    await db.exec(HIST.replace("RETURN jsonb_build_object('outcome', 'recently_rejected');", "RETURN jsonb_build_object('outcome', 'recently_rejected', 'x', 1);")); expect(await tryRun(db, UP)).toMatch(/not the expected previous version/);
    const e = new PGlite(); expect(await tryRun(e, UP)).toMatch(/does not exist/);
  });
  it("DOWN restores the exact previous body and removes the marker; the defect is back, and UP again works", async () => {
    const before = await hash(db); await tryRun(db, UP); expect(await hash(db)).not.toBe(before); expect(await tryRun(db, DOWN)).toBeNull(); expect(await hash(db)).toBe(before); expect(await comment(db)).toBeNull();
    expect(await open(db, B)).toBe("opened"); await reject(db); expect(await open(db, A)).toBe("recently_rejected"); expect(await tryRun(db, UP)).toBeNull();
  });
  it("DOWN refuses, changing nothing, when the function is unmarked, missing, or marked with a different body", async () => {
    expect(await tryRun(db, DOWN)).toMatch(/no g4:v1 marker/);
    await tryRun(db, UP); await db.exec(`COMMENT ON FUNCTION ${SIG} IS NULL`); expect(await tryRun(db, DOWN)).toMatch(/no g4:v1 marker/);
    await db.exec(`COMMENT ON FUNCTION ${SIG} IS 'g4:v1'`); await db.exec(HIST); await db.exec(`COMMENT ON FUNCTION ${SIG} IS 'g4:v1'`); expect(await tryRun(db, DOWN)).toMatch(/not the expected corrected one/);
    expect(await tryRun(new PGlite(), DOWN)).toMatch(/does not exist/);
  });
  it("the application's recovery code only reads the outcome string, so it needs no change", () => {
    const app = read("backend/src/lib/accountRecovery.ts"); expect(app).toContain('d.outcome === "recently_rejected"'); expect(app).toContain("p_device_id: p.deviceId");
  });
});
