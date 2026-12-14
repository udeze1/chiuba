import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MemDb } from "../helpers/memDb";

// CUSTOMER MESSAGES FOR ACCOUNT RECOVERY (lib/recoveryNotifications.ts): who is told, what is said, that a duplicate never sends twice, and that a failure is recorded honestly and never
// changes a case. The real module over an in-memory database; the claim/record database functions are mirrored in JS (the real ones were exercised in PostgreSQL, see the ledger) and the
// SMS / push providers are recording stand-ins. SIMULATED: no SMS or push is sent.
const h = vi.hoisted(() => ({ sms: [] as { phoneNumber: string; message: string }[], push: [] as { deviceToken: string; body: string }[], smsResult: { success: true, providerReference: "SMS-MOCK-1", status: "sent", failedReason: null } as Record<string, unknown>, pushThrows: false }));
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const rows = () => mem.db.rows("recovery_notifications");
  return { supabase: { from: (t: string) => mem.db.from(t), rpc: async (fn: string, a: Record<string, unknown>) => {
    if (fn === "claim_recovery_notification") {          // mirrors claim_recovery_notification() in migration 20261108170000
      const ex = rows().find(r => r.dedupe_key === a.p_dedupe_key);
      if (!ex) { const row = { id: crypto.randomUUID(), dedupe_key: a.p_dedupe_key, case_id: a.p_case_id, event: a.p_event, audience: a.p_audience, destination_masked: a.p_destination_masked, status: "pending", attempts: 1, updated_at: new Date().toISOString() }; rows().push(row); return { data: { outcome: "claimed", id: row.id, attempt: 1 }, error: null }; }
      const age = Date.now() - new Date(String(ex.updated_at)).getTime();
      if ((ex.status === "failed" || (ex.status === "pending" && age > 300_000)) && Number(ex.attempts) < 3 && age > 60_000) { ex.status = "pending"; ex.attempts = Number(ex.attempts) + 1; ex.updated_at = new Date().toISOString(); return { data: { outcome: "retry", id: ex.id, attempt: ex.attempts }, error: null }; }
      return { data: { outcome: "duplicate", id: ex.id, status: ex.status }, error: null };
    }
    if (fn === "record_recovery_notification_result") { const r = rows().find(x => x.id === a.p_id); if (r && r.status === "pending") { r.status = a.p_status; r.provider_reference = a.p_provider_reference; r.provider_mock = a.p_mock; r.last_error = a.p_error; r.updated_at = new Date().toISOString(); } return { data: null, error: null }; }
    return { data: null, error: null };
  } } };
});
vi.mock("../../src/lib/notificationProviders", () => ({ notificationProviders: {
  sendSMS: async (p: { phoneNumber: string; message: string }) => { h.sms.push(p); return h.smsResult; },
  sendPush: async (p: { deviceToken: string; body: string }) => { if (h.pushThrows) throw new Error("expo down"); h.push.push(p); return { success: true, providerReference: "PUSH-MOCK-1", status: "sent", failedReason: null }; },
} }));

import { notifyRecoveryEvent, retryFailedRecoveryNotifications, RECOVERY_COPY } from "../../src/lib/recoveryNotifications";

const U = "11111111-aaaa-bbbb-cccc-000000000001", OLD = "+2348031230001", NEW = "+2348031230002", CASE = "case-1";
const row = (event: string, audience: string) => mem.db.rows("recovery_notifications").find(r => r.event === event && r.audience === audience);
beforeEach(() => {
  mem.db.reset(); h.sms = []; h.push = []; h.pushThrows = false; h.smsResult = { success: true, providerReference: "SMS-MOCK-1", status: "sent", failedReason: null };
  mem.db.rows("users").push({ id: U, phone_number: OLD });
  mem.db.rows("device_tokens").push({ user_id: U, token: "ExponentPushToken[abc]", active: true, last_seen_at: "2026-11-08T10:00:00Z" });
});

describe("who is told for each event", () => {
  it("request received: the ACCOUNT's own channels (current number + bound phone), never the new number", async () => {
    await notifyRecoveryEvent({ event: "request_received", userId: U, caseId: CASE, replacementPhone: NEW });
    expect(h.sms.map(s => s.phoneNumber)).toEqual([OLD]); expect(h.push.map(p => p.deviceToken)).toEqual(["ExponentPushToken[abc]"]);
    expect(h.sms[0].message).toMatch(/Nothing has changed/); expect(h.sms[0].message).toMatch(/call Chiuba support/);
  });
  it("acknowledgement: a generic message to the verified new number only, and at most one per number per hour", async () => {
    await notifyRecoveryEvent({ event: "request_ack", userId: null, caseId: null, replacementPhone: NEW }); await notifyRecoveryEvent({ event: "request_ack", userId: null, caseId: null, replacementPhone: NEW });
    expect(h.sms).toHaveLength(1); expect(h.sms[0].phoneNumber).toBe(NEW); expect(h.push).toHaveLength(0);
  });
  it("approved: the requester is told it is approved but NOT yet changed; the account's channels are warned", async () => {
    await notifyRecoveryEvent({ event: "approved", userId: U, caseId: CASE, replacementPhone: NEW });
    const toNew = h.sms.find(s => s.phoneNumber === NEW)!; expect(toNew.message).toMatch(/approved/); expect(toNew.message).toMatch(/has not changed yet/); expect(toNew.message).not.toMatch(/recovered|now uses|is changed/i);
    expect(h.sms.find(s => s.phoneNumber === OLD)).toBeTruthy(); expect(h.push).toHaveLength(1);
  });
  it("rejected: only the requester, and the account is said to be unchanged", async () => {
    await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW });
    expect(h.sms.map(s => s.phoneNumber)).toEqual([NEW]); expect(h.sms[0].message).toMatch(/unchanged/); expect(h.push).toHaveLength(0);
  });
  it("completed: the OLD number and the bound phone are told it changed (holderPhone, since the account now has the new number); the new number is told it is live", async () => {
    mem.db.rows("users")[0].phone_number = NEW;                                                         // the change has been applied
    await notifyRecoveryEvent({ event: "completed", userId: U, caseId: CASE, replacementPhone: NEW, holderPhone: OLD });
    expect(h.sms.find(s => s.phoneNumber === OLD)!.message).toMatch(/was changed/); expect(h.sms.find(s => s.phoneNumber === NEW)!.message).toMatch(/now uses this number/); expect(h.push).toHaveLength(1);
  });
});

describe("idempotency and retry", () => {
  it("processing the same event twice sends once", async () => {
    await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }); const again = await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW });
    expect(h.sms).toHaveLength(1); expect(again[0].outcome).toBe("duplicate");
  });
  it("a provider failure is recorded as FAILED (never as sent), and a later retry delivers it; the cap is 3 attempts", async () => {
    h.smsResult = { success: false, providerReference: null, status: "failed", failedReason: "sender not approved" };
    const first = await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }); expect(first[0].outcome).toBe("failed");
    expect(row("rejected", "requester_sms")).toMatchObject({ status: "failed", last_error: "sender not approved" });
    expect((await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }))[0].outcome).toBe("duplicate");   // too soon to retry
    row("rejected", "requester_sms")!.updated_at = new Date(Date.now() - 120_000).toISOString();
    h.smsResult = { success: true, providerReference: "TERMII-123", status: "sent", failedReason: null };
    const retried = await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }); expect(retried[0].outcome).toBe("sent");
    expect(row("rejected", "requester_sms")).toMatchObject({ status: "provider_accepted", attempts: 2, provider_reference: "TERMII-123", provider_mock: false });
    // cap
    h.sms = []; mem.db.reset(); mem.db.rows("users").push({ id: U, phone_number: OLD }); h.smsResult = { success: false, providerReference: null, status: "failed", failedReason: "x" };
    for (let i = 0; i < 5; i++) { await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }); const r = row("rejected", "requester_sms"); if (r) r.updated_at = new Date(Date.now() - 120_000).toISOString(); }
    expect(row("rejected", "requester_sms")!.attempts).toBe(3); expect(h.sms).toHaveLength(3);
  });
  it("retryFailedRecoveryNotifications re-sends recorded failures and nothing else", async () => {
    mem.db.rows("account_recovery_cases").push({ id: CASE, user_id: U, replacement_phone: NEW, phone_at_open: OLD });
    h.smsResult = { success: false, providerReference: null, status: "failed", failedReason: "down" };
    await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW });
    for (const r of mem.db.rows("recovery_notifications")) r.updated_at = new Date(Date.now() - 120_000).toISOString();
    h.smsResult = { success: true, providerReference: "SMS-1", status: "sent", failedReason: null }; h.sms = [];
    expect(await retryFailedRecoveryNotifications()).toBe(1); expect(h.sms).toHaveLength(1); expect(row("rejected", "requester_sms")!.status).toBe("provider_accepted");
    h.sms = []; expect(await retryFailedRecoveryNotifications()).toBe(0); expect(h.sms).toHaveLength(0);
  });
  it("a provider that THROWS is recorded as failed and the function does not throw (a decision can never be undone by a messaging problem)", async () => {
    h.pushThrows = true; const out = await notifyRecoveryEvent({ event: "request_received", userId: U, caseId: CASE });
    expect(out.find(o => o.audience === "holder_push")!.outcome).toBe("failed"); expect(row("request_received", "holder_push")).toMatchObject({ status: "failed", last_error: "expo down" });
    expect(out.find(o => o.audience === "holder_sms")!.outcome).toBe("sent");
  });
  it("no bound phone -> the push is recorded as skipped (not as delivered), and the SMS still goes", async () => {
    mem.db.rows("device_tokens").length = 0; const out = await notifyRecoveryEvent({ event: "request_received", userId: U, caseId: CASE });
    expect(out.find(o => o.audience === "holder_push")!.outcome).toBe("skipped"); expect(row("request_received", "holder_push")!.status).toBe("skipped"); expect(h.push).toHaveLength(0);
  });
  it("a mock provider reference is flagged as mock, so a development 'sent' is never read as a real delivery", async () => {
    await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW }); expect(row("rejected", "requester_sms")).toMatchObject({ status: "provider_accepted", provider_mock: true });
  });
  it("a missing destination is skipped, not failed or sent", async () => {
    const out = await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: null }); expect(out[0].outcome).toBe("skipped"); expect(h.sms).toHaveLength(0);
  });
});

describe("content and boundaries", () => {
  it("no message carries an identity number, PIN, amount, balance, name, link or recovery evidence, and each is short and plain", () => {
    for (const [k, v] of Object.entries(RECOVERY_COPY)) {
      expect(v, k).not.toMatch(/\d{6,}/); expect(v, k).not.toMatch(/₦|balance|\bBVN\b|\bNIN\b|\bPIN\b is|password|https?:|www\./i); expect(v.length, k).toBeLessThan(200);
    }
  });
  it("the stored record keeps only a masked destination", async () => {
    await notifyRecoveryEvent({ event: "rejected", userId: U, caseId: CASE, replacementPhone: NEW });
    const stored = JSON.stringify(mem.db.rows("recovery_notifications")); expect(stored).not.toContain("2348031230002"); expect(row("rejected", "requester_sms")!.destination_masked).toBe("+234******002");
  });
  it("the module can only read cases: it never writes a case, a PIN, a device, a ledger or an account", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "recoveryNotifications.ts"), "utf8");
    expect(src.replace(/createHash\("sha256"\)\.update\(/g, "")).not.toMatch(/\.(update|insert|delete|upsert)\(/);        // (the only .update( in the file is the hash function)
    expect(src).not.toMatch(/decide_account_recovery_case|complete_account_recovery_case|begin_lost_number|finish_lost_number|process_ledger|account_pins/);
  });
});
