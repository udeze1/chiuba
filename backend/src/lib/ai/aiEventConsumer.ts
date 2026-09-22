// ── AI Operational Layer V1 — Event Consumer ────────────────────────────────
// (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md, Sections 3.1/3.3/3.4/8)
//
// A second, fully independent subscriber to the `events` table, alongside
// eventProcessor.ts — never replacing it, never sharing its `status`
// column as a cursor (that column is eventProcessor.ts's own bookkeeping
// for notification generation, not a general-purpose consumption marker).
// This consumer's own "have I handled this event" record is
// ai_investigation_runs.trigger_event_id — a row existing there for a
// given event id IS the durable proof this event already triggered an
// investigation, real audit trail, not a second processed-flag on the
// shared events table.
//
// Read-only against `events`. Every write this module causes happens
// inside the domain module it dispatches to (reconciliationIntelligence.ts,
// trustIntelligence.ts, securityIntelligence.ts), which in turn only ever
// write ai_findings/ai_investigation_runs.

import { supabase } from "../supabase";
import { hasInvestigationRunForEvent } from "./aiFindings";
import { investigateReconciliationCriticalFinding, investigateTreasuryLiquidityCritical } from "./reconciliationIntelligence";
import { investigateTrustFinding } from "./trustIntelligence";
import { investigateSecurityFinding, SECURITY_TRIGGER_EVENT_TYPES } from "./securityIntelligence";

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

export async function processAiRelevantEvents(windowMinutes = 15, limit = 200): Promise<{ dispatched: number; skipped: number; errors: string[] }> {
  const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
  const errors: string[] = [];
  let dispatched = 0;
  let skipped = 0;

  const { data: events, error } = await supabase
    .from("events")
    .select("id, event_type, aggregate_id, payload, created_at")
    .in("event_type", AI_RELEVANT_EVENT_TYPES as unknown as string[])
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    errors.push(`events query failed: ${error.message}`);
    return { dispatched, skipped, errors };
  }

  const unhandled: RawEvent[] = [];
  for (const event of events ?? []) {
    if (await hasInvestigationRunForEvent(event.id)) {
      skipped++;
      continue;
    }
    unhandled.push(event as RawEvent);
  }

  // Reconciliation/treasury critical alerts are fanned out once per active
  // admin by opsAlerts.ts — several `events` rows can share the same real
  // underlying runId/singleton treasury position. Collapse to one
  // investigation per distinct runId (reconciliation) or run once for
  // treasury (a singleton entity — hasOpenFindingOfType inside that module
  // is the real backstop either way).
  const seenReconciliationRunIds = new Set<string>();
  let treasuryHandledThisPass = false;

  for (const event of unhandled) {
    try {
      switch (event.event_type) {
        case "reconciliation_critical_finding": {
          const runId = String(event.payload?.runId ?? "");
          if (!runId || seenReconciliationRunIds.has(runId)) { skipped++; continue; }
          seenReconciliationRunIds.add(runId);
          await investigateReconciliationCriticalFinding({
            runId,
            runType: String(event.payload?.runType ?? ""),
            criticalCount: Number(event.payload?.criticalCount ?? 0),
            mismatchCount: Number(event.payload?.mismatchCount ?? 0),
            triggerEventId: event.id,
          });
          dispatched++;
          break;
        }
        case "treasury_liquidity_critical": {
          if (treasuryHandledThisPass) { skipped++; continue; }
          treasuryHandledThisPass = true;
          await investigateTreasuryLiquidityCritical({
            healthStatus: String(event.payload?.healthStatus ?? ""),
            liquidityRatio: Number(event.payload?.liquidityRatio ?? 0),
            totalFloat: Number(event.payload?.totalFloat ?? 0),
            triggerEventId: event.id,
          });
          dispatched++;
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
    } catch (err: unknown) {
      errors.push(`event ${event.id} (${event.event_type}): ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  return { dispatched, skipped, errors };
}
