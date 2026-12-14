import { describe, it, expect, vi, beforeEach } from "vitest";

// A suspicious-activity draft (STR) that cannot be written must not disappear into a console line (FG-14 evidence handling; statutory-clock material). The REAL generateStr over a fake database; the audit writer and the operations alert are recorded.
// SIMULATED: no database, no notification delivery (the alert's real recipients and channel are the open FAD-10 decision and are not touched here).
const h = vi.hoisted(() => ({ insertError: null as null | { message: string }, inserted: [] as unknown[], audits: [] as { action: string; metadata?: Record<string, unknown> }[], pages: [] as { event: string; payload: { jobName: string; errors: string[] } }[], auditThrows: false, pageThrows: false }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: () => ({ insert: async (row: unknown) => { if (h.insertError) return { error: h.insertError }; h.inserted.push(row); return { error: null }; } }) } }));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async (a: { action: string; metadata?: Record<string, unknown> }) => { if (h.auditThrows) throw new Error("audit down"); h.audits.push(a); } }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (event: string, payload: { jobName: string; errors: string[] }) => { if (h.pageThrows) throw new Error("alert down"); h.pages.push({ event, payload }); return { reachedAnyone: true }; } }));
import { generateStr } from "../../src/lib/compliance";

const input = { userId: "u1", amlCaseId: "case-9", reason: "structuring", patterns: ["structuring_detected"], evidence: ["secret evidence line"], riskScore: 91 };
const flush = () => new Promise(r => setTimeout(r, 20));
beforeEach(() => { h.insertError = null; h.inserted = []; h.audits = []; h.pages = []; h.auditThrows = false; h.pageThrows = false; });

describe("generateStr", () => {
  it("success: one draft is written, one str_generated audit entry, no failure record, no page", async () => {
    await generateStr(input); await flush(); expect(h.inserted).toHaveLength(1); expect(h.audits.map(a => a.action)).toEqual(["str_generated"]); expect(h.pages).toEqual([]);
  });
  it("a FAILED write is recorded in the audit trail and reported to the operations alert, with identifiers only (no evidence lines, no customer name)", async () => {
    h.insertError = { message: "insert failed" }; await generateStr(input); await flush();
    expect(h.inserted).toEqual([]); expect(h.audits.map(a => a.action)).toEqual(["str_generation_failed"]); expect(h.audits[0].metadata).toMatchObject({ reason: "structuring", risk_score: 91, error: "insert failed" });
    expect(h.pages).toHaveLength(1); expect(h.pages[0].event).toBe("scheduled_job_failure_alert"); expect(h.pages[0].payload).toEqual({ jobName: "compliance:str_generation_failed", errors: ["aml case case-9"] });
    expect(JSON.stringify(h.pages)).not.toContain("secret evidence line"); expect(JSON.stringify(h.pages)).not.toContain("u1");
  });
  it("the caller is never broken by the failure handling: a failing audit write or a failing alert still lets generateStr return normally", async () => {
    h.insertError = { message: "insert failed" }; h.auditThrows = true; h.pageThrows = true; await expect(generateStr(input)).resolves.toBeUndefined(); await flush();
  });
});
