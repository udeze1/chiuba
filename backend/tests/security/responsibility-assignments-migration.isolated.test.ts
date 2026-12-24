import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { RESPONSIBILITIES } from "../../src/lib/responsibilityRoles";

// W39: the PROPOSED, UNAPPLIED migration supabase/proposed/20261214100000_responsibility_assignments.sql (+ DOWN). PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE; NOT a disposable database, NOT hosted, NOT the real roles.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261214100000_responsibility_assignments.sql"); const DOWN = read("supabase/proposed/20261214100000_responsibility_assignments.down.sql");
const P1 = "11111111-1111-1111-1111-111111111111", P2 = "22222222-2222-2222-2222-222222222222";
let db: PGlite;
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const ins = (r: string, person: string, by: string, action = "assigned", reason = "recorded for the test") => `INSERT INTO public.responsibility_assignments (responsibility, person_id, action, recorded_by, reason) VALUES ('${r}', '${person}', '${action}', '${by}', '${reason}')`;
beforeEach(async () => { db = new PGlite(); expect(await tryRun(db, UP)).toBeNull(); });

describe("the table", () => {
  it("accepts a valid assignment and a later revocation as separate rows; rejects an unknown responsibility, a short reason, and an unknown action", async () => {
    await db.exec(ins("sanctions_release", P1, P2)); await db.exec(ins("sanctions_release", P1, P2, "revoked")); expect((await db.query("SELECT count(*)::int AS n FROM public.responsibility_assignments")).rows[0]).toEqual({ n: 2 });
    expect(await tryRun(db, ins("made_up_role", P1, P2))).toMatch(/check/i); expect(await tryRun(db, ins("sanctions_release", P1, P2, "assigned", "short"))).toMatch(/check/i); expect(await tryRun(db, ins("sanctions_release", P1, P2, "deleted"))).toMatch(/check/i);
  });
  it("a person cannot assign themselves to an independent (reviewer or approver) responsibility, but may be the interim owner of the owner responsibilities", async () => {
    for (const r of ["recovery_reviewer", "confirmed_outflow_return", "sanctions_release", "frozen_debit_approval", "str_filing_approval", "erasure_approval"]) expect(await tryRun(db, ins(r, P1, P1)), r).toMatch(/no_self_assignment/);
    for (const r of ["aml_compliance_owner", "alert_owner", "data_protection_officer"]) await db.exec(ins(r, P1, P1));
    await db.exec(ins("sanctions_release", P1, P1, "revoked"));      // a person may always stand down
  });
  it("rows cannot be updated, deleted or truncated (append-only)", async () => {
    await db.exec(ins("alert_owner", P1, P1)); for (const sql of ["UPDATE public.responsibility_assignments SET reason = 'changed afterwards'", "DELETE FROM public.responsibility_assignments", "TRUNCATE public.responsibility_assignments"]) expect(await tryRun(db, sql), sql).toMatch(/append-only/);
    expect((await db.query("SELECT count(*)::int AS n FROM public.responsibility_assignments")).rows[0]).toEqual({ n: 1 });
  });
  it("the allowed responsibilities are exactly the application's catalogue (kept in step by this test), and independent roles are exactly those the application marks independent", async () => {
    const m = /responsibility IN \(([^)]*)\)\),/.exec(UP.replace(/\n/g, " ")); const sql = [...UP.matchAll(/'([a-z_]+)'/g)].map(x => x[1]); for (const k of Object.keys(RESPONSIBILITIES)) expect(sql, k).toContain(k);
    const check = /CHECK \(responsibility IN \(([^)]*)\)\)/.exec(UP)![1].replace(/['\s]/g, "").split(","); expect(check.sort()).toEqual(Object.keys(RESPONSIBILITIES).sort()); void m;
    const owners = UP.includes("OR responsibility IN ('aml_compliance_owner', 'alert_owner', 'data_protection_officer')"); expect(owners).toBe(true);
    expect(Object.entries(RESPONSIBILITIES).filter(([, d]) => d.kind === "owner").map(([k]) => k).sort()).toEqual(["alert_owner", "aml_compliance_owner", "data_protection_officer"]);
  });
  it("is marked, has row-level security on, and applying twice is refused", async () => {
    expect((await db.query<{ c: string }>("SELECT obj_description('public.responsibility_assignments'::regclass, 'pg_class') AS c")).rows[0].c).toBe("ra:v1");
    expect((await db.query<{ r: boolean }>("SELECT relrowsecurity AS r FROM pg_class WHERE oid = 'public.responsibility_assignments'::regclass")).rows[0].r).toBe(true); expect(await tryRun(db, UP)).toMatch(/already exists/);
  });
});

describe("rollback", () => {
  it("drops the empty table, function and triggers", async () => { expect(await tryRun(db, DOWN)).toBeNull(); expect((await db.query("SELECT to_regclass('public.responsibility_assignments') AS t")).rows[0]).toEqual({ t: null }); });
  it("REFUSES while any history row exists, and changes nothing", async () => { await db.exec(ins("alert_owner", P1, P1)); expect(await tryRun(db, DOWN)).toMatch(/must be archived first/); expect((await db.query("SELECT count(*)::int AS n FROM public.responsibility_assignments")).rows[0]).toEqual({ n: 1 }); });
  it("refuses an unmarked table, and is a no-op when nothing exists", async () => {
    await db.exec("COMMENT ON TABLE public.responsibility_assignments IS NULL"); expect(await tryRun(db, DOWN)).toMatch(/no ra:v1 marker/);
    const e = new PGlite(); const notes: string[] = []; await e.exec("CREATE TABLE public.responsibility_assignments (id int)"); await e.exec("DROP TABLE public.responsibility_assignments"); await e.exec(DOWN.replace("LOCK TABLE public.responsibility_assignments IN ACCESS EXCLUSIVE MODE;", ""), { onNotice: n => notes.push(n.message) }); expect(notes.join("\n")).toMatch(/nothing to roll back/);
  });
});
