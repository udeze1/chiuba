import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED: a critical audit failure pages the administrators (not only a log line), throttled, never throwing, and carrying no payload. Does NOT prove delivery to a person: that needs the real environment.
const st = vi.hoisted(() => ({ sent: [] as Array<{ type: string; payload: Record<string, unknown> }>, reach: true, throwIt: false }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (type: string, payload: Record<string, unknown>) => { if (st.throwIt) throw new Error("down"); st.sent.push({ type, payload }); return { recipientCount: 1, failedCount: st.reach ? 0 : 1, reachedAnyone: st.reach }; } }));
const dbFail = vi.hoisted(() => ({ on: true }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: () => ({ insert: async () => ({ error: dbFail.on ? { code: "08006", message: "down" } : null }) }) } }));
vi.mock("node:fs", async (orig) => { const m: any = await orig(); return { ...m, default: { ...m, appendFileSync: () => { throw new Error("disk full"); } }, appendFileSync: () => { throw new Error("disk full"); } }; });

import { pageAuditFailure, resetAuditPagingForTests, AUDIT_PAGE_WINDOW_MS, auditIntentFirst, auditBestEffort } from "../../src/lib/auditReliable";
const tick = () => new Promise(r => setTimeout(r, 20));
beforeEach(() => { st.sent = []; st.reach = true; st.throwIt = false; dbFail.on = true; resetAuditPagingForTests(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("critical audit failures page the administrators", () => {
  it("a refused Tier A intent pages once (with only the action name and key), and the action is still refused", async () => {
    const r = await auditIntentFirst({ key: "adm:test-1", actorId: "a", actionType: "tierA.kyc_approve", targetEntityType: "user", targetEntityId: "u" } as never);
    await tick(); expect(r.ok).toBe(false);
    expect(st.sent).toHaveLength(1); expect(st.sent[0].type).toBe("scheduled_job_failure_alert"); expect(st.sent[0].payload.jobName).toBe("audit:intent_refused");
    expect(JSON.stringify(st.sent[0].payload)).toContain("tierA.kyc_approve"); expect(JSON.stringify(st.sent[0].payload)).not.toMatch(/beforeState|afterState|"u"/);
  });
  it("an audit record that could not be stored anywhere pages (database and local file both failed)", async () => {
    await auditBestEffort({ key: "adm:test-2", actorId: "a", actionType: "some_action", targetEntityType: "user" } as never); await tick();
    expect(st.sent.map(s => s.payload.jobName)).toContain("audit:stored_nowhere");
  });
  it("repeats inside the window are throttled; after the window it pages again", () => {
    expect(pageAuditFailure("intent_refused", { actionType: "x" }, 1_000)).toBe(true); expect(pageAuditFailure("intent_refused", { actionType: "x" }, 1_000 + AUDIT_PAGE_WINDOW_MS - 1)).toBe(false);
    expect(pageAuditFailure("intent_refused", { actionType: "x" }, 1_000 + AUDIT_PAGE_WINDOW_MS)).toBe(true); expect(pageAuditFailure("stored_nowhere", { actionType: "x" }, 1_000)).toBe(true);   // another kind is independent
  });
  it("a page that reached nobody, or a paging failure, never throws and is retried at the next failure", async () => {
    st.reach = false; pageAuditFailure("intent_refused", { actionType: "x" }, 5); await tick(); expect(pageAuditFailure("intent_refused", { actionType: "x" }, 6)).toBe(true);
    resetAuditPagingForTests(); st.throwIt = true; expect(() => pageAuditFailure("intent_refused", { actionType: "x" }, 7)).not.toThrow(); await tick(); expect(pageAuditFailure("intent_refused", { actionType: "x" }, 8)).toBe(true);
  });
});
