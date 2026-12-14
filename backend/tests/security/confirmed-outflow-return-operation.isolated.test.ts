import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ROLE_CATALOG, FOUNDER_ONLY } from "../../src/config/adminRoleCatalog";

// The two-person return of a confirmed outflow (founder decisions 11 December 2026; the dedicated permission is approved in principle). The REAL lib/confirmedOutflowReturn.ts over an in-memory database; the audit writer is controllable so audit-first can be proven.
// SIMULATED: no database, no route (none exists), no real audit table. NOT shown: operation through any route, or on a real database.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, auditDown: false, audits: [] as { phase: string; actionType: string; key: string; actorId: string }[], events: [] as string[], sys: [] as string[] }));
vi.mock("../../src/lib/supabase", async () => { const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb(); const supabase = { from: (t: string) => mem.db.from(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } }; return { supabase, createAuthClient: () => supabase }; });
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async (p: { actionType: string; key: string; actorId: string }) => { if (mem.auditDown) return { ok: false, error: "down" }; mem.audits.push({ phase: "intent", actionType: p.actionType, key: p.key, actorId: p.actorId }); return { ok: true }; },
  auditCompletion: async (p: { actionType: string; key: string; actorId: string }, outcome: string) => { mem.audits.push({ phase: outcome, actionType: p.actionType, key: p.key, actorId: p.actorId }); },
  auditBestEffort: async () => undefined, newAuditKey: () => "k", auditAsync: () => undefined,
}));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: { action: string }) => { mem.events.push(a.action); }, generateStr: async () => undefined }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async (e: { event_type: string }) => { mem.sys.push(e.event_type); } }));
import { requestConfirmedOutflowReturn, approveConfirmedOutflowReturn, CONFIRMED_OUTFLOW_RETURN_PERMISSIONS } from "../../src/lib/confirmedOutflowReturn";
import { getRestrictedOutflowSince } from "../../src/lib/deviceBinding";

const KEY = CONFIRMED_OUTFLOW_RETURN_PERMISSIONS.reconcile;
const HOLDER = { permissions: { [KEY]: true } }, WILDCARD = { permissions: { "*": true } }, OTHER = { permissions: { manage_aml_cases: true, reverse_transactions: true } };
const T = (n: string) => mem.db.rows(n);
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const flag = (over: Record<string, unknown> = {}) => ({ successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: ago(0), confirmedAt: ago(0), providerReference: "P1", ...over } });
const seed = (over: Record<string, unknown> = {}) => { const row = { id: "t1", initiated_by: "u1", transaction_type: "withdrawal", status: "reversed", total_amount: 12_000, created_at: ago(5), updated_at: new Date().toISOString(), metadata: flag(), ...over }; T("transactions").push(row); return row; };
const since = () => new Date(Date.now() - 24 * 3_600_000).toISOString();
const req = (over: Record<string, unknown> = {}) => requestConfirmedOutflowReturn({ role: HOLDER, actorId: "staff-a", transactionId: "t1", reason: "funds returned to CHiUBA", evidenceReference: "STMT-2026-12-11-001", ...over } as Parameters<typeof requestConfirmedOutflowReturn>[0]);
const appr = (over: Record<string, unknown> = {}) => approveConfirmedOutflowReturn({ role: HOLDER, actorId: "staff-b", transactionId: "t1", approvalNote: "statement line checked", ...over } as Parameters<typeof approveConfirmedOutflowReturn>[0]);
beforeEach(() => { mem.db.reset(); mem.auditDown = false; mem.audits = []; mem.events = []; mem.sys = []; });

describe("the dedicated permission", () => {
  it("is explicit: no role, not even a wildcard role, satisfies it by default; it is not in the role catalog or the founder-only list; no existing permission is repurposed", async () => {
    seed(); for (const role of [undefined, null, OTHER, WILDCARD, { permissions: { [KEY]: "true" } }, { permissions: { [KEY]: 1 } }, { permissions: {} }]) { for (const f of [() => req({ role }), () => appr({ role })]) { const r = await f(); expect(r.ok).toBe(false); if (!r.ok) { expect(r.status).toBe(403); expect(r.code).toBe("PERMISSION"); } } }
    expect(T("transactions")[0].metadata).toEqual(flag().successAfterReversal ? { successAfterReversal: expect.any(Object) } : {});
    expect(Object.values(ROLE_CATALOG).flat()).not.toContain(KEY); expect(FOUNDER_ONLY).not.toContain(KEY); expect(KEY).toBe("reconcile_confirmed_outflow");
  });
  it("the existing wildcard and permission semantics are unchanged (hasPermission still honours a wildcard; the new key only counts when named)", async () => {
    const { hasPermission, hasExplicitPermission } = await import("../../src/lib/security"); expect(hasPermission(WILDCARD, "manage_aml_cases")).toBe(true); expect(hasExplicitPermission(WILDCARD as never, KEY)).toBe(false); expect(hasExplicitPermission(HOLDER as never, KEY)).toBe(true);
  });
});

describe("step 1, the request", () => {
  it("records who, when, why and the evidence reference as a SEPARATE record; the payment stays reversed and STILL COUNTS; the original evidence is untouched; audit intent comes before and completion after", async () => {
    const row = seed(); const original = JSON.stringify((row.metadata as Record<string, unknown>).successAfterReversal);
    expect(await req()).toEqual({ ok: true, replay: false }); const m = row.metadata as Record<string, any>;
    expect(m.outflowReturnRequest).toMatchObject({ requestedBy: "staff-a", reason: "funds returned to CHiUBA", evidenceReference: "STMT-2026-12-11-001" }); expect(typeof m.outflowReturnRequest.requestedAt).toBe("string");
    expect(JSON.stringify(m.successAfterReversal)).toBe(original); expect(m.outflowReturned).toBeUndefined(); expect(row.status).toBe("reversed"); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
    expect(mem.audits.map(a => a.phase)).toEqual(["intent", "completed"]); expect(mem.audits[0].actionType).toBe("request_confirmed_outflow_return");
  });
  it("needs a reason and an evidence reference (at least 8 characters each) and an eligible payment: an ordinary reversal, a failed or pending payment and an unknown one are refused with nothing written", async () => {
    seed({ id: "ordinary", metadata: {} }); seed({ id: "failed", status: "failed" }); seed({ id: "pending", status: "pending" }); seed({ id: "ops", metadata: flag({ source: "ops" }) }); seed({ id: "deposit", transaction_type: "deposit" });
    for (const [id, status, code] of [["ordinary", 409, "NOT_CONFIRMED_OUTFLOW"], ["failed", 409, "NOT_CONFIRMED_OUTFLOW"], ["pending", 409, "NOT_CONFIRMED_OUTFLOW"], ["ops", 409, "NOT_CONFIRMED_OUTFLOW"], ["deposit", 409, "NOT_CONFIRMED_OUTFLOW"], ["nope", 404, "NOT_FOUND"]] as const) { const r = await req({ transactionId: id }); expect(r).toMatchObject({ ok: false, status, code }); }
    seed(); for (const bad of [{ reason: "" }, { reason: "short" }, { evidenceReference: " " }, { evidenceReference: "x" }, { actorId: "" }]) expect(await req(bad)).toMatchObject({ ok: false, status: 400, code: "EVIDENCE_REQUIRED" });
    expect(T("transactions").every(t => !(t.metadata as Record<string, unknown>).outflowReturnRequest)).toBe(true);
  });
  it("is idempotent: the same person repeating it changes nothing and writes no second audit; a different person is told a request exists; after a return nobody can request", async () => {
    const row = seed(); await req(); const snap = JSON.stringify(row.metadata); const audits = mem.audits.length;
    expect(await req()).toEqual({ ok: true, replay: true }); expect(JSON.stringify(row.metadata)).toBe(snap); expect(mem.audits).toHaveLength(audits);
    expect(await req({ actorId: "staff-c" })).toMatchObject({ ok: false, status: 409, code: "ALREADY_REQUESTED" }); await appr(); expect(await req({ actorId: "staff-d" })).toMatchObject({ ok: false, status: 409, code: "ALREADY_RETURNED" });
  });
});

describe("step 2, the approval by a DIFFERENT person", () => {
  it("self-approval is rejected and writes nothing; so is approval with no request", async () => {
    const row = seed(); expect(await appr()).toMatchObject({ ok: false, status: 409, code: "NO_REQUEST" }); await req();
    const snap = JSON.stringify(row.metadata); const audits = mem.audits.length; expect(await appr({ actorId: "staff-a" })).toMatchObject({ ok: false, status: 403, code: "SELF_APPROVAL" }); expect(JSON.stringify(row.metadata)).toBe(snap); expect(mem.audits).toHaveLength(audits);
  });
  it("a different permitted person approves: the return record names both people, the original evidence and the request survive byte-for-byte, the payment stays reversed, and the amount stops counting; nothing else moves", async () => {
    const row = seed(); await req(); const m0 = row.metadata as Record<string, any>; const evidence = JSON.stringify(m0.successAfterReversal), request = JSON.stringify(m0.outflowReturnRequest);
    expect(await appr()).toEqual({ ok: true, replay: false }); const m = row.metadata as Record<string, any>;
    expect(m.outflowReturned).toMatchObject({ by: "staff-b", requestedBy: "staff-a", reason: "funds returned to CHiUBA", approvalNote: "statement line checked", evidenceReference: "STMT-2026-12-11-001" });
    expect(JSON.stringify(m.successAfterReversal)).toBe(evidence); expect(JSON.stringify(m.outflowReturnRequest)).toBe(request); expect(row.status).toBe("reversed"); expect(await getRestrictedOutflowSince("u1", since())).toBe(0);
    for (const t of ["ledger_entries", "accounts", "payment_references", "transaction_attempts"]) expect(T(t), t).toHaveLength(0); expect(mem.sys).toEqual(["outward_payment_confirmed_outflow_returned"]); expect(mem.events).toContain("outward_payment_confirmed_outflow_returned");
    expect(mem.audits.filter(a => a.actionType === "approve_confirmed_outflow_return").map(a => a.phase)).toEqual(["intent", "completed"]);
  });
  it("needs an approval note; is idempotent for the same approver; a second, different approver is refused; two simultaneous approvals produce exactly one return record", async () => {
    const row = seed(); await req(); expect(await appr({ approvalNote: "" })).toMatchObject({ ok: false, status: 400 });
    const results = await Promise.all([appr({ actorId: "staff-b" }), appr({ actorId: "staff-c" })]); expect(results.filter(r => r.ok && !r.replay)).toHaveLength(1);
    const winner = (row.metadata as Record<string, any>).outflowReturned.by; expect(["staff-b", "staff-c"]).toContain(winner); expect(await appr({ actorId: winner })).toEqual({ ok: true, replay: true }); expect(await appr({ actorId: winner === "staff-b" ? "staff-c" : "staff-b" })).toMatchObject({ ok: false, code: "ALREADY_RETURNED" });
  });
  it("a held payment that was later closed reversed (provider-sourced flag) can be returned; an operator-sourced flag cannot", async () => {
    seed({ id: "t1", metadata: { successAfterReversal: { source: "poller", detectedAt: ago(1), providerReference: "P", note: "held" } } }); expect(await req()).toEqual({ ok: true, replay: false }); expect(await appr()).toEqual({ ok: true, replay: false });
    seed({ id: "t2", metadata: { successAfterReversal: { source: "ops", detectedAt: ago(1) } } }); expect(await req({ transactionId: "t2" })).toMatchObject({ ok: false, code: "NOT_CONFIRMED_OUTFLOW" });
  });
});

describe("audit-first and failure safety", () => {
  it("if the audit intent cannot be persisted, the request and the approval are REFUSED (503) and nothing is written", async () => {
    const row = seed(); mem.auditDown = true; expect(await req()).toMatchObject({ ok: false, status: 503, code: "AUDIT_UNAVAILABLE" }); expect((row.metadata as Record<string, unknown>).outflowReturnRequest).toBeUndefined();
    mem.auditDown = false; await req(); mem.auditDown = true; expect(await appr()).toMatchObject({ ok: false, status: 503, code: "AUDIT_UNAVAILABLE" }); expect((row.metadata as Record<string, unknown>).outflowReturned).toBeUndefined(); expect(await getRestrictedOutflowSince("u1", since())).toBe(12_000);
  });
  it("a payment changed by someone else between the read and the write is not overwritten; the audit records the attempt as failed, not completed", async () => {
    const row = seed(); const read = mem.db.from.bind(mem.db); let armed = true;
    mem.db.from = (t: string) => { const b = read(t) as Record<string, any>; if (t === "transactions" && armed) { const upd = b.update; b.update = (x: unknown) => { armed = false; row.updated_at = "2099-01-01T00:00:00.000Z"; return upd(x); }; } return b; };
    try { expect(await req()).toMatchObject({ ok: false, status: 409, code: "CHANGED" }); expect((row.metadata as Record<string, unknown>).outflowReturnRequest).toBeUndefined(); expect(mem.audits.map(a => a.phase)).toEqual(["intent", "failed"]); } finally { delete (mem.db as unknown as Record<string, unknown>).from; }
  });
});

describe("inaccessible until separately authorised", () => {
  const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../src", p), "utf8");
  it("no route, job or webhook references it; it is not exported from the route layer; the module documents that", () => {
    const dir = path.resolve(__dirname, "../../src"); const files: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } }; walk(dir);
    const isComment = (l: string) => { const t = l.trim(); return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*"); }; const code = (f: string) => fs.readFileSync(f, "utf8").split(String.fromCharCode(10)).filter(l => !isComment(l)).join(String.fromCharCode(10)); const users = files.filter(f => /confirmedOutflowReturn|requestConfirmedOutflowReturn|approveConfirmedOutflowReturn/.test(code(f))).map(f => path.relative(dir, f).replace(/\\/g, "/")); expect(users).toEqual(["lib/confirmedOutflowReturn.ts"]);
    expect(src("lib/confirmedOutflowReturn.ts")).toContain("NO ROUTE CALLS THIS");
  });
});
