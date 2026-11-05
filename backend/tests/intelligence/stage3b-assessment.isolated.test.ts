import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Part A: the shared obligation-assessment gateway, its per-consumer switches and decisions. ISOLATED: pure functions + a fake database. Nothing here switches a consumer on.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { decideFromResolved, rateInputsFromResolved, observe, isResolverActive, isResolverObserving, assessMemberObligations, RESOLVER_CONSUMERS, RESOLVER_SWITCH_ENV, RESOLVER_OBSERVE_ENV } from "../../src/lib/obligationAssessment";
import { resolveObligations } from "../../src/lib/obligationResolver";
import { classifyAll, type ObligationEventRow } from "../../src/lib/obligationClassification";
import { hasExplicitPermission, hasPermission } from "../../src/lib/security";
import { MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT } from "../../src/config/groupSavingsConfig";

let seq = 0;
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
const ev = (o: any): ObligationEventRow => { const { dueAgo = 30, ...r } = o; return { seq: ++seq, group_id: "g1", member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3), payment_at_ledger: null, transaction_id: null, recovers_seq: null, occurred_at: ago(dueAgo), detail: null, ...r } as ObligationEventRow; };
type K = "on_time" | "missed" | "recovered" | "pending";
const ob = (id: string, cycle: number, dueAgo: number, kind: K): ObligationEventRow[] => {
  const k = { obligation_id: id, cycle_number: cycle, dueAgo }; const o = ev({ ...k, event_type: "opened", to_status: "pending" });
  if (kind === "pending") return [o];
  if (kind === "on_time") return [o, ev({ ...k, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo) })];
  const m = ev({ ...k, event_type: "missed", from_status: "pending", to_status: "missed" });
  return kind === "missed" ? [o, m] : [o, m, ev({ ...k, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(dueAgo - 6), recovers_seq: m.seq })];
};
const classified = (specs: [string, number, number, K][], ex: any[] = []) => classifyAll(specs.flatMap(([i, c, d, k]) => ob(i, c, d, k)), ex);

describe("switches: every consumer has its own, default OFF, no global switch", () => {
  it("no switch is on in an empty environment, and only the exact string 'true' turns one on", () => {
    for (const c of RESOLVER_CONSUMERS) { expect(isResolverActive(c, {})).toBe(false); for (const v of ["1", "TRUE", "yes", "on", "", " true"]) expect(isResolverActive(c, { [RESOLVER_SWITCH_ENV[c]]: v })).toBe(false); expect(isResolverActive(c, { [RESOLVER_SWITCH_ENV[c]]: "true" })).toBe(true); }
    expect(isResolverObserving({})).toBe(false); expect(isResolverObserving({ [RESOLVER_OBSERVE_ENV]: "true" })).toBe(true);
  });
  it("switches are independent: enabling one enables no other, and observation enables none", () => {
    for (const c of RESOLVER_CONSUMERS) { const env = { [RESOLVER_SWITCH_ENV[c]]: "true" }; for (const d of RESOLVER_CONSUMERS) expect(isResolverActive(d, env)).toBe(d === c); }
    for (const c of RESOLVER_CONSUMERS) expect(isResolverActive(c, { [RESOLVER_OBSERVE_ENV]: "true" })).toBe(false);
    expect(new Set(Object.values(RESOLVER_SWITCH_ENV)).size).toBe(RESOLVER_CONSUMERS.length);
  });
  it("the .env templates do not enable any switch", () => {
    for (const f of ["../../.env.example", "../../../.env.example"]) { const p = path.join(__dirname, f); if (!fs.existsSync(p)) continue; const t = fs.readFileSync(p, "utf8"); for (const v of [...Object.values(RESOLVER_SWITCH_ENV), RESOLVER_OBSERVE_ENV]) expect(new RegExp(`^${v}=true`, "m").test(t), `${f} ${v}`).toBe(false); }
  });
});

describe("early payout (D3): one recovered miss is history, a current unresolved default is not", () => {
  const three = (last: K) => classified([["a", 1, 90, "on_time"], ["b", 2, 60, "on_time"], ["c", 3, 30, last]]);
  it("evidence: a recovered miss does NOT block, and the miss is still in the record", () => {
    const r = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: three("recovered") });
    expect(r.source).toBe("evidence"); const d = decideFromResolved("early_payout", r);
    expect(d.decision).toBe("no"); expect(d.detail).toMatchObject({ recoveredHistory: 1, originalDefaults: 1, unrecoveredNow: 0 });
    expect(r.obligations!.originalDefaults).toBe(1);   // never erased
    expect(r.obligations!.total).toBe(3);               // counted once: no double count of the recovered obligation
  });
  it("the legacy counter rule would block the same member (that is the D3 change, and it is behind a switch)", () => {
    const r = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: three("recovered") });
    expect(observe("early_payout", "yes", r, {}).differs).toBe(true); expect(observe("early_payout", "yes", r, {}).active).toBe(false);
  });
  it("evidence: a CURRENT unrecovered personal default blocks", () => {
    const r = resolveObligations({ counters: { made: 2, missed: 1 }, evidence: three("missed") });
    expect(decideFromResolved("early_payout", r).decision).toBe("yes");
  });
  it("evidence: an exempted (non-personal) miss does not block, and still shows as an original default", () => {
    const ex = [{ obligation_id: "c", cause: "provider_failure", note: "n", recorded_at: ago(1) }];
    const r = resolveObligations({ counters: { made: 2, missed: 1 }, evidence: classified([["a", 1, 90, "on_time"], ["b", 2, 60, "on_time"], ["c", 3, 30, "missed"]], ex) });
    expect(decideFromResolved("early_payout", r).decision).toBe("no"); expect(r.obligations!.exemptedDefaults).toBe(1); expect(r.obligations!.originalDefaults).toBe(1);
  });
  it("fewer than the existing minimum fulfilled still blocks (no new threshold)", () => {
    const r = resolveObligations({ counters: null, evidence: classified([["a", 1, 60, "on_time"], ["b", 2, 10, "pending"]]) });
    expect(r.source).toBe("evidence"); expect(r.obligations!.fulfilled).toBe(1);
    // Stage 3B C: this restriction would be NEW (the legacy counters did not block) and rests on thin, partly undecided evidence: it is Unknown, not a new adverse decision. If the legacy rule already blocked, it stays blocked.
    expect(decideFromResolved("early_payout", r).decision).toBe("unknown"); expect(decideFromResolved("early_payout", r, { legacyAdverse: true }).decision).toBe("yes");
    expect(MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT).toBe(2);
  });
  it("new user / no evidence + no counters is Unknown and is NOT eligible", () => {
    const r = resolveObligations({ counters: null, evidence: [] }); expect(r.source).toBe("unavailable"); expect(decideFromResolved("early_payout", r).decision).toBe("yes");
    const r2 = resolveObligations({ counters: null, evidence: null }); expect(r2.source).toBe("unavailable"); expect(decideFromResolved("early_payout", r2).decision).toBe("yes");
  });
  it("counters beyond the evidence: the counters are used (a recorded miss is never lost) and the legacy rule applies", () => {
    const r = resolveObligations({ counters: { made: 5, missed: 3 }, evidence: three("recovered") });
    expect(r.source).toBe("counters"); expect(r.reason).toMatch(/evidence_incomplete/); expect(decideFromResolved("early_payout", r).decision).toBe("yes");
  });
});

describe("promotion on default: a recovered or exempt miss is not a current miss; unknown promotes nobody", () => {
  it("recovered -> no promotion; unrecovered -> promotion; counters -> lifetime rule; unavailable -> unknown", () => {
    const base = [["a", 1, 90, "on_time"], ["b", 2, 60, "on_time"]] as [string, number, number, K][];
    expect(decideFromResolved("promotion", resolveObligations({ counters: { made: 3, missed: 1 }, evidence: classified([...base, ["c", 3, 30, "recovered"]]) })).decision).toBe("no");
    expect(decideFromResolved("promotion", resolveObligations({ counters: { made: 2, missed: 1 }, evidence: classified([...base, ["c", 3, 30, "missed"]]) })).decision).toBe("yes");
    expect(decideFromResolved("promotion", resolveObligations({ counters: { made: 0, missed: 1 }, evidence: null })).decision).toBe("yes");
    expect(decideFromResolved("promotion", resolveObligations({ counters: null, evidence: null })).decision).toBe("unknown");
  });
});

describe("removal: consecutive UNRECOVERED personal defaults; recovery breaks the run", () => {
  it("two unrecovered in a row remove; a recovered one does not count; unknown removes nobody", () => {
    const b = [["a", 1, 120, "on_time"], ["b", 2, 90, "on_time"]] as [string, number, number, K][];
    expect(decideFromResolved("removal", resolveObligations({ counters: { made: 2, missed: 2 }, evidence: classified([...b, ["c", 3, 60, "missed"], ["d", 4, 30, "missed"]]) })).decision).toBe("yes");
    expect(decideFromResolved("removal", resolveObligations({ counters: { made: 2, missed: 2 }, evidence: classified([...b, ["c", 3, 60, "recovered"], ["d", 4, 30, "missed"]]) })).decision).toBe("no");
    expect(decideFromResolved("removal", resolveObligations({ counters: null, evidence: null })).decision).toBe("unknown");
  });
});

describe("D4: unique-obligation denominator", () => {
  it("evidence counts a recovered obligation ONCE; the counters imply two attempts for it", () => {
    const r = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: classified([["a", 1, 90, "on_time"], ["b", 2, 60, "on_time"], ["c", 3, 30, "recovered"]]) });
    const ev = rateInputsFromResolved(r); expect(ev).toMatchObject({ source: "evidence", numerator: 3, denominator: 3, denominatorKind: "unique_obligations" });
    const legacy = rateInputsFromResolved(resolveObligations({ counters: { made: 3, missed: 1 }, evidence: null }));
    expect(legacy).toMatchObject({ source: "counters", denominator: 4, denominatorKind: "attempts_may_double_count" });
  });
  it("unavailable is unknown, never zero or perfect", () => {
    const u = rateInputsFromResolved(resolveObligations({ counters: null, evidence: null }));
    expect(u).toMatchObject({ numerator: null, denominator: null, unknown: true });
  });
  it("below the evidence floor the evidence rate is flagged unknown, not favourable", () => {
    const r = resolveObligations({ counters: null, evidence: classified([["a", 1, 60, "on_time"], ["b", 2, 30, "on_time"], ["c", 3, 10, "pending"]]) });
    expect(r.source).toBe("evidence"); expect(rateInputsFromResolved(r).unknown).toBe(true);
  });
});

describe("one source, no double counting, no stale state", () => {
  it("exactly one of evidence / counters / unavailable, and duplicated evidence rows are counted once", () => {
    const rows = [...ob("a", 1, 90, "on_time"), ...ob("b", 2, 60, "on_time"), ...ob("c", 3, 30, "recovered")];
    const once = classifyAll(rows); const twice = [...once, ...once];
    const a = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: once }), b = resolveObligations({ counters: { made: 3, missed: 1 }, evidence: twice });
    expect(b.obligations).toEqual(a.obligations); expect(["evidence", "counters", "unavailable"]).toContain(a.source);
    expect(a.informational.counters).toEqual({ made: 3, missed: 1 });   // counters shown for comparison only, never added in
  });
  it("assessMemberObligations never throws: with no readable log it falls back to counters, or to unavailable (not 'clean')", async () => {
    const withC = await assessMemberObligations({ userId: "u-none", groupId: "g-none", counters: { made: 1, missed: 0 } });
    expect(["counters", "evidence"]).toContain(withC.source);
    const none = await assessMemberObligations({ userId: "u-none", groupId: "g-none", counters: null });
    expect(none.source).toBe("unavailable"); expect(none.answers.anyDefaultEver).toBeNull();
  });
  it("source-level: the gateway does not cache (no module state), and consumers never import the resolver directly", () => {
    const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
    const g = read("lib/obligationAssessment.ts"); expect(/^(const|let|var) \w+ = new (Map|WeakMap|Set)/m.test(g)).toBe(false); expect(/\b(setInterval|setTimeout)\b/.test(g)).toBe(false); expect(/^(let|var) /m.test(g)).toBe(false);
    for (const f of ["lib/rules.ts", "lib/payoutEngine.ts"]) { const s = read(f); expect(s).toContain('"./obligationAssessment"'); expect(/["']\.\/obligationResolver["']|["']\.\/obligationClassification["']|["']\.\/groupObligationEvidence["']/.test(s), f).toBe(false); }
  });
  it("source-level: with every switch off the early-payout rule is still the legacy expression", () => {
    const s = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "rules.ts"), "utf8");
    expect(s).toContain("let blockEarly = made < MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT || missed > 0;");
    expect(s).toContain('if (groupId && (earlyActive || isResolverObserving()))');
  });
});

describe("R2/D1: explicit permissions are never satisfied by a wildcard", () => {
  const wild = { permissions: { "*": true } }, all = { permissions: { all: true } }, holder = { permissions: { confirm_failure_attribution: true } };
  it("wildcard roles fail the explicit check but pass the ordinary one", () => {
    for (const k of ["record_failure_cause", "confirm_failure_attribution", "resolve_attribution_conflict"]) { expect(hasExplicitPermission(wild, k)).toBe(false); expect(hasExplicitPermission(all, k)).toBe(false); expect(hasPermission(wild, k)).toBe(true); }
    expect(hasExplicitPermission(holder, "confirm_failure_attribution")).toBe(true); expect(hasExplicitPermission(holder, "resolve_attribution_conflict")).toBe(false);
    expect(hasExplicitPermission({ permissions: { confirm_failure_attribution: "true" as any } }, "confirm_failure_attribution")).toBe(false);   // exactly true
    expect(hasExplicitPermission(null, "confirm_failure_attribution")).toBe(false);
  });
});
