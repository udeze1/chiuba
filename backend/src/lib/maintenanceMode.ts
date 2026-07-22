import { supabase } from "./supabase";

// ── Layer 21 — Maintenance Mode System ───────────────────────────────────────
//
// Covers all three Layer 21 tables:
//   system_state   — single source of truth for current operational state
//   state_events   — events emitted during transitions (announced, drain, go-live)
//   state_history  — immutable audit trail of every state change
//
// Valid states: NORMAL | MAINTENANCE | DEGRADED | EMERGENCY
// Transition rules:
//   NORMAL      → MAINTENANCE, DEGRADED, EMERGENCY
//   MAINTENANCE → NORMAL, EMERGENCY
//   DEGRADED    → NORMAL, MAINTENANCE, EMERGENCY
//   EMERGENCY   → MAINTENANCE, NORMAL
//
// Real, live bug found during the Layer 21 production-readiness review: this
// module previously used lowercase "active"/"maintenance"/"degraded"/
// "emergency" throughout, but system_state's real CHECK constraint
// (system_state_current_state_check) has only ever accepted uppercase
// 'NORMAL'/'DEGRADED'/'MAINTENANCE'/'EMERGENCY' — a completely different
// value set, not just different casing ("active" vs "NORMAL"). Confirmed
// live before this fix: system_state held exactly one row (the original
// 2026-06-20 seed, 'NORMAL', never updated since — created_at == updated_at,
// changed_by is null) and state_history/state_events both had ZERO rows,
// ever. transitionState() — the only writer — had been failing every single
// call since this module was built; the error was never surfaced anywhere a
// human would see it because nothing had ever actually invoked a transition
// through a path that logged the failure loudly.

export const VALID_STATES = ["NORMAL", "MAINTENANCE", "DEGRADED", "EMERGENCY"] as const;
export type SystemState = typeof VALID_STATES[number];

const VALID_TRANSITIONS: Record<SystemState, SystemState[]> = {
  NORMAL:      ["MAINTENANCE", "DEGRADED", "EMERGENCY"],
  MAINTENANCE: ["NORMAL", "EMERGENCY"],
  DEGRADED:    ["NORMAL", "MAINTENANCE", "EMERGENCY"],
  EMERGENCY:   ["MAINTENANCE", "NORMAL"],
};

export function isValidTransition(from: SystemState, to: SystemState): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

// ── system_state ──────────────────────────────────────────────────────────────

export async function getCurrentState(): Promise<{
  id:            string;
  current_state: string;
  reason:        string | null;
  changed_by:    string | null;
  created_at:    string | null;
  updated_at:    string | null;
} | null> {
  const { data, error } = await supabase
    .from("system_state")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to read system state: ${error.message}`);
  return data;
}

// ── transitionState ───────────────────────────────────────────────────────────
// Core operation: validates the transition, updates system_state, writes to
// state_history (immutable), and emits a state_event — all in one operation.
// If any step fails, the error surfaces and the caller handles it.

export async function transitionState(params: {
  to:        SystemState;
  changedBy: string;
  reason?:   string;
  metadata?: Record<string, unknown>;
}): Promise<{ from: string; to: string }> {
  const current = await getCurrentState();
  const fromState = (current?.current_state ?? "NORMAL") as SystemState;

  if (fromState === params.to) {
    throw new Error(`System is already in "${params.to}" state`);
  }

  if (!isValidTransition(fromState, params.to)) {
    throw new Error(
      `Invalid transition: "${fromState}" → "${params.to}". ` +
      `Allowed from "${fromState}": ${VALID_TRANSITIONS[fromState].join(", ")}`
    );
  }

  const now = new Date();

  // 1. Upsert system_state — single row pattern (update latest or insert first)
  if (current) {
    const { error } = await supabase
      .from("system_state")
      .update({
        current_state: params.to,
        reason:        params.reason ?? null,
        changed_by:    params.changedBy,
        updated_at:    now.toISOString(),
      })
      .eq("id", current.id);
    if (error) throw new Error(`Failed to update system state: ${error.message}`);
  } else {
    const { error } = await supabase.from("system_state").insert({
      current_state: params.to,
      reason:        params.reason ?? null,
      changed_by:    params.changedBy,
    });
    if (error) throw new Error(`Failed to insert system state: ${error.message}`);
  }

  // 2. Write immutable history entry
  const durationSeconds = current?.updated_at
    ? Math.round((now.getTime() - new Date(current.updated_at).getTime()) / 1000)
    : null;

  const { error: historyError } = await supabase.from("state_history").insert({
    from_state:       fromState,
    to_state:         params.to,
    changed_by:       params.changedBy,
    reason:           params.reason ?? null,
    duration_seconds: durationSeconds,
    metadata:         params.metadata ?? null,
  });
  if (historyError) throw new Error(`Failed to write state history: ${historyError.message}`);

  // 3. Emit state_event
  const eventType = `state_changed_to_${params.to}`;
  const { error: eventError } = await supabase.from("state_events").insert({
    event_type:   eventType,
    from_state:   fromState,
    to_state:     params.to,
    triggered_by: params.changedBy,
    message:      params.reason ?? null,
    metadata:     params.metadata ?? null,
  });
  if (eventError) throw new Error(`Failed to emit state event: ${eventError.message}`);

  return { from: fromState, to: params.to };
}

// ── state_history ─────────────────────────────────────────────────────────────

export async function getStateHistory(limit = 50) {
  const { data, error } = await supabase
    .from("state_history")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to fetch state history: ${error.message}`);
  return data ?? [];
}

// ── state_events ──────────────────────────────────────────────────────────────

export async function emitStateEvent(params: {
  event_type:   string;
  from_state?:  string;
  to_state?:    string;
  triggeredBy?: string;
  message?:     string;
  metadata?:    Record<string, unknown>;
}): Promise<void> {
  const { error } = await supabase.from("state_events").insert({
    event_type:   params.event_type,
    from_state:   params.from_state ?? null,
    to_state:     params.to_state   ?? null,
    triggered_by: params.triggeredBy ?? null,
    message:      params.message     ?? null,
    metadata:     params.metadata    ?? null,
  });
  if (error) throw new Error(`Failed to emit state event: ${error.message}`);
}

export async function getStateEvents(params?: {
  event_type?: string;
  limit?:      number;
}) {
  let query = supabase
    .from("state_events")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(params?.limit ?? 50);

  if (params?.event_type) query = query.eq("event_type", params.event_type);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch state events: ${error.message}`);
  return data ?? [];
}

// ── isMaintenanceMode ─────────────────────────────────────────────────────────
// Lightweight check used by middleware to block financial operations
// when the system is not in "NORMAL" state. Wired into the real
// money-movement routes this pass — see middleware/maintenanceGate.ts.

export async function isMaintenanceMode(): Promise<boolean> {
  const state = await getCurrentState();
  return state?.current_state !== "NORMAL";
}

// ── getSystemStatus ───────────────────────────────────────────────────────────
// Single call used by GET /system/status — returns current state + recent events.

export async function getSystemStatus(): Promise<{
  state:        string;
  reason:       string | null;
  changedBy:    string | null;
  since:        string | null;
  recentEvents: Awaited<ReturnType<typeof getStateEvents>>;
}> {
  const [current, recentEvents] = await Promise.all([
    getCurrentState(),
    getStateEvents({ limit: 10 }),
  ]);

  return {
    state:        current?.current_state ?? "NORMAL",
    reason:       current?.reason       ?? null,
    changedBy:    current?.changed_by   ?? null,
    since:        current?.updated_at   ?? current?.created_at ?? null,
    recentEvents,
  };
}
