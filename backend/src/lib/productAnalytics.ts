import { supabase } from "./supabase";
import { emitAnalyticsEvent } from "./analytics";

// ── Layer 15 extension — Product Analytics ────────────────────────────────────
//
// Reuses analytics_events as the raw ingest (source_layer='product') — this
// file is the aggregation layer only, same role financial_metrics/user_metrics
// play for their own domains in analytics.ts. No parallel event store.
//
// Convention for product events (frontend calls trackProductEvent with these):
//   event_type='screen_viewed', entity_type='screen', metadata={screen_name}
//   event_type='feature_used',  entity_type='feature', metadata={feature_name}
//
// Tables this file writes:
//   product_metrics        — daily screen/feature usage + unique users
//   product_funnel_metrics — daily per-step funnel entered/completed/drop-off
// Tables this file reads/writes (registry):
//   product_funnels        — admin-defined funnel step sequences

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

function watDateBucket(daysOffset = 0): string {
  const watMs = Date.now() + 60 * 60 * 1000 + daysOffset * 24 * 60 * 60 * 1000;
  return new Date(watMs).toISOString().slice(0, 10);
}

function watDayRange(dateBucket: string): { dayStart: string; dayEnd: string } {
  const start = new Date(`${dateBucket}T00:00:00.000Z`).getTime() - 60 * 60 * 1000;
  const end   = new Date(`${dateBucket}T23:59:59.999Z`).getTime() - 60 * 60 * 1000;
  return { dayStart: new Date(start).toISOString(), dayEnd: new Date(end).toISOString() };
}

// ── Ingest ──────────────────────────────────────────────────────────────────
// Thin wrapper over the shared analytics_events ingest — no separate table,
// no separate dedup logic. userId is required here (unlike the generic
// emitAnalyticsEvent) because every product event is a real user action.

export async function trackProductEvent(params: {
  userId:      string;
  eventType:   "screen_viewed" | "feature_used" | string;
  screenName?: string;
  featureName?: string;
  metadata?:   Record<string, unknown>;
}): Promise<void> {
  const { userId, eventType, screenName, featureName, metadata } = params;
  const entityType = screenName ? "screen" : featureName ? "feature" : undefined;

  await emitAnalyticsEvent({
    eventType,
    sourceLayer: "product",
    userId,
    entityType,
    metadata: { ...(metadata ?? {}), ...(screenName ? { screen_name: screenName } : {}), ...(featureName ? { feature_name: featureName } : {}) },
  });
}

// ── Screen/feature daily rollup ────────────────────────────────────────────

export async function computeProductMetrics(date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);

  const { data: events } = await supabase
    .from("analytics_events")
    .select("event_type, user_id, metadata")
    .eq("source_layer", "product")
    .gte("created_at", dayStart)
    .lte("created_at", dayEnd);

  if (!events || events.length === 0) return;

  type Bucket = { count: number; users: Set<string> };
  const buckets = new Map<string, Bucket>(); // key: `${metricType}:${dimensionKey}`

  for (const ev of events) {
    const meta = (ev.metadata ?? {}) as Record<string, unknown>;
    const screenName  = meta.screen_name  as string | undefined;
    const featureName = meta.feature_name as string | undefined;
    if (!screenName && !featureName) continue; // not a screen/feature event — funnel-only or unrecognized

    const metricType   = screenName ? "screen_view" : "feature_use";
    const dimensionKey = screenName ?? featureName!;
    const key = `${metricType}:${dimensionKey}`;

    const bucket = buckets.get(key) ?? { count: 0, users: new Set<string>() };
    bucket.count++;
    if (ev.user_id) bucket.users.add(ev.user_id);
    buckets.set(key, bucket);
  }

  for (const [key, bucket] of buckets) {
    const [metricType, dimensionKey] = key.split(":");
    await supabase.from("product_metrics").upsert({
      org_id:        ORG_ID,
      date_bucket:   dateBucket,
      metric_type:   metricType,
      dimension_key: dimensionKey,
      event_count:   bucket.count,
      unique_users:  bucket.users.size,
    }, { onConflict: "org_id,date_bucket,metric_type,dimension_key" });
  }
}

// ── Funnel registry ─────────────────────────────────────────────────────────

export type FunnelStep = {
  step_order: number;
  event_type: string;
  label:      string;
  metadata_key?:   string; // e.g. "screen_name" — disambiguates which screen/feature
  metadata_value?: string;
};

export async function createFunnel(name: string, description: string | null, steps: FunnelStep[]) {
  const { data, error } = await supabase
    .from("product_funnels")
    .insert({ name, description, steps: steps.sort((a, b) => a.step_order - b.step_order) })
    .select("id")
    .single();
  if (error) throw new Error(`Failed to create funnel: ${error.message}`);
  return data.id as string;
}

export async function listFunnels() {
  const { data, error } = await supabase.from("product_funnels").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(`Failed to list funnels: ${error.message}`);
  return data ?? [];
}

export async function setFunnelActive(funnelId: string, isActive: boolean) {
  const { error } = await supabase.from("product_funnels").update({ is_active: isActive }).eq("id", funnelId);
  if (error) throw new Error(`Failed to update funnel: ${error.message}`);
}

// ── Funnel daily rollup ─────────────────────────────────────────────────────
// entered = distinct users who fired this step's event today.
// completed = of those, distinct users who also fired the NEXT step's event
// today (last step: completed = entered, nothing further to require).

export async function computeFunnelMetrics(date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);

  const { data: funnels } = await supabase.from("product_funnels").select("id, steps").eq("is_active", true);
  if (!funnels || funnels.length === 0) return;

  for (const funnel of funnels) {
    const steps = (funnel.steps as FunnelStep[]).sort((a, b) => a.step_order - b.step_order);
    if (steps.length === 0) continue;

    // One query per step, filtered by event_type (+ optional metadata match),
    // scoped to today. Funnels have few steps (typically 3-6) — not worth a
    // single mega-query with per-step correlated subqueries.
    const stepUserSets: Set<string>[] = [];
    for (const step of steps) {
      let query = supabase
        .from("analytics_events")
        .select("user_id, metadata")
        .eq("source_layer", "product")
        .eq("event_type", step.event_type)
        .gte("created_at", dayStart)
        .lte("created_at", dayEnd);
      const { data: rows } = await query;

      const users = new Set<string>();
      for (const r of rows ?? []) {
        if (!r.user_id) continue;
        if (step.metadata_key) {
          const meta = (r.metadata ?? {}) as Record<string, unknown>;
          if (meta[step.metadata_key] !== step.metadata_value) continue;
        }
        users.add(r.user_id);
      }
      stepUserSets.push(users);
    }

    for (let i = 0; i < steps.length; i++) {
      const entered = stepUserSets[i];
      const completed = i < steps.length - 1
        ? new Set([...entered].filter(u => stepUserSets[i + 1].has(u)))
        : entered; // last step — reaching it IS completion

      await supabase.from("product_funnel_metrics").upsert({
        org_id:          ORG_ID,
        date_bucket:     dateBucket,
        funnel_id:       funnel.id,
        step_order:      steps[i].step_order,
        step_label:      steps[i].label,
        entered_count:   entered.size,
        completed_count: completed.size,
        drop_off_count:  entered.size - completed.size,
      }, { onConflict: "org_id,date_bucket,funnel_id,step_order" });
    }
  }
}

// ── Query helpers (dashboard reads) ────────────────────────────────────────

export async function getProductMetrics(days = 30) {
  const since = watDateBucket(-days);
  const { data } = await supabase
    .from("product_metrics")
    .select("*")
    .eq("org_id", ORG_ID)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: false });
  return data ?? [];
}

export async function getFunnelMetrics(funnelId: string, days = 30) {
  const since = watDateBucket(-days);
  const { data } = await supabase
    .from("product_funnel_metrics")
    .select("*")
    .eq("funnel_id", funnelId)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: false })
    .order("step_order", { ascending: true });
  return data ?? [];
}

// Raw chronological product-event replay for one user — the "journey" view.
// No separate storage: analytics_events already has everything needed.
export async function getUserJourney(userId: string, limit = 100) {
  const { data } = await supabase
    .from("analytics_events")
    .select("event_type, entity_type, metadata, created_at")
    .eq("source_layer", "product")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}

// ── Combined daily run ──────────────────────────────────────────────────────

export async function runProductAnalytics(date?: string): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  try { await computeProductMetrics(date); } catch (err) { errors.push(`computeProductMetrics: ${(err as Error).message}`); }
  try { await computeFunnelMetrics(date); } catch (err) { errors.push(`computeFunnelMetrics: ${(err as Error).message}`); }
  return { success: errors.length === 0, errors };
}
