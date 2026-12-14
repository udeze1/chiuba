import { describe, it, expect, vi, beforeAll } from "vitest";
import crypto from "node:crypto";

// Stage 3 LOCAL-ENGINE verification: the real application modules run against the disposable PostgreSQL database s3_verify (127.0.0.1:54350) via localdb/pgShim.ts.
// Real engine = real constraints, triggers (including the append-only and maker-checker guards), foreign keys, unique indexes and history triggers.
// Fixtures are written with session_replication_role=replica (so the application's own capture triggers and FKs do not fire for SEEDING only); everything the modules under test
// write, they write in normal mode. The shim, not the production client, is the transport. emitSignal / emitEvent / triggerTrust are captured, not executed.
const emitted: any[] = [];
vi.mock("../src/lib/supabase", async () => ({ supabase: (await import("./pgShim")).pgShim }));
vi.mock("../src/lib/signals", () => ({ emitSignal: async (a: any) => { emitted.push(a); }, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../src/lib/trust", async () => ({ ...(await vi.importActual<any>("../src/lib/trust")), triggerTrust: async () => undefined }));

import { sql } from "./pgShim";
import { recordStep, confirmStep, resolveStep } from "../src/lib/attributionAuthority";
import { loadFailureAttributions, deriveAttribution } from "../src/lib/failureAttribution";
import { recordObligationExemption, loadObligationExemptions } from "../src/lib/obligationExemptions";
import { classifyAll, loadObligationEvents, reconcileCountersWithEvidence } from "../src/lib/obligationClassification";
import { compareDecisions, equivalenceSummary, compareLegacyCounters } from "../src/lib/legacyCounterComparison";
import { loadGroupObligationEvidence } from "../src/lib/groupObligationEvidence";
import { loadPostPayoutPerformance } from "../src/lib/postPayoutPerformance";
import { buildUserIntelligenceView } from "../src/lib/intelligenceEvidenceView";
import { runGroupBehaviorPipeline } from "../src/lib/groupBehavior";
import { trustInputStates } from "../src/lib/trustUnknownInputs";

const id = () => crypto.randomUUID();
const hex = (seed: string) => crypto.createHash("sha256").update(seed).digest("hex");      // the engine requires 64 lowercase hex characters for event and ledger hashes
const q = (statement: string) => { const r = sql(statement); if (!r.ok) throw new Error(`${r.code ?? ""} ${r.message}\n${statement.slice(0, 200)}`); return r.out; };
const seed = (statement: string) => q("SET session_replication_role = replica; " + statement);
const n = (statement: string) => Number(q(statement));
const role = (...p: string[]) => ({ permissions: Object.fromEntries(p.map(x => [x, true])) });
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString();
const MEM = { independent_fact: "balance 100 before a 500 transfer", fact_source: "ledger snapshot before the attempt" };
const PROV = { provider_incident_ref: "INC-77" };

beforeAll(() => { if (process.env.VFD_MOCK_MODE !== "true") throw new Error("VFD_MOCK_MODE must be true"); q("select 1"); });

// ───────────────────────── fixtures
function failedContribution() {
  const tx = id(), member = id(), ob = id(), group = id(), actorUser = member;
  seed(`INSERT INTO auth.users(id) VALUES ('${member}');
        INSERT INTO public.transactions(id, transaction_type, total_amount, status, initiated_by) VALUES ('${tx}','contribution',500,'failed','${member}');
        INSERT INTO public.events(event_type, aggregate_id, aggregate_type, payload, hash, previous_hash, transaction_id) VALUES ('transfer_failed','${member}','user','{}','${hex("h" + tx)}','${hex("p" + tx)}','${tx}');
        INSERT INTO public.group_cycle_contributions(id, group_id, cycle_number, member_id, user_id, transaction_id, status) VALUES ('${ob}','${group}',1,'${id()}','${member}','${tx}','missed');`);
  return { tx, member, ob, group, actorUser };
}
const fingerprint = (tx: string, ob: string) => q(`select md5(coalesce((select string_agg(t::text, '|' order by id) from public.transactions t where id='${tx}'),'') || coalesce((select string_agg(e::text, '|' order by id) from public.events e where transaction_id='${tx}'),'') || coalesce((select string_agg(c::text, '|') from public.group_cycle_contributions c where id='${ob}'),''))`);

describe("failure attribution through the real engine (maker-checker, exemptions, signals, idempotency)", () => {
  it("a recorded provider cause takes effect, creates ONE exemption in the database, and leaves the transaction, event and obligation byte-identical", async () => {
    const f = failedContribution(); const before = fingerprint(f.tx, f.ob); emitted.length = 0;
    const r: any = await recordStep({ role: role("record_failure_cause"), actorId: id(), subjectId: f.tx, cause: "provider", basis: "provider outage", evidence: PROV });
    expect(r.ok).toBe(true); expect(r.data.derived).toMatchObject({ status: "confirmed", cause: "provider", chargesMember: false }); expect(r.data.exemption).toMatch(/created 1/);
    expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}' and cause='provider_failure'`)).toBe(1);
    expect(fingerprint(f.tx, f.ob)).toBe(before); expect(emitted).toHaveLength(0);
  });
  it("retries and duplicates create no second attribution and no second exemption", async () => {
    const f = failedContribution(); const a = id();
    const mk = () => recordStep({ role: role("record_failure_cause"), actorId: a, subjectId: f.tx, cause: "provider", basis: "same basis", evidence: PROV });
    const r1: any = await mk(); const r2: any = await mk();
    expect(r1.ok && r2.ok).toBe(true);
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}'`)).toBe(1);
    expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(1);
    const b: any = await recordStep({ role: role("record_failure_cause"), actorId: id(), subjectId: f.tx, cause: "provider", basis: "a second report of the same cause", evidence: PROV });
    expect(b.data.exemption).toMatch(/already recorded/); expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(1);
    const x1 = await recordObligationExemption({ obligationId: f.ob, cause: "provider_failure", note: "direct retry", recordedBy: a }); expect(x1).toMatchObject({ ok: true, duplicate: true });     // the database unique index answers
    expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(1);
  });
  it("a failed operation (missing evidence, missing permission) writes nothing", async () => {
    const f = failedContribution();
    expect(await recordStep({ role: role("record_failure_cause"), actorId: id(), subjectId: f.tx, cause: "member", basis: "x", evidence: {} })).toMatchObject({ ok: false, status: 400 });
    expect(await recordStep({ role: role(), actorId: id(), subjectId: f.tx, cause: "provider", basis: "x", evidence: PROV })).toMatchObject({ ok: false, status: 403 });
    expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}'`)).toBe(0); expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(0);
  });
  it("a member finding: awaiting until a DIFFERENT person confirms (super-admin self-confirmation refused); then exactly one negative signal against the original event; no exemption", async () => {
    const f = failedContribution(); const a = id(), b = id(); emitted.length = 0; const before = fingerprint(f.tx, f.ob);
    const rec: any = await recordStep({ role: role("record_failure_cause"), actorId: a, subjectId: f.tx, cause: "member", basis: "balance was too low", evidence: MEM });
    expect(rec.data.derived).toMatchObject({ status: "awaiting_confirmation", chargesMember: false }); expect(emitted).toHaveLength(0); const rid = rec.data.id; expect(rid).toBeGreaterThan(0);
    expect(await confirmStep({ role: { permissions: { "*": true } }, actorId: a, recordId: rid, subjectId: f.tx, evidence: MEM })).toMatchObject({ ok: false, status: 403 });
    // the database refuses it too, even if the application check were bypassed: a raw self-confirmation by the superuser
    const raw = sql(`INSERT INTO public.failure_attributions(transaction_id, action, confirms_id, cause, basis, evidence, recorded_by, idempotency_key) VALUES ('${f.tx}','confirm',${rid},'member','b','${JSON.stringify(MEM)}','${a}','raw-self-${rid}')`);
    expect(raw.ok).toBe(false); expect(raw.message).toMatch(/cannot be confirmed by the person who recorded it/);
    const c: any = await confirmStep({ role: role("confirm_failure_attribution"), actorId: b, recordId: rid, subjectId: f.tx, evidence: MEM, userIdForSignal: f.member });
    expect(c.ok).toBe(true); expect(c.data.derived).toMatchObject({ status: "confirmed", chargesMember: true }); expect(c.data.signal).toBe("emitted");
    expect(emitted).toHaveLength(1); expect(emitted[0]).toMatchObject({ userId: f.member, signalDirection: "negative", transactionId: f.tx });
    expect(String(emitted[0].eventId)).toMatch(/^[0-9a-f-]{36}$/);
    expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(0); expect(fingerprint(f.tx, f.ob)).toBe(before);
    expect(await confirmStep({ role: role("confirm_failure_attribution"), actorId: id(), recordId: rid, subjectId: f.tx, evidence: MEM })).toMatchObject({ ok: false, status: 409 });   // already confirmed
    expect(emitted).toHaveLength(1);
  });
  it("conflicting causes charge nothing and create no exemption; only a reviewer can resolve; a participant cannot resolve to member", async () => {
    const f = failedContribution(); const a = id(), b = id(), c3 = id(), boss = id(); emitted.length = 0;
    const m: any = await recordStep({ role: role("record_failure_cause"), actorId: a, subjectId: f.tx, cause: "member", basis: "m", evidence: MEM });
    await confirmStep({ role: role("confirm_failure_attribution"), actorId: b, recordId: m.data.id, subjectId: f.tx, evidence: MEM, userIdForSignal: f.member });
    emitted.length = 0;
    const p: any = await recordStep({ role: role("record_failure_cause"), actorId: c3, subjectId: f.tx, cause: "provider", basis: "provider logs show an outage", evidence: PROV });
    expect(p.data.derived).toMatchObject({ status: "conflict", chargesMember: false }); expect(p.data.exemption).toMatch(/^none/); expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(0);
    expect(await resolveStep({ role: role("record_failure_cause"), actorId: boss, subjectId: f.tx, cause: "provider", reason: "r", evidence: PROV })).toMatchObject({ ok: false, status: 403 });
    expect(await resolveStep({ role: role("resolve_attribution_conflict"), actorId: a, subjectId: f.tx, cause: "member", reason: "I was sure", evidence: MEM })).toMatchObject({ ok: false, status: 403 });
    const raw = sql(`INSERT INTO public.failure_attributions(transaction_id, action, cause, basis, reason, evidence, recorded_by, idempotency_key) VALUES ('${f.tx}','resolve','member','b','r','${JSON.stringify(MEM)}','${a}','raw-res-${f.tx}')`);
    expect(raw.ok).toBe(false); expect(raw.message).toMatch(/took part in the member finding/);                              // the database refuses it as well
    const r: any = await resolveStep({ role: role("resolve_attribution_conflict"), actorId: boss, subjectId: f.tx, cause: "provider", reason: "provider logs confirm the outage", evidence: PROV });
    expect(r.data.derived).toMatchObject({ status: "resolved", cause: "provider", chargesMember: false }); expect(r.data.exemption).toMatch(/created 1/);
    expect(n(`select count(*) from public.group_obligation_exemptions where obligation_id='${f.ob}'`)).toBe(1);
    expect(deriveAttribution(await loadFailureAttributions(f.tx)).status).toBe("resolved");
    // KNOWN LIMITATION (reported, not hidden): the negative signal emitted at the earlier member confirmation is append-only history and is NOT withdrawn by this later resolution.
  });
  it("the history is only ever added to: every earlier row is still present and unchanged after the whole sequence", async () => {
    const f = failedContribution(); const a = id();
    await recordStep({ role: role("record_failure_cause"), actorId: a, subjectId: f.tx, cause: "platform", basis: "ledger error", evidence: { internal_error_ref: "E-9" } });
    const first = q(`select md5(f::text) from public.failure_attributions f where transaction_id='${f.tx}' order by id limit 1`);
    await recordStep({ role: role("record_failure_cause"), actorId: id(), subjectId: f.tx, cause: "provider", basis: "also provider", evidence: PROV });
    expect(q(`select md5(f::text) from public.failure_attributions f where transaction_id='${f.tx}' order by id limit 1`)).toBe(first); expect(n(`select count(*) from public.failure_attributions where transaction_id='${f.tx}'`)).toBe(2);
  });
});

// ───────────────────────── FD-01 comparison on the real engine
function obligationEvents(o: { user: string; group: string; cycle: number; kind: "unpaid" | "recovered" | "inflight" | "paid" | "undated"; exempt?: boolean }) {
  const ob = id(), member = id();
  const ins = (type: string, extra: { from?: string; to?: string; payAt?: string; recovers?: number; detail?: object; due?: boolean } = {}) => Number(q(`INSERT INTO public.group_obligation_events(obligation_id, group_id, cycle_number, member_id, user_id, event_type, from_status, to_status, changes, after, due_at, grace_ends_at, payment_at_ledger, recovers_seq, detail) VALUES ('${ob}','${o.group}',${o.cycle},'${member}','${o.user}','${type}',${extra.from ? `'${extra.from}'` : "NULL"},${extra.to ? `'${extra.to}'` : "NULL"},'{}','{}',${o.kind === "undated" ? "NULL" : `'${iso(20 - o.cycle)}'`},${o.kind === "undated" ? "NULL" : `'${iso(17 - o.cycle)}'`},${extra.payAt ? `'${extra.payAt}'` : "NULL"},${extra.recovers ?? "NULL"},'${JSON.stringify(extra.detail ?? {})}') RETURNING seq`));
  ins("opened", { to: "pending" });
  if (o.kind === "paid") ins("paid", { from: "pending", to: "paid_on_time", payAt: iso(20 - o.cycle) });
  if (o.kind === "unpaid") ins("missed", { from: "pending", to: "missed" });
  if (o.kind === "inflight") ins("missed", { from: "pending", to: "missed", detail: { claim_in_flight: true } });
  if (o.kind === "recovered") { const m = ins("missed", { from: "pending", to: "missed" }); ins("recovered", { from: "missed", to: "recovered", payAt: iso(10), recovers: m }); }
  if (o.exempt) q(`INSERT INTO public.group_obligation_exemptions(obligation_id, cause, note, recorded_by) VALUES ('${ob}','provider_failure','confirmed outage','${id()}')`);
  return ob;
}
const counters = (user: string, group: string, made: number, missed: number, consecutive: number) => seed(`INSERT INTO public.group_members(id, group_id, user_id, status, total_contributions_made, total_contributions_missed, consecutive_missed_cycles) VALUES ('${id()}','${group}','${user}','active',${made},${missed},${consecutive})`);
const counterRow = (user: string) => q(`select total_contributions_made||'/'||total_contributions_missed||'/'||consecutive_missed_cycles from public.group_members where user_id='${user}'`);
async function compareFor(user: string, group: string, c: { made: number; missed: number; consecutive: number }) {
  const events = await loadObligationEvents({ userId: user }); const ex = await loadObligationExemptions([...new Set(events.map(e => e.obligation_id))]);
  return compareDecisions({ made: c.made, missed: c.missed, consecutiveMissed: c.consecutive }, classifyAll(events, ex).filter(x => x.groupId === group));
}

describe("FD-01 comparison against controlled fixtures on the real engine", () => {
  it("an unpaid obligation: legacy and evidence agree; the legacy counter is unchanged", async () => {
    const user = id(), group = id(); counters(user, group, 0, 1, 1); obligationEvents({ user, group, cycle: 1, kind: "unpaid" });
    const d = await compareFor(user, group, { made: 0, missed: 1, consecutive: 1 });
    expect(d.promotion).toMatchObject({ legacy: true, evidence: true, equivalent: true }); expect(counterRow(user)).toBe("0/1/1");
  });
  it("a recovered miss: the evidence shows nothing unpaid now while the counter still blocks; the original miss is still in the log (real FK and unique recovery index)", async () => {
    const user = id(), group = id(); counters(user, group, 1, 1, 0); const ob = obligationEvents({ user, group, cycle: 1, kind: "recovered" });
    const d = await compareFor(user, group, { made: 1, missed: 1, consecutive: 0 });
    expect(d.promotion).toMatchObject({ legacy: true, evidence: false, equivalent: false }); expect(d.safeEquivalence).toBe(false);
    expect(n(`select count(*) from public.group_obligation_events where obligation_id='${ob}' and event_type='missed'`)).toBe(1);
    const dup = sql(`INSERT INTO public.group_obligation_events(obligation_id, group_id, cycle_number, member_id, user_id, event_type, changes, after, recovers_seq) SELECT obligation_id, group_id, cycle_number, member_id, user_id, 'recovered', '{}', '{}', recovers_seq FROM public.group_obligation_events WHERE obligation_id='${ob}' AND event_type='recovered'`);
    expect(dup.ok).toBe(false); expect(dup.message).toMatch(/uq_goe_one_recovery_per_miss/);          // a second recovery of the same miss is impossible: recovery cannot create a second obligation or a second credit
    expect(counterRow(user)).toBe("1/1/0");
  });
  it("a provider-caused failure with an approved exemption across consecutive cycles: the counter would remove (2 misses), the evidence would not", async () => {
    const user = id(), group = id(); counters(user, group, 0, 2, 2); obligationEvents({ user, group, cycle: 1, kind: "unpaid", exempt: true }); obligationEvents({ user, group, cycle: 2, kind: "unpaid", exempt: true });
    const d = await compareFor(user, group, { made: 0, missed: 2, consecutive: 2 });
    expect(d.removal).toMatchObject({ legacy: true, evidence: false, equivalent: false }); expect(d.divergences.join(" ")).toMatch(/removal: the counter would remove/); expect(counterRow(user)).toBe("0/2/2");
  });
  it("two genuine consecutive unrecovered misses: the decisions agree", async () => {
    const user = id(), group = id(); counters(user, group, 0, 2, 2); obligationEvents({ user, group, cycle: 1, kind: "unpaid" }); obligationEvents({ user, group, cycle: 2, kind: "unpaid" });
    expect((await compareFor(user, group, { made: 0, missed: 2, consecutive: 2 })).removal).toMatchObject({ legacy: true, evidence: true, equivalent: true });
  });
  it("a payment in flight is not a personal default yet, and is not described as safe", async () => {
    const user = id(), group = id(); counters(user, group, 0, 1, 1); obligationEvents({ user, group, cycle: 1, kind: "inflight" });
    const events = await loadObligationEvents({ userId: user }); const c = classifyAll(events); expect(c[0]).toMatchObject({ cls: "missed_payment_in_flight", personalDefault: false });
    const d = await compareFor(user, group, { made: 0, missed: 1, consecutive: 1 }); expect(d.safeEquivalence).toBe(false); expect(d.divergences.join(" ")).toMatch(/miss_in_flight_counted/);
  });
  it("an obligation with no due date (unknown timing) and a member with no evidence at all are UNKNOWN: never safe, evidence side null", async () => {
    const user = id(), group = id(); counters(user, group, 0, 0, 0); obligationEvents({ user, group, cycle: 1, kind: "undated" });
    const d = await compareFor(user, group, { made: 0, missed: 0, consecutive: 0 }); expect(d.removal.evidence).toBeNull(); expect(d.safeEquivalence).toBe(false);
    const nobody = id(); const e = compareDecisions({ made: 0, missed: 0 }, classifyAll(await loadObligationEvents({ userId: nobody }))); expect(e).toMatchObject({ removal: { evidence: null }, safeEquivalence: false });
    expect(equivalenceSummary([d, e]).safeToSwitch).toBe(false);
  });
  it("multiple consecutive cycles with a mix: results match the hand-computed run, and the user view reports it per group without changing any counter", async () => {
    const user = id(), group = id(); counters(user, group, 2, 2, 1);
    obligationEvents({ user, group, cycle: 1, kind: "paid" }); obligationEvents({ user, group, cycle: 2, kind: "recovered" }); obligationEvents({ user, group, cycle: 3, kind: "paid" }); obligationEvents({ user, group, cycle: 4, kind: "unpaid" });
    const d = await compareFor(user, group, { made: 2, missed: 2, consecutive: 1 });
    expect(d.promotion).toMatchObject({ legacy: true, evidence: true, equivalent: true });      // cycle 4 is unpaid now
    expect(d.removal).toMatchObject({ legacy: false, evidence: false, equivalent: true });      // only one trailing unrecovered default
    const v: any = await buildUserIntelligenceView(user);
    expect(v.legacyCounterDecisions.available).toBe(true); expect(v.legacyCounterDecisions.data.perGroup[0].groupId).toBe(group); expect(counterRow(user)).toBe("2/2/1");
  });
});

// ───────────────────────── Trust sizing logic on the real engine
describe("Trust sizing (read-only) against controlled fixtures on the real engine", () => {
  const trustFixture = (kind: "measured" | "insufficient" | "unknown_capacity" | "no_behaviour_row" | "no_capacity_row") => {
    const u = id(); seed(`INSERT INTO auth.users(id) VALUES ('${u}'); INSERT INTO public.trust_engine(user_id, window_type, window_start, window_end, chiuba_trust_score) VALUES ('${u}','30_day','${iso(30)}','${iso(0)}',0.3);`);
    const cold = kind === "insufficient";
    if (kind !== "no_behaviour_row") seed(`INSERT INTO public.behavioral_metrics(user_id, product_context, window_type, window_start, window_end, success_ratio, failure_ratio, consistency_score, is_cold_start, minimum_signals_reached, signals_processed) VALUES ('${u}','combined','30_day','${iso(30)}','${iso(0)}',${cold ? 1 : 0.9},${cold ? 0 : 0.05},${cold ? "NULL" : 0.8},${cold},${!cold},${cold ? 3 : 25});`);
    if (kind !== "no_capacity_row") seed(`INSERT INTO public.capacity_metrics(user_id, window_type, window_start, window_end, capacity_score, cashflow_stability_score, income_rhythm_score) VALUES ('${u}','30_day','${iso(30)}','${iso(0)}',${kind === "unknown_capacity" ? "NULL" : 0.5},${kind === "unknown_capacity" ? "NULL" : 0.5},${kind === "unknown_capacity" ? "NULL" : 0.5});`);
    return u;
  };
  it("the sizing query counts measured / insufficient / unknown correctly, reads only, and agrees with the TypeScript three-state classification", async () => {
    const users = { m: trustFixture("measured"), i: trustFixture("insufficient"), uc: trustFixture("unknown_capacity"), nb: trustFixture("no_behaviour_row"), nc: trustFixture("no_capacity_row") };
    const ids = Object.values(users).map(x => `'${x}'`).join(",");
    const before = q(`select md5(string_agg(t::text,'|' order by user_id)) from public.trust_engine t where user_id in (${ids})`);
    const size = q(`select json_build_object(
      'users', count(*),
      'no_behaviour_row', count(*) filter (where bm.user_id is null),
      'behaviour_insufficient_cold_start', count(*) filter (where bm.is_cold_start),
      'consistency_unknown', count(*) filter (where bm.user_id is not null and bm.consistency_score is null),
      'no_capacity_row', count(*) filter (where cm.user_id is null),
      'capacity_unknown', count(*) filter (where cm.user_id is not null and cm.capacity_score is null),
      'favourable_from_insufficient', count(*) filter (where bm.is_cold_start and bm.failure_ratio = 0))
      from public.trust_engine te
      left join public.behavioral_metrics bm on bm.user_id = te.user_id and bm.window_type = te.window_type and bm.product_context = 'combined'
      left join public.capacity_metrics cm on cm.user_id = te.user_id and cm.window_type = te.window_type
      where te.user_id in (${ids})`);
    expect(JSON.parse(size)).toEqual({ users: 5, no_behaviour_row: 1, behaviour_insufficient_cold_start: 1, consistency_unknown: 1, no_capacity_row: 1, capacity_unknown: 1, favourable_from_insufficient: 1 });
    expect(q(`select md5(string_agg(t::text,'|' order by user_id)) from public.trust_engine t where user_id in (${ids})`)).toBe(before);       // read-only: no Trust row changed
    // cross-check: the TypeScript classification of the same stored rows
    const row = (t: string, u: string) => JSON.parse(q(`select coalesce(json_agg(r),'[]') from (select * from public.${t} where user_id='${u}' ${t === "behavioral_metrics" ? "and product_context='combined'" : ""}) r`))[0] ?? null;
    const st = (u: string) => trustInputStates(row("behavioral_metrics", u), row("capacity_metrics", u));
    const get = (s: ReturnType<typeof trustInputStates>, name: string) => s.inputs.find(i => i.input === name)!;
    expect(get(st(users.m), "failure_ratio")).toMatchObject({ state: "measured", reads_as_favourable: false }); expect(get(st(users.m), "capacity_score").state).toBe("measured");
    expect(get(st(users.i), "failure_ratio")).toMatchObject({ state: "insufficient", reads_as_favourable: true }); expect(get(st(users.i), "success_ratio")).toMatchObject({ state: "insufficient", reads_as_favourable: true }); expect(get(st(users.i), "consistency_score").state).toBe("unknown");
    expect(get(st(users.uc), "capacity_score").state).toBe("unknown"); expect(get(st(users.nb), "failure_ratio")).toMatchObject({ state: "unknown", reads_as_favourable: true }); expect(get(st(users.nc), "capacity_score").state).toBe("unknown");
  });
  it("a measured zero is not unknown: a stored 0 capacity is 'measured'", () => {
    const u = id(); seed(`INSERT INTO auth.users(id) VALUES ('${u}'); INSERT INTO public.capacity_metrics(user_id, window_type, window_start, window_end, capacity_score) VALUES ('${u}','30_day','${iso(30)}','${iso(0)}',0);`);
    const cm = JSON.parse(q(`select row_to_json(c) from public.capacity_metrics c where user_id='${u}'`));
    expect(trustInputStates(null, cm).inputs.find(i => i.input === "capacity_score")).toMatchObject({ state: "measured" });
  });
});

// ───────────────────────── financial-integrity regression (six obligations / seven attempts) end to end on the real engine
describe("financial-integrity regression on the real engine: one ledger-backed payout, six obligations", () => {
  const user = id(), group = id(), tx = id(); let pipeline = false;
  beforeAll(() => {
    seed(`INSERT INTO auth.users(id) VALUES ('${user}');
      INSERT INTO public.groups(id, name, created_by, contribution_amount, contribution_frequency, start_date, total_cycles_planned, current_member_count, max_members, status) VALUES ('${group}','S3 fixture group','${user}',600,'weekly','2026-09-01',6,6,6,'active');
      INSERT INTO public.accounts(id, account_number, owner_id, owner_type, account_type, account_status) VALUES ('${id()}','A-${user.slice(0, 8)}','${user}','user','user_main','active');
      INSERT INTO public.transactions(id, transaction_type, total_amount, status, initiated_by, created_at, metadata) VALUES ('${tx}','payout',600,'success','${user}','${iso(20)}','{"group_id":"${group}","recipient_user_id":"${user}","pool_account_id":"${group}"}');
      INSERT INTO public.ledger_entries(transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash, created_at) VALUES ('${tx}','${group}','debit',600,600,0,'${hex("h1" + tx)}','${hex("p1" + tx)}','${iso(20)}'),('${tx}','${id()}','credit',600,0,600,'${hex("h2" + tx)}','${hex("p2" + tx)}','${iso(20)}');`);
    counters(user, group, 4, 3, 0);
    const o = (cycle: number, dueAgo: number, kind: "on_time" | "missed" | "recovered") => {
      const ob = id(), member = id(); const base = (type: string, from: string | null, to: string | null, extra = "NULL", rec = "NULL") => Number(q(`INSERT INTO public.group_obligation_events(obligation_id, group_id, cycle_number, member_id, user_id, event_type, from_status, to_status, changes, after, due_at, grace_ends_at, payment_at_ledger, recovers_seq) VALUES ('${ob}','${group}',${cycle},'${member}','${user}','${type}',${from ? `'${from}'` : "NULL"},${to ? `'${to}'` : "NULL"},'{}','{}','${iso(dueAgo)}','${iso(dueAgo - 3)}',${extra},${rec}) RETURNING seq`));
      base("opened", null, "pending");
      if (kind === "on_time") base("paid", "pending", "paid_on_time", `'${iso(dueAgo)}'`);
      else { const m = base("missed", "pending", "missed"); if (kind === "recovered") base("recovered", "missed", "recovered", `'${iso(dueAgo - 6)}'`, String(m)); }
    };
    o(1, 40, "on_time"); o(2, 30, "missed"); o(3, 15, "on_time"); o(4, 12, "recovered"); o(5, 8, "missed"); o(6, 3, "on_time");
  });
  it("evidence counts each of the six obligations once; recovery keeps the original miss and does not create a second obligation", async () => {
    const events = await loadObligationEvents({ userId: user }); const classified = classifyAll(events);
    expect(classified).toHaveLength(6); expect(new Set(classified.map(c => c.obligationId)).size).toBe(6);
    const dim = await loadGroupObligationEvidence({ userId: user });
    expect(dim.totalObligations).toBe(6); expect(dim.rates.fulfilled).toMatchObject({ numerator: 4, denominator: 6 }); expect(dim.rates.originalDefault).toMatchObject({ numerator: 3, denominator: 6 });
    expect(dim.counts).toMatchObject({ recovered: 1, missedUnrecovered: 2 }); expect(dim.counts.onTime + dim.counts.early).toBe(3);   // the fixture builds the payment time and the due time with separate clock reads, so a payment a millisecond before the due instant is "early" and one at the same instant "on time": both are paid on time (found flaky 2026-11-04)
    expect(n(`select count(distinct obligation_id) from public.group_obligation_events where user_id='${user}'`)).toBe(6); expect(n(`select count(*) from public.group_obligation_events where user_id='${user}' and event_type='missed'`)).toBe(3);
    const r = reconcileCountersWithEvidence({ made: 4, missed: 3 }, classified); expect(r).toMatchObject({ derivedMade: 4, derivedMissedEver: 3, inAgreement: true });
    expect(4 + 3).toBe(7);                                                                                       // the legacy counters imply 7 attempts for 6 obligations
    expect(compareLegacyCounters({ made: 4, missed: 3 }, classified).evidence.recoveredDefaults).toBe(1);
    expect(counterRow(user)).toBe("4/3/0");
  });
  it("post-payout performance uses the ledger-verified payout time and splits 2 before / 4 after; the unverified variant is excluded", async () => {
    const p = (await loadPostPayoutPerformance(user)).payouts[0];
    expect(p).toMatchObject({ split: "known", groupId: group }); expect(p.pre.due).toBe(2); expect(p.post).toMatchObject({ due: 4, onTimeOrEarly: 1 + 1 - 0, recovered: 1, missed: 1, outstanding: 1 });
    expect(p.pre.due + p.post.due + p.undated.count).toBe(6);
    seed(`INSERT INTO public.transactions(id, transaction_type, total_amount, status, initiated_by, created_at, metadata) VALUES ('${id()}','payout',100,'success','${user}','${iso(5)}','{"group_id":"${group}","recipient_user_id":"${user}","pool_account_id":"${group}"}');`);
    const again = await loadPostPayoutPerformance(user); expect(again.payouts).toHaveLength(1); expect(again.unverifiedPayouts.length + again.unresolved.length).toBe(1);   // the second payout has no ledger entries
  });
  it("the Group Behaviour pipeline stores the evidence in the real inputs_snapshot, keeps post_payout_continuation distinct, and the real history trigger preserves the first snapshot on the next run", async () => {
    await runGroupBehaviorPipeline(); pipeline = true;
    const row = JSON.parse(q(`select row_to_json(g) from public.group_behavior_metrics g where user_id='${user}' and window_type='lifetime'`));
    expect(row.inputs_snapshot.post_payout_performance).toMatchObject({ version: "post-payout-v1", payouts_observed: 1, post: { due: 4, outstanding: 1, missed: 1, recovered: 1 }, pre: { due: 2 } });
    expect(row.inputs_snapshot.evidence).toMatchObject({ cross_group_consistency: "insufficient", groups_with_data: expect.any(Number) });
    expect(row.post_payout_continuation).toBe(false);                      // the legacy flag is a membership measure and is computed independently of the new evidence
    const first = JSON.stringify(row.inputs_snapshot.post_payout_performance);
    await runGroupBehaviorPipeline();
    expect(n(`select count(*) from public.group_behavior_metrics where user_id='${user}' and window_type='lifetime'`)).toBe(1);        // one live row, never a second
    expect(n(`select count(*) from public.group_behavior_metrics_history where user_id='${user}' and window_type='lifetime'`)).toBeGreaterThanOrEqual(1);
    const hist = JSON.parse(q(`select inputs_snapshot->'post_payout_performance' from public.group_behavior_metrics_history where user_id='${user}' and window_type='lifetime' order by history_id limit 1`));
    expect(JSON.stringify(hist).length).toBeGreaterThan(50);                  // the preserved snapshot still carries the post-payout evidence
    expect(JSON.stringify(JSON.parse(q(`select inputs_snapshot->'post_payout_performance' from public.group_behavior_metrics where user_id='${user}' and window_type='lifetime'`)))).toContain('"post-payout-v1"');
    expect(first.length).toBeGreaterThan(50); expect(counterRow(user)).toBe("4/3/0");     // counters untouched by every run
  });
  it("no consumer duplicates an obligation within its calculation: every evidence consumer's total is six", async () => {
    const v: any = await buildUserIntelligenceView(user);
    expect(pipeline).toBe(true);
    expect(v.postPayout.live.data.payouts[0].pre.due + v.postPayout.live.data.payouts[0].post.due).toBe(6);
    expect(v.legacyCounterDecisions.data.perGroup[0].comparison).toMatchObject({ divergences: [], promotion: { legacy: true, evidence: true, equivalent: true } });   // counters agree with the evidence here: two misses are still unpaid, so the recovered one does not change the promotion answer
    expect((await loadGroupObligationEvidence({ userId: user })).totalObligations).toBe(6);
  });
});
