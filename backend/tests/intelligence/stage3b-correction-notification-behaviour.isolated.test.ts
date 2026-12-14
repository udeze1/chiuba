import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Stage 3B Area 3: the BEHAVIOUR of the proposed notification emitter (not just its text). The .txt proposal is compiled here with the TypeScript compiler and run against scripted stand-ins for the database and the event
// emitter. Nothing is sent anywhere; the frozen registry is untouched. These tests are what the "correction stands, no duplicate, no leak" requirements rest on.
const SRC = fs.readFileSync(path.join(__dirname, "..", "..", "proposals", "attribution-correction-notification", "attributionCorrectionNotice.proposed.ts.txt"), "utf8");
const js = ts.transpileModule(SRC, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;

type Row = Record<string, any>;
let tables: Record<string, Row[]> = {}; const emitted: any[] = []; let emitFails = false; let existingNotices: Row[] = [];
const db = { from: (t: string) => { const c: any = {
  select: () => c, eq: () => c, contains: () => c, limit: async () => ({ data: t === "events" ? existingNotices : [], error: null }),
  maybeSingle: async () => ({ data: (tables[t] ?? [])[0] ?? null, error: null }), }; return c; } };
function load() {
  const mod: any = { exports: {} };
  const req = (id: string) => id === "./supabase" ? { supabase: db } : id === "./events" ? { emitEvent: async (e: any) => { if (emitFails) throw new Error("event store unavailable"); emitted.push(e); return { id: "evt" }; } } : (() => { throw new Error("unexpected import " + id); })();
  new Function("require", "module", "exports", js)(req, mod, mod.exports); return mod.exports as typeof import("../../proposals/attribution-correction-notification/never") & Record<string, any>;
}
const ON = { ENABLE_CORRECTION_NOTIFICATIONS: "true" };
const base = { correctionId: 7, replay: false, kind: "withdrawn", newCause: null, transactionId: "tx1", actorId: "staff-1" } as const;
beforeEach(() => { tables = { transactions: [{ initiated_by: "member-1" }], group_cycle_contributions: [{ group_id: "g1", cycle_number: 3 }], groups: [{ name: "Ajo Market Women" }] }; emitted.length = 0; emitFails = false; existingNotices = []; });

describe("the proposed notice behaves as designed", () => {
  it("OFF by default: nothing is read and nothing is sent", async () => { const m = load(); expect(await m.notifyCorrection({ ...base, env: {} })).toBe("skipped"); expect(emitted).toHaveLength(0); });
  it("ON: one event to the MEMBER, with exactly four display-safe fields and the neutral sentence for an internal cause", async () => {
    const m = load(); expect(await m.notifyCorrection({ ...base, kind: "corrected", newCause: "account_restriction", env: ON })).toBe("sent"); expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ eventType: "attribution_finding_overturned", aggregateId: "member-1", aggregateType: "user" }); expect(Object.keys(emitted[0].payload).sort()).toEqual(["correctionId", "cycleNumber", "groupName", "outcomeLine"]);
    expect(emitted[0].payload).toMatchObject({ groupName: "Ajo Market Women", cycleNumber: 3, correctionId: 7 }); expect(emitted[0].payload.outcomeLine).toBe(m.OUTCOME_LINES.neutral); expect(emitted[0]).not.toHaveProperty("transactionId");
    expect(JSON.stringify(emitted[0].payload)).not.toMatch(/restriction|staff-1|account_restriction/);   // neither the internal cause nor the actor is in anything the member can see (initiatedBy is internal event audit metadata, never a template variable)
  });
  it("a replayed request sends nothing; a notice that already exists for this correction is not sent again (no duplicate for one correction)", async () => {
    const m = load(); expect(await m.notifyCorrection({ ...base, replay: true, env: ON })).toBe("skipped");
    existingNotices = [{ id: "e1" }]; expect(await m.notifyCorrection({ ...base, env: ON })).toBe("skipped"); expect(emitted).toHaveLength(0);
  });
  it("if the member or the obligation cannot be identified (not a group contribution) nothing is sent", async () => {
    const m = load(); tables.group_cycle_contributions = []; expect(await m.notifyCorrection({ ...base, env: ON })).toBe("skipped"); tables = { ...tables, transactions: [] , group_cycle_contributions: [{ group_id: "g1", cycle_number: 1 }] }; expect(await m.notifyCorrection({ ...base, env: ON })).toBe("skipped"); expect(emitted).toHaveLength(0);
  });
  it("a notification failure NEVER throws out of the safe entry point and cannot touch the correction (the module has no write path to findings or corrections)", async () => {
    const m = load(); emitFails = true; const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(m.safeNotifyCorrection({ ...base, env: ON })).resolves.toBe("failed"); expect(err).toHaveBeenCalled(); expect(emitted).toHaveLength(0);
    expect(/\.(insert|update|delete|upsert)\(/.test(SRC)).toBe(false); expect(/failure_attribution/.test(SRC.replace(/\/\/.*$/gm, ""))).toBe(false);
  });
  it("every outcome sentence in BOTH wordings is free of internal terms; the minimal alternative makes no statement about who or what caused the problem", () => {
    const m = load(); const FORBIDDEN = /fraud|aml\b|launder|risk|flag|freez|frozen|suspicious|security|investigat|restrict|score|trust|band|penalt|default|compliance|regulat|legal|staff|admin/i;
    for (const l of [...Object.values(m.OUTCOME_LINES), ...Object.values(m.OUTCOME_LINES_MINIMAL)] as string[]) expect(FORBIDDEN.test(l), l).toBe(false);
    for (const l of Object.values(m.OUTCOME_LINES_MINIMAL) as string[]) expect(/provider|CHiUBA|maintenance|our side|your side/i.test(l), l).toBe(false);
    expect(Object.keys(m.OUTCOME_LINES_MINIMAL)).toEqual(["withdrawn", "replaced"]);
  });
  it("it creates no behavioural signal: the compiled module cannot reach one (no signal import is accepted)", async () => { expect(() => new Function("require", "module", "exports", js)((id: string) => { if (/signal/i.test(id)) throw new Error("signal import"); return id === "./supabase" ? { supabase: db } : { emitEvent: async () => ({}) }; }, { exports: {} }, {})).not.toThrow(); expect(/signal/i.test(SRC.replace(/\/\/.*$/gm, "").replace(/NO behavioural signal/g, ""))).toBe(false); });
});
