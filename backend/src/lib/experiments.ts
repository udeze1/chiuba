import { createHash } from "crypto";
import { supabase } from "./supabase";

// ── Layer 15 extension — Experiment Analytics ─────────────────────────────────
//
// Provisioned ahead of need, same category as the `reward`/`interest`/
// `refund` transaction types elsewhere in this codebase: the registry and
// attribution engine are real and complete, but no experiment exists yet and
// nothing calls assignVariant() from a real feature today — CHiUBA has no
// feature-flagging system to attach an experiment to. Stays fully dormant
// until a real experiment is created by an admin and a real feature checks
// its assignment.
//
// Tables: experiments (registry), experiment_assignments (sticky per-user
// bucketing), experiment_results (daily conversion rollup per variant).
// Conversion attribution reuses analytics_events — no parallel event store.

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

// ── Registry ────────────────────────────────────────────────────────────────

export type Variant = { key: string; weight: number };

export async function createExperiment(params: {
  name: string;
  description?: string;
  variants: Variant[];
  conversionEventType: string;
}): Promise<string> {
  const totalWeight = params.variants.reduce((s, v) => s + v.weight, 0);
  if (Math.round(totalWeight) !== 100) {
    throw new Error(`Variant weights must sum to 100, got ${totalWeight}`);
  }
  const { data, error } = await supabase
    .from("experiments")
    .insert({
      name: params.name,
      description: params.description ?? null,
      status: "draft",
      variants: params.variants,
      conversion_event_type: params.conversionEventType,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Failed to create experiment: ${error.message}`);
  return data.id as string;
}

export async function listExperiments() {
  const { data, error } = await supabase.from("experiments").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(`Failed to list experiments: ${error.message}`);
  return data ?? [];
}

export async function setExperimentStatus(experimentId: string, status: "draft" | "running" | "completed" | "archived") {
  const patch: Record<string, unknown> = { status };
  if (status === "running")   patch.started_at = new Date().toISOString();
  if (status === "completed") patch.ended_at   = new Date().toISOString();
  const { error } = await supabase.from("experiments").update(patch).eq("id", experimentId);
  if (error) throw new Error(`Failed to update experiment: ${error.message}`);
}

// ── Assignment ──────────────────────────────────────────────────────────────
// Deterministic hash-based bucketing (stable for a given user+experiment even
// before the first write lands), persisted once via a sticky insert so a
// user's variant never changes mid-experiment even if weights are edited later.

function hashBucket(experimentId: string, userId: string): number {
  const hash = createHash("sha256").update(`${experimentId}:${userId}`).digest("hex");
  const n = parseInt(hash.slice(0, 8), 16);
  return n / 0xffffffff; // 0..1
}

function pickVariant(variants: Variant[], bucket: number): string {
  let cumulative = 0;
  for (const v of variants) {
    cumulative += v.weight / 100;
    if (bucket < cumulative) return v.key;
  }
  return variants[variants.length - 1].key;
}

export async function assignVariant(experimentId: string, userId: string): Promise<string> {
  const { data: existing } = await supabase
    .from("experiment_assignments")
    .select("variant_key")
    .eq("experiment_id", experimentId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existing) return existing.variant_key;

  const { data: experiment } = await supabase.from("experiments").select("variants, status").eq("id", experimentId).single();
  if (!experiment) throw new Error("Experiment not found");
  if (experiment.status !== "running") throw new Error(`Experiment is ${experiment.status}, not running — no new assignments`);

  const variantKey = pickVariant(experiment.variants as Variant[], hashBucket(experimentId, userId));

  const { error } = await supabase.from("experiment_assignments").insert({
    experiment_id: experimentId,
    user_id:       userId,
    variant_key:   variantKey,
  });
  // A concurrent duplicate insert loses the unique(experiment_id,user_id)
  // race gracefully — re-read the winner rather than erroring the caller.
  if (error) {
    const { data: winner } = await supabase
      .from("experiment_assignments")
      .select("variant_key")
      .eq("experiment_id", experimentId)
      .eq("user_id", userId)
      .single();
    if (winner) return winner.variant_key;
    throw new Error(`Failed to assign variant: ${error.message}`);
  }
  return variantKey;
}

// ── Results rollup ──────────────────────────────────────────────────────────
// participants = users assigned to the variant, ever (not just today).
// conversions = of those, users who fired the experiment's conversion_event_type
// today, via analytics_events (source_layer-agnostic — a conversion can be any
// tracked event, product or otherwise).

export async function computeExperimentResults(experimentId: string, date?: string): Promise<void> {
  const dateBucket = date ?? watDateBucket();
  const { dayStart, dayEnd } = watDayRange(dateBucket);

  const { data: experiment } = await supabase
    .from("experiments")
    .select("conversion_event_type")
    .eq("id", experimentId)
    .single();
  if (!experiment?.conversion_event_type) return;

  const { data: assignments } = await supabase
    .from("experiment_assignments")
    .select("user_id, variant_key")
    .eq("experiment_id", experimentId);
  if (!assignments || assignments.length === 0) return;

  const { data: conversionEvents } = await supabase
    .from("analytics_events")
    .select("user_id")
    .eq("event_type", experiment.conversion_event_type)
    .gte("created_at", dayStart)
    .lte("created_at", dayEnd);
  const convertedUsers = new Set((conversionEvents ?? []).map(e => e.user_id).filter(Boolean));

  const byVariant = new Map<string, { participants: Set<string>; conversions: Set<string> }>();
  for (const a of assignments) {
    const bucket = byVariant.get(a.variant_key) ?? { participants: new Set(), conversions: new Set() };
    bucket.participants.add(a.user_id);
    if (convertedUsers.has(a.user_id)) bucket.conversions.add(a.user_id);
    byVariant.set(a.variant_key, bucket);
  }

  for (const [variantKey, bucket] of byVariant) {
    const participants = bucket.participants.size;
    const conversions  = bucket.conversions.size;
    await supabase.from("experiment_results").upsert({
      org_id:          ORG_ID,
      experiment_id:   experimentId,
      variant_key:     variantKey,
      date_bucket:     dateBucket,
      participants,
      conversions,
      conversion_rate: participants > 0 ? Math.round((conversions / participants) * 10000) / 10000 : 0,
    }, { onConflict: "experiment_id,variant_key,date_bucket" });
  }
}

// Runs results rollup for every currently-running experiment. Called by the
// scheduler; a no-op every day until a real experiment is set to "running".
export async function runExperimentAnalytics(date?: string): Promise<{ success: boolean; errors: string[] }> {
  const { data: running } = await supabase.from("experiments").select("id").eq("status", "running");
  const errors: string[] = [];
  for (const exp of running ?? []) {
    try { await computeExperimentResults(exp.id, date); }
    catch (err) { errors.push(`${exp.id}: ${(err as Error).message}`); }
  }
  return { success: errors.length === 0, errors };
}

// ── Query helpers ───────────────────────────────────────────────────────────

export async function getExperimentResults(experimentId: string, days = 30) {
  const since = watDateBucket(-days);
  const { data } = await supabase
    .from("experiment_results")
    .select("*")
    .eq("experiment_id", experimentId)
    .gte("date_bucket", since)
    .order("date_bucket", { ascending: false });
  return data ?? [];
}
