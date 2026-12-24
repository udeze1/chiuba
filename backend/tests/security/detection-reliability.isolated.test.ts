import { describe, it, expect, vi, beforeEach } from "vitest";

// W44 detection reliability. REAL: lib/detectorFailure.ts, lib/strReconciliation.ts, the idempotent generateStr in lib/compliance.ts. SIMULATED: the database (a small fake), the audit writer, the operations alert. Nothing is filed, sent or scheduled.
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ cases: [] as Row[], strs: [] as Row[], audits: [] as Row[], alerts: [] as Row[], auditThrows: false, alertReaches: true, strInsertFails: false, casesUnreadable: false }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    let op = "select"; let payload: Row = {}; const f: ((r: Row) => boolean)[] = []; let lim = Infinity;
    const table = () => (t === "aml_cases" ? h.cases : h.strs);
    const b: Record<string, unknown> = {};
    b.select = () => b; b.insert = (p: Row) => { op = "insert"; payload = p; return b; };
    b.eq = (c: string, v: unknown) => { f.push(r => r[c] === v); return b; }; b.in = (c: string, vs: unknown[]) => { f.push(r => vs.includes(r[c])); return b; };
    b.gte = (c: string, v: number) => { f.push(r => Number(r[c]) >= v); return b; }; b.order = () => b; b.limit = (n: number) => { lim = n; return b; };
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(() => {
      if (op === "insert") { if (h.strInsertFails) return { data: null, error: { message: "insert failed" } }; table().push({ id: `str-${table().length + 1}`, ...payload }); return { data: null, error: null }; }
      if (t === "aml_cases" && h.casesUnreadable) return { data: null, error: { message: "unreadable" } };
      return { data: table().filter(r => f.every(x => x(r))).slice(0, lim), error: null };
    }).then(res, rej);
    return b;
  };
  return { supabase: { from } };
});
vi.mock("../../src/lib/audit", () => ({ recordAudit: async (a: Row) => { if (h.auditThrows) throw new Error("audit down"); h.audits.push({ action: a.action, entityId: a.entityId, metadata: a.metadata, subjectUserId: a.subjectUserId }); } }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (t: string, p: Row) => { h.alerts.push({ t, p }); return { recipientCount: 1, failedCount: 0, reachedAnyone: h.alertReaches }; } }));
import { recordDetectorFailure, resetDetectorFailureState, DETECTOR_ALERT_WINDOW_MS } from "../../src/lib/detectorFailure";
import { reconcileMissingStrDrafts } from "../../src/lib/strReconciliation";
import { generateStr } from "../../src/lib/compliance";

beforeEach(() => { h.cases.length = 0; h.strs.length = 0; h.audits.length = 0; h.alerts.length = 0; h.auditThrows = false; h.alertReaches = true; h.strInsertFails = false; h.casesUnreadable = false; resetDetectorFailureState(); vi.spyOn(console, "error").mockImplementation(() => undefined); });
const kase = (id: string, over: Row = {}) => ({ id, user_id: "u1", case_status: "open", priority: 4, reason: "Auto-detected: velocity_breach", linked_risk_score: 80, metadata: { auto_escalated: true, patterns: "velocity_breach", evidence: ["e1"], detections: [{ pattern: "velocity_breach" }] }, ...over });

describe("detector failures are durable, throttled and free of customer detail in the page", () => {
  it("writes an audit row per failure (customer id, stage, short error) and pages once", async () => {
    await recordDetectorFailure("fraud_check", "u1", new Error("boom")); expect(h.audits).toHaveLength(1); expect(h.audits[0]).toMatchObject({ action: "fraud_detection_failed", entityId: "u1", metadata: { stage: "fraud_check", error: "boom" } });
    expect(h.alerts).toHaveLength(1); expect(JSON.stringify(h.alerts[0])).not.toContain("u1"); expect(JSON.stringify(h.alerts[0])).toContain("fraud:fraud_check");
  });
  it("a burst is many audit rows but ONE page per stage per window, then pages again with the missed count", async () => {
    const t0 = 1_000_000; for (let i = 0; i < 5; i++) await recordDetectorFailure("fraud_check", `u${i}`, new Error("x"), t0 + i); expect(h.audits).toHaveLength(5); expect(h.alerts).toHaveLength(1);
    await recordDetectorFailure("fraud_check", "u9", new Error("x"), t0 + DETECTOR_ALERT_WINDOW_MS + 1); expect(h.alerts).toHaveLength(2); expect(JSON.stringify(h.alerts[1])).toContain("4 more");
    await recordDetectorFailure("aml_case_write", "u1", new Error("x"), t0 + 10); expect(h.alerts).toHaveLength(3);   // another stage is its own page
  });
  it("a failing audit write still pages, and a failing page never throws", async () => {
    h.auditThrows = true; await expect(recordDetectorFailure("fraud_check", "u1", new Error("x"))).resolves.toBeUndefined(); expect(h.alerts).toHaveLength(1);
  });
  it("the error text is truncated (no long payloads in the trail)", async () => { await recordDetectorFailure("fraud_check", "u1", new Error("y".repeat(1000))); expect(String((h.audits[0].metadata as Row).error).length).toBe(200); });
});

describe("a page that reaches nobody (W45)", () => {
  it("does not start the quiet window: the next failure pages again, and the undelivered page is audited", async () => {
    h.alertReaches = false; await recordDetectorFailure("fraud_check", "u1", new Error("x"), 1_000); await recordDetectorFailure("fraud_check", "u1", new Error("x"), 2_000);
    expect(h.alerts).toHaveLength(2); expect(h.audits.filter(a => a.action === "fraud_detection_alert_undelivered")).toHaveLength(2);
    h.alertReaches = true; await recordDetectorFailure("fraud_check", "u1", new Error("x"), 3_000); expect(h.alerts).toHaveLength(3);
    await recordDetectorFailure("fraud_check", "u1", new Error("x"), 4_000); expect(h.alerts).toHaveLength(3);   // delivered: quiet window now applies
  });
});

describe("generateStr is idempotent per AML case", () => {
  const input = { userId: "u1", amlCaseId: "c1", reason: "r", patterns: ["p"], evidence: ["e"], riskScore: 80 };
  it("a second call for the same case writes nothing and audits the suppression; a different case drafts", async () => {
    await generateStr(input); await generateStr(input); expect(h.strs).toHaveLength(1); expect(h.audits.some(a => a.action === "str_duplicate_suppressed")).toBe(true);
    await generateStr({ ...input, amlCaseId: "c2" }); expect(h.strs).toHaveLength(2);
  });
  it("a dismissed or submitted draft still counts (it was a decision, not a gap)", async () => { h.strs.push({ id: "old", risk_reference_id: "c1", status: "dismissed" }); await generateStr(input); expect(h.strs).toHaveLength(1); });
  it("a failed draft whose page reached nobody leaves a durable 'undelivered' trace", async () => {
    h.alertReaches = false; h.strInsertFails = true; await generateStr(input); await new Promise(r => setTimeout(r, 20)); expect(h.audits.some(a => a.action === "str_generation_alert_undelivered")).toBe(true);
  });
  it("a failed draft is recorded and the next call may draft again", async () => {
    h.strInsertFails = true; await generateStr(input); expect(h.strs).toHaveLength(0); expect(h.audits.some(a => a.action === "str_generation_failed")).toBe(true); await new Promise(r => setTimeout(r, 20)); expect(h.alerts).toHaveLength(1);
    h.strInsertFails = false; await generateStr(input); expect(h.strs).toHaveLength(1);
  });
});

describe("missed STR draft reconciliation", () => {
  it("finds an undecided auto-escalated critical case with no draft and re-drafts it against THAT case, keeping the case evidence", async () => {
    h.cases.push(kase("c1")); const r = await reconcileMissingStrDrafts();
    expect(r).toMatchObject({ checked: 1, missing: ["c1"], redraftAttempted: ["c1"] }); expect(h.strs).toHaveLength(1); expect(h.strs[0]).toMatchObject({ risk_reference_id: "c1", user_id: "u1", status: "draft" });
    expect(h.cases[0]).toEqual(kase("c1")); expect(h.audits.map(a => a.action)).toContain("str_draft_reconciled");
  });
  it("is idempotent: running again creates nothing", async () => { h.cases.push(kase("c1")); await reconcileMissingStrDrafts(); const r = await reconcileMissingStrDrafts(); expect(r.missing).toEqual([]); expect(h.strs).toHaveLength(1); });
  it("a case that already has any draft (even dismissed) is not missing", async () => { h.cases.push(kase("c1")); h.strs.push({ id: "s", risk_reference_id: "c1", status: "dismissed" }); expect((await reconcileMissingStrDrafts()).missing).toEqual([]); });
  it("never touches decided cases, lower priority cases or cases not auto-escalated", async () => {
    h.cases.push(kase("closed", { case_status: "closed" }), kase("p3", { priority: 3 }), kase("manual", { metadata: { patterns: "x" } })); const r = await reconcileMissingStrDrafts(); expect(r.missing).toEqual([]); expect(h.strs).toHaveLength(0);
  });
  it("a case a person has DECIDED (any non-undecided status, including closed after a failed draft) is never re-drafted, and its decision history is untouched", async () => {
    for (const st of ["closed", "cleared", "dismissed", "resolved", "false_positive"]) h.cases.push(kase("c-" + st, { case_status: st, metadata: { auto_escalated: true, patterns: "velocity_breach", decision_history: [{ from: "open", to: st, by: "staff-1" }] } }));
    const before = JSON.stringify(h.cases); const r = await reconcileMissingStrDrafts(); expect(r).toMatchObject({ checked: 0, missing: [], redraftAttempted: [] }); expect(h.strs).toHaveLength(0); expect(JSON.stringify(h.cases)).toBe(before);
  });
  it("a case the person closes AFTER a failed draft is not drafted on the next run", async () => {
    h.cases.push(kase("c1")); h.strInsertFails = true; await reconcileMissingStrDrafts(); h.cases[0].case_status = "closed"; h.strInsertFails = false; const r = await reconcileMissingStrDrafts(); expect(r.missing).toEqual([]); expect(h.strs).toHaveLength(0);
  });
  it("detect-only mode reports without drafting", async () => { h.cases.push(kase("c1")); const r = await reconcileMissingStrDrafts({ redraft: false }); expect(r.missing).toEqual(["c1"]); expect(h.strs).toHaveLength(0); });
  it("an unreadable case list is reported as an error, never as 'nothing missing'", async () => { h.casesUnreadable = true; const r = await reconcileMissingStrDrafts(); expect(r.error).toBeTruthy(); expect(r.missing).toEqual([]); });
  it("a failed re-draft leaves the case still detectable on the next run", async () => {
    h.cases.push(kase("c1")); h.strInsertFails = true; await reconcileMissingStrDrafts(); expect(h.strs).toHaveLength(0); h.strInsertFails = false; const r = await reconcileMissingStrDrafts(); expect(r.missing).toEqual(["c1"]); expect(h.strs).toHaveLength(1);
  });
});
