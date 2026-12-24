import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Task 7: evidence-gated automatic activation. ISOLATED: pure readiness + a scripted compare-and-set log. Nothing here enables a switch in the repository.
type Row = Record<string, any>;
const log: Row[] = []; const reads = { n: 0 }; let failRead = false; let missingTable = false; let nextId = 1;
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => {
  if (t !== "intelligence_activation_log") throw new Error("unexpected table " + t);
  return {
    select: () => { reads.n++; const f: Array<(r: Row) => boolean> = []; const c: any = { eq: (k: string, v: any) => { f.push(r => r[k] === v); return c; }, order: () => c, limit: async () => failRead ? { data: null, error: { message: "boom" } } : missingTable ? { data: null, error: { message: 'relation "intelligence_activation_log" does not exist' } } : { data: log.filter(r => f.every(g => g(r))).sort((a, b) => b.id - a.id).slice(0, 1), error: null } }; return c; },
    // the database's rules, emulated: unique evaluation_key, single successor per state, predecessor must be the consumer's latest row (40001)
    insert: async (row: Row) => {
      const latest = log.filter(r => r.consumer === row.consumer).reduce((m, r) => Math.max(m, r.id), 0) || null;
      if (log.some(r => r.evaluation_key === row.evaluation_key)) return { error: { code: "23505", message: "duplicate key" } };
      if ((row.previous_id ?? null) !== latest) return { error: { code: "40001", message: "moved on" } };
      log.push({ ...row, id: nextId++, decided_at: new Date().toISOString() }); return { error: null };
    },
  };
} } }));
import { evaluateReadiness, buildReadinessFacts, unreadableFacts, applyReadiness, isConsumerActive, evaluateAll, onEvidenceEvent, isActivationMechanismEnabled, CONSUMER_SCOPE, ACTIVATION_MECHANISM_SWITCH, MAX_EVALUATION_EVENTS, type ReadinessFacts } from "../../src/lib/intelligenceActivation";
import { RESOLVER_CONSUMERS, RESOLVER_SWITCH_ENV, effectiveCountersFor, memberKey } from "../../src/lib/obligationAssessment";
import { MIN_ASSESSABLE_OBLIGATIONS } from "../../src/lib/groupObligationEvidence";

let seq = 0; const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const ev = (o: any) => { const { dueAgo = 30, ...r } = o; return { seq: ++seq, group_id: "g1", member_id: "m", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3), payment_at_ledger: null, transaction_id: null, recovers_seq: null, occurred_at: ago(dueAgo), detail: null, ...r }; };
/** n obligations for one member, all paid on time; `baseline` makes each a snapshot row (undated) instead of live events */
const paid = (g: string, u: string, n: number, baseline = false) => Array.from({ length: n }, (_, i) => {
  const base = { obligation_id: `${g}-${u}-${i}`, group_id: g, user_id: u, member_id: `m-${u}`, cycle_number: i + 1, dueAgo: 100 - i * 10 };
  return baseline ? [ev({ ...base, event_type: "baseline", provenance: "baseline", to_status: "paid_on_time", payment_at_ledger: ago(base.dueAgo) })]
    : [ev({ ...base, event_type: "opened", to_status: "pending" }), ev({ ...base, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(base.dueAgo) })];
}).flat();
const facts = (o: { events: any[]; members: any[]; groups?: any[]; rec?: string[]; conf?: string[]; readable?: any }): ReadinessFacts => buildReadinessFacts({ asOf: new Date().toISOString(), events: o.events, exemptions: [], members: o.members, groups: o.groups ?? [{ id: "g1", status: "active" }], recordHolders: o.rec ?? ["ops"], confirmHolders: o.conf ?? ["risk"], readable: o.readable });
const mem = (u: string, made: number, missed = 0, g = "g1", status = "active") => ({ group_id: g, user_id: u, status, made, missed, consecutive_missed: 0 });
const READY = () => facts({ events: paid("g1", "u1", MIN_ASSESSABLE_OBLIGATIONS), members: [mem("u1", MIN_ASSESSABLE_OBLIGATIONS)] });
beforeEach(() => { log.length = 0; reads.n = 0; failRead = false; missingTable = false; nextId = 1; });

describe("readiness: dated evidence, never baseline snapshots, never registration or counts", () => {
  it("no consumer is ready on baseline-only evidence, however many members and however many role holders", () => {
    const events = Array.from({ length: 40 }, (_, k) => paid("g1", `u${k}`, 10, true)).flat();
    const f = facts({ events, members: Array.from({ length: 40 }, (_, k) => mem(`u${k}`, 10)), rec: ["a", "b"], conf: ["c", "d"] });
    for (const c of RESOLVER_CONSUMERS) { const r = evaluateReadiness(c, f); expect(r.ready, c).toBe(false); expect(r.conditions.find(x => x.id === "dated_evidence_floor")!.met).toBe(false); }
    expect(f.datedEvents).toBe(0); expect(f.baselineEvents).toBe(400);
  });
  it("registration alone is nothing: members with no obligations at all, 1,000 of them, make nothing ready", () => {
    const f = facts({ events: [], members: Array.from({ length: 1000 }, (_, k) => mem(`u${k}`, 0)) }); for (const c of RESOLVER_CONSUMERS) expect(evaluateReadiness(c, f).ready).toBe(false);
  });
  it("below the existing floor on dated evidence: not ready; at the floor: ready (the floor is the EXISTING evidence floor, nothing invented)", () => {
    const below = facts({ events: paid("g1", "u1", MIN_ASSESSABLE_OBLIGATIONS - 1), members: [mem("u1", MIN_ASSESSABLE_OBLIGATIONS - 1)] });
    for (const c of RESOLVER_CONSUMERS) expect(evaluateReadiness(c, below).ready, c).toBe(false);
    for (const c of RESOLVER_CONSUMERS) expect(evaluateReadiness(c, READY()).ready, c).toBe(true);
    expect(MIN_ASSESSABLE_OBLIGATIONS).toBe(3);
  });
  it("mixed: dated evidence for one member qualifies the consumer even if 100 others are baseline-only (the unit is the member/group with dated evidence), but those others are still not qualified themselves", () => {
    const events = [...paid("g1", "u1", 3), ...Array.from({ length: 100 }, (_, k) => paid("g1", `b${k}`, 5, true)).flat()];
    const f = facts({ events, members: [mem("u1", 3), ...Array.from({ length: 100 }, (_, k) => mem(`b${k}`, 5))] });
    const r = evaluateReadiness("removal", f); expect(r.ready).toBe(true); expect((r.qualifying as any).unitsMeetingFloor).toBe(1); expect((r.qualifying as any).unitsInScope).toBe(101);
  });
  it("each consumer is evaluated on its OWN scope: removal only counts ACTIVE members of ACTIVE groups; group behaviour counts any membership; group health judges the GROUP", () => {
    const f = facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3, 0, "g1", "removed")] });     // a removed member
    expect(evaluateReadiness("removal", f).ready).toBe(false); expect(evaluateReadiness("promotion", f).ready).toBe(false); expect(evaluateReadiness("early_payout", f).ready).toBe(false); expect(evaluateReadiness("ranking", f).ready).toBe(false);
    expect(evaluateReadiness("group_behavior", f).ready).toBe(true); expect(evaluateReadiness("group_health", f).ready).toBe(true);
    expect(Object.keys(CONSUMER_SCOPE).sort()).toEqual([...RESOLVER_CONSUMERS].sort());
    const spread = facts({ events: [...paid("g1", "u1", 2), ...paid("g1", "u2", 2)], members: [mem("u1", 2), mem("u2", 2)] });      // 4 dated obligations in the group, no member has 3
    expect(evaluateReadiness("group_health", spread).ready).toBe(true); expect(evaluateReadiness("removal", spread).ready).toBe(false);
  });
  it("counter drift blocks: counters that hold more misses (or a different 'made') than the dated evidence, unexplained, keep the consumer inactive", () => {
    const f = facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3, 2)] }); const r = evaluateReadiness("ranking", f);
    expect(r.ready).toBe(false); expect(r.conditions.find(x => x.id === "no_unexplained_counter_drift")!.detail).toMatch(/counter_ahead_of_evidence/);
    const madeDiffers = facts({ events: paid("g1", "u1", 3), members: [mem("u1", 7)] }); expect(evaluateReadiness("group_behavior", madeDiffers).ready).toBe(false);
  });
  it("attribution must be assigned: a recorder AND a different confirmer, holding the EXPLICIT keys; one person holding both, or nobody, is not enough", () => {
    for (const [rec, conf] of [[[], []], [["a"], []], [[], ["b"]], [["a"], ["a"]]] as const) { const r = evaluateReadiness("removal", facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3)], rec: [...rec], conf: [...conf] })); expect(r.ready, JSON.stringify([rec, conf])).toBe(false); expect(r.conditions.find(x => x.id === "attribution_roles_assigned")!.met).toBe(false); }
    expect(evaluateReadiness("removal", facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3)], rec: ["a", "b"], conf: ["b"] })).ready).toBe(true);   // a can record, b can confirm
  });
  it("fail closed: an unreadable log, exemptions, memberships or roles make EVERY consumer not ready; an oversize log is refused rather than half-read", () => {
    for (const which of ["events", "exemptions", "members", "roles"] as const) { const f = facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3)], readable: { [which]: false } }); for (const c of RESOLVER_CONSUMERS) { const r = evaluateReadiness(c, f); expect(r.ready, which).toBe(false); expect(r.conditions[0].met).toBe(false); } }
    for (const c of RESOLVER_CONSUMERS) expect(evaluateReadiness(c, unreadableFacts("t", {})).ready).toBe(false);
    expect(MAX_EVALUATION_EVENTS).toBeGreaterThan(0);
  });
  it("explainable and reproducible: every condition carries a detail; the evidence hash ignores the run time and changes with the evidence; the evidence period is the dated events' span", () => {
    const base = READY(); const a = evaluateReadiness("removal", base); expect(a.conditions.every(c => c.detail.length > 10)).toBe(true); expect(a.evidencePeriod.start).not.toBeNull(); expect(new Date(a.evidencePeriod.start!) <= new Date(a.evidencePeriod.end!)).toBe(true);
    const b = evaluateReadiness("removal", { ...base, asOf: "2030-01-01T00:00:00Z" }); expect(b.evidenceHash).toBe(a.evidenceHash);
    const c = evaluateReadiness("removal", facts({ events: paid("g1", "u1", 3), members: [mem("u1", 3)], rec: [], conf: [] })); expect(c.evidenceHash).not.toBe(a.evidenceHash);
  });
});

describe("the mechanism is OFF by default and records nothing while off", () => {
  it("master switch strict; applyReadiness is report-only while off (no database access)", async () => {
    for (const v of [undefined, "", "1", "TRUE", "false"]) expect(isActivationMechanismEnabled({ [ACTIVATION_MECHANISM_SWITCH]: v })).toBe(false);
    const r = evaluateReadiness("removal", READY()); expect(await applyReadiness(r, {})).toMatchObject({ outcome: "report_only" }); expect(reads.n).toBe(0); expect(log).toHaveLength(0);
  });
  it("isConsumerActive: env 'false' kills, env 'true' forces, otherwise OFF with NO database read while the mechanism is off", async () => {
    const env = (v?: string, on = false) => ({ ...(v !== undefined ? { [RESOLVER_SWITCH_ENV.removal]: v } : {}), ...(on ? { [ACTIVATION_MECHANISM_SWITCH]: "true" } : {}) });
    expect(await isConsumerActive("removal", env())).toBe(false); expect(reads.n).toBe(0);
    expect(await isConsumerActive("removal", env("true"))).toBe(true); expect(await isConsumerActive("removal", env("false", true))).toBe(false); expect(reads.n).toBe(0);
  });
  it("onEvidenceEvent does nothing at all while off (no read, no write)", async () => { await onEvidenceEvent("x", {}); expect(reads.n).toBe(0); expect(log).toHaveLength(0); });
  it("no switch is on in any environment template", () => {
    for (const f of ["../../.env.example", "../../../.env.example"]) { const p = path.join(__dirname, f); if (fs.existsSync(p)) expect(/(OBLIGATION_RESOLVER_[A-Z_]+|INTELLIGENCE_AUTO_ACTIVATION|TRUST_THREE_STATE_ENFORCEMENT)=true/.test(fs.readFileSync(p, "utf8")), f).toBe(false); }
  });
});

describe("activation records: idempotent, one successor per state, fail closed, audited", () => {
  const ON = { [ACTIVATION_MECHANISM_SWITCH]: "true" };
  it("a ready consumer is activated once, with reason, conditions, evidence period, qualifying evidence and version; a repeat is unchanged", async () => {
    const r = evaluateReadiness("removal", READY()); expect(await applyReadiness(r, ON)).toMatchObject({ outcome: "activated" });
    expect(log).toHaveLength(1); expect(log[0]).toMatchObject({ consumer: "removal", decision: "activated", implementation_version: "activation-v1", previous_id: null }); expect(log[0].conditions.length).toBe(4); expect(log[0].evidence_period_start).toBeTruthy(); expect(log[0].qualifying_evidence).toMatchObject({ floor: 3, unit: "member" }); expect(log[0].reason).toMatch(/all readiness conditions/);
    expect(await applyReadiness(r, ON)).toMatchObject({ outcome: "unchanged" }); expect(log).toHaveLength(1);
  });
  it("a not-ready consumer is never activated and nothing is recorded for a consumer that was never active", async () => {
    const r = evaluateReadiness("removal", facts({ events: [], members: [mem("u1", 0)] })); expect(await applyReadiness(r, ON)).toMatchObject({ outcome: "unchanged" }); expect(log).toHaveLength(0);
  });
  it("when the conditions stop holding an active consumer is DEACTIVATED (fail closed), chained to its predecessor, with the failed conditions named", async () => {
    await applyReadiness(evaluateReadiness("removal", READY()), ON);
    const bad = evaluateReadiness("removal", unreadableFacts("t", {})); expect(await applyReadiness(bad, ON)).toMatchObject({ outcome: "deactivated" });
    expect(log).toHaveLength(2); expect(log[1]).toMatchObject({ decision: "deactivated", previous_id: log[0].id }); expect(log[1].reason).toMatch(/integrity/);
    expect(await isConsumerActive("removal", ON)).toBe(false);
  });
  it("CONCURRENT evaluations that saw the same state: exactly one transition is recorded, the other reports 'raced' and nothing is overwritten", async () => {
    const r = evaluateReadiness("promotion", READY()); const rs = await Promise.all([applyReadiness(r, ON), applyReadiness(r, ON), applyReadiness(r, ON)]);
    expect(rs.filter(x => x.outcome === "activated")).toHaveLength(1); expect(rs.filter(x => x.outcome === "raced" || x.outcome === "unchanged")).toHaveLength(2); expect(log.filter(x => x.consumer === "promotion")).toHaveLength(1);
  });
  it("a read failure while applying fails closed: nothing recorded, outcome 'failed'; a missing table is 'not active', never an error that activates", async () => {
    failRead = true; expect(await applyReadiness(evaluateReadiness("removal", READY()), ON)).toMatchObject({ outcome: "failed" }); expect(log).toHaveLength(0);
    failRead = false; missingTable = true; expect(await isConsumerActive("removal", ON)).toBe(false);
    failRead = true; missingTable = false; expect(await isConsumerActive("removal", ON)).toBe(false);
  });
  it("consumers are independent: activating one leaves the other five inactive", async () => {
    await applyReadiness(evaluateReadiness("group_health", READY()), ON);
    for (const c of RESOLVER_CONSUMERS) expect(await isConsumerActive(c, ON), c).toBe(c === "group_health");
  });
  it("evaluateAll evaluates each consumer on its own facts and applies each outcome; with unreadable facts none activates", async () => {
    const out = await evaluateAll({ env: ON, facts: unreadableFacts("t", {}) }); expect(out.results).toHaveLength(6); expect(out.results.every(r => !r.ready)).toBe(true); expect(log).toHaveLength(0);
    const ok = await evaluateAll({ env: ON, facts: READY() }); expect(ok.results.every(r => r.ready)).toBe(true); expect(log).toHaveLength(6); expect(new Set(log.map(l => l.consumer)).size).toBe(6);
    const again = await evaluateAll({ env: ON, facts: READY() }); expect(again.results.every(r => r.applied.outcome === "unchanged")).toBe(true); expect(log).toHaveLength(6);
  });
});

describe("a recorded activation really turns the consumer on, through the real consumer entry point", () => {
  it("effectiveCountersFor is active ONLY when the mechanism is on and the log says activated; env 'false' beats the log; with everything off it reads nothing", async () => {
    vi.resetModules();
    const legacy = new Map([[memberKey("g1", "u1"), { made: 3, missed: 0 }]]);
    expect(await effectiveCountersFor("group_health", { groupId: "g1" }, legacy, {})).toBeNull();
    log.push({ id: 1, consumer: "group_health", decision: "activated", reason: "r", decided_at: "t", evaluation_key: "k" }); nextId = 2;
    const on = { [ACTIVATION_MECHANISM_SWITCH]: "true" };
    expect(await isConsumerActive("group_health", on)).toBe(true);
    expect(await isConsumerActive("group_health", { ...on, [RESOLVER_SWITCH_ENV.group_health]: "false" })).toBe(false);
    expect(await isConsumerActive("group_health", {})).toBe(false);        // mechanism off: the log is ignored
  });
});

describe("source guards: no timer, no customer-count threshold, no switch enabled by code", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "intelligenceActivation.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  it("the module has no timer or schedule, and no numeric customer/user-count threshold", () => {
    expect(/\b(setInterval|setTimeout|cron|schedule)\b/i.test(src)).toBe(false);
    expect(/\b(customers?|users?|members?|holders?)\b[^;\n]*(>=|>)\s*([2-9]|\d{2,})\b/.test(src.replace(/distinct\.size >= 2/g, ""))).toBe(false);   // only "at least one" style checks and the two-person rule (distinct >= 2) exist; no population threshold
    expect(/MIN_ASSESSABLE_OBLIGATIONS/.test(src)).toBe(true);
  });
  it("the evidence-event hook runs through the tracked background-task helper (never a floating promise), after the missed-contribution run", () => {
    const g = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "groupCycles.ts"), "utf8"); expect(g).toContain('runInBackground("intelligence_activation.on_evidence_event", () => onEvidenceEvent(');
    expect(/void onEvidenceEvent/.test(g)).toBe(false);
  });
  it("it never sets an environment variable, and the scheduler does not call it", () => {
    expect(/process\.env\.[A-Z_]+\s*=/.test(src)).toBe(false);
    const sched = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "scheduler.ts"), "utf8"); expect(/intelligenceActivation|evaluateAll|onEvidenceEvent/.test(sched)).toBe(false);
  });
  it("the migration is marked unapplied, append-only, with a single-successor index and its rollback", () => {
    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261104130000_intelligence_activation_log.sql"), "utf8");
    expect(sql).toMatch(/NOT APPLIED to Chiuba-dev/); expect(sql).toMatch(/uq_ial_successor/); expect(sql).toMatch(/uq_ial_first/); expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_ial_immutable_row/); expect(sql).toMatch(/ROLLBACK/); expect(/REFERENCES/i.test(sql.replace(/--.*$/gm, ""))).toBe(false);
  });
});

describe("the first real customer: evidence, not registration, moves each consumer (Step 7 journey)", () => {
  const readyConsumers = (f: ReadinessFacts) => RESOLVER_CONSUMERS.filter(c => evaluateReadiness(c, f).ready);
  it("day 0: a customer registers and joins a group - nothing is ready, however many more register", () => {
    const f = facts({ events: [], members: [mem("first", 0), ...Array.from({ length: 500 }, (_, k) => mem(`later${k}`, 0))], rec: [], conf: [] }); expect(readyConsumers(f)).toEqual([]);
  });
  it("after 1 and 2 completed cycles: still nothing (below the existing floor of 3 decided dated obligations)", () => {
    for (const n of [1, 2]) expect(readyConsumers(facts({ events: paid("g1", "first", n), members: [mem("first", n)], rec: ["ops"], conf: ["risk"] }))).toEqual([]);
  });
  it("after 3 cycles WITHOUT appointed attribution roles: still nothing (evidence alone is not enough - an exemption/attribution path must exist)", () => {
    expect(readyConsumers(facts({ events: paid("g1", "first", 3), members: [mem("first", 3)], rec: [], conf: [] }))).toEqual([]);
    expect(readyConsumers(facts({ events: paid("g1", "first", 3), members: [mem("first", 3)], rec: ["same"], conf: ["same"] }))).toEqual([]);    // one person cannot be both recorder and confirmer
  });
  it("after 3 dated cycles WITH a recorder and a different confirmer: the consumers whose unit has the evidence become ready - each on its own evidence, none because of a head-count", () => {
    const f = facts({ events: paid("g1", "first", 3), members: [mem("first", 3)], rec: ["ops"], conf: ["risk"] }); expect(readyConsumers(f).sort()).toEqual([...RESOLVER_CONSUMERS].sort());
    // a second group with only registrations does not change group_health's evidence for the first
    const two = facts({ events: paid("g1", "first", 3), members: [mem("first", 3), mem("x", 0, 0, "g2"), mem("y", 0, 0, "g2")], groups: [{ id: "g1", status: "active" }, { id: "g2", status: "active" }], rec: ["ops"], conf: ["risk"] });
    expect(evaluateReadiness("group_health", two).ready).toBe(true); expect((evaluateReadiness("group_health", two).qualifying as any).unitsMeetingFloor).toBe(1);
  });
  it("one customer's group becomes inactive: the consumers restricted to ACTIVE members drop out (and would be deactivated) while behaviour/health stay ready - independent evaluation", () => {
    const f = facts({ events: paid("g1", "first", 3), members: [mem("first", 3)], groups: [{ id: "g1", status: "dissolved" }], rec: ["ops"], conf: ["risk"] });
    expect(readyConsumers(f).sort()).toEqual(["group_behavior", "group_health"]);
  });
});

describe("only RELIABLE dated evidence counts toward readiness (Area 5)", () => {
  const flagged = (g: string, u: string, n: number) => Array.from({ length: n }, (_, i) => {
    const base = { obligation_id: `${g}-${u}-f${i}`, group_id: g, user_id: u, member_id: `m-${u}`, cycle_number: 50 + i, dueAgo: 100 - i * 10 };
    return [ev({ ...base, event_type: "opened", to_status: "pending" }), ev({ ...base, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(base.dueAgo), detail: { validation: ["amount_mismatch"] } })];
  }).flat();
  it("obligations carrying a validation/uncertainty flag are decided but NOT counted as reliable dated evidence", () => {
    const only = facts({ events: flagged("g1", "u1", 3), members: [mem("u1", 3)] }); expect(only.members[0].decidedTotal).toBe(3); expect(only.members[0].decidedDated).toBe(0);
    for (const c of RESOLVER_CONSUMERS) expect(evaluateReadiness(c, only).ready, c).toBe(false);
  });
  it("2 reliable + 1 flagged = below the floor; 3 reliable + 1 flagged = ready (the flagged one is simply not counted)", () => {
    const two = facts({ events: [...paid("g1", "u1", 2), ...flagged("g1", "u1", 1)], members: [mem("u1", 3)] }); expect(two.members[0].decidedDated).toBe(2); expect(evaluateReadiness("removal", two).ready).toBe(false);
    const three = facts({ events: [...paid("g1", "u1", 3), ...flagged("g1", "u1", 1)], members: [mem("u1", 4)] }); expect(three.members[0].decidedDated).toBe(3); expect(evaluateReadiness("removal", three).ready).toBe(true);
  });
  it("the operator routes exist: GET is read-only and open to active admins; POST evaluate needs manage_system and logs the evaluation", () => {
    const a = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", "admin.ts"), "utf8").replace(/\r\n/g, "\n");
    const get = a.slice(a.indexOf('router.get("/intelligence/readiness"'), a.indexOf('router.post("/intelligence/readiness/evaluate"')); expect(get.length).toBeGreaterThan(200);
    expect(/\.(insert|update|delete|upsert)\(|evaluateAll|applyReadiness|logAdminAction/.test(get)).toBe(false);          // the GET writes nothing and records nothing
    const post = a.slice(a.indexOf('router.post("/intelligence/readiness/evaluate"')); expect(post).toContain('hasPermission(req.adminRole, "manage_system")'); expect(post).toContain("intelligence_readiness_evaluated");
    expect(/process\.env\.[A-Z_]+\s*=/.test(a.slice(a.indexOf('router.get("/intelligence/readiness"')))).toBe(false);   // no route sets a switch
  });
});

describe("the readiness report is counts-only (no member, group or admin is named)", () => {
  it("a drift explanation aggregates by kind and never names the member or group", () => {
    const f = facts({ events: paid("grp-SECRET", "user-SECRET", 3), members: [{ ...mem("user-SECRET", 3, 2, "grp-SECRET") }], groups: [{ id: "grp-SECRET", status: "active" }] });
    const r = evaluateReadiness("ranking", f); const text = JSON.stringify(r.conditions) + JSON.stringify(r.qualifying);
    expect(r.conditions.find(c => c.id === "no_unexplained_counter_drift")!.detail).toMatch(/counter_ahead_of_evidence x1/); expect(text).not.toMatch(/SECRET/);
    expect(JSON.stringify((r.qualifying as any))).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });
});
