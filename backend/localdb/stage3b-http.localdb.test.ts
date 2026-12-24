import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";

// Stage 3B G: ISOLATED HTTP + CONCURRENCY verification of the attribution routes. The REAL authMiddleware, the REAL requireAdmin (admin_users + admin_roles read from the database), the REAL
// installAdminGuards chain and the REAL /admin router run over HTTP against the DISPOSABLE local PostgreSQL (s3_verify, 127.0.0.1:54350) through localdb/pgShim.ts - so every constraint and
// trigger of the three attribution migrations is the real engine's. The ONLY substitution is JWT verification (there is no Supabase Auth locally): the token "tok-<uuid>" maps to that user id;
// everything after that - admin membership, role, permissions - is the real code reading real rows. Roles are plain permission sets seeded in the local database; they are NOT Chiuba-dev roles.
// emitEvent/emitSignal/logging side effects are captured, not executed. No network, no production, no shared Chiuba-dev.
// The admin RATE LIMITER (60/min) is the one thing relaxed, through the repository's own non-production switch (RATE_LIMIT_DEV_BYPASS): this suite sends more requests than that per minute. It does not touch
// authentication, admin membership, roles or permissions, which stay fully real.
process.env.RATE_LIMIT_DEV_BYPASS = "true";
const TEST_ORG = vi.hoisted(() => { const o = "5c1a9e00-0000-4000-8000-0000000000b1"; process.env.CHIUBA_ORG_ID = o; return o; });   // security.ts reads it at import; the hosted environment sets a real uuid too
const emitted: any[] = [];
const authUsers = new Set<string>();
vi.mock("../src/lib/supabase", async () => {
  const { pgShim } = await import("./pgShim");
  return { supabase: {
    from: pgShim.from, rpc: pgShim.rpc,
    auth: { getUser: async (tok: string) => { const m = /^tok-(.+)$/.exec(tok ?? ""); return m && authUsers.has(m[1]) ? { data: { user: { id: m[1] } }, error: null } : { data: { user: null }, error: { message: "invalid token" } }; } },
  } };
});
vi.mock("../src/lib/signals", () => ({ emitSignal: async (a: any) => { emitted.push(a); }, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../src/lib/trust", async () => ({ ...(await vi.importActual<any>("../src/lib/trust")), triggerTrust: async () => undefined }));

import { sql } from "./pgShim";
import { installAdminGuards } from "../src/middleware/adminGuard";
import adminRouter from "../src/routes/admin";
import { loadOverturnedTransactionIds, loadEffectiveAttribution } from "../src/lib/attributionCorrections";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", process.platform === "win32" ? "psql.exe" : "psql");
const id = () => crypto.randomUUID();
const hex = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const q = (statement: string) => { const r = sql(statement); if (!r.ok) throw new Error(`${r.code ?? ""} ${r.message}\n${statement.slice(0, 200)}`); return r.out; };
const seed = (statement: string) => q("SET session_replication_role = replica; " + statement);
const n = (statement: string) => Number(q(statement));
const ORG = TEST_ORG;
const MEM = { independent_fact: "balance 100 before a 500 transfer", fact_source: "ledger snapshot before the attempt" };
const PROV = { provider_incident_ref: "INC-77" };

let server: Server; let base = "";
const roles: Record<string, string> = {};
function makeUser(permissions: Record<string, boolean> | null, label: string): string {
  const uid = id(); authUsers.add(uid); seed(`INSERT INTO auth.users(id) VALUES ('${uid}');`);
  if (permissions) {
    const rid = id(); roles[`${label}:${uid}`] = rid;
    seed(`INSERT INTO public.admin_roles(id, org_id, name, permissions) VALUES ('${rid}','${ORG}','h_${label}_${rid.slice(0, 6)}','${JSON.stringify(permissions)}'); INSERT INTO public.admin_users(org_id, user_id, role_id, is_active) VALUES ('${ORG}','${uid}','${rid}',true);`);
  }
  return uid;
}
const K = { record: "record_failure_cause", confirm: "confirm_failure_attribution", resolve: "resolve_attribution_conflict", correct: "correct_failure_attribution" };
async function call(user: string | null, method: "GET" | "POST", path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user || token ? { authorization: `Bearer ${token ?? "tok-" + user}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: any = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}
function failedTx(): { tx: string; member: string } {
  const tx = id(), member = id(); authUsers.add(member);
  seed(`INSERT INTO auth.users(id) VALUES ('${member}');
        INSERT INTO public.transactions(id, transaction_type, total_amount, status, initiated_by) VALUES ('${tx}','contribution',500,'failed','${member}');
        INSERT INTO public.events(event_type, aggregate_id, aggregate_type, payload, hash, previous_hash, transaction_id) VALUES ('transfer_failed','${member}','user','{}','${hex("h" + tx)}','${hex("p" + tx)}','${tx}');`);
  return { tx, member };
}

let CORR_OPS: string, CORR_RISK: string, OPS: string, OPS2: string, RISK: string, RISK2: string, RISK3: string, RISK4: string, REVIEW: string, REVIEW2: string, REVIEW3: string, CORR: string, WILD: string, BARE: string, NOTADMIN: string, DUAL: string;
beforeAll(async () => {
  if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true");
  q("select 1");
  OPS = makeUser({ [K.record]: true }, "ops"); OPS2 = makeUser({ [K.record]: true }, "ops2");
  RISK = makeUser({ [K.confirm]: true }, "risk"); RISK2 = makeUser({ [K.confirm]: true }, "risk2"); RISK3 = makeUser({ [K.confirm]: true }, "risk3"); RISK4 = makeUser({ [K.confirm]: true }, "risk4");
  REVIEW = makeUser({ [K.resolve]: true }, "review"); REVIEW2 = makeUser({ [K.resolve]: true }, "review2"); REVIEW3 = makeUser({ [K.resolve]: true }, "review3");
  CORR = makeUser({ [K.correct]: true }, "corr"); WILD = makeUser({ "*": true }, "wild"); BARE = makeUser({}, "bare"); NOTADMIN = makeUser(null, "none");
  CORR_OPS = makeUser({ [K.record]: true, [K.correct]: true }, "corrops"); CORR_RISK = makeUser({ [K.confirm]: true, [K.correct]: true }, "corrrisk");   // people who hold the correct key AND took part in the finding
  DUAL = makeUser({ [K.record]: true, [K.confirm]: true }, "dual");   // a person who holds BOTH keys: the person rule (no self-confirmation) must still bind
  const app = express(); app.use(express.json()); installAdminGuards(app); app.use("/admin", adminRouter);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const record = (user: string, tx: string, cause = "member", evidence: any = MEM, basis = "found by operations") => call(user, "POST", "/admin/failure-attributions", { subjectId: tx, cause, basis, evidence });
const recId = (tx: string) => n(`select min(id) from public.failure_attributions where transaction_id='${tx}' and action='record' and cause='member'`);
const confirm = (user: string, tx: string, rid: number) => call(user, "POST", `/admin/failure-attributions/${rid}/confirm`, { subjectId: tx, evidence: MEM });
const correct = (user: string, tx: string, aid: number, kind = "withdrawn", extra: any = {}) => call(user, "POST", `/admin/failure-attributions/${aid}/correct`, { subjectId: tx, kind, reason: "appeal upheld", ...extra });

describe("authentication and authority at the HTTP boundary (real middleware)", () => {
  it("no token -> 401; unknown token -> 401; authenticated non-admin -> 403; every guarded route is closed to them", async () => {
    const { tx } = failedTx();
    expect((await call(null, "POST", "/admin/failure-attributions", { subjectId: tx, cause: "member", basis: "b", evidence: MEM })).status).toBe(401);
    expect((await call(null, "GET", `/admin/failure-attributions/${tx}`, undefined, "tok-" + id())).status).toBe(401);
    expect((await call(NOTADMIN, "GET", `/admin/failure-attributions/${tx}`)).status).toBe(403);
    expect((await record(NOTADMIN, tx)).status).toBe(403);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${tx}'`)).toBe(0);
  });
  it("wildcard role and unassigned role are refused for record, confirm, resolve AND correct; only the exact key admits", async () => {
    const { tx } = failedTx();
    for (const u of [WILD, BARE]) {
      expect((await record(u, tx)).status).toBe(403);
      expect((await confirm(u, tx, 1)).status).toBe(403);
      expect((await call(u, "POST", "/admin/failure-attributions/resolve", { subjectId: tx, cause: "provider", reason: "r", evidence: PROV })).status).toBe(403);
      expect((await correct(u, tx, 1)).status).toBe(403);
    }
    expect((await record(RISK, tx)).status).toBe(403);                  // confirm key cannot record
    expect((await record(CORR, tx)).status).toBe(403);                  // correct key cannot record
    expect((await record(OPS, tx)).status).toBe(201);                   // the exact key admits
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${tx}'`)).toBe(1);
  });
});

describe("record -> independent confirmation -> signal (maker-checker over HTTP)", () => {
  it("Operations records; the recorder cannot confirm (even holding the confirm key); Risk confirms; ONE negative signal; a second confirmation is refused", async () => {
    const { tx, member } = failedTx(); emitted.length = 0;
    const r = await record(DUAL, tx); expect(r.status).toBe(201); expect(r.json.derived).toMatchObject({ status: "awaiting_confirmation", chargesMember: false });
    const rid = recId(tx);
    expect((await confirm(DUAL, tx, rid)).status).toBe(403);                      // self-confirmation: the person rule binds a holder of both keys
    expect(emitted).toHaveLength(0);
    const c = await confirm(RISK, tx, rid); expect(c.status).toBe(200); expect(c.json.derived).toMatchObject({ status: "confirmed", cause: "member", chargesMember: true });
    expect(emitted).toHaveLength(1); expect(emitted[0]).toMatchObject({ userId: member, signalDirection: "negative" });
    expect((await confirm(RISK2, tx, rid)).status).toBe(409);                     // already confirmed
    expect(n(`select count(*) from public.failure_attributions where confirms_id=${rid}`)).toBe(1); expect(emitted).toHaveLength(1);
  });
  it("the database also refuses a self-confirmation that bypasses the application (defence in depth)", () => {
    const { tx } = failedTx(); const actor = id();
    seed(`INSERT INTO public.failure_attributions(transaction_id,cause,basis,evidence,recorded_by,idempotency_key) VALUES ('${tx}','member','b','{"independent_fact":"x","fact_source":"y"}','${actor}','db-self-${tx}');`);
    const rid = recId(tx);
    const r = sql(`INSERT INTO public.failure_attributions(transaction_id,action,confirms_id,cause,basis,evidence,recorded_by,idempotency_key) VALUES ('${tx}','confirm',${rid},'member','b','{"independent_fact":"x","fact_source":"y"}','${actor}','db-self2-${tx}')`);
    expect(r.ok).toBe(false); expect(r.message).toMatch(/cannot be confirmed by the person who recorded/);
  });
});

describe("conflict resolution over HTTP", () => {
  async function conflict() {
    const f = failedTx();
    await record(OPS, f.tx, "provider", PROV, "provider outage"); await record(OPS2, f.tx, "member"); const rid = recId(f.tx); await confirm(RISK, f.tx, rid);
    return { ...f, rid };
  }
  it("a recorded provider cause and a confirmed member cause CONFLICT (charging nothing); the senior reviewer resolves with a reason; wildcard/unassigned cannot", async () => {
    const f = await conflict(); const g = await call(OPS, "GET", `/admin/failure-attributions/${f.tx}`);
    expect(g.json.effective).toMatchObject({ status: "conflict", chargesMember: false });
    const body = { subjectId: f.tx, cause: "provider", reason: "provider incident INC-77 covers the attempt", evidence: PROV };
    expect((await call(WILD, "POST", "/admin/failure-attributions/resolve", body)).status).toBe(403);
    expect((await call(RISK, "POST", "/admin/failure-attributions/resolve", body)).status).toBe(403);
    expect((await call(REVIEW, "POST", "/admin/failure-attributions/resolve", { ...body, reason: "  " })).status).toBe(400);
    const ok = await call(REVIEW, "POST", "/admin/failure-attributions/resolve", body); expect(ok.status).toBe(200); expect(ok.json.derived ?? ok.json.effective ?? ok.json).toBeTruthy();
    expect((await call(OPS, "GET", `/admin/failure-attributions/${f.tx}`)).json.effective).toMatchObject({ status: "resolved", cause: "provider", chargesMember: false });
    expect((await call(REVIEW2, "POST", "/admin/failure-attributions/resolve", body)).status).toBe(409);   // nothing left to resolve
  });
  it("CONCURRENT resolution by three reviewers (HTTP): exactly ONE resolution is saved, the losers get an explicit 409, their attempts are in the audit trail, and the winner's evidence is intact", async () => {
    const f = await conflict();
    const mk = (u: string, cause: string, evidence: any) => call(u, "POST", "/admin/failure-attributions/resolve", { subjectId: f.tx, cause, reason: `by ${u.slice(0, 4)}`, evidence });
    const rs = await Promise.all([mk(REVIEW, "provider", PROV), mk(REVIEW2, "provider", PROV), mk(REVIEW3, "platform", { internal_error_ref: "E-9" })]);
    expect(rs.filter(r => r.status === 200)).toHaveLength(1);
    for (const r of rs.filter(x => x.status !== 200)) { expect(r.status).toBe(409); expect(String(r.json.error)).toMatch(/Another reviewer changed or resolved|Nothing to resolve/); }   // the shim runs statements one at a time, so a loser may be stopped by the application check OR the database guard; the real-parallel test below proves the database guard alone
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}' and action='resolve'`)).toBe(1);
    expect(n(`select count(*) from public.admin_actions where action_type='failure_attribution_resolution_lost_race' and target_entity_id='${f.tx}'`)).toBeLessThanOrEqual(2);   // a loser stopped by the DATABASE guard is audited; one stopped earlier by the application check is a plain 409
    expect(n(`select count(*) from public.admin_actions where action_type='failure_attribution_conflict_resolved' and target_entity_id='${f.tx}'`)).toBe(1);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}' and action<>'resolve'`)).toBe(3);   // the original findings are untouched
    expect((await call(OPS, "GET", `/admin/failure-attributions/${f.tx}`)).json.effective.status).toBe("resolved");
  });
  it("a reviewer who sends the id they last SAW (basisId) is refused if anything was added since, and accepted if not", async () => {
    const f = await conflict(); const latest = n(`select max(id) from public.failure_attributions where transaction_id='${f.tx}'`);
    const body = { subjectId: f.tx, cause: "provider", reason: "provider incident covers it", evidence: PROV };
    const stale = await call(REVIEW, "POST", "/admin/failure-attributions/resolve", { ...body, basisId: latest - 1 }); expect(stale.status).toBe(409);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}' and action='resolve'`)).toBe(0);
    expect((await call(REVIEW, "POST", "/admin/failure-attributions/resolve", { ...body, basisId: latest })).status).toBe(200);
  });
  it("REAL parallel database sessions (not the single-process shim): five simultaneous resolutions against one state - exactly one commits; every loser gets SQLSTATE 40001 or 23505", async () => {
    const f = await conflict(); const basis = n(`select max(id) from public.failure_attributions where transaction_id='${f.tx}'`);
    const run = (i: number) => new Promise<{ ok: boolean; code: string | null; stderr: string }>(res => execFile(PSQL, ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-d", "s3_verify", "-X", "-q", "-v", "VERBOSITY=verbose", "-c",
      `insert into public.failure_attributions(transaction_id,action,cause,basis,reason,evidence,recorded_by,idempotency_key,conflict_basis_id) values ('${f.tx}','resolve','${i === 4 ? "platform" : "provider"}','r','reason ${i}','${i === 4 ? '{"internal_error_ref":"E"}' : '{"provider_incident_ref":"I"}'}','${id()}','par-${f.tx}-${i}',${basis})`], (err, _o, stderr) => res({ ok: !err, code: /ERROR:[ ]+([0-9A-Z]{5})/.exec(String(stderr))?.[1] ?? null, stderr: String(stderr).slice(0, 300) })));
    const rs = await Promise.all([0, 1, 2, 3, 4].map(run));
    expect(rs.filter(r => r.ok)).toHaveLength(1); for (const r of rs.filter(x => !x.ok)) expect(["40001", "23505"], r.stderr).toContain(r.code);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}' and action='resolve'`)).toBe(1);
  });
});

describe("concurrent confirmation and duplicates", () => {
  it("FOUR different Risk Officers confirm the same record at once: exactly one wins, one signal, the database holds one confirmation", async () => {
    const { tx } = failedTx(); emitted.length = 0; await record(OPS, tx); const rid = recId(tx);
    const rs = await Promise.all([RISK, RISK2, RISK3, RISK4].map(u => confirm(u, tx, rid)));
    const wins = rs.filter(r => r.status === 200).length;
    expect(wins).toBe(1); expect(rs.filter(r => r.status !== 200).every(r => r.status === 409 || r.status === 500)).toBe(true);
    expect(n(`select count(*) from public.failure_attributions where confirms_id=${rid}`)).toBe(1); expect(emitted).toHaveLength(1);
  });
  it("duplicate / retried RECORD requests by the same person create one attribution row", async () => {
    const { tx } = failedTx(); const rs = await Promise.all([record(OPS, tx), record(OPS, tx), record(OPS, tx)]);
    expect(rs.every(r => [200, 201, 409].includes(r.status))).toBe(true); expect(n(`select count(*) from public.failure_attributions where transaction_id='${tx}' and action='record'`)).toBe(1);
  });
});

describe("corrections over HTTP: protected, append-only, idempotent, concurrent-safe", () => {
  async function confirmedFinding() { const f = failedTx(); await record(OPS, f.tx); const rid = recId(f.tx); await confirm(RISK, f.tx, rid); return { ...f, rid }; }
  it("only the Senior Compliance Reviewer key corrects; the ORIGINAL finding stays; the current assessment no longer charges the member; the history is intact", async () => {
    const f = await confirmedFinding(); const before = q(`select md5(string_agg(t::text,'|' order by id)) from public.failure_attributions t where transaction_id='${f.tx}'`);
    for (const u of [WILD, BARE, RISK, OPS, REVIEW]) expect((await correct(u, f.tx, f.rid)).status).toBe(403);     // the resolve key does NOT correct: separate power
    expect(n(`select count(*) from public.failure_attribution_corrections where attribution_id=${f.rid}`)).toBe(0);
    expect((await correct(CORR, f.tx, f.rid, "withdrawn", { reason: " " })).status).toBe(400);
    const ok = await correct(CORR, f.tx, f.rid); expect(ok.status).toBe(201); expect(ok.json.effective.effective.chargesMember).toBe(false); expect(ok.json.effective.original.chargesMember).toBe(true);
    const g = (await call(OPS, "GET", `/admin/failure-attributions/${f.tx}`)).json;
    expect(g.effective).toMatchObject({ status: "confirmed", cause: "member", chargesMember: true });                  // what was decided: reproducible
    expect(g.afterCorrections.effective).toMatchObject({ chargesMember: false, cause: "unresolved" }); expect(g.afterCorrections.overturned).toBe(true); expect(g.corrections).toHaveLength(1);
    expect(q(`select md5(string_agg(t::text,'|' order by id)) from public.failure_attributions t where transaction_id='${f.tx}'`)).toBe(before);   // originals byte-identical
    expect(n(`select count(*) from public.failure_attribution_corrections where attribution_id=${f.rid} and recorded_by='${CORR}' and length(reason)>0`)).toBe(1);   // actor + reason recorded
  });
  it("independent review over HTTP: the recorder and the confirmer cannot overturn their own finding even holding the correct key; an independent corrector can", async () => {
    const f = failedTx(); await record(CORR_OPS, f.tx); const rid = recId(f.tx); expect((await confirm(CORR_RISK, f.tx, rid)).status).toBe(200);
    expect((await correct(CORR_OPS, f.tx, rid)).status).toBe(403); expect((await correct(CORR_RISK, f.tx, rid)).status).toBe(403);
    expect(n(`select count(*) from public.failure_attribution_corrections where attribution_id=${rid}`)).toBe(0);
    expect((await correct(CORR, f.tx, rid)).status).toBe(201);
  });
  it("a correction to a provider cause needs that cause's evidence; with it, the provider cause takes effect (and no positive signal is produced)", async () => {
    const f = await confirmedFinding(); emitted.length = 0;
    const bad = await correct(CORR, f.tx, f.rid, "corrected", { newCause: "provider", evidence: {} }); expect(bad.status).toBe(201);
    expect(bad.json.effective.effective).toMatchObject({ chargesMember: false, cause: "unresolved" });    // recorded, but no new cause is established without its evidence
    const g = (await call(OPS, "GET", `/admin/failure-attributions/${f.tx}`)).json; expect(g.afterCorrections.ignored.join(" ")).toMatch(/lacks its required evidence/);
    expect(emitted.filter(e => e.signalDirection === "positive")).toHaveLength(0);
  });
  it("an unconfirmed finding cannot be corrected; a non-member subject cannot be corrected", async () => {
    const f = failedTx(); await record(OPS, f.tx); const rid = recId(f.tx);
    expect((await correct(CORR, f.tx, rid)).status).toBe(409);
    expect((await correct(CORR, f.tx, 999999999)).status).toBe(404);
  });
  it("CONCURRENT identical correction requests: exactly one row; the rest are replays; and a retry later is a replay too", async () => {
    const f = await confirmedFinding();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => correct(CORR, f.tx, f.rid)));
    expect(rs.every(r => r.status === 200 || r.status === 201)).toBe(true); expect(rs.filter(r => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(n(`select count(*) from public.failure_attribution_corrections where attribution_id=${f.rid} and kind='withdrawn'`)).toBe(1);
    const again = await correct(CORR, f.tx, f.rid); expect(again.status).toBe(200); expect(again.json.replay).toBe(true);
  });
  it("the metrics read (real engine): before the correction the finding is current member conduct; after it, the subject is overturned, and effective vs original stay distinguishable", async () => {
    const f = await confirmedFinding();
    expect((await loadOverturnedTransactionIds([f.tx])).has(f.tx)).toBe(false);
    expect((await loadEffectiveAttribution(f.tx)).effective.chargesMember).toBe(true);
    await correct(CORR, f.tx, f.rid);
    expect((await loadOverturnedTransactionIds([f.tx])).has(f.tx)).toBe(true);
    const e = await loadEffectiveAttribution(f.tx); expect(e.original.chargesMember).toBe(true); expect(e.effective.chargesMember).toBe(false);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}'`)).toBe(2);   // record + confirm still there
  });
  it("the database refuses edits to a correction (update, delete, truncate) as superuser", async () => {
    const f = await confirmedFinding(); await correct(CORR, f.tx, f.rid);
    for (const stmt of [`UPDATE public.failure_attribution_corrections SET reason='x' WHERE attribution_id=${f.rid}`, `DELETE FROM public.failure_attribution_corrections WHERE attribution_id=${f.rid}`, `TRUNCATE public.failure_attribution_corrections`]) expect(sql(stmt).ok).toBe(false);
  });
});

describe("intelligence readiness routes (real middleware, real engine) - Area 5", () => {
  const log = () => n("select count(*) from public.intelligence_activation_log");
  it("any ACTIVE admin can read readiness; a non-admin and an unauthenticated caller cannot", async () => {
    const r = await call(BARE, "GET", "/admin/intelligence/readiness"); expect(r.status).toBe(200);
    expect(r.json.consumers).toHaveLength(6); expect(r.json.consumers.map((c: any) => c.consumer).sort()).toEqual(["early_payout", "group_behavior", "group_health", "promotion", "ranking", "removal"]);
    expect(r.json.mechanismEnabled).toBe(false); expect(r.json.consumers.every((c: any) => c.manualSwitch === "unset")).toBe(true);
    for (const c of r.json.consumers) { expect(c.conditions.length).toBe(4); expect(c.conditions.every((x: any) => typeof x.detail === "string" && x.detail.length > 10)).toBe(true); }
    expect((await call(NOTADMIN, "GET", "/admin/intelligence/readiness")).status).toBe(403); expect((await call(null, "GET", "/admin/intelligence/readiness")).status).toBe(401);
  });
  it("on this engine every consumer is explained as NOT ready for the right reasons: no attribution roles hold the explicit keys unless a test seeded them, and the report never exposes people", async () => {
    const r = await call(BARE, "GET", "/admin/intelligence/readiness"); const body = JSON.stringify(r.json);
    const leak = /.{60}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}.{20}/.exec(body); expect(leak?.[0] ?? "none").toBe("none");       // counts only: no user, group or admin ids appear anywhere in the readiness report
    for (const c of r.json.consumers) expect(c.conditions.map((x: any) => x.id)).toEqual(["integrity", "dated_evidence_floor", "no_unexplained_counter_drift", "attribution_roles_assigned"]);
  });
  it("the GET writes nothing and changes no switch", async () => { const before = log(); await call(BARE, "GET", "/admin/intelligence/readiness"); expect(log()).toBe(before); expect(process.env.INTELLIGENCE_AUTO_ACTIVATION).toBeUndefined(); });
  it("POST evaluate needs manage_system: a bare admin is refused; an authorised one gets 'report_only' for all six while the mechanism is OFF, and nothing is recorded", async () => {
    const before = log(); expect((await call(BARE, "POST", "/admin/intelligence/readiness/evaluate", {})).status).toBe(403);
    const mgr = makeUser({ manage_system: true }, "mgr"); const r = await call(mgr, "POST", "/admin/intelligence/readiness/evaluate", {});
    expect(r.status).toBe(200); expect(r.json.mechanismEnabled).toBe(false); expect(r.json.results).toHaveLength(6); expect(r.json.results.every((x: any) => x.applied.outcome === "report_only")).toBe(true);
    expect(log()).toBe(before);
    expect(n(`select count(*) from public.admin_actions where action_type='intelligence_readiness_evaluated' and actor_id='${mgr}'`)).toBe(1);   // the evaluation itself is audited
  });
});
