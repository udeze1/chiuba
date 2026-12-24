import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B workstream 1: the shared BATCH loader and the four newly connected consumers (removal, ranking, Group Behaviour, Group Health). ISOLATED: the two readers are mocked so the
// number and shape of reads can be counted; the real classifier and resolver run.
const calls = { events: [] as any[], exemptions: [] as string[][] };
let eventRows: any[] = []; let failEvents = false; let failExemptions = false;
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/obligationClassification", async () => {
  const actual = await vi.importActual<any>("../../src/lib/obligationClassification");
  return { ...actual, loadObligationEvents: async (f: any) => { calls.events.push(f); if (failEvents) throw new Error("boom"); return eventRows; } };
});
vi.mock("../../src/lib/obligationExemptions", async () => ({ loadObligationExemptions: async (ids: string[]) => { calls.exemptions.push(ids); if (failExemptions) throw new Error("boom"); return []; } }));
import { assessObligationsBatch, effectiveCountersFor, effectiveCountersFromResolved, decideFromResolved, memberKey, RESOLVER_SWITCH_ENV } from "../../src/lib/obligationAssessment";
import { resolveObligations } from "../../src/lib/obligationResolver";
import { classifyAll } from "../../src/lib/obligationClassification";

let seq = 0; const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const ev = (o: any) => { const { dueAgo = 30, ...r } = o; return { seq: ++seq, group_id: "g1", member_id: "m", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3), payment_at_ledger: null, transaction_id: null, recovers_seq: null, occurred_at: ago(dueAgo), detail: null, ...r }; };
const member = (user: string, kinds: ("on_time" | "missed" | "recovered")[], group = "g1") => kinds.flatMap((k, i) => {
  const base = { obligation_id: `${group}-${user}-${i}`, cycle_number: i + 1, dueAgo: 100 - i * 10, user_id: user, member_id: `m-${user}`, group_id: group };
  const o = ev({ ...base, event_type: "opened", to_status: "pending" });
  if (k === "on_time") return [o, ev({ ...base, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(base.dueAgo) })];
  const m = ev({ ...base, event_type: "missed", from_status: "pending", to_status: "missed" });
  return k === "missed" ? [o, m] : [o, m, ev({ ...base, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(base.dueAgo - 6), recovers_seq: m.seq })];
});
beforeEach(() => { calls.events.length = 0; calls.exemptions.length = 0; eventRows = []; failEvents = false; failExemptions = false; vi.restoreAllMocks(); });

describe("batch loader: no N+1, one source per member, all-or-nothing on failure", () => {
  it("50 members in a group cost exactly ONE evidence read and ONE exemption read", async () => {
    const users = Array.from({ length: 50 }, (_, i) => `u${i}`); eventRows = users.flatMap(u => member(u, ["on_time", "on_time", "on_time"]));
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map(users.map(u => [memberKey("g1", u), { made: 3, missed: 0 }])));
    expect(calls.events.length).toBe(1); expect(calls.exemptions.length).toBe(1); expect(out.size).toBe(50);
    for (const r of out.values()) { expect(r.source).toBe("evidence"); expect(r.obligations!.total).toBe(3); }
  });
  it("each member is resolved from its OWN slice: a recovered miss in one member never leaks into another", async () => {
    eventRows = [...member("a", ["on_time", "on_time", "recovered"]), ...member("b", ["on_time", "on_time", "on_time"])];
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "a"), { made: 3, missed: 1 }], [memberKey("g1", "b"), { made: 3, missed: 0 }]]));
    expect(out.get("g1:a")!.obligations).toMatchObject({ originalDefaults: 1, recovered: 1, total: 3 }); expect(out.get("g1:b")!.obligations).toMatchObject({ originalDefaults: 0, total: 3 });
  });
  it("a member with no evidence rows is counters (or unavailable), never 'clean'", async () => {
    eventRows = member("a", ["on_time", "on_time", "on_time"]);
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "new"), { made: 0, missed: 0 }]]));
    expect(out.get("g1:new")!.source).toBe("counters"); expect(out.get("g1:new")!.obligations).toBeNull();
    const none = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "n2"), null as any]]));
    expect(none.get("g1:n2")!.source).toBe("unavailable");
  });
  it("evidence-log read failure: EVERY member falls back (counters), none gets a partial evidence answer", async () => {
    failEvents = true; const users = ["a", "b", "c"];
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map(users.map(u => [memberKey("g1", u), { made: 2, missed: 1 }])));
    for (const r of out.values()) { expect(r.source).toBe("counters"); expect(r.reason).toMatch(/evidence_unavailable/); }
  });
  it("exemption read failure: the evidence is NOT used at all (an exemption-less read is never trusted)", async () => {
    eventRows = member("a", ["on_time", "on_time", "on_time"]); failExemptions = true;
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "a"), { made: 3, missed: 0 }]]));
    expect(out.get("g1:a")!.source).toBe("counters");
  });
  it("a scope is mandatory: it can never read the whole log", async () => { await expect(assessObligationsBatch({}, new Map())).rejects.toThrow(/scope/); });
  it("duplicated event rows are counted once", async () => {
    const rows = member("a", ["on_time", "on_time", "recovered"]); eventRows = [...rows, ...rows];
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "a"), { made: 3, missed: 1 }]]));
    expect(out.get("g1:a")!.obligations!.total).toBe(3);
  });
  it("counters holding more misses than the evidence win (the miss history is never lost)", async () => {
    eventRows = member("a", ["on_time", "on_time", "on_time"]);
    const out = await assessObligationsBatch({ groupId: "g1" }, new Map([[memberKey("g1", "a"), { made: 3, missed: 2 }]]));
    expect(out.get("g1:a")!.source).toBe("counters");
  });
});

describe("effectiveCountersFor: the one call a consumer makes", () => {
  const legacy = () => new Map([[memberKey("g1", "a"), { made: 3, missed: 1, consecutiveMissed: 1 }]]);
  it("switch OFF and not observing: returns null and reads NOTHING", async () => {
    expect(await effectiveCountersFor("ranking", { groupId: "g1" }, legacy(), {})).toBeNull(); expect(calls.events.length).toBe(0);
  });
  it("observe only: reads, logs one summary line, returns null (consumer keeps legacy)", async () => {
    eventRows = member("a", ["on_time", "on_time", "recovered"]); const log = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await effectiveCountersFor("ranking", { groupId: "g1" }, legacy(), { OBLIGATION_RESOLVER_OBSERVE: "true" })).toBeNull();
    expect(calls.events.length).toBe(1); expect(log).toHaveBeenCalledTimes(1); expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ evt: "obligation_resolver_batch", consumer: "ranking", active: false, wouldChange: 1 });
  });
  it("switch ON for ONE consumer: that consumer gets evidence counters; another consumer's switch stays off", async () => {
    eventRows = member("a", ["on_time", "on_time", "recovered"]); const env = { [RESOLVER_SWITCH_ENV.group_health]: "true" };
    const e = await effectiveCountersFor("group_health", { groupId: "g1" }, legacy(), env);
    expect(e!.get("g1:a")).toMatchObject({ made: 3, missed: 0, consecutiveMissed: 0, source: "evidence" });   // recovered = made once; no longer a current miss
    expect(await effectiveCountersFor("ranking", { groupId: "g1" }, legacy(), env)).toBeNull();
  });
  it("switch ON but the read fails: null (legacy), never a throw", async () => {
    failEvents = true; const e = await effectiveCountersFor("removal", { groupId: "g1", userId: "a" }, legacy(), { OBLIGATION_RESOLVER_REMOVAL: "true" });
    expect(e!.get("g1:a")).toMatchObject({ made: 3, missed: 1, source: "counters" });
  });
  it("effective counters never turn Unknown into favourable: unavailable keeps the legacy numbers", () => {
    const r = resolveObligations({ counters: null, evidence: null }); expect(effectiveCountersFromResolved(r, { made: 0, missed: 0 })).toMatchObject({ made: 0, missed: 0, source: "unavailable" });
  });
  it("a recovered miss counts as made ONCE (unique obligation) and the original miss stays visible in the resolver", () => {
    const r = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: classifyAll(member("a", ["on_time", "on_time", "recovered"])) });
    expect(effectiveCountersFromResolved(r, { made: 3, missed: 1 })).toMatchObject({ made: 3, missed: 0 }); expect(r.obligations!.originalDefaults).toBe(1);
  });
  it("removal: the evidence run counts only UNRECOVERED personal defaults in a row (a recovered one breaks it); a legacy streak of 2 may not remove", () => {
    const rec = resolveObligations({ counters: { made: 2, missed: 2, consecutiveMissed: 2 }, evidence: classifyAll(member("a", ["on_time", "on_time", "recovered", "missed"])) });
    expect(effectiveCountersFromResolved(rec, { made: 2, missed: 2, consecutiveMissed: 2 }).consecutiveMissed).toBe(1);
    const two = resolveObligations({ counters: { made: 2, missed: 2, consecutiveMissed: 2 }, evidence: classifyAll(member("a", ["on_time", "on_time", "missed", "missed"])) });
    expect(effectiveCountersFromResolved(two, { made: 2, missed: 2, consecutiveMissed: 2 }).consecutiveMissed).toBe(2);
  });
});

describe("D3: repeated unresolved defaults flag stronger review (no new number)", () => {
  it("0/1 unresolved: no flag; 2 or more distinct unresolved: flag; recovered and exempt ones never count", () => {
    const mk = (kinds: any[], ex: any[] = []) => decideFromResolved("early_payout", resolveObligations({ counters: { made: kinds.filter(k => k !== "missed").length, missed: kinds.filter(k => k !== "on_time").length }, evidence: classifyAll(member("a", kinds), ex) }));
    expect((mk(["on_time", "on_time", "recovered"]).detail as any).strongerReview).toBe(false);
    expect((mk(["on_time", "on_time", "missed"]).detail as any).strongerReview).toBe(false);
    const two = mk(["on_time", "on_time", "missed", "missed"]); expect((two.detail as any).strongerReview).toBe(true); expect(two.decision).toBe("yes"); expect((two.detail as any).unrecoveredNow).toBe(2);
    const exempt = mk(["on_time", "on_time", "missed", "missed"], [{ obligation_id: "g1-a-2", cause: "provider_failure", note: "n", recorded_at: ago(1) }]);
    expect((exempt.detail as any).strongerReview).toBe(false); expect((exempt.detail as any).unrecoveredNow).toBe(1);
  });
});

describe("the four consumer call paths (source-level, switches OFF by default)", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("removal, ranking (3 sites), Group Behaviour and Group Health each call effectiveCountersFor with their OWN consumer name, and keep the legacy expression as the fallback", () => {
    expect(src("lib/groupCycles.ts")).toContain('effectiveCountersFor("removal"'); expect(src("lib/groupCycles.ts")).toContain("let removalCount = newMissCount;");
    expect((src("lib/rules.ts").match(/effectiveCountersFor\("ranking"/g) ?? []).length).toBe(1);
    expect((src("lib/payoutEngine.ts").match(/effectiveCountersFor\("ranking"/g) ?? []).length).toBe(2);
    expect(src("lib/groupBehavior.ts")).toContain('effectiveCountersFor("group_behavior"'); expect(src("lib/groupBehavior.ts")).toContain(": memberships;");
    expect(src("lib/groupHealth.ts")).toContain('effectiveCountersFor("group_health"'); expect(src("lib/groupHealth.ts")).toContain("let groupMade = group.total_contributions_made ?? 0");
  });
  it("no consumer reads the resolver, classifier or evidence loaders directly", () => {
    for (const f of ["lib/groupCycles.ts", "lib/groupBehavior.ts", "lib/groupHealth.ts"]) expect(/["']\.\/obligationResolver["']|["']\.\/obligationClassification["']|["']\.\/obligationExemptions["']/.test(src(f)), f).toBe(false);
  });
  it("no environment template enables a switch", () => {
    for (const f of ["../../.env.example", "../../../.env.example"]) { const p = path.join(__dirname, f); if (fs.existsSync(p)) expect(/OBLIGATION_RESOLVER_[A-Z_]+=true/.test(fs.readFileSync(p, "utf8")), f).toBe(false); }
  });
});
