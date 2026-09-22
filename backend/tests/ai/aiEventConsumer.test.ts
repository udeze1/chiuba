import { describe, it, expect, beforeEach, vi } from "vitest";

// AI Operational Layer V1, D2 (Durable AI Event Processing). Tests the
// consumer's own checkpoint/ordering/failure semantics in isolation — an
// in-memory fake for exactly the two tables aiEventConsumer.ts itself
// touches (`events`, read-only; `ai_consumer_checkpoints`, its own durable
// position). The four domain investigate*() functions are mocked directly
// (their own real behavior — validation, dedup, evidence — is F1-F6's
// subject, covered in aiRemediation.test.ts, not this file's) so this suite
// stays focused on: does the consumer correctly resume, catch up, stop on
// failure, and never lose or duplicate an event across restarts.

const h = vi.hoisted(() => {
  const checkpoints: Record<string, { consumer_name: string; last_event_created_at: string | null; last_event_id: string | null; updated_at: string }> = {};
  const events: { id: string; event_type: string; aggregate_id: string; payload: Record<string, unknown>; created_at: string }[] = [];
  const investigatedEventIds = new Set<string>(); // mirrors real ai_investigation_runs.trigger_event_id dedup
  const calls: { fn: string; triggerEventId: string | null }[] = [];
  const failOnEventIds = new Set<string>();

  function fromEvents() {
    const filters: ((r: (typeof events)[number]) => boolean)[] = [];
    let limit = Infinity;
    const api: any = {
      select: () => api,
      in: (c: string, vs: string[]) => { filters.push(r => vs.includes((r as any)[c])); return api; },
      gte: (c: string, v: string) => { filters.push(r => (r as any)[c] >= v); return api; },
      order: () => api, // ordering is applied unconditionally below, matching the real (created_at, id) sort
      limit: (n: number) => { limit = n; return api; },
      then: (resolve: any, reject: any) => {
        let rows = events.filter(r => filters.every(f => f(r)));
        rows = [...rows].sort((a, b) =>
          a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : (a.id < b.id ? -1 : 1)
        );
        rows = rows.slice(0, limit);
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      },
    };
    return api;
  }

  function fromCheckpoints() {
    let mode: "select" | "update" | "upsert" = "select";
    let payload: any = null;
    const filters: ((r: any) => boolean)[] = [];
    let single = false;
    const api: any = {
      select: () => api,
      eq: (c: string, v: any) => { filters.push(r => r[c] === v); return api; },
      maybeSingle: () => { single = true; return api; },
      update: (row: any) => { mode = "update"; payload = row; return api; },
      upsert: (row: any) => { mode = "upsert"; payload = row; return api; },
      then: (resolve: any, reject: any) => {
        if (mode === "update") {
          for (const row of Object.values(checkpoints)) if (filters.every(f => f(row))) Object.assign(row, payload);
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        }
        if (mode === "upsert") {
          checkpoints[payload.consumer_name] = { ...(checkpoints[payload.consumer_name] ?? {}), ...payload };
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        }
        const rows = Object.values(checkpoints).filter(r => filters.every(f => f(r)));
        return Promise.resolve({ data: single ? (rows[0] ?? null) : rows, error: null }).then(resolve, reject);
      },
    };
    return api;
  }

  return {
    checkpoints, events, investigatedEventIds, calls, failOnEventIds,
    reset() {
      for (const k of Object.keys(checkpoints)) delete checkpoints[k];
      events.length = 0;
      investigatedEventIds.clear();
      calls.length = 0;
      failOnEventIds.clear();
    },
    supabase: {
      from(table: string) {
        if (table === "events") return fromEvents();
        if (table === "ai_consumer_checkpoints") return fromCheckpoints();
        throw new Error(`unexpected table in aiEventConsumer test fake: ${table}`);
      },
    },
  };
});

vi.mock("../../src/lib/supabase", () => ({ supabase: h.supabase }));

vi.mock("../../src/lib/ai/aiFindings", () => ({
  hasInvestigationRunForEvent: async (eventId: string) => h.investigatedEventIds.has(eventId),
}));

function makeInvestigator(name: string, entityIdOf: (p: any) => string) {
  return vi.fn(async (params: any) => {
    const triggerEventId: string | null = params.triggerEventId ?? null;
    if (triggerEventId && h.failOnEventIds.has(triggerEventId)) {
      throw new Error(`simulated failure for ${name} on event ${triggerEventId}`);
    }
    h.calls.push({ fn: name, triggerEventId });
    if (triggerEventId) h.investigatedEventIds.add(triggerEventId); // mirrors the real side effect: a completed investigation run now exists for this event
  });
}

const investigateReconciliationCriticalFinding = makeInvestigator("reconciliation", p => p.runId);
const investigateTreasuryLiquidityCritical = makeInvestigator("treasury", () => "treasury");
const investigateTrustFinding = makeInvestigator("trust", p => p.userId);
const investigateSecurityFinding = makeInvestigator("security", p => p.userId);

vi.mock("../../src/lib/ai/reconciliationIntelligence", () => ({
  investigateReconciliationCriticalFinding: (p: any) => investigateReconciliationCriticalFinding(p),
  investigateTreasuryLiquidityCritical: (p: any) => investigateTreasuryLiquidityCritical(p),
}));
vi.mock("../../src/lib/ai/trustIntelligence", () => ({
  investigateTrustFinding: (p: any) => investigateTrustFinding(p),
}));
vi.mock("../../src/lib/ai/securityIntelligence", () => ({
  investigateSecurityFinding: (p: any) => investigateSecurityFinding(p),
  SECURITY_TRIGGER_EVENT_TYPES: [
    "device_registered", "new_device_login", "login_new_location",
    "reauth_required", "account_restricted_pending_review", "additional_verification_required",
    "failed_login_attempt", "otp_verification_failed", "email_changed", "phone_changed",
  ],
}));

import { processAiRelevantEvents } from "../../src/lib/ai/aiEventConsumer";

let seq = 0;
function seedEvent(over: Partial<(typeof h.events)[number]> = {}) {
  seq++;
  const row = {
    id: over.id ?? `evt-${seq}`,
    event_type: over.event_type ?? "trust_band_changed",
    aggregate_id: over.aggregate_id ?? `user-${seq}`,
    payload: over.payload ?? {},
    created_at: over.created_at ?? new Date(2026, 0, 1, 0, 0, seq).toISOString(),
  };
  h.events.push(row);
  return row;
}

function seedCheckpoint(createdAt: string, eventId: string | null = null) {
  h.checkpoints["ai_event_consumer"] = { consumer_name: "ai_event_consumer", last_event_created_at: createdAt, last_event_id: eventId, updated_at: createdAt };
}

const T0 = new Date(2026, 0, 1, 0, 0, 0).toISOString();

beforeEach(() => { h.reset(); seq = 0; });

describe("D2.1 — normal event processing", () => {
  it("processes a fresh event since the checkpoint and advances the checkpoint to it", async () => {
    seedCheckpoint(T0);
    const e = seedEvent({ event_type: "trust_band_changed", aggregate_id: "u-1", created_at: new Date(2026, 0, 1, 0, 0, 5).toISOString() });

    const result = await processAiRelevantEvents();

    expect(result.dispatched).toBe(1);
    expect(result.errors).toEqual([]);
    expect(h.calls).toEqual([{ fn: "trust", triggerEventId: e.id }]);
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(e.id);
    expect(h.checkpoints["ai_event_consumer"].last_event_created_at).toBe(e.created_at);
    expect(result.checkpointAdvancedTo).toBe(e.id);
  });

  it("a self-healing checkpoint (missing row) is seeded to 'now', not to the beginning of history", async () => {
    // No seedCheckpoint() call — the row genuinely does not exist.
    seedEvent({ created_at: new Date(2000, 0, 1).toISOString() }); // deliberately ancient

    const result = await processAiRelevantEvents();

    expect(result.dispatched).toBe(0); // the ancient event is before the freshly-seeded "now" checkpoint
    expect(h.checkpoints["ai_event_consumer"]).toBeTruthy();
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBeNull();
  });
});

describe("D2.2/D2.4 — multiple events accumulate while the consumer is unavailable, then catch up", () => {
  it("a single tick after a long gap processes every accumulated event, oldest first, and none are skipped", async () => {
    seedCheckpoint(T0);
    const gapEvents = Array.from({ length: 12 }, (_, i) =>
      seedEvent({ event_type: "trust_band_changed", aggregate_id: `u-${i}`, created_at: new Date(2026, 0, 1, 0, i + 1, 0).toISOString() })
    );

    const result = await processAiRelevantEvents();

    expect(result.dispatched).toBe(12);
    expect(h.calls.map(c => c.triggerEventId)).toEqual(gapEvents.map(e => e.id)); // in order, none missing
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(gapEvents[gapEvents.length - 1].id);
  });

  it("a batch larger than the limit is caught up over multiple ticks, in order, with nothing missed or duplicated", async () => {
    seedCheckpoint(T0);
    const total = 25;
    const seeded = Array.from({ length: total }, (_, i) =>
      seedEvent({ event_type: "trust_band_changed", aggregate_id: `u-${i}`, created_at: new Date(2026, 0, 1, 0, i + 1, 0).toISOString() })
    );

    let ticks = 0;
    while (h.calls.length < total && ticks < total) { // generous bound, just guards against an infinite loop on a real bug
      await processAiRelevantEvents(10); // small per-tick limit, forces multiple ticks
      ticks++;
    }

    expect(ticks).toBe(3); // 10 + 10 + 5
    expect(h.calls.map(c => c.triggerEventId)).toEqual(seeded.map(e => e.id));
    expect(new Set(h.calls.map(c => c.triggerEventId)).size).toBe(total); // no duplicates
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(seeded[total - 1].id);
  });
});

describe("D2.3 — consumer restart/recovery", () => {
  it("the checkpoint survives a simulated process restart: a second call with fresh in-process state (no module reset) resumes exactly where the first left off", async () => {
    seedCheckpoint(T0);
    const e1 = seedEvent({ created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    await processAiRelevantEvents();
    expect(h.calls).toHaveLength(1);

    // "Restart" — nothing in the fake DB (checkpoints/events tables) is
    // touched here; only the module-level dedup Sets a real process would
    // also lose on restart (seenReconciliationRunIds/treasuryHandledThisPass)
    // are function-local anyway, so there's nothing to reset. The point of
    // this test is that durability comes from the DB row, not from anything
    // in memory.
    const e2 = seedEvent({ created_at: new Date(2026, 0, 1, 0, 2, 0).toISOString() });
    await processAiRelevantEvents();

    expect(h.calls.map(c => c.triggerEventId)).toEqual([e1.id, e2.id]);
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(e2.id);
  });
});

describe("D2.5 — the checkpoint does not advance when processing fails", () => {
  it("stops at the first failing event; the checkpoint stays behind it, not past it", async () => {
    seedCheckpoint(T0);
    const e1 = seedEvent({ aggregate_id: "u-1", created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    const e2 = seedEvent({ aggregate_id: "u-2", created_at: new Date(2026, 0, 1, 0, 2, 0).toISOString() });
    const e3 = seedEvent({ aggregate_id: "u-3", created_at: new Date(2026, 0, 1, 0, 3, 0).toISOString() });
    h.failOnEventIds.add(e2.id);

    const result = await processAiRelevantEvents();

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(e2.id);
    expect(h.calls.map(c => c.triggerEventId)).toEqual([e1.id]); // e1 succeeded; e2 threw; e3 never attempted
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(e1.id); // NOT advanced to e2 or e3
    expect(result.checkpointAdvancedTo).toBe(e1.id);
  });

  it("retries the failing event on the next tick, and proceeds once it stops failing — no event after it is skipped", async () => {
    seedCheckpoint(T0);
    const e1 = seedEvent({ aggregate_id: "u-1", created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    const e2 = seedEvent({ aggregate_id: "u-2", created_at: new Date(2026, 0, 1, 0, 2, 0).toISOString() });
    const e3 = seedEvent({ aggregate_id: "u-3", created_at: new Date(2026, 0, 1, 0, 3, 0).toISOString() });
    h.failOnEventIds.add(e2.id);

    const first = await processAiRelevantEvents();
    expect(first.errors).toHaveLength(1);
    expect(h.calls.map(c => c.triggerEventId)).toEqual([e1.id]);

    h.failOnEventIds.delete(e2.id); // whatever was wrong is now fixed
    const second = await processAiRelevantEvents();

    expect(second.errors).toEqual([]);
    expect(h.calls.map(c => c.triggerEventId)).toEqual([e1.id, e2.id, e3.id]); // e2 retried, e3 (never skipped) now reached
    expect(h.checkpoints["ai_event_consumer"].last_event_id).toBe(e3.id);
  });
});

describe("D2.6 — no silent loss of events across a downtime-then-failure-then-recovery sequence", () => {
  it("every event accumulated during downtime is eventually observed exactly once, even with a mid-batch failure along the way", async () => {
    seedCheckpoint(T0);
    const all = Array.from({ length: 8 }, (_, i) =>
      seedEvent({ aggregate_id: `u-${i}`, created_at: new Date(2026, 0, 1, 0, i + 1, 0).toISOString() })
    );
    h.failOnEventIds.add(all[4].id); // fails partway through the first attempt

    const first = await processAiRelevantEvents();
    expect(first.errors).toHaveLength(1);
    expect(h.calls).toHaveLength(4); // events 0-3 succeeded, event 4 failed, 5-7 never attempted

    h.failOnEventIds.delete(all[4].id);
    const second = await processAiRelevantEvents();
    expect(second.errors).toEqual([]);

    expect(h.calls.map(c => c.triggerEventId)).toEqual(all.map(e => e.id)); // all 8, in order, none missing
  });
});

describe("D2.7 — no duplicate AI findings caused by recovery", () => {
  it("re-running the same tick's query after a successful run re-dispatches nothing new (the checkpoint already moved past it)", async () => {
    seedCheckpoint(T0);
    const e = seedEvent({ created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    await processAiRelevantEvents();
    expect(h.calls).toHaveLength(1);

    // A second tick with nothing new to do — the checkpoint alone prevents re-dispatch.
    const again = await processAiRelevantEvents();
    expect(again.dispatched).toBe(0);
    expect(h.calls).toHaveLength(1);
    void e;
  });

  it("if the checkpoint-advance itself is what failed to persist (event was actually handled, position not saved), the per-event dedup is the second, independent guard against a duplicate", async () => {
    seedCheckpoint(T0);
    const e = seedEvent({ created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    await processAiRelevantEvents();
    expect(h.calls).toHaveLength(1);

    // Simulate "the checkpoint write silently didn't happen" by manually
    // rewinding it — the event's own investigation run record
    // (h.investigatedEventIds, standing in for a real
    // ai_investigation_runs.trigger_event_id row) is untouched and is
    // exactly what hasInvestigationRunForEvent() checks.
    seedCheckpoint(T0);
    const replay = await processAiRelevantEvents();

    expect(replay.dispatched).toBe(0);
    expect(replay.skipped).toBe(1); // caught by hasInvestigationRunForEvent, not re-dispatched
    expect(h.calls).toHaveLength(1); // still exactly once, ever
  });
});

describe("D2.8 — existing financial/event behavior is unchanged", () => {
  it("this module never writes to `events` or any financial table — only reads events, and writes only ai_consumer_checkpoints (the domain modules' own writes are mocked out here entirely)", async () => {
    seedCheckpoint(T0);
    seedEvent({ event_type: "reconciliation_critical_finding", payload: { runId: "run-1", runType: "full", criticalCount: 1, mismatchCount: 1 } });
    seedEvent({ event_type: "treasury_liquidity_critical", payload: { healthStatus: "critical", liquidityRatio: 0.1, totalFloat: 1 } });
    const beforeEvents = JSON.stringify(h.events);

    await processAiRelevantEvents();

    expect(JSON.stringify(h.events)).toBe(beforeEvents); // the events table itself, byte for byte, unchanged
    expect(Object.keys(h.checkpoints)).toEqual(["ai_event_consumer"]); // the only state this module owns
  });

  it("the reconciliation/treasury fan-out collapse (one investigation per distinct runId; treasury once per tick) is unaffected by the checkpoint change", async () => {
    seedCheckpoint(T0);
    seedEvent({ event_type: "reconciliation_critical_finding", payload: { runId: "run-1" }, created_at: new Date(2026, 0, 1, 0, 1, 0).toISOString() });
    seedEvent({ event_type: "reconciliation_critical_finding", payload: { runId: "run-1" }, created_at: new Date(2026, 0, 1, 0, 1, 1).toISOString() }); // same run, fanned out to a 2nd admin
    seedEvent({ event_type: "treasury_liquidity_critical", payload: {}, created_at: new Date(2026, 0, 1, 0, 1, 2).toISOString() });
    seedEvent({ event_type: "treasury_liquidity_critical", payload: {}, created_at: new Date(2026, 0, 1, 0, 1, 3).toISOString() });

    const result = await processAiRelevantEvents();

    expect(result.dispatched).toBe(2); // 1 reconciliation investigation + 1 treasury investigation
    expect(result.skipped).toBe(2); // the duplicate-fan-out rows for each
    expect(h.calls.filter(c => c.fn === "reconciliation")).toHaveLength(1);
    expect(h.calls.filter(c => c.fn === "treasury")).toHaveLength(1);
  });
});
