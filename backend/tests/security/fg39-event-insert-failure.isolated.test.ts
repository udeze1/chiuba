import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// FG-39 (behaviour record, then batch A correction approved by the founder on 9 December 2026). NO notification or alert mechanism is invented by this file.
// It records exactly what stays visible, and what is lost, when the refusal of a payment because the Transaction-PIN/Login-PIN overlap check could not run (lookup failed, key missing) cannot be written as an
// ops event, and it verifies the batch-A correction: the 5-minute window is started only by an event that WAS recorded, at most one insert per kind is in flight, and read-only in-process counts exist.
// REAL: lib/loginPinGuard (reportOverlapCheckFailure, getOverlapCheckCounters), lib/systemIntelligence (ingestSystemEvent, getRecentSystemEvents). SIMULATED: the database (a failing, slow insert is switchable) and the clock.
// Evidence class: simulated test only. Whether the hosting platform keeps console output, and whether anyone reads it, is NOT shown (hosted and operational evidence).
const mem = vi.hoisted(() => ({ rows: [] as Record<string, any>[], failInsert: false, insertDelayMs: 0, insertCalls: 0, otherTableWrites: [] as string[] }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (t: string) => {
    if (t !== "system_events_aggregated") { mem.otherTableWrites.push(t); return { insert: async () => ({ error: null }), select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }; }
    const f: Array<[string, unknown]> = []; let lim = Infinity;
    const q: any = {
      insert: async (row: Record<string, any>) => {
        mem.insertCalls++;
        if (mem.insertDelayMs) await new Promise(r => setTimeout(r, mem.insertDelayMs));
        if (mem.failInsert) return { error: { message: "database unavailable" } };
        mem.rows.push({ id: `ev-${mem.rows.length + 1}`, created_at: new Date().toISOString(), ...row }); return { error: null };
      },
      select: () => q, order: () => q, limit: (n: number) => { lim = n; return q; }, eq: (c: string, v: unknown) => { f.push([c, v]); return q; },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: mem.rows.filter(r => f.every(([c, v]) => r[c] === v)).slice(0, lim), error: null }).then(res),
    };
    return q;
  } },
}));

import { getRecentSystemEvents } from "../../src/lib/systemIntelligence";
type Guard = typeof import("../../src/lib/loginPinGuard");
let guard: Guard; let errors: string[]; let errSpy: ReturnType<typeof vi.spyOn>;
const settle = (ms = 15) => new Promise(r => setTimeout(r, ms));
beforeEach(async () => {
  mem.rows = []; mem.failInsert = false; mem.insertDelayMs = 0; mem.insertCalls = 0; mem.otherTableWrites = []; errors = [];
  errSpy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(" ")); });
  vi.resetModules(); guard = await import("../../src/lib/loginPinGuard");      // a fresh module = a fresh process: the in-memory state starts empty
});
afterEach(() => { errSpy.mockRestore(); });
const T0 = 1_800_000_000_000;

describe("when the event CAN be written", () => {
  it("one open, high-severity event is recorded with the reason only (no PIN, no candidate, no session), and staff can list it", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();
    expect(mem.rows).toHaveLength(1);
    expect(mem.rows[0]).toMatchObject({ event_type: "tx_pin_overlap_check_unavailable", severity: "high", status: "open", source_layer: 18, entity_type: "user", entity_id: "u1", metadata: { reason: "lookup_failed" } });
    expect(JSON.stringify(mem.rows[0])).not.toMatch(/pin"|candidate|session/i);
    const listed = await getRecentSystemEvents({ severity: "high", status: "open" }); expect(listed.map((e: any) => e.event_type)).toEqual(["tx_pin_overlap_check_unavailable"]);
  });
  it("the event definition and severity are unchanged for BOTH kinds (high), and the metadata carries only the reason", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); guard.reportOverlapCheckFailure("key_missing", "u2", T0); await settle();
    expect(mem.rows.map(r => [r.event_type, r.severity, r.source_layer, Object.keys(r.metadata)])).toEqual([["tx_pin_overlap_check_unavailable", "high", 18, ["reason"]], ["tx_pin_overlap_check_unavailable", "high", 18, ["reason"]]]);
  });
  it("a RECORDED event starts the 5-minute window: later refusals of the same kind are not recorded again until it ends; the two kinds are independent; every refusal is still logged", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();
    guard.reportOverlapCheckFailure("lookup_failed", "u2", T0 + 60_000); await settle();
    guard.reportOverlapCheckFailure("key_missing", "u3", T0 + 61_000); await settle();
    expect(mem.rows.map(r => r.metadata.reason)).toEqual(["lookup_failed", "key_missing"]);
    expect(errors.filter(e => /TX_PIN_OVERLAP_CHECK\] (lookup_failed|key_missing): the payment was refused/.test(e))).toHaveLength(3);
    guard.reportOverlapCheckFailure("lookup_failed", "u4", T0 + 5 * 60_000 + 1); await settle(); expect(mem.rows).toHaveLength(3);
    guard.reportOverlapCheckFailure("lookup_failed", "u5", T0 + 5 * 60_000 + 2); await settle(); expect(mem.rows).toHaveLength(3);   // the new window started at the later recording
  });
});

describe("when the event CANNOT be written (the insert fails): what is visible and what is lost", () => {
  it("VISIBLE: one console line for the refusal and one for the failed recording. LOST: the ops event. NOTHING else is written anywhere (no audit log, no second table, no alert)", async () => {
    mem.failInsert = true;
    expect(() => guard.reportOverlapCheckFailure("key_missing", "u1", T0)).not.toThrow();            // the payment refusal is never blocked or changed by it
    await settle();
    expect(mem.rows).toHaveLength(0);
    expect(errors.some(e => /key_missing: the payment was refused/.test(e))).toBe(true);
    expect(errors.some(e => /could not record the system event: Failed to ingest system event: database unavailable/.test(e))).toBe(true);
    expect(mem.otherTableWrites).toEqual([]);
    expect(await getRecentSystemEvents({ severity: "high", status: "open" })).toEqual([]);             // staff see NOTHING
  });
  it("A (fixed): a FAILED recording does NOT start the window: the next refusal after the database has recovered is recorded at once", async () => {
    mem.failInsert = true; guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();
    mem.failInsert = false; guard.reportOverlapCheckFailure("lookup_failed", "u2", T0 + 30_000); await settle();
    expect(mem.rows).toHaveLength(1); expect(mem.rows[0].entity_id).toBe("u2");
  });
  it("a failure that persists is retried by each later refusal, one attempt at a time (the window never starts while nothing is recorded)", async () => {
    mem.failInsert = true;
    for (let i = 0; i < 4; i++) { guard.reportOverlapCheckFailure("lookup_failed", `u${i}`, T0 + i * 10_000); await settle(); }
    expect(mem.insertCalls).toBe(4); expect(mem.rows).toHaveLength(0);
    mem.failInsert = false; guard.reportOverlapCheckFailure("lookup_failed", "u9", T0 + 60_000); await settle(); expect(mem.rows).toHaveLength(1);
  });
  it("RECORD: a restart empties the state (new process, new window): not a loss, but the count of events is not a count of refusals", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();
    vi.resetModules(); const again: Guard = await import("../../src/lib/loginPinGuard");
    again.reportOverlapCheckFailure("lookup_failed", "u1", T0 + 1000); await settle();
    expect(mem.rows).toHaveLength(2);
  });
  it("RECORD: the database being down is the very condition that makes the lookup fail, so a lookup failure caused by an outage is, by construction, the case in which the event cannot be recorded either (only the console and the in-process counts remain)", async () => {
    mem.failInsert = true; guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();
    expect(mem.rows).toHaveLength(0); expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(guard.getOverlapCheckCounters().unrecorded.lookup_failed).toBe(1);
  });
});

describe("A: one insert in flight per kind (no concurrent duplicates)", () => {
  it("a burst of refusals of one kind sends ONE insert, and that one event is recorded", async () => {
    mem.insertDelayMs = 30;
    for (let i = 0; i < 6; i++) guard.reportOverlapCheckFailure("lookup_failed", `u${i}`, T0);
    await settle(80);
    expect(mem.insertCalls).toBe(1); expect(mem.rows).toHaveLength(1);
    expect(guard.getOverlapCheckCounters()).toMatchObject({ refused: { lookup_failed: 6 }, recorded: { lookup_failed: 1 }, skippedInFlight: { lookup_failed: 5 } });
  });
  it("the two kinds have their own in-flight slot: one of each is sent", async () => {
    mem.insertDelayMs = 30;
    for (let i = 0; i < 3; i++) { guard.reportOverlapCheckFailure("lookup_failed", `a${i}`, T0); guard.reportOverlapCheckFailure("key_missing", `b${i}`, T0); }
    await settle(80);
    expect(mem.insertCalls).toBe(2); expect(mem.rows.map(r => r.metadata.reason).sort()).toEqual(["key_missing", "lookup_failed"]);
  });
  it("a burst during an outage sends one failing insert, frees the slot when it fails, and the next refusal tries again", async () => {
    mem.failInsert = true; mem.insertDelayMs = 30;
    for (let i = 0; i < 5; i++) guard.reportOverlapCheckFailure("lookup_failed", `u${i}`, T0);
    await settle(80); expect(mem.insertCalls).toBe(1);
    mem.failInsert = false; guard.reportOverlapCheckFailure("lookup_failed", "later", T0 + 1000); await settle(80);
    expect(mem.insertCalls).toBe(2); expect(mem.rows).toHaveLength(1);
  });
  it("a refusal that arrives while an insert is in flight is not lost silently: it is counted and still logged", async () => {
    mem.insertDelayMs = 30; guard.reportOverlapCheckFailure("key_missing", "u1", T0); guard.reportOverlapCheckFailure("key_missing", "u2", T0);
    await settle(80);
    expect(errors.filter(e => /key_missing: the payment was refused/.test(e))).toHaveLength(2);
    expect(guard.getOverlapCheckCounters().skippedInFlight.key_missing).toBe(1);
  });
});

describe("A: read-only in-process counts", () => {
  it("count refusals, recorded events, unrecorded events, window-throttled and in-flight-skipped refusals, per kind", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle();                    // recorded
    guard.reportOverlapCheckFailure("lookup_failed", "u2", T0 + 1000); await settle();             // throttled
    mem.failInsert = true; guard.reportOverlapCheckFailure("key_missing", "u3", T0); await settle(); // unrecorded
    expect(guard.getOverlapCheckCounters()).toEqual({
      refused: { lookup_failed: 2, key_missing: 1 }, recorded: { lookup_failed: 1, key_missing: 0 }, unrecorded: { lookup_failed: 0, key_missing: 1 },
      throttled: { lookup_failed: 1, key_missing: 0 }, skippedInFlight: { lookup_failed: 0, key_missing: 0 },
    });
  });
  it("hold only numbers (no customer data), are returned as a copy, and start at zero in a new process", async () => {
    guard.reportOverlapCheckFailure("lookup_failed", "customer-7", T0); await settle();
    const c = guard.getOverlapCheckCounters();
    expect(JSON.stringify(c)).not.toMatch(/customer|u1|pin|session/i); expect(JSON.stringify(c)).toMatch(/^[\d{}[\]":,a-zA-Z_]+$/);
    c.refused.lookup_failed = 999; expect(guard.getOverlapCheckCounters().refused.lookup_failed).toBe(1);
    vi.resetModules(); const fresh: Guard = await import("../../src/lib/loginPinGuard");
    expect(fresh.getOverlapCheckCounters().refused).toEqual({ lookup_failed: 0, key_missing: 0 });
  });
  it("the failed-recording log line carries the running count of unrecorded refusals", async () => {
    mem.failInsert = true; guard.reportOverlapCheckFailure("lookup_failed", "u1", T0); await settle(); guard.reportOverlapCheckFailure("lookup_failed", "u2", T0 + 1); await settle();
    expect(errors.some(e => /refusals not recorded in this process: 2\)/.test(e))).toBe(true);
  });
  it("the counts are NOT exposed by the public health route or any other route (source): /health stays minimal", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const health = fs.readFileSync(path.join(__dirname, "../../src/lib/healthRoutes.ts"), "utf8");
    expect(health).not.toMatch(/getOverlapCheckCounters|loginPinGuard/);
    const users = fs.readdirSync(path.join(__dirname, "../../src"), { recursive: true }).filter(f => String(f).endsWith(".ts")).filter(f => /getOverlapCheckCounters/.test(fs.readFileSync(path.join(__dirname, "../../src", String(f)), "utf8")));
    expect(users.map(String).map(s => s.replace(/\\/g, "/"))).toEqual(["lib/loginPinGuard.ts"]);
  });
});

describe("still open (not provable here; nothing is invented)", () => {
  it.todo("DECISION NEEDED (not invented here): how an operator is told when even the event cannot be recorded (a provider-independent channel, a health-check rule, or a named person's daily read), and where the in-process counts would be shown");
  it.todo("HOSTED/OPERATIONAL (not provable here): that the hosting platform retains console output, that the hosted insert works, and that a named person reads the System Health list each day");
});
