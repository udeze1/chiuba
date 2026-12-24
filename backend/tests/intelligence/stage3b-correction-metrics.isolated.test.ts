import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B F: the current behavioural metrics recognise a valid correction (an overturned member finding stops counting as current member conduct) while the original signal and finding stay.
// ISOLATED (scripted database). The route and the real-engine behaviour are in localdb/stage3b-http.localdb.test.ts.
let attributionRows: any[] = []; let correctionRows: any[] = []; let failAttributions = false; let queries = 0;
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => ({
  select: () => { queries++; const chain: any = { _t: t, eq: () => chain, in: (_k: string, ids: any[]) => ({ order: async () => ({ data: correctionRows.filter(c => ids.includes(c.attribution_id)), error: null }), then: (ok: any, bad: any) => Promise.resolve(failAttributions ? { data: null, error: { message: "boom" } } : { data: attributionRows.filter(r => ids.includes(r.transaction_id)), error: null }).then(ok, bad) }) }; return chain; },
}) } }));
import { memberFindingSignalSubject, MEMBER_FINDING_SIGNAL_RULE_IDS, isAdministrativeOutcomeRule } from "../../src/lib/administrativeOutcomes";
import { loadOverturnedTransactionIds } from "../../src/lib/attributionCorrections";
import { RULES } from "../../src/lib/signals";

const EV = { independent_fact: "x", fact_source: "y" };
const rec = (id: number, tx: string): any => ({ id, transaction_id: tx, subject_type: "transaction", action: "record", cause: "member", basis: "b", evidence: EV, recorded_by: "A", recorded_at: "2026-11-01T10:00:00Z" });
const conf = (id: number, of: number, tx: string): any => ({ id, transaction_id: tx, subject_type: "transaction", action: "confirm", confirms_id: of, cause: "member", basis: "c", evidence: EV, recorded_by: "B", recorded_at: "2026-11-01T11:00:00Z" });
const wd = (id: number, aid: number): any => ({ id, attribution_id: aid, kind: "withdrawn", reason: "appeal upheld", recorded_by: "C", recorded_at: "2026-11-02T10:00:00Z" });
beforeEach(() => { attributionRows = []; correctionRows = []; failAttributions = false; queries = 0; });

describe("the signal -> finding link", () => {
  it("the withheld rule ids are the real RULES constants (pinned)", () => {
    expect([...MEMBER_FINDING_SIGNAL_RULE_IDS].sort()).toEqual([RULES.TRANSFER_FAILED, RULES.ADMIN_ACCOUNT_FROZEN, RULES.ADMIN_RISK_FLAG_CREATED].sort());
    for (const id of MEMBER_FINDING_SIGNAL_RULE_IDS) expect(isAdministrativeOutcomeRule(id)).toBe(false);   // disjoint from the D7 administrative outcomes
  });
  it("a member-finding signal row maps to its subject through the idempotency key; others map to null", () => {
    expect(memberFindingSignalSubject({ rule_id: RULES.TRANSFER_FAILED, idempotency_key: "tx-1:rule:user-1" })).toBe("tx-1");
    expect(memberFindingSignalSubject({ rule_id: RULES.TRANSFER_FAILED, idempotency_key: null })).toBeNull();
    expect(memberFindingSignalSubject({ rule_id: RULES.ADMIN_KYC_APPROVED, idempotency_key: "tx-1:r:u" })).toBeNull();
    expect(memberFindingSignalSubject({ rule_id: null, idempotency_key: "tx-1:r:u" })).toBeNull();
  });
});

describe("overturned findings", () => {
  it("a confirmed member finding that was WITHDRAWN is overturned; a confirmed one that was not is not; an unconfirmed one is not", async () => {
    attributionRows = [rec(1, "t1"), conf(2, 1, "t1"), rec(3, "t2"), conf(4, 3, "t2"), rec(5, "t3")]; correctionRows = [wd(1, 1)];
    expect([...await loadOverturnedTransactionIds(["t1", "t2", "t3"])]).toEqual(["t1"]);
  });
  it("a correction pointing at the confirm row also overturns it", async () => {
    attributionRows = [rec(1, "t1"), conf(2, 1, "t1")]; correctionRows = [wd(1, 2)]; expect(await loadOverturnedTransactionIds(["t1"])).toEqual(new Set(["t1"]));
  });
  it("no corrections -> nothing overturned, and no extra work beyond the two reads", async () => {
    attributionRows = [rec(1, "t1"), conf(2, 1, "t1")]; expect((await loadOverturnedTransactionIds(["t1"])).size).toBe(0);
  });
  it("many subjects are read in chunks of 100 (not one query per subject)", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `t${i}`); await loadOverturnedTransactionIds(ids); expect(queries).toBeLessThanOrEqual(3 * 2);   // 3 chunks x (attributions + corrections lookup)
  });
  it("a failed read returns an EMPTY set: the signal then counts exactly as it did before corrections existed (never silently more favourable than the evidence supports)", async () => {
    attributionRows = [rec(1, "t1"), conf(2, 1, "t1")]; correctionRows = [wd(1, 1)]; failAttributions = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {}); expect((await loadOverturnedTransactionIds(["t1"])).size).toBe(0); expect(err).toHaveBeenCalled();
  });
  it("the original finding rows are not modified by reading the effective state", async () => {
    attributionRows = [rec(1, "t1"), conf(2, 1, "t1")]; correctionRows = [wd(1, 1)]; const snap = JSON.stringify([attributionRows, correctionRows]);
    await loadOverturnedTransactionIds(["t1"]); expect(JSON.stringify([attributionRows, correctionRows])).toBe(snap);
  });
});

describe("source guards: how the metrics use it", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("metrics excludes (never deletes) an overturned finding's signal and still excludes the administrative outcomes; the import is lazy (no cycle)", () => {
    const m = src("lib/metrics.ts"); expect(m).toContain("memberFindingSignalSubject(r)"); expect(m).toContain('await import("./attributionCorrections")'); expect(m).toContain("overturned.has(t)"); expect(m).toContain("isAdministrativeOutcomeRule(r.rule_id)");
    expect(/\.from\("behavioral_signals"\)[^;]*\.(delete|update)\(/.test(m)).toBe(false);
  });
  it("no positive signal is emitted by corrections, and the correction route exists behind the admin guard with the explicit key", () => {
    expect(/emitSignal/.test(src("lib/attributionCorrections.ts").replace(/\/\/.*$/gm, ""))).toBe(false);
    const a = src("routes/admin.ts"); expect(a).toContain('router.post("/failure-attributions/:attributionId/correct"'); expect(a).toContain("correctStep({ role: req.adminRole");
    expect(src("lib/attributionCorrections.ts")).toContain("hasExplicitPermission(p.role, CORRECTION_PERMISSION)");
  });
});
