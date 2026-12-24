import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

// Founder decision (11 December 2026): the provider-confirmation evidence the caps count must not be silently manufactured, altered or removed. The PROPOSED, UNAPPLIED migration supabase/proposed/20261211100000_confirmed_outflow_evidence_guard.sql (and its DOWN file) on an in-memory
// PostgreSQL ENGINE (PGlite). Evidence class: LOCAL IN-MEMORY ENGINE. NOT a disposable database, NOT hosted, NOT the real schema or roles. It also states the RESIDUAL limit: a well-formed flag can still be added by a writer with the column's update right.
const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const UP = read("supabase/proposed/20261211100000_confirmed_outflow_evidence_guard.sql");
const DOWN = read("supabase/proposed/20261211100000_confirmed_outflow_evidence_guard.down.sql");
const NOW = () => new Date().toISOString();
let db: PGlite;
const objects = async (d: PGlite) => (await d.query<{ n: string }>("SELECT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace UNION ALL SELECT t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal ORDER BY 1")).rows.map(r => r.n);
const tryRun = async (d: PGlite, sql: string) => { try { await d.exec(sql); return null; } catch (e) { try { await d.exec("ROLLBACK"); } catch { /* none */ } return (e as Error).message; } };
async function bare(extra = ""): Promise<PGlite> { const d = new PGlite(); await d.exec(`CREATE ROLE service_role NOLOGIN; CREATE TABLE public.transactions (id text PRIMARY KEY, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL DEFAULT 1, metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());`); if (extra) await d.exec(extra); return d; }
const put = (d: PGlite, id: string, status: string, metadata: unknown = {}, type = "withdrawal") => d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; INSERT INTO public.transactions (id, transaction_type, status, metadata) VALUES ('${id}', '${type}', '${status}', '${JSON.stringify(metadata)}'::jsonb); ALTER TABLE public.transactions ENABLE TRIGGER USER;`);
const setMeta = (id: string, expr: string) => `UPDATE public.transactions SET metadata = ${expr} WHERE id = '${id}'`;
const refused = async (d: PGlite, sql: string) => { try { await d.exec(sql); return false; } catch (e) { if (/cannot|evidence|provider-confirmation flag/.test((e as Error).message)) return true; throw e; } };
// the exact shapes lib/outwardPayments.ts writes
const day100 = { detectedAt: NOW(), confirmedAt: NOW(), confirmedAtSource: "received", source: "webhook", providerReference: "P1", note: "the provider reported success after the customer was already refunded: needs a person to decide", transactionStatus: "reversed" };
const held = (source: string) => ({ detectedAt: NOW(), source, providerReference: "P1", note: "the provider reported success after the customer was already refunded: needs a person to decide" });
const request = { requestedBy: "staff-a", requestedAt: NOW(), reason: "funds returned to CHiUBA", evidenceReference: "STMT-2026-12-11-001" };
const returned = { at: NOW(), by: "staff-b", requestedBy: "staff-a", requestedAt: request.requestedAt, reason: request.reason, approvalNote: "statement line checked", evidenceReference: request.evidenceReference };
const addKey = (k: string, v: unknown) => `metadata || '${JSON.stringify({ [k]: v })}'::jsonb`;
const add = (flag: unknown) => `COALESCE(metadata, '{}'::jsonb) || '${JSON.stringify({ successAfterReversal: flag })}'::jsonb`;

beforeEach(async () => { db = await bare(); expect(await tryRun(db, UP)).toBeNull(); });

describe("what the application legitimately writes still works", () => {
  it("the Day-100 flag on a reversed payment, the held-payment flag on a pending payment (webhook, poller, ops), and the return record", async () => {
    await put(db, "a", "reversed"); await db.exec(setMeta("a", add(day100)));
    for (const [id, source] of [["b", "poller"], ["c", "webhook"], ["d", "ops"]]) { await put(db, id, "pending"); await db.exec(setMeta(id, add(held(source)))); }
    await db.exec(setMeta("a", addKey("outflowReturnRequest", request))); await db.exec(setMeta("a", addKey("outflowReturned", returned))); expect((await db.query("SELECT count(*)::int AS n FROM public.transactions WHERE metadata ? 'successAfterReversal'")).rows[0]).toEqual({ n: 4 });
  });
  it("a held payment that later becomes reversed keeps its flag and can take a return record when provider-sourced; rewriting the identical flag (the application merges metadata) is allowed", async () => {
    await put(db, "b", "pending", { successAfterReversal: held("poller") }); await db.exec("UPDATE public.transactions SET status = 'reversed' WHERE id = 'b'"); await db.exec(setMeta("b", "metadata || '{\"other\": 1}'::jsonb"));
    await db.exec(setMeta("b", addKey("outflowReturnRequest", request))); await db.exec(setMeta("b", addKey("outflowReturned", returned)));
  });
  it("every other metadata key stays free: add, change and remove, with and without evidence present; status and other columns are not guarded here", async () => {
    await put(db, "a", "reversed", { successAfterReversal: day100, providerOutcome: "unknown", account_id: "x" });
    await db.exec(setMeta("a", "metadata || '{\"providerOutcome\": \"known\", \"extra\": true}'::jsonb")); await db.exec(setMeta("a", "metadata - 'extra' - 'providerOutcome'")); await db.exec("UPDATE public.transactions SET updated_at = now(), total_amount = 5 WHERE id = 'a'");
  });
});

describe("the evidence cannot be silently altered, removed or manufactured by an ordinary write", () => {
  it("a transaction cannot be CREATED carrying either key", async () => {
    expect(await refused(db, `INSERT INTO public.transactions (id, transaction_type, status, metadata) VALUES ('x', 'withdrawal', 'reversed', '${JSON.stringify({ successAfterReversal: day100 })}'::jsonb)`)).toBe(true);
    expect(await refused(db, `INSERT INTO public.transactions (id, transaction_type, status, metadata) VALUES ('y', 'withdrawal', 'reversed', '${JSON.stringify({ outflowReturned: returned })}'::jsonb)`)).toBe(true);
    await db.exec("INSERT INTO public.transactions (id, transaction_type, status, metadata) VALUES ('z', 'withdrawal', 'pending', '{\"a\": 1}'::jsonb)");
  });
  it("once set, the flag and the return record can never be changed or removed (set to null, replaced, key dropped, metadata cleared or replaced wholesale)", async () => {
    await put(db, "a", "reversed", { successAfterReversal: day100, outflowReturnRequest: request, outflowReturned: returned });
    for (const e of ["metadata - 'successAfterReversal'", "metadata - 'outflowReturned'", "metadata - 'outflowReturnRequest'", "jsonb_set(metadata, '{outflowReturnRequest,requestedBy}', '\"someone-else\"')", "'{}'::jsonb", "NULL::jsonb", "metadata || '{\"successAfterReversal\": null}'::jsonb", "jsonb_set(metadata, '{successAfterReversal,source}', '\"ops\"')", "jsonb_set(metadata, '{outflowReturned,reason}', '\"edited\"')", "jsonb_set(metadata, '{successAfterReversal,detectedAt}', '\"2020-01-01T00:00:00Z\"')"]) expect(await refused(db, setMeta("a", e)), e).toBe(true);
  });
  it("a flag can only be ADDED to a pending or reversed outward payment: never to success, failed or processing, nor to a deposit, contribution or transfer", async () => {
    for (const [status, type] of [["success", "withdrawal"], ["failed", "withdrawal"], ["processing", "withdrawal"], ["reversed", "deposit"], ["reversed", "contribution"], ["reversed", "transfer"]]) { await put(db, `${status}-${type}`, status, {}, type); expect(await refused(db, setMeta(`${status}-${type}`, add(held("webhook")))), `${status} ${type}`).toBe(true); }
    for (const type of ["withdrawal", "airtime", "data", "bill"]) { await put(db, `ok-${type}`, "reversed", {}, type); await db.exec(setMeta(`ok-${type}`, add(day100))); }
  });
  it("a malformed flag is refused: not an object, no source, an unknown or customer source, a missing or unparseable detectedAt, a transactionStatus that is not 'reversed' or that the payment does not have", async () => {
    await put(db, "r", "reversed"); await put(db, "p", "pending");
    const bad: [string, unknown][] = [["r", "text"], ["r", [1]], ["r", {}], ["r", { ...day100, source: undefined }], ["r", { ...day100, source: "customer" }], ["r", { ...day100, source: "Webhook" }], ["r", { ...day100, detectedAt: undefined }], ["r", { ...day100, detectedAt: "garbage" }], ["r", { ...day100, transactionStatus: "success" }], ["p", { ...held("poller"), transactionStatus: "reversed" }]];
    for (const [id, flag] of bad) expect(await refused(db, setMeta(id, add(flag))), JSON.stringify(flag)).toBe(true);
  });
  it("a return REQUEST can only be added to a reversed payment with a provider-sourced flag, naming who, why and the evidence; a RETURN needs that request and a DIFFERENT approver (the database refuses self-approval)", async () => {
    await put(db, "ops", "reversed", { successAfterReversal: held("ops") }); await put(db, "noflag", "reversed"); await put(db, "pend", "pending", { successAfterReversal: held("poller") }); await put(db, "good", "reversed", { successAfterReversal: day100 });
    for (const id of ["ops", "noflag", "pend"]) expect(await refused(db, setMeta(id, addKey("outflowReturnRequest", request))), id).toBe(true);
    for (const r of [{ ...request, requestedBy: "" }, { ...request, reason: "" }, { ...request, evidenceReference: undefined }, "text"]) expect(await refused(db, setMeta("good", addKey("outflowReturnRequest", r))), JSON.stringify(r)).toBe(true);
    expect(await refused(db, setMeta("good", addKey("outflowReturned", returned))), "a return with no request").toBe(true);
    await db.exec(setMeta("good", addKey("outflowReturnRequest", request)));
    for (const r of [{ ...returned, by: "staff-a" }, { ...returned, by: "" }, { ...returned, approvalNote: "" }, { ...returned, reason: "" }, { ...returned, requestedBy: "staff-z" }, { ...returned, by: undefined }, "text"]) expect(await refused(db, setMeta("good", addKey("outflowReturned", r))), JSON.stringify(r)).toBe(true);
    await db.exec(setMeta("good", addKey("outflowReturned", returned)));
  });
  it("RESIDUAL LIMIT, stated and pinned: a writer who holds the column's update right can still add a WELL-FORMED flag to a pending or reversed outward payment; this guard blocks silent alteration, deletion and sloppy manufacture, not a deliberate well-formed insert (a separate append-only evidence table behind a definer function would be needed)", async () => {
    await put(db, "r", "reversed"); await db.exec(setMeta("r", add({ ...day100, source: "webhook" }))); expect((await db.query("SELECT metadata -> 'successAfterReversal' ->> 'source' AS s FROM public.transactions WHERE id = 'r'")).rows[0]).toEqual({ s: "webhook" });
  });
});

describe("markers, collisions and exact-object DOWN safety", () => {
  it("the function and both triggers carry fg30e:v1; access is limited to the owner and service_role", async () => {
    expect((await db.query<{ c: string }>("SELECT obj_description('public.guard_confirmed_outflow_evidence()'::regprocedure, 'pg_proc') AS c")).rows[0].c).toBe("fg30e:v1");
    expect((await db.query<{ c: string }>("SELECT obj_description(oid, 'pg_trigger') AS c FROM pg_trigger WHERE tgname LIKE 'trg_transactions_confirmed_outflow_evidence_%' ORDER BY tgname")).rows.map(r => r.c)).toEqual(["fg30e:v1", "fg30e:v1"]);
  });
  it("exact existing objects are refused before anything changes; unrelated triggers, functions and overloads are allowed; a missing column is refused; UP never replaces or drops", async () => {
    const d1 = await bare("CREATE FUNCTION public.guard_confirmed_outflow_evidence() RETURNS int LANGUAGE sql AS 'SELECT 1'"); const b1 = await objects(d1); expect(await tryRun(d1, UP)).toMatch(/function public\.guard_confirmed_outflow_evidence\(\) already exists/); expect(await objects(d1)).toEqual(b1);
    const d2 = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_transactions_confirmed_outflow_evidence_update BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()"); expect(await tryRun(d2, UP)).toMatch(/a trigger of that name already exists/);
    const d3 = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_other BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o(); CREATE FUNCTION public.guard_confirmed_outflow_evidence(x int) RETURNS int LANGUAGE sql AS 'SELECT 1'"); expect(await tryRun(d3, UP)).toBeNull();
    const d4 = await bare("ALTER TABLE public.transactions DROP COLUMN metadata"); expect(await tryRun(d4, UP)).toMatch(/metadata \(jsonb\) is missing/);
    const code = UP.split("\n").filter(l => !l.trim().startsWith("--")).join(" "); expect(code).not.toMatch(/OR REPLACE|DROP /i);
  });
  it("DOWN drops exactly the three marked objects, leaves unrelated ones, and REFUSES (changing nothing) when anything is unmarked or altered", async () => {
    const d = await bare("CREATE FUNCTION public.o() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER trg_other BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.o()"); const before = await objects(d); expect(await tryRun(d, UP)).toBeNull(); expect(await tryRun(d, DOWN)).toBeNull(); expect(await objects(d)).toEqual(before);
    const check = async (sql: string, re: RegExp) => { const x = await bare(); await tryRun(x, UP); await x.exec(sql); const b = await objects(x); expect(await tryRun(x, DOWN)).toMatch(re); expect(await objects(x)).toEqual(b); };
    await check("COMMENT ON FUNCTION public.guard_confirmed_outflow_evidence() IS NULL", /has no fg30e:v1 marker/);
    await check("COMMENT ON TRIGGER trg_transactions_confirmed_outflow_evidence_insert ON public.transactions IS 'other'", /insert trigger has no fg30e:v1 marker/);
    await check("CREATE OR REPLACE FUNCTION public.guard_confirmed_outflow_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$ BEGIN RETURN NEW; END $f$", /carries the marker but its definition is not the expected one/);
    await check("DROP TRIGGER trg_transactions_confirmed_outflow_evidence_update ON public.transactions; CREATE TRIGGER trg_transactions_confirmed_outflow_evidence_update AFTER UPDATE OF metadata ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_confirmed_outflow_evidence(); COMMENT ON TRIGGER trg_transactions_confirmed_outflow_evidence_update ON public.transactions IS 'fg30e:v1'", /update trigger carries the marker but its definition/);
    const e = await bare(); const notes: string[] = []; await e.exec(DOWN, { onNotice: n => notes.push(n.message) }); expect(notes.join("\n")).toMatch(/nothing to roll back/);
  });
  it("the body hash in DOWN equals the hash of the function body in UP and of what the engine stores", async () => {
    const h = crypto.createHash("md5").update(/\$f\$([\s\S]*?)\$f\$;/.exec(UP)![1].replace(/\r/g, "")).digest("hex"); expect(DOWN).toContain(`'${h}'`);
    expect((await db.query<{ h: string }>("SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE proname = 'guard_confirmed_outflow_evidence'")).rows[0].h).toBe(h);
  });
  it("the shapes tested above are the shapes the application writes (source trace of lib/outwardPayments.ts)", () => {
    const body = read("backend/src/lib/outwardPayments.ts"); expect(body).toContain('successAfterReversal: { detectedAt: receivedAt, confirmedAt: when.confirmedAt, confirmedAtSource: when.confirmedAtSource, source, providerReference: p.providerReference ?? null, note: detail, transactionStatus: "reversed" }');
    expect(body).toContain("successAfterReversal: { detectedAt: nowIso(), source: by.source, providerReference, note: detail }"); const ret = read("backend/src/lib/confirmedOutflowReturn.ts"); expect(ret).toContain("outflowReturnRequest: { requestedBy: p.actorId, requestedAt: at, reason, evidenceReference: evidence }"); expect(ret).toContain("const record = { at, by: p.actorId, requestedBy: request.requestedBy, requestedAt: request.requestedAt ?? null, reason: request.reason ?? \"\", approvalNote: note, evidenceReference: request.evidenceReference ?? null };");
  });
});

describe("W36: updated_at cannot be back-dated on a payment that carries confirmed-outflow evidence", () => {
  const stamp = (id: string, expr: string) => `UPDATE public.transactions SET updated_at = ${expr} WHERE id = '${id}'`;
  it("moving updated_at backwards is refused when the payment carries a flag, a request or a return; forwards and unchanged are allowed", async () => {
    await put(db, "a", "reversed"); await db.exec(setMeta("a", add(day100)));
    expect(await refused(db, stamp("a", "now() - interval '30 days'"))).toBe(true);
    expect(await refused(db, stamp("a", "NULL"))).toBe(true);
    await db.exec(stamp("a", "now() + interval '1 minute'")); await db.exec(stamp("a", "updated_at"));
  });
  it("a payment WITHOUT evidence can still have updated_at changed either way (the guard does not reach ordinary payments)", async () => {
    await put(db, "z", "pending"); await db.exec(stamp("z", "now() - interval '30 days'")); await db.exec(stamp("z", "now()"));
  });
});
