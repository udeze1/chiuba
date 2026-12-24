import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-38 (behaviour record, then batch E1 approved by the founder on 9 December 2026). Recovery eligibility is NOT widened by this file or by E1.
// It records the difference between (a) "the account has a confirmed email" (what the money-feature gate, requireRecoveryContact, tests) and (b) "the email has a durable verified-change event at least seven
// days old" (what recovery eligibility, recoveryEmailEligibility, tests), and what happens when the event was never written or could not be written. REAL: both pieces of code, the real emitEvent. SIMULATED:
// the database and the Supabase Auth admin lookup. Evidence class: simulated test only; what a real customer's account holds is NOT shown (hosted data).
const mem = vi.hoisted(() => ({
  authUser: null as null | { id: string; email: string | null; email_confirmed_at: string | null }, authError: null as null | { message: string },
  events: [] as Record<string, any>[], eventsReadError: null as null | { message: string }, eventInsertError: null as null | { message: string }, systemEvents: [] as Record<string, any>[],
  insertMode: "ok" as "ok" | "fail" | "lost_answer" | "throw", transientMode: "fail" as "fail" | "throw", failFirst: 0, insertCalls: 0, bookkeeping: [] as Record<string, any>[],
}));
vi.mock("../../src/lib/supabase", () => {
  const eventsTable = () => {
    const f: Array<[string, unknown]> = []; const gtes: Array<[string, string]> = []; let desc = false; let lim = Infinity;
    const q: any = {
      select: () => q, eq: (c: string, v: unknown) => { f.push([c, v]); return q; }, gte: (c: string, v: string) => { gtes.push([c, v]); return q; }, order: (_c: string, o: { ascending: boolean }) => { desc = o.ascending === false; return q; }, limit: (n: number) => { lim = n; return q; },
      maybeSingle: async () => ({ data: null, error: null }),
      insert: (row: Record<string, any>) => { const r: any = { select: () => r, single: async () => {
        mem.insertCalls++;
        const mode = mem.failFirst > 0 ? (mem.failFirst--, mem.transientMode) : mem.insertMode;
        if (mem.eventInsertError || mode === "fail") return { data: null, error: mem.eventInsertError ?? { message: "insert failed" } };
        if (mode === "throw") throw new Error("connection reset");
        mem.events.push({ ...row, created_at: row.created_at });
        if (mode === "lost_answer") return { data: null, error: { message: "answer lost" } };      // the row COMMITTED but the caller was told it failed
        return { data: { ...row, id: "ev-" + mem.events.length }, error: null };
      } }; return r; },
      then: (res: (v: unknown) => unknown) => {
        if (mem.eventsReadError) return Promise.resolve({ data: null, error: mem.eventsReadError }).then(res);
        let rows = mem.events.filter(e => f.every(([c, v]) => e[c] === v) && gtes.every(([c, v]) => String(e[c]) >= v)); if (desc) rows = [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        return Promise.resolve({ data: rows.slice(0, lim), error: null }).then(res);
      },
    };
    return q;
  };
  return { supabase: {
    from: (t: string) => t === "events" ? eventsTable() : t === "system_events_aggregated" ? { insert: async (row: Record<string, any>) => { mem.systemEvents.push(row); return { error: null }; } } : { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) },
    auth: { admin: { getUserById: async () => mem.authError ? ({ data: null, error: mem.authError }) : ({ data: { user: mem.authUser }, error: null }) } },
  } };
});
vi.mock("../../src/lib/bookkeeping", async (orig) => ({ ...(await orig<typeof import("../../src/lib/bookkeeping")>()), reportBookkeepingFailure: (f: Record<string, any>) => { mem.bookkeeping.push(f); } }));
vi.mock("../../src/lib/requestContext", () => ({ currentContext: () => ({}) }));

import { recoveryEmailEligibility, EMAIL_MIN_AGE_DAYS, recordVerifiedEmailChange } from "../../src/lib/recoveryEmailChannel";
import { requireRecoveryContact } from "../../src/middleware/requireRecoveryContact";
import { counselConfirmedEmailChannel, APPROVED_CONTACT_CHANNELS } from "../../src/lib/pinResetSafeguard";
import { emitEvent } from "../../src/lib/events";

const DAY = 86_400_000; const NOW = new Date("2026-12-09T12:00:00Z").getTime();
const opened = new Date(NOW).toISOString();
const confirmedAuth = (email = "ada@example.test") => { mem.authUser = { id: "u1", email, email_confirmed_at: "2026-01-01T00:00:00Z" }; };
const verifiedEvent = (daysBefore: number, verified: unknown = true) => mem.events.push({ aggregate_id: "u1", event_type: "email_changed", payload: { verified }, created_at: new Date(NOW - daysBefore * DAY).toISOString() });
const gate = async (): Promise<{ passed: boolean; status?: number; code?: string }> => {
  let out: { passed: boolean; status?: number; code?: string } = { passed: false };
  const res: any = { status: (s: number) => { out.status = s; return res; }, json: (b: any) => { out.code = b?.code; return res; } };
  await requireRecoveryContact({ userId: "u1" } as any, res, () => { out = { passed: true }; });
  return out;
};
beforeEach(() => { mem.authUser = null; mem.authError = null; mem.events = []; mem.eventsReadError = null; mem.eventInsertError = null; mem.systemEvents = []; mem.insertMode = "ok"; mem.transientMode = "fail"; mem.failFirst = 0; mem.insertCalls = 0; mem.bookkeeping = []; process.env.RECOVERY_CONTACT_REQUIRED = "true"; vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { delete process.env.RECOVERY_CONTACT_REQUIRED; vi.restoreAllMocks(); });

describe("the two tests of 'a usable second contact' use different evidence (recorded)", () => {
  it("a confirmed email with NO verified-change event passes the money-feature gate but is NOT eligible for recovery", async () => {
    confirmedAuth();
    expect((await gate()).passed).toBe(true);
    const e = await recoveryEmailEligibility("u1", opened);
    expect(e.eligible).toBe(false); expect((e as { reason: string }).reason).toMatch(/no record of when this email was verified/i);
  });
  it("a confirmed email with a verified-change event at least 7 days old passes both", async () => {
    confirmedAuth(); verifiedEvent(EMAIL_MIN_AGE_DAYS + 1);
    expect((await gate()).passed).toBe(true); expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(true);
  });
  it("a verified-change event younger than 7 days: passes the gate, not eligible (age counted at the request's opening time)", async () => {
    confirmedAuth(); verifiedEvent(EMAIL_MIN_AGE_DAYS - 1);
    expect((await gate()).passed).toBe(true); const e = await recoveryEmailEligibility("u1", opened);
    expect(e.eligible).toBe(false); expect((e as { reason: string }).reason).toMatch(/less than 7 days/);
  });
  it("exactly 7 days is eligible; one second short is not", async () => {
    confirmedAuth(); verifiedEvent(EMAIL_MIN_AGE_DAYS); expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(true);
    mem.events = []; mem.events.push({ aggregate_id: "u1", event_type: "email_changed", payload: { verified: true }, created_at: new Date(NOW - EMAIL_MIN_AGE_DAYS * DAY + 1000).toISOString() });
    expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
  });
  it("an event whose payload is not verified:true, or an unconfirmed or generated address, is never eligible", async () => {
    confirmedAuth(); verifiedEvent(10, false); expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
    mem.events = []; verifiedEvent(10); mem.authUser = { id: "u1", email: "ada@example.test", email_confirmed_at: null }; expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
    mem.authUser = { id: "u1", email: "2348031234567@chiuba.local", email_confirmed_at: "2026-01-01T00:00:00Z" }; expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
    expect((await gate()).passed).toBe(false);                                         // and the gate refuses the generated address too
  });
  it("only the MOST RECENT email_changed event counts: a later change restarts the 7 days", async () => {
    confirmedAuth(); verifiedEvent(30); verifiedEvent(2); expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
  });
});

describe("missing or failed event writes", () => {
  it("fail closed on a failed LOOKUP: the history read error throws (the staff route refuses), it is never read as 'eligible'", async () => {
    confirmedAuth(); mem.eventsReadError = { message: "db down" };
    await expect(recoveryEmailEligibility("u1", opened)).rejects.toThrow(/email history lookup failed/);
  });
  it("fail closed on a failed account lookup", async () => { mem.authError = { message: "auth down" }; await expect(recoveryEmailEligibility("u1", opened)).rejects.toThrow(/account lookup failed/); });
  it("the REAL emitEvent does not throw when the insert fails: it returns an event with id null, so a caller that only catches exceptions loses the event without noticing", async () => {
    mem.eventInsertError = { message: "insert failed" };
    const r = await emitEvent({ eventType: "email_changed", aggregateId: "u1", aggregateType: "user", payload: { verified: true }, initiatedBy: "u1", source: "auth" });
    expect((r as { id: unknown }).id).toBeNull(); expect(mem.events).toHaveLength(0);
  });
  it("RECORD: the customer's email is changed and confirmed, the event insert fails silently, so the email is never eligible and the customer is not told", async () => {
    confirmedAuth(); mem.eventInsertError = { message: "insert failed" };
    await emitEvent({ eventType: "email_changed", aggregateId: "u1", aggregateType: "user", payload: { verified: true }, initiatedBy: "u1", source: "auth" });
    expect((await gate()).passed).toBe(true);                                           // the customer is allowed to use money features
    expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);        // but could never use this email for recovery
  });
  it("E1 (source): the change-email confirmation no longer fires the event and forgets it: it awaits recordVerifiedEmailChange and the only email_changed emit is inside that helper", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/auth.ts"), "utf8");
    const at = src.indexOf('router.post("/change-email/confirm"'); const chunk = src.slice(at, src.indexOf("// POST /auth/change-phone was removed", at));
    expect(chunk).toMatch(/await recordVerifiedEmailChange\(req\.userId!, \{ sinceIso: changeStartedAt \}\)/);
    expect(chunk).not.toMatch(/emitEvent\(/);
    expect(src.split('eventType: "email_changed"').length - 1).toBe(0);
    const lib = fs.readFileSync(path.join(__dirname, "../../src/lib/recoveryEmailChannel.ts"), "utf8");
    expect(lib.split('eventType: "email_changed"').length - 1).toBe(1);
  });
});

describe("E1: recording the verified-change event, checked and safely retried", () => {
  const since = () => new Date(Date.now() - 1000).toISOString();
  const rows = () => mem.events.filter(e => e.event_type === "email_changed");
  const ours = () => mem.bookkeeping.filter(f => f.operation === "email_changed.verified_event");      // the real emitEvent also raises its own general alert when an insert fails: not counted here
  it("a successful write records exactly one verified event and reports nothing; the email then becomes eligible once 7 days old", async () => {
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("recorded");
    expect(rows()).toHaveLength(1); expect(rows()[0]).toMatchObject({ aggregate_id: "u1", event_type: "email_changed", payload: { verified: true }, source: "auth" });
    expect(mem.insertCalls).toBe(1); expect(ours()).toEqual([]);
  });
  it("a failed insert is retried ONCE, after the history was read and found empty: one event is recorded, nothing is duplicated, nothing is reported", async () => {
    mem.failFirst = 1;
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("recorded");
    expect(mem.insertCalls).toBe(2); expect(rows()).toHaveLength(1); expect(ours()).toEqual([]);
  });
  it("a LOST ANSWER (the insert committed but the caller was told it failed) is found by the history read: it is NOT written again", async () => {
    mem.insertMode = "lost_answer";
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("already_recorded");
    expect(mem.insertCalls).toBe(1); expect(rows()).toHaveLength(1); expect(ours()).toEqual([]);
  });
  it("a write that THROWS is handled the same way as a reported failure (read, then one retry)", async () => {
    mem.transientMode = "throw"; mem.failFirst = 1;
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("recorded"); expect(rows()).toHaveLength(1);
  });
  it("a persistent failure is REPORTED by name and the call says 'unrecorded': two attempts only, no event, and the email stays ineligible", async () => {
    confirmedAuth(); mem.insertMode = "fail";
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("unrecorded");
    expect(mem.insertCalls).toBe(2); expect(rows()).toHaveLength(0);
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ operation: "email_changed.verified_event", moneyMoved: false, next: "needs_reconciliation", entityType: "user", entityId: "u1" });
    expect(String(ours()[0].detail)).toMatch(/NOT recorded, so this email is not eligible for recovery/);
    expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
  });
  it("if the history cannot be READ, the retry is NOT made (it could duplicate) and the failure is reported", async () => {
    mem.insertMode = "fail"; mem.eventsReadError = { message: "db down" };
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("unrecorded");
    expect(mem.insertCalls).toBe(1); expect(ours()).toHaveLength(1); expect(String(ours()[0].detail)).toMatch(/could not be read/);
  });
  it("only events at or after this request's own start count as 'already recorded': an OLDER verified event does not stop a new one being written, and is never counted as this change", async () => {
    verifiedEvent(30);                                                       // an older verified change
    mem.failFirst = 1; mem.insertMode = "ok";
    expect(await recordVerifiedEmailChange("u1", { sinceIso: since() })).toBe("recorded");
    expect(rows()).toHaveLength(2);
  });
  it("CONCURRENT calls for the same change cannot both pass the check-then-write silently: with a lost answer each sees the other's committed row or its own and neither writes a third", async () => {
    mem.insertMode = "lost_answer";
    const [a, b] = await Promise.all([recordVerifiedEmailChange("u1", { sinceIso: since() }), recordVerifiedEmailChange("u1", { sinceIso: since() })]);
    expect([a, b]).toEqual(["already_recorded", "already_recorded"]); expect(rows().length).toBeLessThanOrEqual(2); expect(mem.insertCalls).toBe(2);
  });
  it("there is NO back-fill and the provider's confirmed flag is never used: the helper writes only when called, and reading it never consults the Auth account", async () => {
    confirmedAuth();                                                         // a confirmed email, no event
    expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
    expect(rows()).toHaveLength(0);                                          // eligibility checking never writes
    const lib = fs.readFileSync(path.join(__dirname, "../../src/lib/recoveryEmailChannel.ts"), "utf8");
    const helper = lib.slice(lib.indexOf("export async function recordVerifiedEmailChange"), lib.indexOf("const ALPHABET"));
    expect(helper).not.toMatch(/getUserById|email_confirmed_at|auth\.admin/);
  });
  it("the rule is NOT widened: still 7 days, still counsel-unconfirmed, an unverified or generated address is still never eligible, and the money-feature gate is untouched", async () => {
    expect(EMAIL_MIN_AGE_DAYS).toBe(7); expect(counselConfirmedEmailChannel).toBe(false);
    await recordVerifiedEmailChange("u1", { sinceIso: since() });
    confirmedAuth(); expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);          // the event is brand new: under 7 days
    mem.authUser = { id: "u1", email: "x@chiuba.local", email_confirmed_at: "2026-01-01T00:00:00Z" }; expect((await recoveryEmailEligibility("u1", opened)).eligible).toBe(false);
  });
  it("the helper writes only the verified-change event type with payload verified:true; it never writes any other event type", async () => {
    mem.failFirst = 1; await recordVerifiedEmailChange("u1", { sinceIso: since() });
    expect(new Set(mem.events.map(e => e.event_type))).toEqual(new Set(["email_changed"]));
    expect(mem.events.every(e => e.payload && (e.payload as { verified?: boolean }).verified === true)).toBe(true);
  });
});

describe("where an eligible event comes from (source), and what is NOT changed", () => {
  it("the verified-change event email_changed is written in ONE place: the change-email confirmation. The onboarding email verification writes none", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/auth.ts"), "utf8");
    const lib = fs.readFileSync(path.join(__dirname, "../../src/lib/recoveryEmailChannel.ts"), "utf8");
    expect(src.split('eventType: "email_changed"').length - 1).toBe(0);           // E1: the route no longer emits it itself
    expect(lib.split('eventType: "email_changed"').length - 1).toBe(1);           // one place writes it: the helper called only from the change-email confirmation
    expect(src.split("recordVerifiedEmailChange(").length - 1).toBe(1);
    expect(src.indexOf("recordVerifiedEmailChange(")).toBeGreaterThan(src.indexOf('router.post("/change-email/confirm"'));
    const onboarding = src.slice(src.indexOf('router.post("/verify-email-otp"'), src.indexOf('router.get("/onboarding-status"'));
    expect(onboarding).not.toMatch(/email_changed/);
  });
  it("eligibility is NOT widened: the email channel is still unconfirmed by counsel and no contact channel is accepted in production", () => {
    expect(counselConfirmedEmailChannel).toBe(false);
    expect(EMAIL_MIN_AGE_DAYS).toBe(7);
    if (process.env.RECOVERY_EMAIL_CHANNEL_TEST !== "true") expect(APPROVED_CONTACT_CHANNELS).toEqual([]);
  });
});

describe("the expected SAFE behaviour (EXPECTED TO FAIL until the founder decides; the rule is not changed here)", () => {
  it.fails("INVARIANT: an email the money-feature gate accepts as the customer's second contact must be either usable for recovery or clearly reported as not usable", async () => {
    confirmedAuth();
    const gated = (await gate()).passed; const eligible = (await recoveryEmailEligibility("u1", opened)).eligible;
    expect(gated === eligible).toBe(true);
  });
});
