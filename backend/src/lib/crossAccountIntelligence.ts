import { supabase } from "./supabase";

// Cross-Account / Collusion Intelligence (Final Production Closure, item 4).
//
// Additive, evidence-based — feeds fraud.ts's existing enrichWithNetworkContext()
// stub rather than replacing or duplicating fraud.ts's own per-user detection
// (checkVelocity/checkStructuring/checkRoundTrip/checkAbnormalSpike stay
// exactly as they are). Same "observe -> record -> AML/human reviews, never
// auto-block" convention fraud_flags/risk_signals already establish — this
// writes signals, not accusations.
//
// Three concrete, bounded, real signals (deliberately NOT a full transaction-
// graph cycle algorithm — see docs/archive/CROSS_ACCOUNT_INTELLIGENCE.md for
// what's explicitly out of scope and why):
//   shared_device_cluster    — >=2 distinct users on the same device fingerprint
//   reciprocal_transfer_pair — a pair of accounts transferring back and forth
//   fan_concentration        — one account with an unusually large number of
//                              distinct transfer counterparties (fan-in/fan-out)

const RECIPROCAL_WINDOW_DAYS = 30;
const RECIPROCAL_MIN_EACH_DIRECTION = 3;
const FAN_WINDOW_DAYS = 7;
const FAN_MIN_COUNTERPARTIES = 8;

async function detectSharedDeviceClusters(): Promise<{ inserted: number; errors: string[] }> {
  const errors: string[] = [];
  let inserted = 0;

  const { data: devices, error } = await supabase.from("devices").select("device_fingerprint, user_id");
  if (error) {
    errors.push(`devices fetch: ${error.message}`);
    return { inserted, errors };
  }

  const byFingerprint = new Map<string, Set<string>>();
  for (const d of devices ?? []) {
    if (!d.device_fingerprint || !d.user_id) continue;
    if (!byFingerprint.has(d.device_fingerprint)) byFingerprint.set(d.device_fingerprint, new Set());
    byFingerprint.get(d.device_fingerprint)!.add(d.user_id);
  }

  const now = new Date().toISOString();
  for (const [fingerprint, userSet] of byFingerprint) {
    if (userSet.size < 2) continue;
    const userIds = [...userSet];
    for (const primaryUserId of userIds) {
      const relatedUserIds = userIds.filter(id => id !== primaryUserId);
      const idempotencyKey = `shared_device_cluster:${fingerprint}:${primaryUserId}`;
      const { error: insertError } = await supabase.from("cross_account_signals").upsert(
        {
          signal_type: "shared_device_cluster",
          primary_user_id: primaryUserId,
          related_user_ids: relatedUserIds,
          confidence: Math.min(100, 40 + relatedUserIds.length * 20), // more sharers = higher confidence, capped
          evidence: { device_fingerprint_hash_note: "fingerprint itself not stored in evidence — PII boundary", shared_with_count: relatedUserIds.length },
          detected_at: now,
          idempotency_key: idempotencyKey,
        },
        { onConflict: "idempotency_key" }
      );
      if (insertError) errors.push(`shared_device_cluster ${primaryUserId}: ${insertError.message}`);
      else inserted++;
    }
  }

  return { inserted, errors };
}

async function detectReciprocalTransferPairs(): Promise<{ inserted: number; errors: string[] }> {
  const errors: string[] = [];
  let inserted = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: pairs, error } = await (supabase as any).rpc("detect_reciprocal_transfer_pairs", {
    p_window_days: RECIPROCAL_WINDOW_DAYS,
    p_min_each_direction: RECIPROCAL_MIN_EACH_DIRECTION,
  });
  if (error) {
    errors.push(`detect_reciprocal_transfer_pairs: ${error.message}`);
    return { inserted, errors };
  }

  const now = new Date().toISOString();
  const windowStart = new Date(Date.now() - RECIPROCAL_WINDOW_DAYS * 86400000).toISOString();

  for (const row of pairs ?? []) {
    const totalCount = row.a_to_b_count + row.b_to_a_count;
    const confidence = Math.min(100, 30 + totalCount * 8);
    const idempotencyKey = `reciprocal_transfer_pair:${row.user_a}:${row.user_b}:${windowStart.slice(0, 10)}`;
    const { error: insertError } = await supabase.from("cross_account_signals").upsert(
      {
        signal_type: "reciprocal_transfer_pair",
        primary_user_id: row.user_a,
        related_user_ids: [row.user_b],
        confidence,
        evidence: {
          a_to_b_count: row.a_to_b_count, b_to_a_count: row.b_to_a_count,
          a_to_b_total: row.a_to_b_total, b_to_a_total: row.b_to_a_total,
          window_days: RECIPROCAL_WINDOW_DAYS,
        },
        window_start: windowStart,
        window_end: now,
        detected_at: now,
        idempotency_key: idempotencyKey,
      },
      { onConflict: "idempotency_key" }
    );
    if (insertError) errors.push(`reciprocal_transfer_pair ${row.user_a}/${row.user_b}: ${insertError.message}`);
    else inserted++;
  }

  return { inserted, errors };
}

async function detectFanConcentration(): Promise<{ inserted: number; errors: string[] }> {
  const errors: string[] = [];
  let inserted = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rows, error } = await (supabase as any).rpc("detect_fan_concentration", {
    p_window_days: FAN_WINDOW_DAYS,
    p_min_counterparties: FAN_MIN_COUNTERPARTIES,
  });
  if (error) {
    errors.push(`detect_fan_concentration: ${error.message}`);
    return { inserted, errors };
  }

  const now = new Date().toISOString();
  const windowStart = new Date(Date.now() - FAN_WINDOW_DAYS * 86400000).toISOString();

  for (const row of rows ?? []) {
    const confidence = Math.min(100, 25 + row.counterparty_count * 5);
    const idempotencyKey = `fan_concentration:${row.user_id}:${row.direction}:${windowStart.slice(0, 10)}`;
    const { error: insertError } = await supabase.from("cross_account_signals").upsert(
      {
        signal_type: "fan_concentration",
        primary_user_id: row.user_id,
        related_user_ids: [],
        confidence,
        evidence: { direction: row.direction, counterparty_count: row.counterparty_count, total_amount: row.total_amount, window_days: FAN_WINDOW_DAYS },
        window_start: windowStart,
        window_end: now,
        detected_at: now,
        idempotency_key: idempotencyKey,
      },
      { onConflict: "idempotency_key" }
    );
    if (insertError) errors.push(`fan_concentration ${row.user_id}: ${insertError.message}`);
    else inserted++;
  }

  return { inserted, errors };
}

// Nightly batch (scheduler: cross_account_intelligence, slot TBD by caller).
export async function runCrossAccountIntelligence(): Promise<{ success: boolean; inserted: number; errors: string[] }> {
  const [devices, reciprocal, fan] = await Promise.all([
    detectSharedDeviceClusters(),
    detectReciprocalTransferPairs(),
    detectFanConcentration(),
  ]);
  const errors = [...devices.errors, ...reciprocal.errors, ...fan.errors];
  const inserted = devices.inserted + reciprocal.inserted + fan.inserted;
  return { success: errors.length === 0, inserted, errors };
}

// Real implementation for fraud.ts's enrichWithNetworkContext() stub — fast
// lookup against precomputed signals, not a synchronous graph query. Fraud.ts
// itself decides whether/how to use this; this module never calls into
// fraud.ts or writes to fraud_flags/aml_cases directly (no second escalation
// path — evidence only).
export async function getNetworkContextForUser(userId: string): Promise<{
  sharedDeviceCluster: boolean;
  crossAccountLinks: string[];
  signalCount: number;
  highestConfidence: number;
}> {
  const { data: signals } = await supabase
    .from("cross_account_signals")
    .select("signal_type, related_user_ids, confidence")
    .or(`primary_user_id.eq.${userId},related_user_ids.cs.{${userId}}`)
    .order("detected_at", { ascending: false })
    .limit(20);

  const rows = signals ?? [];
  const relatedUserIds = new Set<string>();
  let highestConfidence = 0;
  let sharedDeviceCluster = false;

  for (const row of rows) {
    for (const id of row.related_user_ids ?? []) {
      if (id !== userId) relatedUserIds.add(id);
    }
    if (row.confidence > highestConfidence) highestConfidence = row.confidence;
    if (row.signal_type === "shared_device_cluster") sharedDeviceCluster = true;
  }

  return {
    sharedDeviceCluster,
    crossAccountLinks: [...relatedUserIds],
    signalCount: rows.length,
    highestConfidence,
  };
}
