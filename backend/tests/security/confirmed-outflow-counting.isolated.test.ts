import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Founder decision (11 December 2026): a payment that REMAINS reversed (Day-100 policy) but is flagged because the provider later confirmed the funds actually left counts toward the daily outflow limit and the new-device cap. The REAL
// lib/confirmedOutflow.ts, flagSuccessOnReversedPayment (lib/outwardPayments.ts), the two-person return (lib/confirmedOutflowReturn.ts), getRestrictedOutflowSince / getExternalOutflowSince (lib/deviceBinding.ts) and the rule engine's daily limit (lib/rules.ts) over an in-memory database.
// SIMULATED: no real database, no provider. The proposed SQL's counting of the same rows is compared in the two migration test files.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, audits: [] as { action: string; metadata?: Record<string, unknown> }[], events: [] as string[], outcomes: [] as unknown[] }));
vi.mock("../../src/lib/supabase", async () => { const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb(); const supabase = { from: (t: string) => mem.db.from(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } }; return { supabase, createAuthClient: () => supabase }; });
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: { action: string }) => { mem.audits.push(a); }, generateStr: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async (e: { event_type: string }) => { mem.events.push(e.event_type); } }));
vi.mock("../../src/lib/outcomes", async (orig) => ({ ...(await orig<typeof import("../../src/lib/outcomes")>()), recordOutcome: async (o: unknown) => { mem.outcomes.push(o); } }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ requiresReview: false, reason: "" }) }));
import { isConfirmedReversedOutflow, sumConfirmedReversedOutflow } from "../../src/lib/confirmedOutflow";
import { flagSuccessOnReversedPayment } from "../../src/lib/outwardPayments";
import { requestConfirmedOutflowReturn, approveConfirmedOutflowReturn } from "../../src/lib/confirmedOutflowReturn";
const STAFF = { permissions: { reconcile_confirmed_outflow: true } };
/** The two-person return: one person requests, a different person approves (the full rules are tested in confirmed-outflow-return-operation.isolated.test.ts). */
const completeReturn = async (id: string) => { await requestConfirmedOutflowReturn({ role: STAFF, actorId: "staff-a", transactionId: id, reason: "funds were returned to CHiUBA", evidenceReference: "STMT-2026-12-11-001" }); return approveConfirmedOutflowReturn({ role: STAFF, actorId: "staff-b", transactionId: id, approvalNote: "statement line checked" }); };
import { getRestrictedOutflowSince, getExternalOutflowSince } from "../../src/lib/deviceBinding";
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";

const T = (n: string) => mem.db.rows(n);
const todayIso = () => new Date().toISOString();
let seq = 0;
const tx = (over: Record<string, unknown>) => { const row = { id: `t${++seq}`, initiated_by: "u1", transaction_type: "withdrawal", status: "success", total_amount: 10_000, created_at: todayIso(), updated_at: new Date().toISOString(), metadata: {}, ...over }; T("transactions").push(row); return row; };
const FLAG = () => ({ successAfterReversal: { detectedAt: new Date(Date.now() + 60_000).toISOString(), source: "webhook", providerReference: "P1", note: "x", transactionStatus: "reversed" } });
const since = () => new Date(Date.now() - 24 * 3_600_000).toISOString();
const seedCustomer = () => { T("kyc_profiles").push({ user_id: "u1", kyc_tier: 1 }); T("identity_verification").push({ user_id: "u1", selfie_verified: true }); T("accounts").push({ owner_id: "u1", owner_type: "user", account_status: "active", balance: 10_000_000 }); };
beforeEach(() => { mem.db.reset(); mem.audits = []; mem.events = []; mem.outcomes = []; seq = 0; seedCustomer(); });

describe("the evidence: only a verified provider success on an already-reversed payment counts", () => {
  it("true only for status reversed + successAfterReversal.transactionStatus = reversed + no outflowReturned", () => {
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: FLAG() })).toBe(true);
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: {} })).toBe(false);                                                    // an ordinary reversal: money came back, nothing left
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: null })).toBe(false); expect(isConfirmedReversedOutflow({ status: "reversed" })).toBe(false);
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: { successAfterReversal: { transactionStatus: "pending" } } })).toBe(false);
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: { successAfterReversal: { note: "held payment, no transactionStatus" } } })).toBe(false);
    expect(isConfirmedReversedOutflow({ status: "failed", metadata: FLAG() })).toBe(false); expect(isConfirmedReversedOutflow({ status: "success", metadata: FLAG() })).toBe(false);
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: { ...FLAG(), outflowReturned: { at: "x" } } })).toBe(false);
    expect(isConfirmedReversedOutflow({ status: "reversed", metadata: "garbage" })).toBe(false); expect(isConfirmedReversedOutflow({ status: "reversed", metadata: [FLAG] })).toBe(false);
  });
});

describe("counting toward both caps (application)", () => {
  it("a confirmed reversed outflow counts toward the new-device cap and the external helper; an ordinary reversal does not", async () => {
    tx({ status: "reversed", total_amount: 12_000, metadata: FLAG() }); tx({ status: "reversed", total_amount: 9_000, metadata: {} }); tx({ status: "success", total_amount: 3_000 });
    expect(await getRestrictedOutflowSince("u1", since())).toBe(15_000); expect(await getExternalOutflowSince("u1", since())).toBe(15_000);
  });
  it("it counts toward the daily limit: the rule engine refuses a request that only fits if the confirmed outflow is ignored", async () => {
    tx({ status: "reversed", total_amount: 45_000, metadata: FLAG() }); const r = await enforceRules("u1", "withdraw", { amount: 10_000 });
    expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); expect(r.reason).toMatch(/₦5,000 remaining/);
    mem.db.reset(); seedCustomer(); tx({ status: "reversed", total_amount: 45_000, metadata: {} }); expect((await enforceRules("u1", "withdraw", { amount: 10_000 })).allowed).toBe(true);   // an ordinary reversal does not
  });
  it("existing status rules are intact: pending, processing and success count, failed does not, and only today's and this customer's rows count", async () => {
    tx({ status: "pending", total_amount: 1_000 }); tx({ status: "processing", total_amount: 2_000 }); tx({ status: "success", total_amount: 4_000 }); tx({ status: "failed", total_amount: 99_000, metadata: FLAG() });
    tx({ status: "reversed", total_amount: 99_000, metadata: FLAG(), initiated_by: "u2" }); tx({ status: "reversed", total_amount: 99_000, metadata: { successAfterReversal: { ...FLAG().successAfterReversal, detectedAt: new Date(Date.now() - 3 * 86_400_000 + 3_600_000).toISOString() } }, created_at: new Date(Date.now() - 3 * 86_400_000).toISOString() });   // the money left three days ago tx({ status: "reversed", total_amount: 99_000, metadata: FLAG(), transaction_type: "deposit" });
    expect(await getRestrictedOutflowSince("u1", since())).toBe(7_000);
  });
  it("the same row is counted exactly once: a flagged payment that is ALSO described as held (no transactionStatus) and still pending is counted as pending only", async () => {
    tx({ status: "pending", total_amount: 5_000, metadata: { successAfterReversal: { note: "held" } } }); expect(await getRestrictedOutflowSince("u1", since())).toBe(5_000);
    T("transactions")[0].status = "reversed"; expect(await getRestrictedOutflowSince("u1", since())).toBe(0);                  // closed as reversed without the Day-100 flag: not counted, not double counted
  });
  it("an unreadable history throws instead of reading as zero", async () => {
    mem.db.from = () => { throw new Error("read failed"); };
    try { await expect(sumConfirmedReversedOutflow("u1", ["withdrawal"], since())).rejects.toThrow(/read failed/); } finally { delete (mem.db as unknown as Record<string, unknown>).from; }
  });
});

describe("the flag: repeated provider confirmations do not double count; the payment stays reversed; nothing else moves", () => {
  it("the Day-100 flag is written once, keeps the payment reversed, and repeats report nothing and change nothing", async () => {
    const row = tx({ status: "reversed", total_amount: 20_000, metadata: {}, updated_at: "2026-12-11T00:00:00.000Z" });
    expect((await flagSuccessOnReversedPayment({ transactionId: row.id as string, providerReference: "P1" })).flagged).toBe(true);
    const first = JSON.stringify(row.metadata); expect(await getRestrictedOutflowSince("u1", since())).toBe(20_000);
    expect((await flagSuccessOnReversedPayment({ transactionId: row.id as string, providerReference: "P2" })).flagged).toBe(false); expect((await flagSuccessOnReversedPayment({ transactionId: row.id as string })).flagged).toBe(false);
    expect(JSON.stringify(row.metadata)).toBe(first); expect(row.status).toBe("reversed"); expect(await getRestrictedOutflowSince("u1", since())).toBe(20_000);   // still counted once
    expect(mem.audits.filter(a => a.action === "outward_payment_success_after_reversal")).toHaveLength(1);
  });
  it("no second ledger movement or debit: only the transactions table is touched (no ledger entries, accounts or payment references written)", async () => {
    const row = tx({ status: "reversed", total_amount: 20_000, metadata: {} }); await flagSuccessOnReversedPayment({ transactionId: row.id as string });
    await completeReturn(row.id as string);
    for (const t of ["ledger_entries", "payment_references", "transaction_attempts", "settlement_batches"]) expect(T(t), t).toHaveLength(0);
    expect(T("accounts")).toEqual([{ owner_id: "u1", owner_type: "user", account_status: "active", balance: 10_000_000 }]);        // the customer is not debited again
    expect(row.status).toBe("reversed");
  });
  it("a payment that is not reversed, or not an outward type, is never flagged", async () => {
    const p = tx({ status: "pending" }), d = tx({ status: "reversed", transaction_type: "deposit" }); expect((await flagSuccessOnReversedPayment({ transactionId: p.id as string })).flagged).toBe(false); expect((await flagSuccessOnReversedPayment({ transactionId: d.id as string })).flagged).toBe(false);
  });
});

describe("source guards", () => {
  const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../src", p), "utf8").replace(/\r\n/g, "\n");
  it("all five spending-counting places add the confirmed reversed outflow, and the helper writes nothing", () => {
    expect(src("lib/rules.ts")).toContain("sumConfirmedReversedOutflow(userId, [\"transfer\", \"withdrawal\", \"contribution\", \"airtime\", \"bill\", \"data\"], startOfDay.toISOString())");
    const d = src("lib/deviceBinding.ts"); expect(d).toContain("sumConfirmedReversedOutflow(userId, EXTERNAL_OUTFLOW_TRANSACTION_TYPES, sinceIso)"); expect(d).toContain("sumConfirmedReversedOutflow(userId, NEW_DEVICE_CAPPED_TRANSACTION_TYPES, sinceIso)");
    const c = src("lib/confirmedOutflow.ts").split("\n").filter(l => !l.trim().startsWith("//")).join("\n"); expect(c).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });
  it("the two-person return has no caller: no route, webhook or scheduled job references it, and the old single-step function is gone", () => {
    for (const f of ["routes/admin.ts", "routes/adminOps.ts", "routes/adminStaff.ts", "routes/webhooks.ts", "routes/wallet.ts", "routes/support.ts", "lib/scheduler.ts"]) { const t = src(f); expect(t, f).not.toContain("confirmedOutflowReturn"); expect(t, f).not.toContain("requestConfirmedOutflowReturn"); expect(t, f).not.toContain("approveConfirmedOutflowReturn"); }
    expect(src("lib/outwardPayments.ts")).not.toContain("export async function recordConfirmedOutflowReturned");
  });
});

// ── Founder decisions, 11 December 2026 (second): count against the date the money LEFT; match the older held-payment flag only when it proves a provider-verified success ──
import { chooseConfirmedAt, confirmedOutflowTime, validConfirmationTime } from "../../src/lib/confirmedOutflow";
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const meta = (o: Record<string, unknown> = {}) => ({ successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: ago(0), ...o } });

describe("the date the money left (not the payment's creation date)", () => {
  it("a payment created 30 hours ago and confirmed now counts in the 24-hour window and in the daily limit window; one confirmed 30 hours ago does not", async () => {
    tx({ status: "reversed", total_amount: 12_000, created_at: ago(40), metadata: meta({ detectedAt: ago(0) }) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
    mem.db.reset(); seedCustomer(); tx({ status: "reversed", total_amount: 12_000, created_at: ago(40), metadata: meta({ detectedAt: ago(30) }) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
  });
  it("the daily limit sees a payment created days ago but confirmed today, and ignores one confirmed before today began (Africa/Lagos midnight)", async () => {
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos";
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0);
      tx({ status: "reversed", total_amount: 45_000, created_at: ago(72), metadata: meta({ detectedAt: new Date(start.getTime() - 60_000).toISOString() }) });
      expect((await enforceRules("u1", "withdraw", { amount: 50_000 })).allowed).toBe(true);                                       // the money left a minute before today began: not today's
      mem.db.reset(); seedCustomer(); const after = new Date(start.getTime() + 60_000); if (after.getTime() <= Date.now()) { tx({ status: "reversed", total_amount: 45_000, created_at: ago(72), metadata: meta({ detectedAt: after.toISOString() }) }); const r = await enforceRules("u1", "withdraw", { amount: 10_000 }); expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); }
    } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it("confirmedAt wins over detectedAt when valid; an invalid, future or pre-creation confirmedAt falls back to detectedAt; with neither valid the flag does not count", async () => {
    const case_ = async (o: Record<string, unknown>, created = 40) => { mem.db.reset(); seedCustomer(); tx({ status: "reversed", total_amount: 7_000, created_at: ago(created), metadata: meta(o) }); return getRestrictedOutflowSince("u1", since()); };
    expect(await case_({ confirmedAt: ago(30), detectedAt: ago(0) })).toBe(0);                                  // the provider's own earlier time wins: it left outside the window
    expect(await case_({ confirmedAt: ago(1), detectedAt: ago(30) })).toBe(7_000);
    expect(await case_({ confirmedAt: "garbage", detectedAt: ago(0) })).toBe(7_000); expect(await case_({ confirmedAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), detectedAt: ago(0) })).toBe(7_000);   // future: ignored, falls back
    expect(await case_({ confirmedAt: ago(45), detectedAt: ago(0) })).toBe(7_000);                              // before the payment existed: ignored, falls back
    expect(await case_({ detectedAt: undefined })).toBe(0); expect(await case_({ detectedAt: "garbage" })).toBe(0); expect(await case_({ confirmedAt: "x", detectedAt: ago(45) })).toBe(0);   // no valid time: ambiguous, never counts
  });
  it("the time helpers: valid only if it parses, is not more than 5 minutes ahead and not before the payment was created", () => {
    const created = ago(10); expect(validConfirmationTime(ago(1), created)).not.toBeNull(); expect(validConfirmationTime("nope", created)).toBeNull(); expect(validConfirmationTime(undefined, created)).toBeNull(); expect(validConfirmationTime(ago(11), created)).toBeNull();
    expect(validConfirmationTime(new Date(Date.now() + 4 * 60_000).toISOString(), created)).not.toBeNull(); expect(validConfirmationTime(new Date(Date.now() + 6 * 60_000).toISOString(), created)).toBeNull();
    expect(Math.abs((confirmedOutflowTime({ created_at: created, metadata: meta({ confirmedAt: ago(2), detectedAt: ago(1) }) }) as number) - (Date.now() - 2 * 3_600_000))).toBeLessThan(2_000);
  });
  it("chooseConfirmedAt takes a provider timestamp only when valid and otherwise the receipt time; it has no input a customer can reach", () => {
    const received = ago(0), created = ago(5);
    expect(chooseConfirmedAt({ providerTimestamp: ago(2), receivedAt: received, paymentCreatedAt: created }).confirmedAtSource).toBe("provider");
    for (const bad of [undefined, null, "garbage", ago(9), new Date(Date.now() + 3_600_000).toISOString()]) expect(chooseConfirmedAt({ providerTimestamp: bad as string | null | undefined, receivedAt: received, paymentCreatedAt: created })).toEqual({ confirmedAt: received, confirmedAtSource: "received" });
    const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../src", p), "utf8");
    expect(src("routes/webhooks.ts")).not.toContain("providerTimestamp");                                       // nothing extracts a timestamp from the event today (WebhookEvent has no such field)
    for (const f of ["routes/wallet.ts", "routes/utilities.ts", "routes/groups.ts", "routes/support.ts"]) expect(src(f), f).not.toContain("providerTimestamp");
  });
});

describe("the flag's own timestamps are recorded once and never rewritten", () => {
  it("flagSuccessOnReversedPayment records detectedAt = confirmedAt = the receipt time with source 'received'; the payment's created_at is untouched; repeats change nothing", async () => {
    const row = tx({ status: "reversed", total_amount: 20_000, metadata: {}, created_at: ago(30) }); const created = row.created_at;
    await flagSuccessOnReversedPayment({ transactionId: row.id as string, providerReference: "P1" });
    const flag = (row.metadata as Record<string, any>).successAfterReversal; expect(flag.confirmedAtSource).toBe("received"); expect(flag.confirmedAt).toBe(flag.detectedAt); expect(flag.source).toBe("webhook"); expect(row.created_at).toBe(created);
    const snapshot = JSON.stringify(row.metadata); await flagSuccessOnReversedPayment({ transactionId: row.id as string, providerReference: "P2" }); await flagSuccessOnReversedPayment({ transactionId: row.id as string }); expect(JSON.stringify(row.metadata)).toBe(snapshot);
    expect(await getRestrictedOutflowSince("u1", since())).toBe(20_000);                                        // created 30h ago, confirmed now: counts once
  });
  it("a valid provider timestamp supplied by the verified event is recorded as such; an invalid one is replaced by the receipt time", async () => {
    const a = tx({ status: "reversed", total_amount: 1, metadata: {}, created_at: ago(30) }); await flagSuccessOnReversedPayment({ transactionId: a.id as string, providerTimestamp: ago(3) });
    expect((a.metadata as Record<string, any>).successAfterReversal).toMatchObject({ confirmedAtSource: "provider", confirmedAt: ago(3).slice(0, 16) + (a.metadata as Record<string, any>).successAfterReversal.confirmedAt.slice(16) });
    const b = tx({ status: "reversed", total_amount: 1, metadata: {}, created_at: ago(30) }); await flagSuccessOnReversedPayment({ transactionId: b.id as string, providerTimestamp: new Date(Date.now() + 86_400_000).toISOString() }); expect((b.metadata as Record<string, any>).successAfterReversal.confirmedAtSource).toBe("received");
  });
});

describe("the older held-payment flag (holdSuccessAfterReversal), traced: it records a provider-verified success only when its source is poller or webhook", () => {
  const held = (source: string | undefined, status = "reversed") => tx({ status, total_amount: 9_000, created_at: ago(5), metadata: { successAfterReversal: { detectedAt: ago(1), ...(source ? { source } : {}), providerReference: "P", note: "the provider reported success after the customer was already refunded: needs a person to decide" } } });
  it("poller and webhook flags count once the payment is closed reversed; an operator ruling, a missing source and an unknown source never count", async () => {
    held("poller"); held("webhook"); expect(await getRestrictedOutflowSince("u1", since())).toBe(18_000);
    mem.db.reset(); seedCustomer(); held("ops"); held(undefined); held("customer"); held("Webhook"); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
  });
  it("while still pending it counts as pending (once); when it later becomes reversed it keeps counting once, not twice", async () => {
    const row = held("poller", "pending"); expect(await getRestrictedOutflowSince("u1", since())).toBe(9_000); row.status = "reversed"; expect(await getRestrictedOutflowSince("u1", since())).toBe(9_000);
  });
  it("nothing about the payment changes: it stays reversed, no ledger or account write; a recorded return stops it counting", async () => {
    const row = held("webhook"); expect(await completeReturn(row.id as string)).toEqual({ ok: true, replay: false });
    expect(row.status).toBe("reversed"); expect(await getRestrictedOutflowSince("u1", since())).toBe(0); expect(T("ledger_entries")).toHaveLength(0);
  });
  it("the meaning is traced to its writers: holdSuccessAfterReversal is called only from a success verdict, and its sources are poller, webhook and ops (source text in the evidence)", () => {
    const body = fs.readFileSync(path.resolve(__dirname, "../../src/lib/outwardPayments.ts"), "utf8");
    expect(body).toContain('export type ResolveSource = "poller" | "webhook" | "ops";'); expect(body).toContain("if (await reversalCreditPosted(tx.id)) return holdSuccessAfterReversal(tx, by, p.providerReference ?? null);");
    expect(body).toMatch(/successAfterReversal: \{ detectedAt: nowIso\(\), source: by\.source, providerReference, note: detail \}/);
  });
});

// ── W29: the read is bounded by when the payment was last WRITTEN (confirmation), never by when it was created ──
describe("an old payment confirmed recently still counts (no creation-date lookback)", () => {
  const old = (days: number, o: Record<string, unknown>, amount = 12_000) => { mem.db.reset(); seedCustomer(); const when = (o.detectedAt as string | undefined) ?? new Date().toISOString(); return tx({ status: "reversed", total_amount: amount, created_at: new Date(Date.now() - days * 86_400_000).toISOString(), updated_at: when, metadata: meta(o) }); };
  it("created 200 days ago, confirmed now: counts in the new-device window and in today's daily limit", async () => {
    old(200, { detectedAt: ago(0) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos"; try { old(200, { detectedAt: ago(0) }, 45_000); const r = await enforceRules("u1", "withdraw", { amount: 10_000 }); expect(r.allowed).toBe(false); expect(r.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT); } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it("created 200 days ago, confirmed yesterday (30 hours ago): not in the 24-hour window, and not in today's limit", async () => {
    old(200, { detectedAt: ago(30) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos"; try { old(200, { detectedAt: ago(30) }, 45_000); expect((await enforceRules("u1", "withdraw", { amount: 10_000 })).allowed).toBe(true); } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it("created recently, confirmed now: counts; confirmed before the payment existed, in the future, missing or malformed: handled exactly as before", async () => {
    old(1, { detectedAt: ago(0) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
    old(40 / 24, { confirmedAt: ago(50), detectedAt: ago(0) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);                     // before creation: falls back to detectedAt
    old(1, { confirmedAt: new Date(Date.now() + 6 * 60_000).toISOString(), detectedAt: ago(0) }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);   // more than 5 minutes ahead: falls back
    old(1, { detectedAt: undefined }); expect(await getRestrictedOutflowSince("u1", since())).toBe(0); old(1, { detectedAt: "garbage" }); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
  });
  it("a confirmation more than five minutes in the future is not counted; one just inside the tolerance is", async () => {
    old(1, { detectedAt: new Date(Date.now() + 6 * 60_000).toISOString() }); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
    old(1, { detectedAt: new Date(Date.now() + 4 * 60_000).toISOString() }); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
  });
  it("Lagos midnight: money confirmed a minute before today began is not today's, a minute after is (an old payment either way); repeated provider events never move the time", async () => {
    const previous = process.env.TZ; process.env.TZ = "Africa/Lagos";
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0);
      old(200, { detectedAt: new Date(start.getTime() - 60_000).toISOString() }, 45_000); expect((await enforceRules("u1", "withdraw", { amount: 10_000 })).allowed).toBe(true);
      const after = new Date(start.getTime() + 60_000); if (after.getTime() <= Date.now()) { const row = old(200, { detectedAt: after.toISOString() }, 45_000); expect((await enforceRules("u1", "withdraw", { amount: 10_000 })).allowed).toBe(false); const snap = JSON.stringify(row.metadata); await flagSuccessOnReversedPayment({ transactionId: row.id as string }); await flagSuccessOnReversedPayment({ transactionId: row.id as string, providerTimestamp: ago(0) }); expect(JSON.stringify(row.metadata)).toBe(snap); }
    } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
  });
  it("the read stays fail-closed and efficient: one bounded query on updated_at, no creation-date filter, a read error throws", () => {
    const body = fs.readFileSync(path.resolve(__dirname, "../../src/lib/confirmedOutflow.ts"), "utf8"); const fn = body.slice(body.indexOf("export async function sumConfirmedReversedOutflow")); expect(fn).toContain('.gte("updated_at", prefilter)'); expect(fn).not.toContain('.gte("created_at"'); expect(fn).toContain("throw new Error(`confirmed outflow lookup failed");
  });
});

// ── W29: a later contradictory provider FAILURE never clears verified-success evidence ──
describe("a contradictory provider failure does not remove the confirmed outflow; duplicate, delayed and out-of-order events are safe", () => {
  it("the merge helper used by every metadata write keeps the evidence key when a later failure verdict writes its own keys", async () => {
    const { updateTransactionMetadata } = await import("../../src/lib/outwardPayments");
    const row = tx({ status: "pending", total_amount: 9_000, created_at: ago(5), metadata: { providerOutcome: "unknown", successAfterReversal: { source: "poller", detectedAt: ago(1), providerReference: "P", note: "held" } } });
    await updateTransactionMetadata(row.id as string, { providerOutcome: "failed", providerFailureNote: "provider says failed" }); row.status = "reversed";
    expect((row.metadata as Record<string, any>).successAfterReversal).toMatchObject({ source: "poller" }); expect((row.metadata as Record<string, any>).providerOutcome).toBe("failed"); expect(await getRestrictedOutflowSince("u1", since())).toBe(9_000);   // still counted
  });
  it("out of order: failure first then success (flag after reversal), success then failure, and repeats of either, all end with the same evidence counted once", async () => {
    const a = tx({ status: "reversed", total_amount: 8_000, created_at: ago(5), metadata: {} }); await flagSuccessOnReversedPayment({ transactionId: a.id as string }); a.metadata = { ...(a.metadata as object), providerOutcome: "failed" }; await flagSuccessOnReversedPayment({ transactionId: a.id as string }); await flagSuccessOnReversedPayment({ transactionId: a.id as string });
    expect(await getRestrictedOutflowSince("u1", since())).toBe(8_000); expect(a.status).toBe("reversed");
    const evidence = JSON.stringify((a.metadata as Record<string, any>).successAfterReversal); (a.metadata as Record<string, any>).providerOutcome = "failed"; await flagSuccessOnReversedPayment({ transactionId: a.id as string }); expect(JSON.stringify((a.metadata as Record<string, any>).successAfterReversal)).toBe(evidence);
  });
  it("source trace: nothing in the application removes, replaces or nulls successAfterReversal; the failure and reversal paths only merge metadata; only the three writers set it", () => {
    const dir = path.resolve(__dirname, "../../src"); const files: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } }; walk(dir);
    const hits = files.filter(f => fs.readFileSync(f, "utf8").includes("successAfterReversal")).map(f => path.relative(dir, f).replace(/\\/g, "/")).sort();
    expect(hits).toEqual(["lib/confirmedOutflow.ts", "lib/confirmedOutflowReturn.ts", "lib/outwardPayments.ts"]);      // the return module only READS it (for the audit record)
    const src = fs.readFileSync(path.join(dir, "lib/outwardPayments.ts"), "utf8").split("\n"); const writes = src.filter(l => l.includes("successAfterReversal") && !l.trim().startsWith("*") && !l.trim().startsWith("//"));
    for (const l of writes) expect(l).not.toMatch(/delete |\.successAfterReversal\s*=|successAfterReversal:\s*null|successAfterReversal:\s*undefined/);
  });
});
