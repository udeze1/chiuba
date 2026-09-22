// ── AI Operational Layer V1 — Event Consumer ────────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 3.1/3.3/3.4/8)
//
// A second, fully independent subscriber to the `events` table, alongside
// eventProcessor.ts — never replacing it, never sharing its `status`
// column as a cursor (that column is eventProcessor.ts's own bookkeeping
// for notification generation, not a general-purpose consumption marker).
//
// D2 (Durable AI Event Processing, 2026-09-22): this consumer's position is
// now a real, durable checkpoint — one row in ai_consumer_checkpoints, keyed
// by consumer_name "ai_event_consumer" (migration 20260930f) — replacing the
// prior fixed 15-minute lookback window. The underlying `events` table
// remains the sole source of truth; this checkpoint represents ONLY what
// this observer has itself successfully finished looking at, and is
// advanced ONLY by the code below, ONLY after a given event's dispatch has
// completed without an unexpected exception. `ai_investigation_runs.
// trigger_event_id` remains the durable, per-event proof that a specific
// event already triggered an investigation — the checkpoint does not
// replace that; both layers are kept, deliberately redundant (see "Two
// layers of duplicate protection" below).
//
// Read-only against `events`. Every write this module causes happens
// inside the domain module it dispatches to (reconciliationIntelligence.ts,
// trustIntelligence.ts, securityIntelligence.ts), or in advanceCheckpoint()/
// getOrInitCheckpoint() below, which touch only ai_consumer_checkpoints.

import { supabase } from "../supabase";
import { hasInvestigationRunForEvent } from "./aiFindings";
import { investigateReconciliationCriticalFinding, investigateTreasuryLiquidityCritical } from "./reconciliationIntelligence";
import { investigateTrustFinding } from "./trustIntelligence";
import { investigateSecurityFinding, SECURITY_TRIGGER_EVENT_TYPES } from "./securityIntelligence";

const CONSUMER_NAME = "ai_event_consumer";

const TRUST_TRIGGER_EVENT_TYPES = ["trust_band_changed", "trust_score_declining"] as const;

const AI_RELEVANT_EVENT_TYPES = [
  "reconciliation_critical_finding", "treasury_liquidity_critical",
  ...TRUST_TRIGGER_EVENT_TYPES,
  ...SECURITY_TRIGGER_EVENT_TYPES,
] as const;

type RawEvent = {
  id: string;
  event_type: string;
  aggregate_id: string;
  payload: Record<string, unknown> | null;
  created_at: string;
};

type Checkpoint = { lastEventCreatedAt: string; lastEventId: string | null };

// ── Checkpoint read/write ────────────────────────────────────────────────────
// Deliberately NOT "since the beginning of time" as a fallback: seeding a
// missing/null checkpoint to "now" (never to epoch/null-forever) is the same
// choice migration 20260930f itself made and documented — see that file's
// own comment for why (909 pre-existing AI-relevant events, none ever
// investigated, whose retroactive burst-processing was explicitly ruled out
// of scope). This function exists so the same safe default applies even if
// the seed row is ever missing (a fresh dev DB the migration didn't reach,
// or the row was manually deleted) — self-healing, matching this codebase's
// own established convention (e.g. scheduler.ts's abandoned-run cleanup).
async function getOrInitCheckpoint(): Promise<Checkpoint> {
  const { data, error } = await supabase
    .from("ai_consumer_checkpoints")
    .select("last_event_created_at, last_event_id")
    .eq("consumer_name", CONSUMER_NAME)
    .maybeSingle();

  if (error) {
    console.error("[AI_EVENT_CONSUMER] getOrInitCheckpoint query failed:", error.message);
    // Fail safe, not fail open: on a genuine read error, act as if the
    // checkpoint is "now" (process nothing this tick) rather than risk a
    // full-history reprocessing burst from a transient DB error.
    const now = new Date().toISOString();
    return { lastEventCreatedAt: now, lastEventId: null };
  }

  if (data?.last_event_created_at) {
    return { lastEventCreatedAt: data.last_event_created_at, lastEventId: data.last_event_id };
  }

  const now = new Date().toISOString();
  const { error: upsertError } = await supabase
    .from("ai_consumer_checkpoints")
    .upsert({ consumer_name: CONSUMER_NAME, last_event_created_at: now, last_event_id: null }, { onConflict: "consumer_name" });
  if (upsertError) console.error("[AI_EVENT_CONSUMER] checkpoint self-heal upsert failed:", upsertError.message);
  return { lastEventCreatedAt: now, lastEventId: null };
}

async function advanceCheckpoint(createdAt: string, eventId: string): Promise<void> {
  const { error } = await supabase
    .from("ai_consumer_checkpoints")
    .update({ last_event_created_at: createdAt, last_event_id: eventId, updated_at: new Date().toISOString() })
    .eq("consumer_name", CONSUMER_NAME);
  if (error) console.error("[AI_EVENT_CONSUMER] advanceCheckpoint failed:", error.message);
}

// A plain .gte() on created_at (proven, already used elsewhere in this
// codebase) fetches events at-or-after the checkpoint; this then discards
// the exact already-processed boundary row(s) client-side rather than
// building a compound "created_at > X OR (created_at = X AND id > Y)"
// filter server-side. Deliberately avoided: postgrest-js's .or() requires a
// raw filter string, and embedding a colon/plus-containing ISO timestamp
// inside one is exactly the kind of PostgREST-specific edge case that broke
// silently before (see aiFindings.ts's hasFindingCitingEvidence() and its
// own comment on the .contains()/jsonb bug this same audit process found
// and fixed) — not worth the risk for what is, at most, one extra row
// fetched per tick. Two identically-timestamped events are the only case
// this needs to break a tie for, and it does not need to match Postgres's
// own byte-level uuid ordering to do that correctly — see the loop below for
// why an occasional mismatched tie-break is harmless, not just theoretically
// tolerable.
function isAfterCheckpoint(ev: RawEvent, cp: Checkpoint): boolean {
  if (ev.created_at > cp.lastEventCreatedAt) return true;
  if (ev.created_at < cp.lastEventCreatedAt) return false;
  return cp.lastEventId === null || ev.id !== cp.lastEventId;
}

export async function processAiRelevantEvents(limit = 200): Promise<{ dispatched: number; skipped: number; errors: string[]; checkpointAdvancedTo: string | null }> {
  const errors: string[] = [];
  let dispatched = 0;
  let skipped = 0;

  const checkpoint = await getOrInitCheckpoint();

  const { data: rawEvents, error } = await supabase
    .from("events")
    .select("id, event_type, aggregate_id, payload, created_at")
    .in("event_type", AI_RELEVANT_EVENT_TYPES as unknown as string[])
    .gte("created_at", checkpoint.lastEventCreatedAt)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(limit);

  if (error) {
    errors.push(`events query failed: ${error.message}`);
    return { dispatched, skipped, errors, checkpointAdvancedTo: checkpoint.lastEventId };
  }

  const events = ((rawEvents ?? []) as RawEvent[]).filter(e => isAfterCheckpoint(e, checkpoint));

  // Reconciliation/treasury critical alerts are fanned out once per active
  // admin by opsAlerts.ts — several `events` rows can share the same real
  // underlying runId/singleton treasury position. Collapse to one
  // investigation per distinct runId (reconciliation) or run once for
  // treasury (a singleton entity — hasOpenFindingOfType inside that module
  // is the real backstop either way). Scoped to this tick's own batch,
  // independent of the durable checkpoint below.
  const seenReconciliationRunIds = new Set<string>();
  let treasuryHandledThisPass = false;

  // Sequential, ordered processing with a hard stop on the first unexpected
  // failure — not best-effort continue-through-errors. This is what makes
  // "cursor does not advance when processing fails" and "no silent loss of
  // events" both true at once: the checkpoint only ever advances to an event
  // this loop has ITSELF just finished handling, so a failure on event N
  // means N (and everything after it in this batch) is retried, unchanged,
  // on the next tick — never skipped, never silently marked done.
  //
  // In practice this rarely engages: every domain module below
  // (reconciliationIntelligence.ts/trustIntelligence.ts/
  // securityIntelligence.ts) already wraps its own model call, validation,
  // and write in its own try/catch and resolves normally even on failure,
  // recording a "failed"/"validation_failed" ai_investigation_runs row
  // rather than throwing — that is a SUCCESSFUL OBSERVATION of the event,
  // not a processing failure, and the checkpoint advances past it exactly
  // like a real finding. The catch here is a last-resort safety net for a
  // genuinely unexpected exception (e.g. a bug before a domain module is
  // even reached) — known operational trade-off: a single event that always
  // throws would stall the consumer on it indefinitely (a "poison pill").
  // See docs/KNOWN_TECHNICAL_DEBT.md's D2 entry.
  //
  // Two layers of duplicate protection remain, deliberately redundant, for
  // the case where a checkpoint advance itself fails to persist after an
  // event was already successfully handled (rare, but possible against a
  // real network/DB): (1) hasInvestigationRunForEvent() below, keyed on this
  // exact event id; (2) each domain module's own hasOpenFindingOfType()/
  // hasFindingCitingEvidence() entity-level dedup (F3). Either one alone
  // already prevents a duplicate finding from ever being created on a
  // checkpoint-driven replay.
  let advancedTo: { createdAt: string; id: string } | null = null;

  for (const event of events) {
    try {
      if (await hasInvestigationRunForEvent(event.id)) {
        skipped++;
      } else {
        switch (event.event_type) {
          case "reconciliation_critical_finding": {
            const runId = String(event.payload?.runId ?? "");
            if (!runId || seenReconciliationRunIds.has(runId)) {
              skipped++;
            } else {
              seenReconciliationRunIds.add(runId);
              await investigateReconciliationCriticalFinding({
                runId,
                runType: String(event.payload?.runType ?? ""),
                criticalCount: Number(event.payload?.criticalCount ?? 0),
                mismatchCount: Number(event.payload?.mismatchCount ?? 0),
                triggerEventId: event.id,
              });
              dispatched++;
            }
            break;
          }
          case "treasury_liquidity_critical": {
            if (treasuryHandledThisPass) {
              skipped++;
            } else {
              treasuryHandledThisPass = true;
              await investigateTreasuryLiquidityCritical({
                healthStatus: String(event.payload?.healthStatus ?? ""),
                liquidityRatio: Number(event.payload?.liquidityRatio ?? 0),
                totalFloat: Number(event.payload?.totalFloat ?? 0),
                triggerEventId: event.id,
              });
              dispatched++;
            }
            break;
          }
          default: {
            if ((TRUST_TRIGGER_EVENT_TYPES as readonly string[]).includes(event.event_type)) {
              await investigateTrustFinding({
                userId: event.aggregate_id,
                triggerHint: event.event_type as "trust_band_changed" | "trust_score_declining",
                triggerEventId: event.id,
              });
              dispatched++;
            } else if ((SECURITY_TRIGGER_EVENT_TYPES as readonly string[]).includes(event.event_type)) {
              await investigateSecurityFinding({
                userId: event.aggregate_id,
                triggerHint: event.event_type,
                triggerEventId: event.id,
              });
              dispatched++;
            } else {
              skipped++;
            }
          }
        }
      }
    } catch (err: unknown) {
      errors.push(`event ${event.id} (${event.event_type}): ${err instanceof Error ? err.message : "unknown error"}`);
      break; // stop — do not advance past this event; retry it (and everything after it) next tick
    }

    advancedTo = { createdAt: event.created_at, id: event.id };
  }

  if (advancedTo) {
    await advanceCheckpoint(advancedTo.createdAt, advancedTo.id);
  }

  return { dispatched, skipped, errors, checkpointAdvancedTo: advancedTo?.id ?? checkpoint.lastEventId };
}
