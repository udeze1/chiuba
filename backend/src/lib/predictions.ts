import { supabase } from "./supabase";

// ── Layer 15 extension — Prediction Intelligence ──────────────────────────────
//
// Generic prediction log: any layer can record a prediction it made and,
// once ground truth is known, resolve it against the real outcome. Answers
// not just "what happened / why" but "what's likely next" and "how accurate
// were we." "Model learning history" is deliberately not a separate table —
// it's an accuracy-over-time query against this same table, same
// don't-duplicate-state principle used everywhere else in Layer 15.
//
// Wired to one real, concrete prediction this pass: the free-rider flag
// (rules.ts's checkAndFlagFreeRiders, an existing nightly job) now logs a
// prediction when it flags a user, and groupMembership.ts's
// removeDefaultingMember() resolves it "accurate" when that user is later
// actually removed for defaulting. The reverse case — a flagged user who is
// NOT removed — is deliberately not auto-resolved; see RECOMMENDATIONS.md,
// "accuracy" for a flag that didn't result in removal is a product
// definition question (did the flag correctly identify risk even without
// removal, or was it a false positive?), not an engineering gap.

export async function logPrediction(params: {
  predictionType: string;
  entityType:     string;
  entityId:       string;
  predictedValue: string;
  confidenceScore?: number;
  resolvesAt?:    string;
}): Promise<string | null> {
  const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";
  const { data, error } = await supabase
    .from("predictions")
    .insert({
      org_id:           ORG_ID,
      prediction_type:  params.predictionType,
      entity_type:       params.entityType,
      entity_id:         params.entityId,
      predicted_value:   params.predictedValue,
      confidence_score:  params.confidenceScore ?? null,
      resolves_at:       params.resolvesAt ?? null,
    })
    .select("id")
    .single();
  if (error) { console.error("[PREDICTIONS] logPrediction failed:", error.message); return null; }
  return data.id as string;
}

export async function resolvePrediction(predictionId: string, actualOutcome: string, wasAccurate: boolean): Promise<void> {
  const { error } = await supabase
    .from("predictions")
    .update({ actual_outcome: actualOutcome, was_accurate: wasAccurate, resolved_at: new Date().toISOString() })
    .eq("id", predictionId)
    .is("resolved_at", null); // never re-resolve an already-resolved prediction
  if (error) console.error("[PREDICTIONS] resolvePrediction failed:", error.message);
}

// Resolves the most recent unresolved prediction of a given type for an
// entity — the common case (rules.ts doesn't carry a prediction id forward
// through the days between flagging and eventual removal).
export async function resolveLatestPredictionForEntity(
  predictionType: string,
  entityType: string,
  entityId: string,
  actualOutcome: string,
  wasAccurate: boolean
): Promise<void> {
  const { data: pending } = await supabase
    .from("predictions")
    .select("id")
    .eq("prediction_type", predictionType)
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .is("resolved_at", null)
    .order("predicted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (pending) await resolvePrediction(pending.id, actualOutcome, wasAccurate);
}

// ── Accuracy / model learning history ──────────────────────────────────────
// Accuracy over time for a prediction type — "model learning history" without
// a duplicate table. Buckets by the day the prediction was RESOLVED (when we
// found out if it was right), not the day it was made.

export async function getPredictionAccuracy(predictionType: string, days = 90): Promise<{
  dateBucket: string;
  resolved: number;
  accurate: number;
  accuracyRate: number;
}[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from("predictions")
    .select("resolved_at, was_accurate")
    .eq("prediction_type", predictionType)
    .not("resolved_at", "is", null)
    .gte("resolved_at", since);

  const byDay = new Map<string, { resolved: number; accurate: number }>();
  for (const row of data ?? []) {
    const day = (row.resolved_at as string).slice(0, 10);
    const bucket = byDay.get(day) ?? { resolved: 0, accurate: 0 };
    bucket.resolved++;
    if (row.was_accurate) bucket.accurate++;
    byDay.set(day, bucket);
  }

  return [...byDay.entries()]
    .map(([dateBucket, b]) => ({
      dateBucket,
      resolved: b.resolved,
      accurate: b.accurate,
      accuracyRate: b.resolved > 0 ? Math.round((b.accurate / b.resolved) * 10000) / 10000 : 0,
    }))
    .sort((a, b) => b.dateBucket.localeCompare(a.dateBucket));
}

export async function getUnresolvedPredictions(predictionType?: string, limit = 100) {
  let query = supabase.from("predictions").select("*").is("resolved_at", null).order("predicted_at", { ascending: false }).limit(limit);
  if (predictionType) query = query.eq("prediction_type", predictionType);
  const { data } = await query;
  return data ?? [];
}

export async function getPredictionsForEntity(entityType: string, entityId: string, limit = 50) {
  const { data } = await supabase
    .from("predictions")
    .select("*")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .order("predicted_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}
