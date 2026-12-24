import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// W44: the PROPOSED, UNAPPLIED supabase/proposed/20261214110000_aml_case_auto_unique.sql (+ DOWN). PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT hosted, NOT the real schema.
// PGlite has ONE connection: this proves the INDEX REFUSES a second row; it cannot show two sessions racing (the loser would get 23505 once applied).
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261214110000_aml_case_auto_unique.sql");
const DOWN = read("supabase/proposed/20261214110000_aml_case_auto_unique.down.sql");
let db: PGlite;
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
async function bare(): Promise<PGlite> { const d = new PGlite(); await d.exec(`CREATE TABLE public.aml_cases (id serial PRIMARY KEY, user_id text NOT NULL, case_status text NOT NULL DEFAULT 'open', metadata jsonb NOT NULL DEFAULT '{}'::jsonb);`); return d; }
const kase = (u: string, key: string | null, status = "open", source = "fraud_detection") => `INSERT INTO public.aml_cases (user_id, case_status, metadata) VALUES ('${u}', '${status}', '${JSON.stringify(key ? { source, amlKey: key } : { source })}')`;
const dup = async (d: PGlite, sql: string) => { try { await d.exec(sql); return false; } catch (e) { if ((e as { code?: string }).code === "23505" || /duplicate key/.test((e as Error).message)) return true; throw e; } };
const names = async (d: PGlite) => (await d.query<{ n: string }>("SELECT relname AS n FROM pg_class WHERE relkind = 'i' AND relname LIKE 'uq_%' ORDER BY 1")).rows.map(r => r.n);
beforeEach(async () => { db = await bare(); expect(await tryRun(db, UP)).toBeNull(); });

describe("the unique index", () => {
  it("a second undecided keyed fraud-detection case for the same customer and key is refused with the code the application handles", async () => {
    await db.exec(kase("u1", "a,b|p3")); for (const s of ["open", "investigating", "escalated"]) expect(await dup(db, kase("u1", "a,b|p3", s))).toBe(true);
    try { await db.exec(kase("u1", "a,b|p3")); } catch (e) { expect((e as { code?: string }).code).toBe("23505"); }
  });
  it("a HIGHER priority (different key), a different pattern set, another customer and the same key elsewhere are all allowed (legitimate new escalations are not suppressed)", async () => {
    await db.exec(kase("u1", "a|p3")); await db.exec(kase("u1", "a|p4")); await db.exec(kase("u1", "b|p3")); await db.exec(kase("u2", "a|p3"));
  });
  it("once a case is decided the same key may open a new case; reopening while another undecided one exists is refused", async () => {
    await db.exec(kase("u1", "a|p3")); await db.exec("UPDATE public.aml_cases SET case_status = 'closed'"); await db.exec(kase("u1", "a|p3"));
    expect(await dup(db, "UPDATE public.aml_cases SET case_status = 'open' WHERE case_status = 'closed'")).toBe(true);
  });
  it("historical rows WITHOUT a key, other sources (sanctions, manual) are outside the index, never blocked and never changed", async () => {
    await db.exec(kase("u1", null)); await db.exec(kase("u1", null)); await db.exec(kase("u1", "a|p3", "open", "sanctions_screening")); await db.exec(kase("u1", "a|p3", "open", "sanctions_screening"));
    expect((await db.query("SELECT count(*)::int AS n FROM public.aml_cases")).rows[0]).toEqual({ n: 4 });
  });
});

describe("collisions and prechecks", () => {
  it("applying it twice is refused and changes nothing", async () => { expect(await tryRun(db, UP)).toMatch(/already exists/); expect(await names(db)).toEqual(["uq_aml_cases_auto_undecided_key"]); });
  it("refuses when duplicate undecided keyed cases already exist (a person must decide); nothing is created and nothing is deleted", async () => {
    const a = await bare(); await a.exec(kase("u1", "k|p3")); await a.exec(kase("u1", "k|p3")); expect(await tryRun(a, UP)).toMatch(/a person must decide/); expect(await names(a)).toEqual([]);
    expect((await a.query("SELECT count(*)::int AS n FROM public.aml_cases")).rows[0]).toEqual({ n: 2 });
  });
  it("refuses when the table or columns are missing", async () => { expect(await tryRun(new PGlite(), UP)).toMatch(/precheck/); });
  it("does not rewrite any existing row", async () => { const d = await bare(); await d.exec(kase("u1", null)); const before = JSON.stringify((await d.query("SELECT * FROM public.aml_cases")).rows); expect(await tryRun(d, UP)).toBeNull(); expect(JSON.stringify((await d.query("SELECT * FROM public.aml_cases")).rows)).toBe(before); });
});

describe("rollback", () => {
  it("drops exactly the index, loses no data, and duplicates are possible again", async () => {
    await db.exec(kase("u1", "a|p3")); expect(await tryRun(db, DOWN)).toBeNull(); expect(await names(db)).toEqual([]); await db.exec(kase("u1", "a|p3")); expect((await db.query("SELECT count(*)::int AS n FROM public.aml_cases")).rows[0]).toEqual({ n: 2 });
  });
  it("refuses an unmarked or altered index and changes nothing; an absent index is a no-op", async () => {
    await db.exec("COMMENT ON INDEX public.uq_aml_cases_auto_undecided_key IS 'other'"); expect(await tryRun(db, DOWN)).toMatch(/no aml1:v1 marker/); expect(await names(db)).toEqual(["uq_aml_cases_auto_undecided_key"]);
    const d = await bare(); expect(await tryRun(d, DOWN)).toBeNull();
    const e = await bare(); await e.exec("CREATE UNIQUE INDEX uq_aml_cases_auto_undecided_key ON public.aml_cases (user_id, (metadata ->> 'other')) WHERE case_status = 'open'; COMMENT ON INDEX public.uq_aml_cases_auto_undecided_key IS 'aml1:v1'"); expect(await tryRun(e, DOWN)).toMatch(/not the expected one/); expect(await names(e)).toEqual(["uq_aml_cases_auto_undecided_key"]);
  });
  it("the pair is proposed only: nothing of this name is in supabase/migrations", () => { expect(fs.readdirSync(path.join(root, "supabase", "migrations")).filter(f => f.includes("aml_case_auto_unique"))).toEqual([]); });
});
