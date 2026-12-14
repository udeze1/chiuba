import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "node:crypto";

// Stage 3 / Phase 1 (matrix M-A05, finding F-33): event hashes are reproducible from stored fields, a tampered row or a forked chain is detectable,
// and a failed emission is reported instead of only logged. ISOLATED: in-memory database; nothing else is touched.
const report = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/bookkeeping", () => ({ reportBookkeepingFailure: (f: any) => { report.calls.push(f); } }));
import { emitEvent, eventHashFor, verifyEventContent, verifyChainIntegrity, canonicalJson } from "../../src/lib/events";
import { db, resetAll, faults } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
beforeEach(() => { resetAll(); (db as any).events = []; report.calls = []; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("event hash is reproducible and chained", () => {
  it("each new event's hash recomputes from its stored fields, and links to the previous event", async () => {
    await emitEvent({ eventType: "contribution_missed", aggregateId: "u1", aggregateType: "user", payload: { groupId: "g", cycle: 3, groupName: "Ajo" } });
    await emitEvent({ eventType: "contribution_recovered", aggregateId: "u1", aggregateType: "user", payload: { z: 1, a: { y: 2, b: 3 } } });
    const rows = T("events");
    expect(rows).toHaveLength(2);
    expect(rows[0].previous_hash).toBe("GENESIS"); expect(rows[1].previous_hash).toBe(rows[0].hash);
    for (const r of rows) { expect(verifyEventContent(r)).toBe(true); expect(eventHashFor(r)).toBe(r.hash); }
    const v = await verifyChainIntegrity("u1");
    expect(v).toMatchObject({ valid: true, checkedCount: 2, forks: 0, contentVerified: 2, contentUnverified: 0 });
  });
  it("key order does not matter (PostgreSQL jsonb reorders keys)", () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe(canonicalJson({ a: { c: 2, d: 1 }, b: 1 }));
    const e = { event_type: "x", aggregate_id: "u", previous_hash: "GENESIS", created_at: "2026-11-02T10:00:00.123Z" };
    expect(eventHashFor({ ...e, payload: { b: 1, a: 2 } })).toBe(eventHashFor({ ...e, payload: { a: 2, b: 1 } }));
  });
  it("timestamp formats from the database are normalised (offset form hashes the same instant)", () => {
    const e = { event_type: "x", aggregate_id: "u", previous_hash: "GENESIS", payload: { k: 1 } };
    expect(eventHashFor({ ...e, created_at: "2026-11-02T10:00:00.123Z" })).toBe(eventHashFor({ ...e, created_at: "2026-11-02T10:00:00.123+00:00" }));
  });
});

describe("tampering, forks and legacy events are visible", () => {
  it("an altered payload fails content verification even though the link chain still looks intact", async () => {
    await emitEvent({ eventType: "contribution_missed", aggregateId: "u2", aggregateType: "user", payload: { cycle: 1 } });
    T("events")[0].payload = { cycle: 99 };
    expect(verifyEventContent(T("events")[0])).toBe(false);
    const v = await verifyChainIntegrity("u2");
    expect(v.valid).toBe(true);                       // linkage alone cannot see it: the documented limitation
    expect(v.contentUnverified).toBe(1);              // the content check can
  });
  it("two events that share a previous hash are reported as a fork", async () => {
    const mk = (id: string, at: string) => ({ id, aggregate_id: "u3", event_type: "x", payload: {}, previous_hash: "GENESIS", hash: crypto.randomBytes(8).toString("hex"), created_at: at });
    T("events").push(mk("a", "2026-11-02T10:00:00Z"), mk("b", "2026-11-02T10:00:01Z"));
    expect((await verifyChainIntegrity("u3")).forks).toBe(2);
  });
  it("a legacy (v1, Date.now) hash is reported as unverifiable, never as verified", async () => {
    const legacy = { id: "l", aggregate_id: "u4", event_type: "x", payload: { a: 1 }, previous_hash: "GENESIS", created_at: "2026-10-01T00:00:00Z", hash: crypto.createHash("sha256").update(`x:u4:${JSON.stringify({ a: 1 })}:GENESIS:${Date.now()}`).digest("hex") };
    T("events").push(legacy);
    expect(verifyEventContent(legacy)).toBe(false);
    expect(await verifyChainIntegrity("u4")).toMatchObject({ valid: true, contentVerified: 0, contentUnverified: 1 });
  });
});

describe("emission behaviour is preserved, and failure is visible", () => {
  it("the same transaction and event type is still idempotent (one row)", async () => {
    const p = { eventType: "contribution_missed" as const, aggregateId: "u5", aggregateType: "user" as const, payload: {}, transactionId: "t1" };
    await emitEvent(p); await emitEvent(p);
    expect(T("events")).toHaveLength(1);
  });
  it("a failed insert still returns the old shape (id null) and is reported to operations", async () => {
    faults.failInsert = { table: "events", code: "XX000", message: "events store down" };
    const r: any = await emitEvent({ eventType: "contribution_missed", aggregateId: "u6", aggregateType: "user", payload: {}, transactionId: "t9" });
    expect(r.id).toBeNull(); expect(r.event_type).toBe("contribution_missed");
    expect(report.calls).toHaveLength(1);
    expect(report.calls[0]).toMatchObject({ operation: "events.emit", next: "needs_reconciliation", entityType: "events", entityId: "u6" });
    expect(report.calls[0].detail).toMatch(/events store down/);
  });
});
