import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FAD-02: the PROPOSED migration 20261204100000 against an in-memory real PostgreSQL engine (PGlite). aml_cases is reproduced with the columns of the schema baseline.
// What this cannot show: the hosted database, its grants and existing triggers, or true concurrency (single session).
const dir = path.resolve(__dirname, "../../../supabase/proposed");
const sql = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
const UP = "20261204100000_aml_case_evidence.sql", DOWN = "20261204100000_aml_case_evidence.down.sql";
const ACTOR = "11111111-1111-4111-8111-111111111111", USER = "22222222-2222-4222-8222-222222222222", CASE = "33333333-3333-4333-8333-333333333333";

let db: PGlite;
const one = async <T = Record<string, unknown>>(q: string) => (await db.query<T>(q)).rows[0];
const move = (expected: string, next: string, reason = "checked the transfers", assign: string | null = null) =>
  one<{ r: { outcome: string } }>(`SELECT public.aml_case_transition('${CASE}', '${expected}', '${next}', '${ACTOR}', '${reason}', ${assign ? `'${assign}'` : "NULL"}) AS r`).then(x => x.r.outcome);
const events = async () => (await db.query<{ event_type: string; to_status: string }>("SELECT event_type, to_status FROM public.aml_case_events ORDER BY created_at, event_type")).rows;
const state = () => one<{ case_status: string; metadata: Record<string, unknown> }>(`SELECT case_status, metadata FROM public.aml_cases WHERE id = '${CASE}'`);

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.aml_cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, case_status text DEFAULT 'open', priority int DEFAULT 1, reason text,
      linked_risk_score int, assigned_to uuid, metadata jsonb DEFAULT '{}'::jsonb, created_at timestamp DEFAULT now() NOT NULL, updated_at timestamp DEFAULT now());
    INSERT INTO public.aml_cases (id, user_id, reason, metadata) VALUES ('${CASE}', '${USER}', 'Auto-detected: structuring', '{"evidence":["a","b"],"detections":[{"p":1}]}');`);
  await db.exec(sql(UP));
});

describe("history is add-only and starts without rewriting anything", () => {
  it("existing cases get a starting marker holding the evidence as found", async () => {
    expect(await events()).toEqual([{ event_type: "history_started", to_status: "open" }]);
    expect((await state()).metadata).toEqual({ evidence: ["a", "b"], detections: [{ p: 1 }] });
  });
  it("history cannot be updated, deleted or truncated", async () => {
    await expect(db.exec("UPDATE public.aml_case_events SET reason = 'x'")).rejects.toThrow(/aml_evidence_immutable/);
    await expect(db.exec("DELETE FROM public.aml_case_events")).rejects.toThrow(/aml_evidence_immutable/);
    await expect(db.exec("TRUNCATE public.aml_case_events")).rejects.toThrow(/aml_evidence_immutable/);
  });
});

describe("original evidence cannot be altered or removed", () => {
  it.each([
    ["replacing metadata (the old resolve behaviour)", `metadata = '{"resolution_reason":"x"}'`],
    ["changing an evidence value", `metadata = jsonb_set(metadata, '{evidence}', '["z"]')`],
    ["removing an evidence key", `metadata = metadata - 'detections'`],
    ["changing the reason", "reason = 'other'"],
    ["moving the case to another customer", `user_id = '${ACTOR}'`],
    ["rewriting the creation time", "created_at = now() - interval '1 day'"],
  ])("refuses %s", async (_n, set) => {
    await expect(db.exec(`UPDATE public.aml_cases SET ${set}`)).rejects.toThrow(/aml_evidence_immutable/);
    expect((await state()).metadata).toEqual({ evidence: ["a", "b"], detections: [{ p: 1 }] });
  });
  it("allows adding keys and appending a decision, but not editing an earlier decision", async () => {
    await db.exec(`UPDATE public.aml_cases SET metadata = metadata || '{"decision_history":[{"to":"investigating"}]}'`);
    await db.exec(`UPDATE public.aml_cases SET metadata = jsonb_set(metadata, '{decision_history}', metadata->'decision_history' || '[{"to":"escalated"}]')`);
    await expect(db.exec(`UPDATE public.aml_cases SET metadata = jsonb_set(metadata, '{decision_history,0,to}', '"cleared"')`)).rejects.toThrow(/earlier decisions/);
    await expect(db.exec(`UPDATE public.aml_cases SET metadata = jsonb_set(metadata, '{decision_history}', '[]')`)).rejects.toThrow(/earlier decisions/);
  });
  it("a case cannot be deleted or truncated", async () => {
    await expect(db.exec("DELETE FROM public.aml_cases")).rejects.toThrow(/aml_evidence_immutable|violates foreign key/);
    await expect(db.exec("TRUNCATE public.aml_cases CASCADE")).rejects.toThrow(/aml_evidence_immutable/);
  });
});

describe("a decision and its history are written together", () => {
  it("assign then resolve records both, in order", async () => {
    expect(await move("open", "investigating", "taking this case", ACTOR)).toBe("recorded");
    expect(await move("investigating", "cleared")).toBe("recorded");
    expect((await state()).case_status).toBe("cleared");
    expect((await events()).map(e => e.event_type).sort()).toEqual(["assigned", "history_started", "resolution"]);
  });
  it("a stale, repeated, decided or reasonless request writes nothing", async () => {
    expect(await move("investigating", "cleared")).toBe("stale");
    expect(await move("open", "open")).toBe("invalid_status");
    expect(await move("open", "cleared", "   ")).toBe("actor_and_reason_required");
    expect(await move("open", "cleared")).toBe("recorded");
    expect(await move("cleared", "closed")).toBe("already_decided");
    expect(await events()).toHaveLength(2);
  });
  it("if the history row cannot be written, the status does not change (atomic)", async () => {
    await db.exec(`CREATE FUNCTION public.zz_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected history failure'; END $$;
      CREATE TRIGGER zz_fail BEFORE INSERT ON public.aml_case_events FOR EACH ROW EXECUTE FUNCTION public.zz_fail();`);
    await expect(move("open", "cleared")).rejects.toThrow(/injected history failure/);
    expect((await state()).case_status).toBe("open");
  });
});

describe("privileges and rollback", () => {
  it("customer roles get nothing; the service role can read and add but not change", async () => {
    const p = await one<Record<string, boolean>>(`SELECT has_table_privilege('anon','public.aml_case_events','SELECT') a, has_table_privilege('authenticated','public.aml_case_events','INSERT') b,
      has_table_privilege('service_role','public.aml_case_events','INSERT') c, has_table_privilege('service_role','public.aml_case_events','UPDATE') d,
      has_function_privilege('anon','public.aml_case_transition(uuid,text,text,uuid,text,uuid)','EXECUTE') e`);
    expect(p).toEqual({ a: false, b: false, c: true, d: false, e: false });
  });
  it("rolls back cleanly while only starting markers exist", async () => {
    await db.exec(sql(DOWN));
    expect((await one<{ t: string | null }>("SELECT to_regclass('public.aml_case_events') AS t")).t).toBeNull();
  });
  it("refuses to roll back once a decision has been recorded", async () => {
    await move("open", "cleared");
    await expect(db.exec(sql(DOWN))).rejects.toThrow(/rollback refused/);
  });
});
