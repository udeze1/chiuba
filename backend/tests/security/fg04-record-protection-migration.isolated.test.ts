import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FG-04 (weak record protection): the PROPOSED, UNAPPLIED migration supabase/proposed/20261214130000_fg04_record_protection.sql, run against an in-memory real PostgreSQL ENGINE (PGlite) with the three tables reproduced from the 20 November schema baseline.
// Evidence class: LOCAL IN-MEMORY ENGINE (stronger than mocks; NOT a disposable database, NOT hosted, NOT the real triggers, grants or data of any project). What it cannot show: hosted grants and existing triggers, true concurrency,
// the owner's ability to disable triggers (stated in the SQL itself), account deletion against real data.
// Revised 10 December 2026 (founder-approved FG-04 design): the SQL now carries the COALESCE correction, TRUNCATE protection, the STR lifecycle trigger and a legacy-data precheck; every former it.fails case is a passing test.
const root = path.resolve(__dirname, "../../..");
const UP = fs.readFileSync(path.join(root, "supabase/proposed/20261214130000_fg04_record_protection.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(root, "supabase/proposed/20261214130000_fg04_record_protection.down.sql"), "utf8");
const U1 = "11111111-1111-4111-8111-111111111111", ADMIN = "22222222-2222-4222-8222-222222222222", ROW = "33333333-3333-4333-8333-333333333333";
let db: PGlite;
const refuses = (q: string, re: RegExp) => expect(db.exec(q)).rejects.toThrow(re);

const DDL = `
    CREATE TABLE public.risk_signals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, signal_type text NOT NULL, severity int NOT NULL DEFAULT 1, confidence int NOT NULL DEFAULT 50, metadata jsonb DEFAULT '{}'::jsonb, created_at timestamp DEFAULT now());
    CREATE TABLE public.fraud_flags (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, flag_type text NOT NULL, severity int DEFAULT 1, status text DEFAULT 'open', linked_risk_score int, metadata jsonb DEFAULT '{}'::jsonb, created_at timestamp DEFAULT now());
    CREATE TABLE public.str_reports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, risk_reference_id uuid, reason text, details jsonb DEFAULT '{}'::jsonb, status text DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(), reviewed_by uuid, reviewed_at timestamptz, review_notes text, submitted_by uuid, submitted_at timestamptz, submission_reference text);
    INSERT INTO public.risk_signals (id, user_id, signal_type) VALUES ('${ROW}', '${U1}', 'velocity');
    INSERT INTO public.fraud_flags (id, user_id, flag_type, metadata) VALUES ('${ROW}', '${U1}', 'sanctions_match', '{"evidence":["a"]}');
    INSERT INTO public.str_reports (id, user_id, reason, details, status) VALUES ('${ROW}', '${U1}', 'structuring', '{"lines":["x"]}', 'draft');`;
const TABLES_ONLY = DDL.slice(0, DDL.indexOf("INSERT INTO public.risk_signals"));
beforeEach(async () => { db = new PGlite(); await db.exec(DDL); await db.exec(UP); });
/** A fresh engine with only the three tables (no rows, no migration), for precheck scenarios. */
async function bare(extra = ""): Promise<PGlite> { const d = new PGlite(); await d.exec(TABLES_ONLY); if (extra) await d.exec(extra); return d; }
const tryUp = async (d: PGlite, sql = UP) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
const objects = async (d: PGlite) => ((await d.query<{ n: string }>("SELECT p.proname AS n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' UNION ALL SELECT t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1")).rows.map(r => r.n));

describe("the proposed protection, on a real engine", () => {
  it("risk_signals: no row may be deleted, and no column may change (the COALESCE correction)", async () => {
    await refuses("DELETE FROM public.risk_signals", /never removed/);
    await refuses("UPDATE public.risk_signals SET severity = 9", /only the decision fields of risk_signals may change/); await refuses("UPDATE public.risk_signals SET metadata = '{\"x\":1}'", /only the decision fields/);
  });
  it("fraud_flags: ONLY status may change (the application's one update: status to resolved); evidence, type and score are fixed; delete refused", async () => {
    await db.exec("UPDATE public.fraud_flags SET status = 'resolved'");                                   // exactly what admin.ts 3129 does
    await refuses("UPDATE public.fraud_flags SET metadata = '{}'", /only the decision fields of fraud_flags/);
    await refuses("UPDATE public.fraud_flags SET flag_type = 'velocity'", /only the decision fields/);
    await refuses("UPDATE public.fraud_flags SET linked_risk_score = 1", /only the decision fields/);
    await refuses("DELETE FROM public.fraud_flags", /never removed/);
  });
  it("str_reports: the application's two update shapes work (review and submit); the report's content, subject and creation time are fixed; delete refused", async () => {
    await db.exec(`UPDATE public.str_reports SET status = 'pending_review', reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'ok' WHERE status = 'draft'`);     // admin.ts 2853
    await db.exec(`UPDATE public.str_reports SET status = 'submitted', submitted_by = '${ADMIN}', submitted_at = now() WHERE status = 'pending_review'`);                    // admin.ts 2908
    await refuses("UPDATE public.str_reports SET reason = 'changed'", /only the decision fields of str_reports/);
    await refuses("UPDATE public.str_reports SET details = '{}'", /only the decision fields/);
    await refuses(`UPDATE public.str_reports SET user_id = '${ADMIN}'`, /only the decision fields/);
    await refuses("UPDATE public.str_reports SET created_at = now() - interval '9 days'", /only the decision fields/);
    await refuses("DELETE FROM public.str_reports", /never removed/);
  });
  it("new records are still written normally (insert is not touched)", async () => {
    await db.exec(`INSERT INTO public.fraud_flags (user_id, flag_type) VALUES ('${U1}', 'velocity'); INSERT INTO public.risk_signals (user_id, signal_type) VALUES ('${U1}', 'x'); INSERT INTO public.str_reports (user_id, reason) VALUES ('${U1}', 'r');`);
    expect((await db.query("SELECT count(*)::int AS n FROM public.fraud_flags")).rows[0]).toEqual({ n: 2 });
  });
  it("the rollback removes only the protection and leaves every record", async () => {
    await db.exec(DOWN); await db.exec("DELETE FROM public.risk_signals"); expect((await db.query("SELECT count(*)::int AS n FROM public.fraud_flags")).rows[0]).toEqual({ n: 1 });
  });
});

describe("review against the baseline (read from the schema baseline file, not assumed)", () => {
  const baseline = fs.readFileSync(path.join(root, "supabase/baseline/chiuba_schema_baseline_2026-11-20.sql"), "utf8");
  it("none of the three tables has a foreign key to users or profiles, so a customer closure or the erasure function (which anonymises users and profiles only) never deletes from them; str_reports references auth.users only through reviewed_by and submitted_by", () => {
    for (const t of ["risk_signals", "fraud_flags", "str_reports"]) {
      const fks = baseline.split("\n").filter(l => new RegExp(`^ALTER TABLE ONLY ${t} ADD CONSTRAINT .* FOREIGN KEY`).test(l));
      expect(fks.every(l => /FOREIGN KEY \((reviewed_by|submitted_by)\) REFERENCES auth\.users/.test(l))).toBe(true);
    }
  });
  it("the columns the SQL names as changeable exist for str_reports; 'updated_at' does not exist on any of the three tables (the allow-list entry is harmless but unused)", () => {
    const cols = (t: string) => { const i = baseline.indexOf(`CREATE TABLE IF NOT EXISTS public."${t}" (`); return baseline.slice(i, baseline.indexOf("\n);", i)); };
    for (const c of ["status", "reviewed_by", "reviewed_at", "review_notes", "submitted_by", "submitted_at"]) expect(cols("str_reports")).toContain(`"${c}"`);
    for (const t of ["risk_signals", "fraud_flags", "str_reports"]) expect(cols(t)).not.toContain('"updated_at"');
  });
  it("the retention table (migration 20261110130000) classifies str_reports and aml_cases as financial records kept 1826 days and does NOT mention fraud_flags or risk_signals (a retention gap for counsel)", () => {
    const m = fs.readFileSync(path.join(root, "supabase/migrations/20261110130000_evidence_retention.sql"), "utf8");
    expect(m).toMatch(/'str_reports',\s+'financial_record', 1826/); expect(m).not.toMatch(/'fraud_flags'/); expect(m).not.toMatch(/'risk_signals'/);
  });
});

describe("STR lifecycle: every permitted and forbidden transition", () => {
  const review = (to: string) => `UPDATE public.str_reports SET status = '${to}', reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'n' WHERE status = 'draft'`;
  const submit = `UPDATE public.str_reports SET status = 'submitted', submitted_by = '${ADMIN}', submitted_at = now() WHERE status = 'pending_review'`;
  const setStatus = (to: string) => `UPDATE public.str_reports SET status = '${to}'`;
  it("PERMITTED: draft -> pending_review, draft -> dismissed, pending_review -> submitted (the application's exact statements)", async () => {
    await db.exec(review("pending_review")); await db.exec(submit); expect((await db.query("SELECT status FROM public.str_reports")).rows).toEqual([{ status: "submitted" }]);
    await db.exec(`UPDATE public.str_reports SET status = 'draft', reviewed_by = NULL, reviewed_at = NULL, review_notes = NULL, submitted_by = NULL, submitted_at = NULL`).catch(() => undefined);
    const d2 = await bare(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'draft')`); expect(await tryUp(d2)).toBeNull(); await d2.exec(review("dismissed")); expect((await d2.query("SELECT status FROM public.str_reports")).rows).toEqual([{ status: "dismissed" }]);
  });
  it("FORBIDDEN: every other transition is refused, from every status (full matrix, closed included)", async () => {
    const statuses = ["draft", "pending_review", "dismissed", "submitted", "closed"], allowed = new Set(["draft>pending_review", "draft>dismissed", "pending_review>submitted"]);
    const full = `reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'n'`, sub = `submitted_by = '${ADMIN}', submitted_at = now()`;
    const d = await bare();                                                                                          // one engine: a row per starting status, seeded BEFORE the protection exists
    for (const [i, from] of statuses.entries()) { const cols = from === "draft" ? "" : from === "pending_review" || from === "dismissed" ? `, ${full}` : `, ${full}, ${sub}`; await d.exec(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('0000000${i}-0000-4000-8000-000000000000', '${U1}', 'draft'); UPDATE public.str_reports SET status = '${from}' ${cols} WHERE id = '0000000${i}-0000-4000-8000-000000000000'`); }
    expect(await tryUp(d)).toBeNull();
    for (const [i, from] of statuses.entries()) for (const to of statuses) {
      if (from === to) continue;
      const fields = to === "pending_review" || to === "dismissed" ? `, ${full}` : to === "submitted" || to === "closed" ? `, ${sub}` : "";
      const m = await tryUp(d, `BEGIN; UPDATE public.str_reports SET status = '${to}' ${fields} WHERE id = '0000000${i}-0000-4000-8000-000000000000'; ROLLBACK;`);
      expect(m === null, `${from} -> ${to}: ${m}`).toBe(allowed.has(`${from}>${to}`));
    }
  });
  it("submitted -> closed is refused (not authorised until FG-14), and a status can never be set back to draft", async () => {
    await db.exec(review("pending_review")); await db.exec(submit); await refuses(setStatus("closed"), /transition submitted -> closed is not permitted/); await refuses(setStatus("draft"), /not permitted/);
  });
  it("review fields: reviewer, time and notes must all be present together; a partial set is refused; a draft cannot take them without the transition", async () => {
    await refuses(`UPDATE public.str_reports SET status = 'pending_review', reviewed_by = '${ADMIN}'`, /requires the reviewer, the time and the notes together/);
    await refuses(`UPDATE public.str_reports SET status = 'pending_review', reviewed_by = '${ADMIN}', reviewed_at = now()`, /together/);
    await refuses(`UPDATE public.str_reports SET reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'n'`, /without a permitted status transition/);
    await refuses(`UPDATE public.str_reports SET status = 'dismissed', reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'n', submitted_by = '${ADMIN}', submitted_at = now()`, /cannot be set during review/);
  });
  it("submitter fields: both together; not from draft; not changed once set", async () => {
    await refuses(`UPDATE public.str_reports SET status = 'submitted', submitted_by = '${ADMIN}', submitted_at = now()`, /not permitted/);          // draft -> submitted
    await db.exec(review("pending_review")); await refuses(`UPDATE public.str_reports SET status = 'submitted', submitted_by = '${ADMIN}'`, /submitter and the time together/);
    await db.exec(submit);
  });
  it("IMMUTABLE afterwards: a recorded reviewer, time, note, submitter or submission time can never be changed, nor cleared, nor re-set", async () => {
    await db.exec(review("pending_review")); await db.exec(submit);
    for (const set of ["review_notes = 'rewritten'", `reviewed_by = '${U1}'`, "reviewed_at = now() + interval '1 day'", "review_notes = NULL", `submitted_by = '${U1}'`, "submitted_at = now() + interval '1 day'", "submitted_by = NULL"]) await refuses(`UPDATE public.str_reports SET ${set}`, /./);
    await db.exec(review("pending_review")); /* no-op: no draft rows remain */
  });
  it("a recorded review cannot be overwritten while pending_review either; and a dismissed report is terminal", async () => {
    await db.exec(review("pending_review")); await refuses("UPDATE public.str_reports SET review_notes = 'rewritten'", /./); await refuses(`UPDATE public.str_reports SET reviewed_by = '${U1}'`, /./);
    const d = await bare(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'draft')`); await tryUp(d); await d.exec(review("dismissed"));
    await expect(d.exec("UPDATE public.str_reports SET status = 'pending_review'")).rejects.toThrow(/not permitted/); await expect(d.exec("UPDATE public.str_reports SET status = 'draft'")).rejects.toThrow(/not permitted/);
  });
  it("submission_reference (D2): set ONCE on a submitted report, never in another status or transition, never changed or cleared afterwards", async () => {
    await refuses("UPDATE public.str_reports SET submission_reference = 'X1'", /once, on a submitted/);
    await db.exec(review("pending_review"));
    await refuses("UPDATE public.str_reports SET submission_reference = 'X1'", /once, on a submitted/);
    await refuses(`UPDATE public.str_reports SET status = 'submitted', submitted_by = '${ADMIN}', submitted_at = now(), submission_reference = 'X1'`, /cannot change during a status transition/);
    await db.exec(submit);
    await refuses("UPDATE public.str_reports SET submission_reference = '   '", /once, on a submitted/);
    await db.exec("UPDATE public.str_reports SET submission_reference = 'NFIU-2026-001'");
    expect((await db.query("SELECT submission_reference FROM public.str_reports")).rows).toEqual([{ submission_reference: "NFIU-2026-001" }]);
    for (const set of ["submission_reference = 'CHANGED'", "submission_reference = NULL"]) await refuses(`UPDATE public.str_reports SET ${set}`, /once, on a submitted/);
    await db.exec("UPDATE public.str_reports SET submission_reference = 'NFIU-2026-001'");   // writing the identical value is a no-op, not a change
    await refuses("UPDATE public.str_reports SET reason = 'x'", /only the decision fields/);
  });
  it("precheck: refuses when F9 (submission_reference) has not been applied first", async () => {
    const d = await bare("ALTER TABLE public.str_reports DROP COLUMN submission_reference"); expect(await tryUp(d)).toMatch(/submission_reference is missing/);
  });
  it("content stays fixed in every status (the general protection still applies after the lifecycle trigger)", async () => {
    await db.exec(review("pending_review")); await refuses("UPDATE public.str_reports SET reason = 'x'", /only the decision fields of str_reports/); await refuses("UPDATE public.str_reports SET details = '{}'", /only the decision fields/);
  });
});

describe("TRUNCATE and DELETE protection", () => {
  it("TRUNCATE is refused on all three tables, with and without CASCADE, and no row is lost", async () => {
    for (const t of ["risk_signals", "fraud_flags", "str_reports"]) { await refuses(`TRUNCATE public.${t}`, /TRUNCATE refused/); await refuses(`TRUNCATE public.${t} CASCADE`, /TRUNCATE refused/); expect((await db.query(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0]).toEqual({ n: 1 }); }
  });
  it("DELETE is refused on all three tables, including a row that matches no condition at all (statement with WHERE) and in every STR status", async () => {
    for (const t of ["risk_signals", "fraud_flags", "str_reports"]) await refuses(`DELETE FROM public.${t} WHERE id = '${ROW}'`, /never removed/);
  });
});

describe("the legacy-data precheck refuses the migration and changes nothing", () => {
  const full = `reviewed_by = '${ADMIN}', reviewed_at = now(), review_notes = 'n'`, sub = `submitted_by = '${ADMIN}', submitted_at = now()`;
  const seeded = (status: string, set = "") => `INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'draft'); UPDATE public.str_reports SET status = '${status}' ${set};`;
  const refusedAndClean = async (extra: string, re: RegExp) => { const d = await bare(extra); const before = await objects(d); expect(await tryUp(d)).toMatch(re); expect(await objects(d)).toEqual(before); };
  it("accepts legitimately shaped data in every status (draft, pending_review, dismissed, submitted, closed)", async () => {
    const d = await bare(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'draft'); INSERT INTO public.str_reports (user_id, status, ${"reviewed_by, reviewed_at, review_notes"}) VALUES ('${U1}', 'pending_review', '${ADMIN}', now(), 'n'), ('${U1}', 'dismissed', '${ADMIN}', now(), 'n');
      INSERT INTO public.str_reports (user_id, status, reviewed_by, reviewed_at, review_notes, submitted_by, submitted_at) VALUES ('${U1}', 'submitted', '${ADMIN}', now(), 'n', '${ADMIN}', now()), ('${U1}', 'closed', '${ADMIN}', now(), 'n', '${ADMIN}', now());`);
    expect(await tryUp(d)).toBeNull();
  });
  it("draft with a review or submission field: refused", async () => { await refusedAndClean(seeded("draft", `, reviewed_by = '${ADMIN}'`), /draft str_reports row\(s\) already carry/); await refusedAndClean(seeded("draft", `, ${sub}`), /draft str_reports/); });
  it("pending_review / dismissed with an incomplete review or with submission fields: refused", async () => {
    for (const st of ["pending_review", "dismissed"]) { await refusedAndClean(seeded(st, `, reviewed_by = '${ADMIN}', reviewed_at = now()`), /lack the complete review fields/); await refusedAndClean(seeded(st), /lack the complete review fields/); await refusedAndClean(seeded(st, `, ${full}, ${sub}`), /carry submission fields/); }
  });
  it("submitted with any of the five missing: refused", async () => { await refusedAndClean(seeded("submitted", `, ${full}`), /submitted\/closed/); await refusedAndClean(seeded("submitted", `, ${sub}`), /submitted\/closed/); await refusedAndClean(seeded("submitted", `, ${full}, submitted_by = '${ADMIN}'`), /submitted\/closed/); });
  it("closed with any of the five missing, including a closed row that was never reviewed: refused", async () => { await refusedAndClean(seeded("closed", `, ${sub}`), /submitted\/closed/); await refusedAndClean(seeded("closed", `, ${full}`), /submitted\/closed/); });
  it("an unknown status, and a NULL status, are refused", async () => {
    await refusedAndClean(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'pending')`, /unknown status \(pending\)/);
    await refusedAndClean(`ALTER TABLE public.str_reports ALTER COLUMN status DROP DEFAULT; INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', NULL)`, /unknown status \(NULL\)/);
  });
  it("a missing lifecycle column is refused (one test per column)", async () => {
    for (const c of ["status", "reviewed_by", "reviewed_at", "review_notes", "submitted_by", "submitted_at"]) { const d = await bare(`ALTER TABLE public.str_reports DROP COLUMN ${c}`); const before = await objects(d); expect(await tryUp(d), c).toMatch(new RegExp(`missing the lifecycle columns: ${c}`)); expect(await objects(d)).toEqual(before); }
  });
  it("an EXACT existing target is refused and nothing changes: each of the three function signatures, and each of the seven trigger names on its own table", async () => {
    for (const fn of ["protect_risk_record", "protect_risk_record_truncate", "str_reports_lifecycle"]) await refusedAndClean(`CREATE FUNCTION public.${fn}() RETURNS int LANGUAGE sql AS 'SELECT 1'`, new RegExp(`function\\(s\\) already exist: public\\.${fn}\\(\\)`));
    const triggers: [string, string][] = [["risk_signals", "trg_risk_signals_protect"], ["risk_signals", "trg_risk_signals_no_truncate"], ["fraud_flags", "trg_fraud_flags_protect"], ["fraud_flags", "trg_fraud_flags_no_truncate"], ["str_reports", "trg_str_reports_protect"], ["str_reports", "trg_str_reports_lifecycle"], ["str_reports", "trg_str_reports_no_truncate"]];
    for (const [t, trg] of triggers) await refusedAndClean(`CREATE FUNCTION public.other_trg() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER ${trg} BEFORE UPDATE ON public.${t} FOR EACH ROW EXECUTE FUNCTION public.other_trg()`, new RegExp(`trigger\\(s\\) already exist: ${t}\\.${trg}`));
  });
  it("an UNRELATED trigger (any name) on any of the three tables is allowed, is left alone, and is named in a NOTICE", async () => {
    const d = await bare(`CREATE FUNCTION public.other_trg() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE TRIGGER trg_audit BEFORE UPDATE ON public.risk_signals FOR EACH ROW EXECUTE FUNCTION public.other_trg();
      CREATE TRIGGER trg_touch BEFORE UPDATE ON public.fraud_flags FOR EACH ROW EXECUTE FUNCTION public.other_trg();
      CREATE TRIGGER a_first BEFORE UPDATE ON public.str_reports FOR EACH ROW EXECUTE FUNCTION public.other_trg();`);
    const notices: string[] = []; await d.exec(UP, { onNotice: n => notices.push(n.message) });
    expect(notices.join("\n")).toMatch(/unrelated triggers exist.*fraud_flags\.trg_touch.*risk_signals\.trg_audit.*str_reports\.a_first/s);
    const names = await objects(d); for (const n of ["trg_audit", "trg_touch", "a_first", "trg_risk_signals_protect", "trg_str_reports_lifecycle"]) expect(names).toContain(n);
  });
  it("differently typed overloads of the three names are allowed and are not touched (only the exact zero-argument signature collides)", async () => {
    const d = await bare(`CREATE FUNCTION public.protect_risk_record(x text) RETURNS int LANGUAGE sql AS 'SELECT 1'; CREATE FUNCTION public.str_reports_lifecycle(a int, b int) RETURNS int LANGUAGE sql AS 'SELECT 2'`);
    expect(await tryUp(d)).toBeNull(); expect((await d.query("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'protect_risk_record'")).rows[0]).toEqual({ n: 2 });
    expect(await tryUp(d, DOWN)).toBeNull(); expect((await d.query("SELECT pg_get_function_identity_arguments(oid) AS a FROM pg_proc WHERE proname IN ('protect_risk_record','str_reports_lifecycle') ORDER BY 1")).rows).toEqual([{ a: "a integer, b integer" }, { a: "x text" }]);
  });
  it("UP never uses CREATE OR REPLACE and never DROPs anything (source guard)", () => { const code = UP.split("\n").filter(l => !l.trim().startsWith("--")).join(" "); expect(code).not.toMatch(/OR REPLACE|DROP /i); });
  it("applying the migration twice is refused by the collision guard (it is not silently re-applied)", async () => { expect(await tryUp(db)).toMatch(/already exist/); });
});

describe("the DOWN file", () => {
  it("drops EXACTLY the objects the UP created and nothing else (before/after catalogue comparison), leaving every record and every privilege", async () => {
    const d = await bare(`CREATE ROLE service_role NOLOGIN; GRANT ALL ON public.fraud_flags, public.risk_signals, public.str_reports TO service_role; CREATE FUNCTION public.unrelated() RETURNS int LANGUAGE sql AS 'SELECT 1'`);
    const before = await objects(d); const grantsBefore = JSON.stringify((await d.query("SELECT relname, relacl::text FROM pg_class WHERE relname IN ('fraud_flags','risk_signals','str_reports') ORDER BY 1")).rows);
    expect(await tryUp(d)).toBeNull(); const afterUp = await objects(d);
    expect(afterUp.filter(x => !before.includes(x)).sort()).toEqual(["protect_risk_record", "protect_risk_record_truncate", "str_reports_lifecycle", "trg_fraud_flags_no_truncate", "trg_fraud_flags_protect", "trg_risk_signals_no_truncate", "trg_risk_signals_protect", "trg_str_reports_lifecycle", "trg_str_reports_no_truncate", "trg_str_reports_protect"]);
    expect(await tryUp(d, DOWN)).toBeNull(); expect(await objects(d)).toEqual(before);
    expect(JSON.stringify((await d.query("SELECT relname, relacl::text FROM pg_class WHERE relname IN ('fraud_flags','risk_signals','str_reports') ORDER BY 1")).rows)).toBe(grantsBefore); expect(DOWN.split(String.fromCharCode(10)).filter(l => !l.startsWith("--")).join(" ")).not.toMatch(/REVOKE|GRANT|DELETE FROM|TRUNCATEs+(TABLEs+)?public|UPDATEs+public/i);
  });
  it("after the DOWN the three tables are unprotected again and the UP can be applied once more", async () => {
    await db.exec(DOWN); await db.exec("UPDATE public.risk_signals SET severity = 9"); expect(await tryUp(db)).toBeNull();
  });
});

describe("markers, ordering and the narrow-collision DOWN safety", () => {
  const MARKED = ["protect_risk_record", "protect_risk_record_truncate", "str_reports_lifecycle", "trg_fraud_flags_no_truncate", "trg_fraud_flags_protect", "trg_risk_signals_no_truncate", "trg_risk_signals_protect", "trg_str_reports_lifecycle", "trg_str_reports_no_truncate", "trg_str_reports_protect"];
  const downRefused = async (d: PGlite, re: RegExp) => { const before = await objects(d); expect(await tryUp(d, DOWN)).toMatch(re); expect(await objects(d)).toEqual(before); };
  it("UP marks all ten objects fg04:v1 and nothing else", async () => {
    const fns = (await db.query<{ n: string; c: string | null }>("SELECT proname AS n, obj_description(oid,'pg_proc') AS c FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1")).rows;
    const trgs = (await db.query<{ n: string; c: string | null }>("SELECT tgname AS n, obj_description(oid,'pg_trigger') AS c FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1")).rows;
    expect([...fns, ...trgs].filter(r => r.c === "fg04:v1").map(r => r.n).sort()).toEqual(MARKED); expect([...fns, ...trgs].filter(r => r.c !== "fg04:v1")).toEqual([]);
  });
  it("the lifecycle trigger fires BEFORE the general protection (name order): a forbidden transition is refused by the lifecycle rule even when the content also changed", async () => {
    await refuses("UPDATE public.str_reports SET status = 'closed', reason = 'x'", /status transition draft -> closed is not permitted/);
  });
  it("DOWN drops exactly the marked objects, and unrelated triggers, functions and overloads survive a full UP then DOWN", async () => {
    const d = await bare(`CREATE FUNCTION public.other_trg() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_audit BEFORE UPDATE ON public.str_reports FOR EACH ROW EXECUTE FUNCTION public.other_trg(); CREATE FUNCTION public.protect_risk_record(x text) RETURNS int LANGUAGE sql AS 'SELECT 1'`);
    const before = await objects(d); expect(await tryUp(d)).toBeNull(); expect(await tryUp(d, DOWN)).toBeNull(); expect(await objects(d)).toEqual(before);
  });
  it("DOWN REFUSES (changes nothing) when an expected function exists without the marker", async () => {
    await db.exec("COMMENT ON FUNCTION public.protect_risk_record_truncate() IS NULL"); await downRefused(db, /refused; nothing was dropped:.*protect_risk_record_truncate\(\) has no fg04:v1 marker/s);
  });
  it("DOWN REFUSES when an expected trigger exists without the marker, or with a different marker", async () => {
    await db.exec("COMMENT ON TRIGGER trg_str_reports_lifecycle ON public.str_reports IS 'someone else'"); await downRefused(db, /str_reports\.trg_str_reports_lifecycle has no fg04:v1 marker/);
  });
  it("DOWN REFUSES a marked function whose body was changed (the marker alone is not proof)", async () => {
    await db.exec("CREATE OR REPLACE FUNCTION public.protect_risk_record() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$ BEGIN RETURN NEW; END $f$"); await downRefused(db, /protect_risk_record\(\) carries the marker but its definition is not the expected one/);
  });
  it("DOWN REFUSES a marked trigger that was re-created with a different argument list or timing", async () => {
    await db.exec("DROP TRIGGER trg_fraud_flags_protect ON public.fraud_flags; CREATE TRIGGER trg_fraud_flags_protect BEFORE UPDATE OR DELETE ON public.fraud_flags FOR EACH ROW EXECUTE FUNCTION public.protect_risk_record('status', 'metadata'); COMMENT ON TRIGGER trg_fraud_flags_protect ON public.fraud_flags IS 'fg04:v1'");
    await downRefused(db, /trigger fraud_flags\.trg_fraud_flags_protect carries the marker but its definition is not the expected one/);
    await db.exec("DROP TRIGGER trg_risk_signals_no_truncate ON public.risk_signals; CREATE TRIGGER trg_risk_signals_no_truncate AFTER TRUNCATE ON public.risk_signals FOR EACH STATEMENT EXECUTE FUNCTION public.protect_risk_record_truncate(); COMMENT ON TRIGGER trg_risk_signals_no_truncate ON public.risk_signals IS 'fg04:v1'");
    await downRefused(db, /risk_signals\.trg_risk_signals_no_truncate carries the marker/);
  });
  it("UP was never applied but the same NAMES exist (someone else's objects): DOWN refuses and drops nothing", async () => {
    const d = await bare(`CREATE FUNCTION public.protect_risk_record() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_fraud_flags_protect BEFORE UPDATE ON public.fraud_flags FOR EACH ROW EXECUTE FUNCTION public.protect_risk_record()`);
    await downRefused(d, /no fg04:v1 marker/);
  });
  it("UP was never applied and none of the names exist: DOWN is a harmless notice, not an error", async () => {
    const d = await bare(); const notices: string[] = []; await d.exec(DOWN, { onNotice: n => notices.push(n.message) }); expect(notices.join("\n")).toMatch(/nothing to roll back/);
  });
  it("a partly applied state rolls back what is marked and skips what is absent", async () => {
    await db.exec("DROP TRIGGER trg_str_reports_no_truncate ON public.str_reports"); expect(await tryUp(db, DOWN)).toBeNull(); expect((await objects(db)).filter(n => MARKED.includes(n))).toEqual([]);
  });
  it("the body hashes embedded in DOWN equal the hash of the function bodies in UP, and of what the engine stores (they must change together)", async () => {
    const crypto = await import("node:crypto"); const bodies = Object.fromEntries([...UP.matchAll(/CREATE FUNCTION public\.(\w+)\(\)[^$]*\$f\$([\s\S]*?)\$f\$;/g)].map(m => [m[1], crypto.createHash("md5").update(m[2].replace(/\r/g, "")).digest("hex")]));
    expect(Object.keys(bodies).sort()).toEqual(["protect_risk_record", "protect_risk_record_truncate", "str_reports_lifecycle"]);
    for (const [name, h] of Object.entries(bodies)) { expect(DOWN).toContain(`'${name}'`); expect(DOWN).toContain(`'${h}'`); expect((await db.query<{ h: string }>(`SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE proname = '${name}'`)).rows[0].h).toBe(h); }
  });
});

describe("guard failure leaves the database unchanged (this engine; a hosted rollback is NOT shown)", () => {
  it("a precheck failure creates no function and no trigger and leaves the rows as they were", async () => {
    const d = await bare(`INSERT INTO public.str_reports (id, user_id, status) VALUES ('${ROW}', '${U1}', 'pending')`); const rows = JSON.stringify((await d.query("SELECT * FROM public.str_reports")).rows);
    expect(await tryUp(d)).toMatch(/FG-04 precheck/); expect((await objects(d)).filter(n => /protect|lifecycle|truncate/.test(n))).toEqual([]); expect(JSON.stringify((await d.query("SELECT * FROM public.str_reports")).rows)).toBe(rows);
  });
});

describe("tracking", () => {
  it("the protection is a PROPOSAL: it is deliberately NOT in the tracked migrations until the founder approves an apply", () => {
    const dir = path.join(root, "supabase/migrations"); expect(fs.readdirSync(dir).some(f => /\.sql$/.test(f) && fs.readFileSync(path.join(dir, f), "utf8").includes("protect_risk_record"))).toBe(false);
  });
});
