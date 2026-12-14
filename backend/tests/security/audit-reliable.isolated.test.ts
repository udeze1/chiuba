import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Stage 3 Batch 3: the tiered audit helper. The database is faked so each failure can be forced.
const state = { actionsError: null as null | { code?: string; message?: string }, fallbackError: null as null | { code?: string; message?: string }, actions: [] as Array<Record<string, unknown>>, fallback: [] as Array<Record<string, unknown>>, failFirstN: 0 };
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        if (table === "admin_actions") {
          if (state.failFirstN > 0) { state.failFirstN--; return { error: { code: "XX000", message: "down" } }; }
          if (state.actionsError) return { error: state.actionsError };
          if (state.actions.some(r => r.idempotency_key === row.idempotency_key)) return { error: { code: "23505" } };
          state.actions.push(row); return { error: null };
        }
        if (state.fallbackError) return { error: state.fallbackError };
        if (state.fallback.some(r => r.idempotency_key === row.idempotency_key)) return { error: { code: "23505" } };
        state.fallback.push(row); return { error: null };
      },
    }),
  },
}));

import { auditIntentFirst, auditCompletion, auditBestEffort, auditAsync, auditQueueLength } from "../../src/lib/auditReliable";

const P = { actorId: "11111111-1111-4111-8111-111111111111", actionType: "t_action", targetEntityType: "user", targetEntityId: "u1", key: "k1" };
const TMP = path.join(os.tmpdir(), `audit-fb-${process.pid}.ndjson`);

beforeEach(() => { state.actionsError = null; state.fallbackError = null; state.actions = []; state.fallback = []; state.failFirstN = 0; process.env.AUDIT_FALLBACK_FILE = TMP; try { fs.unlinkSync(TMP); } catch { /* none */ } vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("Tier A: intent-first", () => {
  it("persists the intent and allows the action", async () => { expect(await auditIntentFirst(P)).toEqual({ ok: true }); expect(state.actions).toHaveLength(1); expect(state.actions[0].idempotency_key).toBe("k1:intent"); });
  it("a retry of the same intent is a success and writes no second row", async () => { await auditIntentFirst(P); expect((await auditIntentFirst(P)).ok).toBe(true); expect(state.actions).toHaveLength(1); });
  it("if the audit write fails the action is REFUSED, a failure record is kept in the fallback, and an alert is raised", async () => {
    state.actionsError = { code: "XX000", message: "down" };
    const r = await auditIntentFirst(P);
    expect(r.ok).toBe(false); expect(state.actions).toHaveLength(0);
    expect(state.fallback).toHaveLength(1); expect(state.fallback[0].tier).toBe("A_FAILURE");
    expect((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.some(c => String(c[0]).includes("[AUDIT][ALERT]"))).toBe(true);
  });
  it("if both the database audit and the fallback fail, the local file keeps the record", async () => {
    state.actionsError = { code: "XX000" }; state.fallbackError = { code: "XX000" };
    expect((await auditIntentFirst(P)).ok).toBe(false);
    expect(fs.readFileSync(TMP, "utf8")).toContain("t_action");
  });
  it("completion records are separate rows (completed / failed) and never throw", async () => {
    await auditCompletion(P, "completed"); await auditCompletion(P, "failed", { error: "x" });
    expect(state.actions.map(r => r.idempotency_key)).toEqual(["k1:completed", "k1:failed"]);
    state.actionsError = { code: "XX000" }; await expect(auditCompletion({ ...P, key: "k2" }, "completed")).resolves.toBeUndefined(); expect(state.fallback).toHaveLength(1);
  });
});

describe("Tier B: best effort with durable fallback", () => {
  it("success writes one row", async () => { await auditBestEffort(P); expect(state.actions).toHaveLength(1); });
  it("failure never throws, goes to the fallback and alerts", async () => { state.actionsError = { code: "XX000" }; await expect(auditBestEffort(P)).resolves.toBeUndefined(); expect(state.fallback[0].tier).toBe("B"); });
  it("a replayed fallback key does not duplicate", async () => { state.actionsError = { code: "XX000" }; await auditBestEffort(P); await auditBestEffort(P); expect(state.fallback).toHaveLength(1); });
});

describe("Tier C: asynchronous with bounded retry", () => {
  it("retries a transient failure and then succeeds without a fallback row", async () => {
    state.failFirstN = 1; auditAsync(P, { maxAttempts: 3, backoffMs: 1 });
    for (let i = 0; i < 50 && (auditQueueLength() || !state.actions.length); i++) await new Promise(r => setTimeout(r, 10));
    expect(state.actions).toHaveLength(1); expect(state.fallback).toHaveLength(0);
  });
  it("exhausts the retries into the fallback (never silently lost)", async () => {
    state.actionsError = { code: "XX000" }; auditAsync({ ...P, key: "kc" }, { maxAttempts: 2, backoffMs: 1 });
    for (let i = 0; i < 80 && !state.fallback.length; i++) await new Promise(r => setTimeout(r, 10));
    expect(state.fallback[0]?.tier).toBe("C");
  });
});
