import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Failure attribution (Area C) and FD-06 maker-checker. ISOLATED (verification levels 1-2): pure derivation, a small in-memory stand-in for the UNAPPLIED
// failure_attributions table, and source-level guards. The database guard trigger and constraints are checked by reading the migration text only - NOT executed.
const emitted: any[] = [];
vi.mock("../../src/lib/signals", () => ({ emitSignal: async (a: any) => { emitted.push(a); }, RULES: new Proxy({}, { get: (_t, k) => `rule:${String(k)}` }) }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { classifyFailureCause, chargesMember, deriveAttribution, emitSignalIfMemberCaused, recordFailureAttribution, loadFailureAttributions, evidenceProblem, FAILURE_CAUSES, type AttributionRow } from "../../src/lib/failureAttribution";
import { recordStep, confirmStep, resolveStep, memberAttributionView, emitMemberSignal, ATTRIBUTION_PERMISSIONS } from "../../src/lib/attributionAuthority";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const SRC = path.join(__dirname, "..", "..", "src");
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");

// An in-memory stand-in for failure_attributions (insert with a unique idempotency key and an id; select/eq/order). The database trigger is NOT emulated.
let attrRows: any[] = []; let nextId = 1;
const realFrom = (fakeSupabase as any).from.bind(fakeSupabase);
function install() {
  attrRows = []; nextId = 1;
  (fakeSupabase as any).from = (t: string) => {
    if (t !== "failure_attributions") return realFrom(t);
    return {
      insert: (row: any) => {
        const dup = attrRows.some(r => r.idempotency_key === row.idempotency_key);
        const res = dup ? { data: null, error: { code: "23505", message: "duplicate key" } } : (() => { const r = { id: nextId++, recorded_at: new Date(2026, 10, 3, 10, 0, nextId).toISOString(), action: "record", reason: null, confirms_id: null, ...row }; attrRows.push(r); return { data: { id: r.id }, error: null }; })();
        const p: any = Promise.resolve(res); p.select = () => ({ maybeSingle: async () => res }); return p;
      },
      select: () => { const f: Record<string, any> = {}; const q: any = { eq: (k: string, v: any) => { f[k] = v; return q; }, order: () => q, then: (ok: any, bad: any) => Promise.resolve({ data: attrRows.filter(r => Object.entries(f).every(([k, v]) => r[k] === v)), error: null }).then(ok, bad) }; return q; },
    };
  };
}
const restore = () => { (fakeSupabase as any).from = realFrom; };
const role = (...perms: string[]) => ({ permissions: Object.fromEntries(perms.map(p => [p, true])) });
const MEMBER_EV = { independent_fact: "balance 100 before a 500 transfer", fact_source: "ledger snapshot before the attempt" };
const PROVIDER_EV = { provider_incident_ref: "INC-1" };
beforeEach(() => { resetAll(); emitted.length = 0; install(); });

const row = (o: Partial<AttributionRow>): AttributionRow => ({ transaction_id: "t1", cause: "unresolved", basis: "b", evidence: {}, recorded_by: null, recorded_at: "2026-11-01T10:00:00Z", ...o });

describe("a live failure site never charges a member on its own", () => {
  it("a provider failure with no proof, a member-side indication, and no evidence are all unresolved and not charged", () => {
    for (const source of ["provider_response", "provider_webhook"] as const) expect(classifyFailureCause({ source, providerCode: "05" })).toMatchObject({ cause: "unresolved", chargesMember: false });
    expect(classifyFailureCause({ source: "provider_response", memberCausedProven: true })).toMatchObject({ cause: "unresolved", chargesMember: false });
    expect(classifyFailureCause({ source: "member_action", memberCausedProven: true })).toMatchObject({ cause: "unresolved", chargesMember: false });
    expect(classifyFailureCause({ source: "none" })).toMatchObject({ cause: "unresolved", chargesMember: false });
  });
  it("system-side causes are named and never charged", () => {
    expect(classifyFailureCause({ source: "ledger_error" })).toMatchObject({ cause: "platform", chargesMember: false });
    expect(classifyFailureCause({ source: "maintenance_gate" })).toMatchObject({ cause: "maintenance", chargesMember: false });
    expect(classifyFailureCause({ source: "account_state" })).toMatchObject({ cause: "account_restriction", chargesMember: false });
    expect(classifyFailureCause({ source: "admin_decision" })).toMatchObject({ cause: "admin_action", chargesMember: false });
  });
  it("only a CONFIRMED attribution charges (the token is set only by attributionAuthority)", () => {
    expect(chargesMember({ source: "confirmed_attribution" })).toBe(false);
    expect(chargesMember({ source: "confirmed_attribution", confirmedAttribution: true })).toBe(true);
  });
  it("every cause the classifier can return is recognised", () => {
    for (const s of ["provider_response", "provider_webhook", "ledger_error", "admin_decision", "maintenance_gate", "account_state", "member_action", "none"] as const) for (const proven of [true, false]) expect(FAILURE_CAUSES).toContain(classifyFailureCause({ source: s, memberCausedProven: proven }).cause);
  });
  it("the signal gate emits only for a confirmed attribution", async () => {
    const args: any = { userId: "u", eventId: "e", eventType: "transfer_failed", ruleId: "r", signalCore: "stability", rawSignal: -0.2, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId: "t" };
    await emitSignalIfMemberCaused({ source: "provider_response", memberCausedProven: true }, args); await emitSignalIfMemberCaused({ source: "ledger_error" }, args); await emitSignalIfMemberCaused({ source: "admin_decision" }, args);
    expect(emitted).toHaveLength(0);
    await emitSignalIfMemberCaused({ source: "confirmed_attribution", confirmedAttribution: true }, args); expect(emitted).toHaveLength(1);
  });
});

describe("derivation from the append-only rows (maker-checker)", () => {
  it("no rows is unresolved, never member", () => { expect(deriveAttribution([])).toMatchObject({ cause: "unresolved", status: "none", chargesMember: false, history: 0 }); });
  it("a non-member cause with its evidence takes effect; without the evidence it is ignored and says why", () => {
    expect(deriveAttribution([row({ id: 1, cause: "provider", recorded_by: "a", evidence: PROVIDER_EV })])).toMatchObject({ cause: "provider", status: "confirmed", chargesMember: false });
    const d = deriveAttribution([row({ id: 1, cause: "provider", recorded_by: "a", evidence: {} })]);
    expect(d).toMatchObject({ cause: "unresolved", chargesMember: false }); expect(d.reasons.join(" ")).toMatch(/ignored/);
  });
  it("a member finding alone does nothing; the recorder confirming their own finding does nothing", () => {
    const rec = row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV });
    expect(deriveAttribution([rec])).toMatchObject({ cause: "unresolved", status: "awaiting_confirmation", chargesMember: false });
    expect(deriveAttribution([rec, row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV })])).toMatchObject({ status: "awaiting_confirmation", chargesMember: false });
  });
  it("a member finding confirmed by a DIFFERENT person with the required evidence charges the member; a confirmation without evidence does not", () => {
    const rec = row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV });
    expect(deriveAttribution([rec, row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "b", evidence: MEMBER_EV })])).toMatchObject({ cause: "member", status: "confirmed", chargesMember: true });
    expect(deriveAttribution([rec, row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "b", evidence: {} })])).toMatchObject({ chargesMember: false });
    expect(deriveAttribution([rec, row({ id: 2, action: "confirm", confirms_id: 99, cause: "member", recorded_by: "b", evidence: MEMBER_EV })])).toMatchObject({ chargesMember: false });   // confirms another record
  });
  it("different causes conflict and charge nothing, even when one is a confirmed member finding", () => {
    const rows = [row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV }), row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "b", evidence: MEMBER_EV }), row({ id: 3, cause: "provider", recorded_by: "c", evidence: PROVIDER_EV, recorded_at: "2026-11-02T10:00:00Z" })];
    expect(deriveAttribution(rows)).toMatchObject({ status: "conflict", conflicting: true, chargesMember: false, cause: "unresolved" });
  });
  it("a reviewer resolves a conflict; a resolution needs a reason and evidence; a participant cannot resolve to member", () => {
    const base = [row({ id: 1, cause: "provider", recorded_by: "a", evidence: PROVIDER_EV }), row({ id: 2, cause: "platform", recorded_by: "b", evidence: { internal_error_ref: "E1" }, recorded_at: "2026-11-01T11:00:00Z" })];
    const resolve = (o: Partial<AttributionRow>) => row({ id: 9, action: "resolve", recorded_by: "boss", reason: "checked both", recorded_at: "2026-11-03T10:00:00Z", ...o });
    expect(deriveAttribution([...base, resolve({ cause: "platform", evidence: { internal_error_ref: "E1" } })])).toMatchObject({ status: "resolved", cause: "platform", chargesMember: false });
    expect(deriveAttribution([...base, resolve({ cause: "platform", evidence: { internal_error_ref: "E1" }, reason: " " })])).toMatchObject({ status: "conflict" });
    expect(deriveAttribution([...base, resolve({ cause: "platform", evidence: {} })])).toMatchObject({ status: "conflict" });
    const withMember = [row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV }), row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "b", evidence: MEMBER_EV }), row({ id: 3, cause: "provider", recorded_by: "c", evidence: PROVIDER_EV, recorded_at: "2026-11-02T10:00:00Z" })];
    expect(deriveAttribution([...withMember, resolve({ cause: "member", evidence: MEMBER_EV, recorded_by: "a" })])).toMatchObject({ status: "conflict", chargesMember: false });   // a took part
    expect(deriveAttribution([...withMember, resolve({ cause: "member", evidence: MEMBER_EV })])).toMatchObject({ status: "resolved", cause: "member", chargesMember: true });
  });
  it("history is only ever added to: deriving does not modify the rows, and a later row supersedes in reading while earlier rows remain", () => {
    const rows = [row({ id: 1, cause: "provider", recorded_by: "a", evidence: PROVIDER_EV }), row({ id: 2, cause: "provider", recorded_by: "b", evidence: PROVIDER_EV, recorded_at: "2026-11-02T10:00:00Z" })];
    const copy = JSON.stringify(rows); const d = deriveAttribution(rows); expect(JSON.stringify(rows)).toBe(copy); expect(d.history).toBe(2);
  });
  it("the evidence requirement is cause-specific", () => {
    expect(evidenceProblem("provider", { provider_response_code: "91" })).toBeNull(); expect(evidenceProblem("provider", {})).toMatch(/needs/);
    expect(evidenceProblem("member", { independent_fact: "x" })).toMatch(/needs/); expect(evidenceProblem("member", MEMBER_EV)).toBeNull();
    expect(evidenceProblem("maintenance", { maintenance_window_id: "m1" })).toBeNull(); expect(evidenceProblem("unresolved", {})).toBeNull();
  });
});

describe("authority: who may take each step", () => {
  it("the three permissions are separate and no role holds them by default", async () => {
    expect(Object.values(ATTRIBUTION_PERMISSIONS)).toEqual(["record_failure_cause", "confirm_failure_attribution", "resolve_attribution_conflict"]);
    expect(await recordStep({ role: role("confirm_failure_attribution"), actorId: "a", subjectId: "t1", cause: "provider", basis: "x", evidence: PROVIDER_EV })).toMatchObject({ ok: false, status: 403 });
    expect(await confirmStep({ role: role("record_failure_cause"), actorId: "b", recordId: 1, subjectId: "t1", evidence: MEMBER_EV })).toMatchObject({ ok: false, status: 403 });
    expect(await resolveStep({ role: role("record_failure_cause", "confirm_failure_attribution"), actorId: "c", subjectId: "t1", cause: "provider", reason: "r", evidence: PROVIDER_EV })).toMatchObject({ ok: false, status: 403 });
    expect(await recordStep({ role: null, actorId: "a", subjectId: "t1", cause: "provider", basis: "x", evidence: PROVIDER_EV })).toMatchObject({ ok: false, status: 403 });
    expect(attrRows).toHaveLength(0);
  });
  it("a recorder cannot confirm their own member finding, even a super-admin; a different authorised person can, once", async () => {
    const rec = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "balance was too low", evidence: MEMBER_EV });
    expect(rec).toMatchObject({ ok: true, data: { derived: { status: "awaiting_confirmation", chargesMember: false } } });
    const id = (rec as any).data.id;
    expect(await confirmStep({ role: { permissions: { "*": true } }, actorId: "a", recordId: id, subjectId: "t1", evidence: MEMBER_EV })).toMatchObject({ ok: false, status: 403 });
    expect(await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: id, subjectId: "t1", evidence: {} })).toMatchObject({ ok: false, status: 400 });
    const ok = await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: id, subjectId: "t1", evidence: MEMBER_EV, userIdForSignal: "member1" });
    expect(ok).toMatchObject({ ok: true, data: { derived: { status: "confirmed", chargesMember: true } } });
    expect(await confirmStep({ role: role("confirm_failure_attribution"), actorId: "c", recordId: id, subjectId: "t1", evidence: MEMBER_EV })).toMatchObject({ ok: false, status: 409 });
  });
  it("a member cause without evidence cannot even be recorded; nothing is written", async () => {
    expect(await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "x", evidence: {} })).toMatchObject({ ok: false, status: 400 });
    expect(attrRows).toHaveLength(0);
  });
  it("only a conflict can be resolved", async () => {
    expect(await resolveStep({ role: role("resolve_attribution_conflict"), actorId: "boss", subjectId: "t1", cause: "provider", reason: "r", evidence: PROVIDER_EV })).toMatchObject({ ok: false, status: 409 });
    await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "provider", basis: "p", evidence: PROVIDER_EV });
    await recordStep({ role: role("record_failure_cause"), actorId: "b", subjectId: "t1", cause: "platform", basis: "q", evidence: { internal_error_ref: "E" } });
    expect(deriveAttribution(await loadFailureAttributions("t1"))).toMatchObject({ status: "conflict", chargesMember: false });
    const r = await resolveStep({ role: role("resolve_attribution_conflict"), actorId: "boss", subjectId: "t1", cause: "platform", reason: "logs confirm the platform error", evidence: { internal_error_ref: "E" } });
    expect(r).toMatchObject({ ok: true, data: { derived: { status: "resolved", cause: "platform" } } });
  });
  it("every step is written to the audit log with actor and reason, and history only grows", async () => {
    await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "provider", basis: "incident", evidence: PROVIDER_EV });
    const audit = T("admin_actions"); expect(audit.some(r => r.action_type === "failure_attribution_recorded" && r.actor_id === "a" && r.reason === "incident")).toBe(true);
    const before = JSON.stringify(attrRows); await recordStep({ role: role("record_failure_cause"), actorId: "b", subjectId: "t1", cause: "provider", basis: "second look", evidence: PROVIDER_EV });
    expect(attrRows).toHaveLength(2); expect(JSON.stringify(attrRows.slice(0, 1))).toBe(JSON.stringify(JSON.parse(before)));
  });
});

describe("consequences of a settled attribution", () => {
  it("a confirmed non-member cause on a failed contribution appends an exemption (separate evidence) exactly once; the contribution row is untouched", async () => {
    T("group_cycle_contributions").push({ id: "ob1", transaction_id: "t1", status: "missed" }); const before = JSON.stringify(T("group_cycle_contributions"));
    const r1: any = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "provider", basis: "provider outage", evidence: PROVIDER_EV });
    expect(r1.data.exemption).toMatch(/created 1/);
    const ex = T("group_obligation_exemptions"); expect(ex).toHaveLength(1); expect(ex[0]).toMatchObject({ obligation_id: "ob1", cause: "provider_failure", recorded_by: "a" });
    const r2: any = await recordStep({ role: role("record_failure_cause"), actorId: "b", subjectId: "t1", cause: "provider", basis: "provider outage, second report", evidence: PROVIDER_EV });
    expect(r2.data.exemption).toMatch(/already recorded/); expect(T("group_obligation_exemptions")).toHaveLength(1);
    expect(JSON.stringify(T("group_cycle_contributions"))).toBe(before);
  });
  it("a member cause never creates an exemption - neither when recorded nor after it is confirmed", async () => {
    T("group_cycle_contributions").push({ id: "ob1", transaction_id: "t1", status: "missed" });
    const rec: any = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "x", evidence: MEMBER_EV });
    expect(T("group_obligation_exemptions")).toHaveLength(0);
    const c: any = await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: rec.data.id, subjectId: "t1", evidence: MEMBER_EV, userIdForSignal: "m" });
    expect(c.ok).toBe(true); expect(T("group_obligation_exemptions")).toHaveLength(0);
  });
  it("a conflict resolved TO member by a reviewer creates no exemption either (the exemption follows non-member causes only)", async () => {
    T("group_cycle_contributions").push({ id: "ob1", transaction_id: "t1", status: "missed" });
    const rec: any = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "x", evidence: MEMBER_EV });
    await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: rec.data.id, subjectId: "t1", evidence: MEMBER_EV, userIdForSignal: "m" });
    await recordStep({ role: role("record_failure_cause"), actorId: "c", subjectId: "t1", cause: "provider", basis: "p", evidence: PROVIDER_EV });
    expect(T("group_obligation_exemptions")).toHaveLength(0);                                                       // a conflict: nothing is exempted yet
    const r: any = await resolveStep({ role: role("resolve_attribution_conflict"), actorId: "boss", subjectId: "t1", cause: "member", reason: "provider logs show no outage", evidence: MEMBER_EV, userIdForSignal: "m" });
    expect(r.data.derived).toMatchObject({ status: "resolved", cause: "member" }); expect(r.data.exemption).toMatch(/^none/); expect(T("group_obligation_exemptions")).toHaveLength(0);
  });
  it("the member signal function itself refuses anything that is not a confirmed member finding", async () => {
    T("events").push({ id: "ev-orig", event_type: "transfer_failed", transaction_id: "t1", aggregate_id: "m", created_at: "2026-11-01T00:00:00Z" });      // the original event EXISTS, so only the guard can prevent emission
    const notCharging = deriveAttribution([row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV })]);     // awaiting confirmation
    expect(await emitMemberSignal(notCharging, "t1", "transaction", "m")).toMatch(/not emitted/); expect(emitted).toHaveLength(0);
    const provider = deriveAttribution([row({ id: 1, cause: "provider", recorded_by: "a", evidence: PROVIDER_EV })]);
    expect(await emitMemberSignal(provider, "t1", "transaction", "m")).toMatch(/not emitted/); expect(emitted).toHaveLength(0);
  });
  it("a confirmed member finding emits exactly one negative signal against the ORIGINAL event; nothing is emitted before confirmation", async () => {
    T("events").push({ id: "ev-orig", event_type: "transfer_failed", transaction_id: "t1", aggregate_id: "member1", created_at: "2026-11-01T00:00:00Z" });
    const rec: any = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t1", cause: "member", basis: "balance too low", evidence: MEMBER_EV });
    expect(emitted).toHaveLength(0);
    const c: any = await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: rec.data.id, subjectId: "t1", evidence: MEMBER_EV, userIdForSignal: "member1" });
    expect(c.data.signal).toBe("emitted"); expect(emitted).toHaveLength(1); expect(emitted[0]).toMatchObject({ userId: "member1", eventId: "ev-orig", signalDirection: "negative", transactionId: "t1" });
  });
  it("no original event means no signal (it is never invented)", async () => {
    const rec: any = await recordStep({ role: role("record_failure_cause"), actorId: "a", subjectId: "t9", cause: "member", basis: "b", evidence: MEMBER_EV });
    const c: any = await confirmStep({ role: role("confirm_failure_attribution"), actorId: "b", recordId: rec.data.id, subjectId: "t9", evidence: MEMBER_EV, userIdForSignal: "m" });
    expect(c.data.signal).toMatch(/original event could not be found/); expect(emitted).toHaveLength(0);
  });
});

describe("what a member can see and how to challenge", () => {
  it("exposes outcome and explanation only: no admin identities or evidence values; a member finding offers the challenge route", () => {
    const rows = [row({ id: 1, cause: "member", recorded_by: "admin-a", evidence: MEMBER_EV }), row({ id: 2, action: "confirm", confirms_id: 1, cause: "member", recorded_by: "admin-b", evidence: MEMBER_EV })];
    const v = memberAttributionView(rows); const s = JSON.stringify(v);
    expect(v).toMatchObject({ status: "confirmed", cause: "member", canChallenge: true }); expect(v.challenge).toMatch(/support ticket/i);
    expect(s).not.toMatch(/admin-a|admin-b|balance 100|ledger snapshot/);
    expect(memberAttributionView([])).toMatchObject({ status: "none", canChallenge: false, challenge: null });
    expect(memberAttributionView([row({ id: 1, cause: "provider", recorded_by: "a", evidence: PROVIDER_EV })])).toMatchObject({ cause: "not_member", canChallenge: false });
    expect(memberAttributionView([row({ id: 1, cause: "member", recorded_by: "a", evidence: MEMBER_EV })])).toMatchObject({ status: "awaiting_confirmation", cause: "unresolved" });
  });
  it("the member route reads only the member's own transactions", () => {
    const src = read("routes/support.ts"); expect(src).toContain('router.get("/attributions"'); const blk = src.slice(src.indexOf('router.get("/attributions"'), src.indexOf('router.get("/tickets"'));
    expect(blk).toContain('.eq("initiated_by", req.userId!)'); expect(blk).not.toMatch(/recorded_by|evidence/); expect(blk).toContain("memberAttributionView");
  });
});

describe("the append-only record and the migration (text only - NOT executed)", () => {
  it("recordFailureAttribution validates, is idempotent, and loading returns [] when the table is absent", async () => {
    expect(await recordFailureAttribution({ transactionId: "t1", cause: "provider", basis: "b", evidence: {}, recordedBy: "a" })).toMatchObject({ ok: false });
    expect(await recordFailureAttribution({ transactionId: "t1", cause: "bogus" as any, basis: "b", recordedBy: "a" })).toMatchObject({ ok: false });
    const i = { transactionId: "t1", cause: "provider" as const, basis: "incident", evidence: PROVIDER_EV, recordedBy: "a" };
    expect(await recordFailureAttribution(i)).toMatchObject({ ok: true }); expect(await recordFailureAttribution(i)).toMatchObject({ ok: true, duplicate: true }); expect(attrRows).toHaveLength(1);
    restore(); expect(await loadFailureAttributions("t1")).toEqual([]);
  });
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261103100000_failure_attributions.sql"), "utf8");
  it("is append-only, insert/select only, with the maker-checker guard and constraints", () => {
    expect(sql).toMatch(/WRITTEN BUT NOT APPLIED/); expect(sql).toMatch(/NOT VERIFIED on any engine/);
    expect(sql).toMatch(/BEFORE UPDATE OR DELETE/); expect(sql).toMatch(/BEFORE TRUNCATE/); expect(sql).toMatch(/ENABLE ALWAYS TRIGGER trg_fa_immutable_row/);
    expect(sql).toMatch(/GRANT SELECT, INSERT ON TABLE public\.failure_attributions TO service_role/); expect(sql).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)/);
    expect(sql).toMatch(/failure_attribution_guard/); expect(sql).toMatch(/cannot be confirmed by the person who recorded it/); expect(sql).toMatch(/uq_failure_attributions_one_confirm/);
    expect(sql).toMatch(/failure_attributions_member_evidence CHECK \(cause <> 'member' OR \(evidence \? 'independent_fact' AND evidence \? 'fact_source'\)\)/);
    expect(sql).toMatch(/failure_attributions_resolve_reason/); expect(sql).toMatch(/failure_attributions_actor/);
  });
  it("nothing in the application writes or reads the table except the modules written for it (Stage 3B: plus attributionCorrections, read-only)", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && fs.readFileSync(p, "utf8").includes("failure_attributions")) hits.push(path.relative(SRC, p).replace(/\\/g, "/")); } };
    walk(SRC); expect(hits.sort()).toEqual(["lib/attributionAuthority.ts", "lib/attributionCorrections.ts", "lib/failureAttribution.ts"]);   // Stage 3B F: attributionCorrections reads it (corrections link to findings; it never writes the table)
  });
  it("only attributionAuthority sets the confirmedAttribution token; the original failure code never updates events, transactions or ledger", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /confirmedAttribution:\s*true/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(SRC, p).replace(/\\/g, "/")); } };
    walk(SRC); expect(hits).toEqual(["lib/attributionAuthority.ts"]);
    for (const f of ["lib/failureAttribution.ts", "lib/attributionAuthority.ts"]) expect(read(f)).not.toMatch(/\.from\("(transactions|events|ledger_entries|group_obligation_events|operational_outcomes)"\)\.(update|delete|upsert)\(/);
  });
});

describe("the four live failure sites still go through the gate", () => {
  it("none emits a failed-payment signal directly", () => {
    const sites: [string, RegExp][] = [["routes/wallet.ts", /emitSignalIfMemberCaused\([^\n]*RULES\.DEPOSIT_FAILED/], ["routes/wallet.ts", /emitSignalIfMemberCaused\([^\n]*RULES\.TRANSFER_FAILED/], ["lib/withdrawalRelease.ts", /emitSignalIfMemberCaused\([^\n]*RULES\.TRANSFER_FAILED/], ["routes/webhooks.ts", /emitSignalIfMemberCaused\([^\n]*RULES\.DEPOSIT_FAILED/]];
    for (const [f, re] of sites) expect(re.test(read(f)), `${f} ${re}`).toBe(true);
    for (const f of ["routes/wallet.ts", "lib/withdrawalRelease.ts", "routes/webhooks.ts"]) expect(/\bemitSignal\([^\n]*RULES\.(DEPOSIT|TRANSFER)_FAILED/.test(read(f)), f).toBe(false);
  });
});

describe("exemption duplicate protection (found by the local-engine verification)", () => {
  it("the exemptions migration carries a unique index on (obligation, cause), and the module treats a unique violation as an already-recorded exemption", async () => {
    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261102100000_group_obligation_exemptions.sql"), "utf8");
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_goex_obligation_cause ON public\.group_obligation_exemptions \(obligation_id, cause\)/);
    const { recordObligationExemption } = await import("../../src/lib/obligationExemptions");
    const orig = (fakeSupabase as any).from;
    (fakeSupabase as any).from = (t: string) => t === "group_obligation_exemptions" ? { insert: async () => ({ error: { code: "23505", message: "dup" } }) } : orig(t);
    try { expect(await recordObligationExemption({ obligationId: "o", cause: "provider_failure", note: "n", recordedBy: "a" })).toEqual({ ok: true, duplicate: true }); } finally { (fakeSupabase as any).from = orig; }
  });
});
