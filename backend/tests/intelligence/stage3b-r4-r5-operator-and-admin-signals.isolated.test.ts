import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B R4 (operator identity view) and R5 (I-14 characterisation). ISOLATED (levels 1-2). R5 PINS WHAT THE CODE DOES TODAY; it endorses nothing and changes no signal.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
import { identityRecordBlock } from "../../src/lib/intelligenceEvidenceView";
import { resetAll, fakeSupabase } from "../helpers/fakeMoney";

const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("R4: the operator people view shows the explainable record first and keeps the legacy composite", () => {
  const ops = read("routes/adminOps.ts");
  const res = ops.slice(ops.indexOf('router.get("/people/:userId"'), ops.indexOf('router.get("/people/:userId/intelligence"'));
  it("financialIdentityRecord comes before the legacy financialIdentity block and the presentation note names the record as primary", () => {
    const iRec = res.indexOf("financialIdentityRecord: identityRecord"), iPres = res.indexOf("financialIdentityPresentation"), iNotice = res.indexOf("financialIdentityNotice"), iLegacy = res.indexOf("financialIdentity: {");
    expect(iRec).toBeGreaterThan(0); expect(iRec).toBeLessThan(iPres); expect(iPres).toBeLessThan(iNotice); expect(iNotice).toBeLessThan(iLegacy);
    expect(res).toContain('primary: "financialIdentityRecord", legacy: "financialIdentity"');
  });
  it("the legacy composite block, its history/evidence/traits/snapshots and its LEGACY notice are all preserved unchanged", () => {
    expect(res).toContain("financialIdentity: { current: identity.data, history: identityHistory.data ?? [], evidence: evidence.data ?? [], traits: traits.data ?? [], snapshots: snapshots.data ?? [] }");
    expect(res).toMatch(/reputation_strength and identity_class are the LEGACY composite/);
  });
  it("the record is fetched read-only through the existing builder and a failure cannot break the page", async () => {
    resetAll(); const ok: any = await identityRecordBlock("u1"); expect(ok.available).toBe(true); expect(ok.data).toMatchObject({ recordVersion: "fi-record-v1" });
    const orig = (fakeSupabase as any).from; (fakeSupabase as any).from = () => { throw new Error("down"); };
    try { expect(await identityRecordBlock("u1")).toEqual({ available: false, reason: "down" }); } finally { (fakeSupabase as any).from = orig; }
  });
  it("the record never carries identity numbers, hashes or provider references", async () => {
    resetAll(); const s = JSON.stringify(await identityRecordBlock("u1")); expect(s).not.toMatch(/bvn_hash|nin_hash|hash"/i);
  });
  it("the record is still not a decision input: no decision module reads it", () => {
    for (const f of ["lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupHealth.ts", "lib/trust.ts", "lib/groupMembership.ts"]) expect(/financialIdentityRecord|identityRecordBlock/.test(read(f)), f).toBe(false);
  });
});

describe("R5 (I-14) characterisation: the remaining administrative behaviour signals, exactly as they are today", () => {
  const admin = flat(read("routes/admin.ts")), support = flat(read("routes/support.ts"));
  const sig = (src: string, rule: string) => { const i = src.indexOf("ruleId: RULES." + rule); const j = src.indexOf(".catch(", i); return i < 0 ? "" : src.slice(Math.max(0, i - 220), j); };

  it("AML-case-cleared: +0.20, positive, 'recovery' core, intent neutral; emitted ONLY when the case is resolved as 'cleared'", () => {
    const s = sig(admin, "ADMIN_AML_CASE_CLEARED"); expect(s).toContain('signalCore: "recovery", rawSignal: 0.2, signalDirection: "positive", intentClass: "neutral"');
    expect(admin).toMatch(/if \(resolution === "cleared"\) \{[^}]{0,900}aml_case_resolved/);
  });
  it("fraud-flag-resolved: +0.15, positive, 'recovery'; emitted for EVERY resolution - the route takes only a free-text reason, so a flag resolved as a confirmed fraud emits the same positive", () => {
    const s = sig(admin, "ADMIN_FRAUD_FLAG_RESOLVED"); expect(s).toContain('signalCore: "recovery", rawSignal: 0.15, signalDirection: "positive", intentClass: "neutral"');
    const route = admin.slice(admin.indexOf('"/fraud/flags/:flagId/resolve"'), admin.indexOf("Fraud flag resolved."));
    expect(route).toContain("const { reason } = req.body as { reason: string }"); expect(route).not.toMatch(/req\.body[^;]*(resolution|outcome)/);
  });
  it("dispute-resolved: +0.10, positive, 'recovery'; emitted for ANY resolution text, including one resolved against the member", () => {
    const s = sig(admin, "ADMIN_DISPUTE_RESOLVED"); expect(s).toContain('signalCore: "recovery", rawSignal: 0.1, signalDirection: "positive", intentClass: "neutral"');
    const route = admin.slice(admin.indexOf("resolve_dispute"), admin.indexOf("Dispute resolved.")); expect(route).not.toMatch(/resolution === |outcome ===/);
  });
  it("chargeback-denied: -0.30, negative, 'reliability'; emitted only when the case is resolved 'denied' AND it has a linked ticket, against that transaction; 'refunded' and 'closed' emit nothing", () => {
    // Day 62 (OW-84a): the emission lives, unchanged in behaviour, in lib/chargebackFollowUps.ts (shared by the route, a repeat of the request and the scheduled sweep)
    const fu = read("lib/chargebackFollowUps.ts");
    const s = sig(fu, "CHARGEBACK_DENIED"); expect(s).toContain('signalCore: "reliability", rawSignal: -0.3, signalDirection: "negative", intentClass: "neutral"'); expect(s).toContain("transactionId: p.disputedTransactionId");
    expect(fu).toMatch(/if \(p\.ticketId\) \{[\s\S]{0,12000}if \(ok && p\.resolution === "denied"\) \{[\s\S]{0,400}emitSignal/);
    expect(fu).toMatch(/"refunded" and "closed" emit no signal/);
    expect(support).not.toContain("RULES.CHARGEBACK_DENIED");   // the route itself no longer emits it
  });
  it("none of the four has an antecedent negative: creating an AML case or a fraud flag, or opening a dispute or chargeback, emits no behavioural signal, so the positives raise a record that was never lowered", () => {
    for (const f of ["lib/fraud.ts", "lib/aml.ts", "lib/amlMonitoring.ts"]) { const p = path.join(SRC, f); if (fs.existsSync(p)) expect(/emitSignal\(/.test(fs.readFileSync(p, "utf8")), f).toBe(false); }
    const fraudCreate = admin.slice(admin.indexOf('"/fraud/flags"'), admin.indexOf('"/fraud/flags/:flagId/resolve"')); expect(/emitSignal\(/.test(fraudCreate)).toBe(false);
  });
  it("the metrics job counts signals by direction alone, so each of these moves the member's ratios exactly like a behavioural success or failure", () => {
    const m = read("lib/metrics.ts"); expect(m).toContain('const positive = signals.filter(s => s.signal_direction === "positive")'); expect(m).toContain("const failureRatio = negativeCount / total");
  });
  it("the earlier FD-02 removals stay removed: freeze, unfreeze, risk-flag created and resolved emit no signal", () => {
    for (const r of ["ADMIN_ACCOUNT_FROZEN", "ADMIN_ACCOUNT_UNFROZEN", "ADMIN_RISK_FLAG_CREATED", "ADMIN_RISK_FLAG_RESOLVED"]) expect(admin.includes("ruleId: RULES." + r), r).toBe(false);
  });
  it("unchanged by this task: the exact set of signal rules emitted from the two admin routes (and the chargeback follow-up module the support route uses) is the four characterised above plus the unrelated deposit signal", () => {
    const rules = [...(read("routes/admin.ts") + read("routes/support.ts") + read("lib/chargebackFollowUps.ts")).matchAll(/ruleId: RULES\.([A-Z_]+)/g)].map(m => m[1]).filter(r => /ADMIN_|CHARGEBACK/.test(r)).sort();
    expect(rules).toEqual(["ADMIN_AML_CASE_CLEARED", "ADMIN_DISPUTE_RESOLVED", "ADMIN_FRAUD_FLAG_RESOLVED", "CHARGEBACK_DENIED"]);
  });
});
