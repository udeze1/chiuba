import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FG-12 cross-server duplicate prevention (founder-accepted 11 December 2026): the PROPOSED, UNAPPLIED migration supabase/proposed/20261212100000_sanctions_match_unique.sql (+ DOWN).
// PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT hosted, NOT the real schema, enum types or roles.
// PGlite has ONE connection, so this proves the INDEX REFUSES a second row; it cannot show two sessions racing. The index is what makes a race safe once applied: the loser gets 23505.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261212100000_sanctions_match_unique.sql");
const DOWN = read("supabase/proposed/20261212100000_sanctions_match_unique.down.sql");
let db: PGlite;
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
async function bare(): Promise<PGlite> { const d = new PGlite(); await d.exec(`CREATE TABLE public.aml_cases (id serial PRIMARY KEY, user_id text NOT NULL, case_status text NOT NULL DEFAULT 'open', metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
  CREATE TABLE public.fraud_flags (id serial PRIMARY KEY, user_id text NOT NULL, flag_type text NOT NULL, status text NOT NULL DEFAULT 'open', metadata jsonb NOT NULL DEFAULT '{}'::jsonb);`); return d; }
const kase = (u: string, key: string | null, status = "open", source = "sanctions_screening") => `INSERT INTO public.aml_cases (user_id, case_status, metadata) VALUES ('${u}', '${status}', '${JSON.stringify(key ? { source, matchKey: key } : { source })}')`;
const flag = (u: string, key: string | null, status = "open", type = "sanctions_match") => `INSERT INTO public.fraud_flags (user_id, flag_type, status, metadata) VALUES ('${u}', '${type}', '${status}', '${JSON.stringify(key ? { matchKey: key } : {})}')`;
const dup = async (d: PGlite, sql: string) => { try { await d.exec(sql); return false; } catch (e) { if ((e as { code?: string }).code === "23505" || /duplicate key/.test((e as Error).message)) return true; throw e; } };
const names = async (d: PGlite) => (await d.query<{ n: string }>("SELECT relname AS n FROM pg_class WHERE relkind = 'i' AND relname LIKE 'uq_%' ORDER BY 1")).rows.map(r => r.n);

beforeEach(async () => { db = await bare(); expect(await tryRun(db, UP)).toBeNull(); });

describe("the unique indexes", () => {
  it("a second undecided keyed sanctions case for the same customer and match is refused with the unique-violation code the application handles", async () => {
    await db.exec(kase("u1", "k1")); expect(await dup(db, kase("u1", "k1"))).toBe(true); expect(await dup(db, kase("u1", "k1", "investigating"))).toBe(true); expect(await dup(db, kase("u1", "k1", "escalated"))).toBe(true);
    try { await db.exec(kase("u1", "k1")); } catch (e) { expect((e as { code?: string }).code).toBe("23505"); }
  });
  it("a second open keyed sanctions flag for the same customer and match is refused", async () => { await db.exec(flag("u1", "k1")); expect(await dup(db, flag("u1", "k1"))).toBe(true); });
  it("distinct matches, other customers and the same match on another customer are all allowed", async () => {
    await db.exec(kase("u1", "k1")); await db.exec(kase("u1", "k2")); await db.exec(kase("u2", "k1")); await db.exec(flag("u1", "k1")); await db.exec(flag("u1", "k2")); await db.exec(flag("u2", "k1"));
  });
  it("after a case is decided (cleared or closed) the same match may open a new case; likewise a resolved flag", async () => {
    await db.exec(kase("u1", "k1")); await db.exec("UPDATE public.aml_cases SET case_status = 'closed' WHERE user_id = 'u1'"); await db.exec(kase("u1", "k1")); await db.exec("UPDATE public.aml_cases SET case_status = 'cleared' WHERE case_status = 'open'"); await db.exec(kase("u1", "k1"));
    await db.exec(flag("u1", "k1")); await db.exec("UPDATE public.fraud_flags SET status = 'resolved'"); await db.exec(flag("u1", "k1"));
  });
  it("reopening a decided case while another undecided case with the same key exists is refused (the intended outcome)", async () => {
    await db.exec(kase("u1", "k1", "closed")); await db.exec(kase("u1", "k1")); expect(await dup(db, "UPDATE public.aml_cases SET case_status = 'open' WHERE case_status = 'closed'")).toBe(true);
  });
  it("historical rows WITHOUT a matchKey are never blocked and never changed; non-sanctions cases and other flag types are outside the index", async () => {
    await db.exec(kase("u1", null)); await db.exec(kase("u1", null)); await db.exec(kase("u1", "k9", "open", "behavioural")); await db.exec(kase("u1", "k9", "open", "behavioural")); await db.exec(flag("u1", null)); await db.exec(flag("u1", null)); await db.exec(flag("u1", "k9", "open", "velocity")); await db.exec(flag("u1", "k9", "open", "velocity"));
    expect((await db.query("SELECT count(*)::int AS n FROM public.aml_cases")).rows[0]).toEqual({ n: 4 });
  });
});

describe("collisions and prechecks", () => {
  it("applying it twice is refused and changes nothing", async () => { const e = await tryRun(db, UP); expect(e).toMatch(/already exists/); expect(await names(db)).toEqual(["uq_aml_cases_sanctions_undecided_match", "uq_fraud_flags_sanctions_open_match"]); });
  it("refuses when duplicate undecided keyed cases (or open keyed flags) already exist, naming a person must decide; nothing is created", async () => {
    const a = await bare(); await a.exec(kase("u1", "k1")); await a.exec(kase("u1", "k1")); expect(await tryRun(a, UP)).toMatch(/duplicate undecided keyed sanctions cases/); expect(await names(a)).toEqual([]);
    const b = await bare(); await b.exec(flag("u1", "k1")); await b.exec(flag("u1", "k1")); expect(await tryRun(b, UP)).toMatch(/duplicate open keyed sanctions flags/); expect(await names(b)).toEqual([]);
  });
  it("refuses when the expected tables or columns are missing", async () => { const d = new PGlite(); expect(await tryRun(d, UP)).toMatch(/precheck/); });
  it("does not rewrite or touch any existing row", async () => {
    const d = await bare(); await d.exec(kase("u1", null)); const before = JSON.stringify((await d.query("SELECT * FROM public.aml_cases")).rows); expect(await tryRun(d, UP)).toBeNull(); expect(JSON.stringify((await d.query("SELECT * FROM public.aml_cases")).rows)).toBe(before);
  });
});

describe("rollback", () => {
  it("drops exactly the two indexes and loses no data; duplicates are possible again afterwards", async () => {
    await db.exec(kase("u1", "k1")); await db.exec(flag("u1", "k1")); expect(await tryRun(db, DOWN)).toBeNull(); expect(await names(db)).toEqual([]);
    await db.exec(kase("u1", "k1")); await db.exec(flag("u1", "k1")); expect((await db.query("SELECT count(*)::int AS n FROM public.aml_cases")).rows[0]).toEqual({ n: 2 });
  });
  it("UP, DOWN, UP again works (rollback is repeatable)", async () => { expect(await tryRun(db, DOWN)).toBeNull(); expect(await tryRun(db, UP)).toBeNull(); expect(await names(db)).toHaveLength(2); });
  it("refuses, changing nothing, when an index lost its marker, or when an index of that name is not the expected shape", async () => {
    await db.exec("COMMENT ON INDEX public.uq_aml_cases_sanctions_undecided_match IS NULL"); expect(await tryRun(db, DOWN)).toMatch(/has no fg12d:v1 marker/); expect(await names(db)).toHaveLength(2);
    const d = await bare(); await d.exec("CREATE UNIQUE INDEX uq_aml_cases_sanctions_undecided_match ON public.aml_cases (user_id); COMMENT ON INDEX public.uq_aml_cases_sanctions_undecided_match IS 'fg12d:v1'");
    expect(await tryRun(d, DOWN)).toMatch(/not the expected one/); expect(await names(d)).toEqual(["uq_aml_cases_sanctions_undecided_match"]);
  });
  it("is a no-op with a notice when neither index exists; skips an absent one but still checks and drops the other", async () => {
    const e = await bare(); const notes: string[] = []; await e.exec(DOWN, { onNotice: n => notes.push(n.message) }); expect(notes.join("\n")).toMatch(/nothing to roll back/);
    await db.exec("DROP INDEX public.uq_fraud_flags_sanctions_open_match"); expect(await tryRun(db, DOWN)).toBeNull(); expect(await names(db)).toEqual([]);
  });
});

describe("application and database use the same identity", () => {
  it("the SQL predicate names exactly the statuses the application treats as undecided, and the key field the application writes", () => {
    const app = read("backend/src/lib/sanctionsScreening.ts");
    expect(app).toContain('SANCTIONS_UNDECIDED = ["open", "investigating", "escalated"]'); expect(UP).toContain("case_status::text IN ('open', 'investigating', 'escalated')");
    expect(app).toMatch(/metadata: \{ evidence, auto_escalated: true, source: "sanctions_screening", matchKey \}/); expect(app).toMatch(/metadata: \{ evidence, providerReference: result\.providerReference, matchKey \}/);
    expect(app).toContain('const UNIQUE_VIOLATION = "23505"');
  });
});
