import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// W46 (G-W45-1): the PROPOSED, UNAPPLIED supabase/proposed/20261214120000_str_submission_reference.sql (+ DOWN). PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE; NOT a disposable database, NOT the real schema.
// Also pins the ORDERING finding: with the proposed FG-04 protection in place (modelled here by its trigger rule) a write of the new column is refused, which is why the migration refuses to run after FG-04 and why the route is NOT changed yet.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261214120000_str_submission_reference.sql"); const DOWN = read("supabase/proposed/20261214120000_str_submission_reference.down.sql");
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const FG04_RULE = `CREATE FUNCTION public.protect_risk_record() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
  IF (to_jsonb(NEW) - COALESCE(TG_ARGV, ARRAY[]::text[])) IS DISTINCT FROM (to_jsonb(OLD) - COALESCE(TG_ARGV, ARRAY[]::text[])) THEN RAISE EXCEPTION 'only the decision fields of % may change', TG_TABLE_NAME; END IF; RETURN NEW; END $f$;
  CREATE TRIGGER trg_str_reports_protect BEFORE UPDATE ON public.str_reports FOR EACH ROW EXECUTE FUNCTION public.protect_risk_record('status', 'reviewed_by', 'reviewed_at', 'review_notes', 'submitted_by', 'submitted_at', 'updated_at');`;
async function bare(withProtection = false): Promise<PGlite> {
  const d = new PGlite(); await d.exec(`CREATE TABLE public.str_reports (id serial PRIMARY KEY, status text NOT NULL DEFAULT 'draft', details text, reviewed_by text, reviewed_at text, review_notes text, submitted_by text, submitted_at text, updated_at text);
    INSERT INTO public.str_reports (status, details) VALUES ('draft', 'original'), ('submitted', 'older');`); if (withProtection) await d.exec(FG04_RULE); return d;
}
const cols = async (d: PGlite) => (await d.query<{ c: string }>("SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'str_reports' ORDER BY 1")).rows.map(r => r.c);
let db: PGlite; beforeEach(async () => { db = await bare(); });

describe("the migration", () => {
  it("adds one nullable text column, changes no existing row, and marks it", async () => {
    const before = JSON.stringify((await db.query("SELECT * FROM public.str_reports ORDER BY id")).rows); expect(await tryRun(db, UP)).toBeNull();
    expect(await cols(db)).toContain("submission_reference"); const after = (await db.query<Record<string, unknown>>("SELECT * FROM public.str_reports ORDER BY id")).rows; expect(after.every(r => r.submission_reference === null)).toBe(true);
    expect(JSON.stringify(after.map(({ submission_reference, ...rest }) => rest))).toBe(before);
  });
  it("applying it twice is refused", async () => { await db.exec(UP); expect(await tryRun(db, UP)).toMatch(/already exists/); });
  it("refuses when the table is missing", async () => { expect(await tryRun(new PGlite(), UP)).toMatch(/precheck/); });
  it("REFUSES to run once the FG-04 protection exists on str_reports (wrong order cannot happen silently); nothing is added", async () => {
    const d = await bare(true); expect(await tryRun(d, UP)).toMatch(/FG-04 record protection is already applied/); expect(await cols(d)).not.toContain("submission_reference");
  });
});

describe("the ordering finding: FG-04 as written would refuse a write of the new column", () => {
  it("applied before FG-04, a later FG-04 trigger (not yet revised) refuses setting the reference together with the submit transition", async () => {
    await db.exec(UP); await db.exec(FG04_RULE);
    const e = await tryRun(db, "UPDATE public.str_reports SET status = 'submitted', submitted_by = 's', submitted_at = 't', submission_reference = 'CBN-1' WHERE id = 1"); expect(e).toMatch(/only the decision fields/);
    expect(await tryRun(db, "UPDATE public.str_reports SET status = 'submitted', submitted_by = 's', submitted_at = 't' WHERE id = 1")).toBeNull();   // the existing columns still work
  });
});

describe("rollback", () => {
  it("drops the empty column and nothing else", async () => { await db.exec(UP); expect(await tryRun(db, DOWN)).toBeNull(); expect(await cols(db)).not.toContain("submission_reference"); expect((await db.query("SELECT count(*)::int AS n FROM public.str_reports")).rows[0]).toEqual({ n: 2 }); });
  it("REFUSES while any report holds a recorded filing reference (regulatory evidence) and changes nothing", async () => {
    await db.exec(UP); await db.exec("UPDATE public.str_reports SET submission_reference = 'CBN-1' WHERE id = 2"); expect(await tryRun(db, DOWN)).toMatch(/hold a recorded filing reference/); expect(await cols(db)).toContain("submission_reference");
  });
  it("refuses an unmarked column; an absent column is a no-op", async () => {
    await db.exec(UP); await db.exec("COMMENT ON COLUMN public.str_reports.submission_reference IS 'other'"); expect(await tryRun(db, DOWN)).toMatch(/no strref:v1 marker/); expect(await tryRun(await bare(), DOWN)).toBeNull();
  });
  it("the pair is proposed only: nothing of this name is in supabase/migrations, and the route does not write the column", () => {
    expect(fs.readdirSync(path.join(root, "supabase", "migrations")).filter(f => f.includes("str_submission_reference"))).toEqual([]); expect(read("backend/src/routes/admin.ts")).not.toContain("submission_reference");
  });
});
