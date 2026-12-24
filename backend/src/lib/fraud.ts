import { supabase } from "./supabase";
import { generateStr, writeAuditLog } from "./compliance";
import { recordDetectorFailure } from "./detectorFailure";
import { ingestSystemEvent } from "./systemIntelligence";
import { emitEvent } from "./events";
import { getNetworkContextForUser } from "./crossAccountIntelligence";
import { checkRepeatedAuthorisationFailures, checkRepeatedFailuresOrReversals, checkOutflowAfterAccountChange } from "./fraudSignalRules";

// Fraud detection's own severity scale is numeric (1=low..4=critical, see
// FraudEvidence below) — Layer 20's system_events_aggregated uses the
// low/medium/high/critical text enum every other layer's events use.
function mapFraudSeverity(n: number): "low" | "medium" | "high" | "critical" {
  if (n >= 4) return "critical";
  if (n >= 3) return "high";
  if (n >= 2) return "medium";
  return "low";
}

// ── Configuration ─────────────────────────────────────────────────────────────
// All thresholds live here. Compliance can tune without touching detection logic.
const FRAUD_CONFIG = {
  velocity: {
    window_ms:   60 * 60 * 1000,  // 1 hour
    tx_limit:    10,               // max outgoing transactions before flagging
  },
  structuring: {
    window_ms:        24 * 60 * 60 * 1000,
    amount_min:       45_000,     // just below CBN ₦50k reporting threshold
    amount_max:       49_999,
    count_threshold:  3,          // 3+ such transactions = suspicious
  },
  round_trip: {
    window_ms: 2 * 60 * 60 * 1000, // 2 hours
  },
  spike: {
    history_days:      30,
    multiplier:        3,          // transaction > 3× 30-day average
    min_history_count: 5,          // need at least this many historical tx to compare
  },
  aml: {
    escalate_at_severity: 3,       // HIGH (3) and CRITICAL (4) go to aml_cases
  },
  risk_profile: {
    signal_lookback:   50,         // use last 50 risk signals for recomputation
    decay_30d:         1.0,        // signals <30 days old — full weight
    decay_90d:         0.5,        // 30–90 days old — half weight
    decay_old:         0.2,        // >90 days — minimal weight
  },
} as const;

// ── Types ─────────────────────────────────────────────────────────────────────

// What each detection rule produces
type FraudEvidence = {
  pattern:    string;     // machine-readable pattern name
  severity:   1 | 2 | 3 | 4; // 1=low 2=medium 3=high 4=critical
  confidence: number;     // 0–100
  evidence:   string[];   // human-readable lines for investigators
  metadata:   Record<string, unknown>;
};

// Reserved for future network intelligence enrichment
// Wire in Phase 2: device reputation, recipient trust score, IP cluster detection
type NetworkContext = {
  senderReputation:    number | null;   // future: sender's trust score
  recipientReputation: number | null;   // future: recipient's trust score
  deviceReputation:    number | null;   // future: device risk score
  sharedDeviceCluster: boolean | null;  // future: shared device/IP detection
  crossAccountLinks:   string[] | null; // future: linked account analysis
};

/**
 * Evaluate ONLY the three investigation-lead rules for a customer (fire-and-forget). Used after a money request ends. Unlike triggerFraudCheck it never runs the scored rules, never touches the risk
 * profile or AML, so calling it more often cannot change any customer's limits or hold a payment.
 */
export function triggerLeadChecks(userId: string): void {
  Promise.all([checkRepeatedAuthorisationFailures(userId), checkRepeatedFailuresOrReversals(userId), checkOutflowAfterAccountChange(userId)])
    .then(found => Promise.all(found.filter((f): f is FraudEvidence => f !== null).map(l => recordLead(userId, l))))
    .catch(err => { recordDetectorFailure("lead_check", userId, err).catch(e => console.error("[FRAUD] lead_check failure could not be recorded:", (e as Error).message)); });
}

// ── Entry point (fire-and-forget) ─────────────────────────────────────────────
// Passive observer. Never blocks. Never rejects. Only observes → records → escalates.
export async function triggerFraudCheck(userId: string): Promise<void> {
  runFraudCheck(userId).catch(err => {
    recordDetectorFailure("fraud_check", userId, err).catch(e => console.error("[FRAUD] fraud_check failure could not be recorded:", (e as Error).message));   // W44: durable audit row + throttled operations alert, not a console line
  });
}

export async function runFraudCheck(userId: string): Promise<void> {
  // All detection checks run in parallel — each is independent
  const [velocity, structuring, roundTrip, spike, authFailures, failures, afterChange] = await Promise.all([
    checkVelocity(userId),
    checkStructuring(userId),
    checkRoundTrip(userId),
    checkAbnormalSpike(userId),
    checkRepeatedAuthorisationFailures(userId),
    checkRepeatedFailuresOrReversals(userId),
    checkOutflowAfterAccountChange(userId),
  ]);

  // INVESTIGATION LEADS (fraudSignalRules.ts): recorded as open fraud_flags for staff to review and NOTHING more. They do not enter risk_signals, the risk profile, AML escalation or STR drafts, so
  // they can never change a customer's limits or hold a payment on their own: only the four original, already-approved rules feed those controls.
  // FG-02: the corrected round-trip rule had never operated, so until the founder decides it may restrict, it is a LEAD: visible to staff, no hold, no score, no case.
  const leads = [authFailures, failures, afterChange, roundTrip].filter((f): f is FraudEvidence => f !== null);
  await Promise.all(leads.map(l => recordLead(userId, l)));

  const detections = [velocity, structuring, spike].filter(
    (f): f is FraudEvidence => f !== null
  );

  if (detections.length === 0) return;

  // Network context (Final Production Closure, item 4) — attached as
  // additional evidence for investigators only. Deliberately does NOT alter
  // any detection's severity/confidence/escalation decision below — a
  // scoring-weight change is a real product decision, not something to
  // improvise while closing a documented gap.
  const networkCtx = await enrichWithNetworkContext(userId).catch(err => {
    console.error("[FRAUD] enrichWithNetworkContext failed:", { userId, error: (err as Error).message });
    return null;
  });

  // Record all detections as fraud_flags + risk_signals (audit trail)
  await Promise.all(detections.map(d => recordDetection(userId, d, networkCtx)));

  // AML layer evaluates evidence independently and decides escalation
  await evaluateForAml(userId, detections);

  // Recompute risk profile from full signal history — never overwrite blindly
  await recomputeRiskProfile(userId);
}

// ── Detection rules ───────────────────────────────────────────────────────────

async function checkVelocity(userId: string): Promise<FraudEvidence | null> {
  const since = new Date(Date.now() - FRAUD_CONFIG.velocity.window_ms).toISOString();

  const { data, error: readError } = await supabase
    .from("transactions")
    .select("id, transaction_type, created_at")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .in("transaction_type", ["transfer", "withdrawal", "contribution", "airtime", "bill", "data"])
    .gte("created_at", since);
  // W48: a failed READ must not look like "no suspicious activity". The failure is recorded durably and paged (stage velocity_read); the other detectors still run. Thresholds and outcomes are unchanged when the read works.
  if (readError) { await recordDetectorFailure("velocity_read", userId, new Error(readError.message)); return null; }

  const count = (data ?? []).length;
  if (count <= FRAUD_CONFIG.velocity.tx_limit) return null;

  const windowMins = Math.round(FRAUD_CONFIG.velocity.window_ms / 60_000);
  const severity: 3 | 4 = count > FRAUD_CONFIG.velocity.tx_limit * 2 ? 4 : 3;
  const confidence = Math.min(100, Math.round((count / FRAUD_CONFIG.velocity.tx_limit) * 60));

  return {
    pattern:    "velocity_breach",
    severity,
    confidence,
    evidence: [
      `${count} outgoing transactions in ${windowMins} minutes`,
      `Threshold: ${FRAUD_CONFIG.velocity.tx_limit} per hour`,
      `Excess: ${count - FRAUD_CONFIG.velocity.tx_limit} transactions above limit`,
    ],
    metadata: { transactions_in_window: count, threshold: FRAUD_CONFIG.velocity.tx_limit, window_mins: windowMins, evidence_refs: { transaction_ids: (data ?? []).map(t => t.id) } },
  };
}

async function checkStructuring(userId: string): Promise<FraudEvidence | null> {
  const since = new Date(Date.now() - FRAUD_CONFIG.structuring.window_ms).toISOString();
  const { amount_min: min, amount_max: max, count_threshold } = FRAUD_CONFIG.structuring;

  const { data, error: readError } = await supabase
    .from("transactions")
    .select("id, total_amount, created_at")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .in("transaction_type", ["transfer", "withdrawal"])
    .gte("total_amount", min)
    .lte("total_amount", max)
    .gte("created_at", since);
  if (readError) { await recordDetectorFailure("structuring_read", userId, new Error(readError.message)); return null; }

  const count = (data ?? []).length;
  if (count < count_threshold) return null;

  const amounts = (data ?? []).map(t => t.total_amount);
  const confidence = Math.min(100, Math.round((count / count_threshold) * 70));

  return {
    pattern:    "structuring_detected",
    severity:   3,
    confidence,
    evidence: [
      `${count} transfers between ₦${min.toLocaleString()}–₦${max.toLocaleString()} in last 24 hours`,
      `CBN reporting threshold: ₦50,000`,
      `Amounts: ${amounts.map(a => `₦${(a ?? 0).toLocaleString()}`).join(", ")}`,
      `Pattern consistent with transaction structuring to avoid reporting`,
    ],
    metadata: { transactions_near_threshold: count, amounts, window: "24h", cbn_threshold: 50_000, evidence_refs: { transaction_ids: (data ?? []).map(t => t.id) } },
  };
}

// FG-02: a round trip means money went to a counterparty AND came back from that same counterparty's account. Transfers record accounts (sender_account_id, recipient_account_id), not user ids; the earlier
// version read a field no transfer writes, so it never fired. Money passed on to a third party is not a return. The amount is not compared (unchanged rule): any amount back counts and is shown in evidence.
/** Not a finding of wrongdoing: it says the check could NOT be done, so that absence of a flag is never read as "checked and clean". Review lead only. */
const roundTripIncomplete = (why: string): FraudEvidence => ({ pattern: "round_trip_check_incomplete", severity: 1, confidence: 0, evidence: [`The two-way transfer check could not be completed: ${why}`], metadata: { reason: why } });

async function checkRoundTrip(userId: string): Promise<FraudEvidence | null> {
  const since = new Date(Date.now() - FRAUD_CONFIG.round_trip.window_ms).toISOString();
  const accountsOf = (t: { metadata: unknown }) => (t.metadata ?? {}) as { sender_account_id?: string; recipient_account_id?: string };

  const { data: sent, error: sentError } = await supabase
    .from("transactions")
    .select("id, metadata, total_amount")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .eq("transaction_type", "transfer")
    .gte("created_at", since);
  if (sentError) { console.error("[FRAUD] round-trip check could not read sent transfers:", sentError.message); return roundTripIncomplete("sent transfers could not be read"); }
  if (!sent || sent.length === 0) return null;

  const own = new Set(sent.map(t => accountsOf(t).sender_account_id).filter((v): v is string => !!v));
  const paid = new Set(sent.map(t => accountsOf(t).recipient_account_id).filter((v): v is string => !!v && !own.has(v)));
  let incomplete = sent.some(t => !accountsOf(t).sender_account_id || !accountsOf(t).recipient_account_id);
  if (own.size === 0 || paid.size === 0) return incomplete ? roundTripIncomplete("a sent transfer has no account details") : null;

  const roundTrips: { id: string; total_amount: number; metadata: unknown }[] = [];
  for (const account of own) {
    const { data: received, error } = await supabase
      .from("transactions")
      .select("id, total_amount, metadata")
      .eq("status", "success")
      .eq("transaction_type", "transfer")
      .eq("metadata->>recipient_account_id", account)
      .gte("created_at", since);
    if (error) { console.error("[FRAUD] round-trip check could not read returned transfers:", error.message); return roundTripIncomplete("returned transfers could not be read"); }
    incomplete ||= (received ?? []).some(r => !accountsOf(r).sender_account_id);
    roundTrips.push(...((received ?? []) as typeof roundTrips).filter(r => paid.has(accountsOf(r).sender_account_id ?? "")));
  }
  if (roundTrips.length === 0) return incomplete ? roundTripIncomplete("a transfer has no account details") : null;

  const windowHours = Math.round(FRAUD_CONFIG.round_trip.window_ms / 3_600_000);
  const counterparties = new Set(roundTrips.map(r => accountsOf(r).sender_account_id));
  const returnedFrom = sent.filter(t => counterparties.has(accountsOf(t).recipient_account_id));
  const sum = (list: { total_amount: number }[]) => list.reduce((a, t) => a + Number(t.total_amount), 0);

  return {
    pattern:    "round_trip_detected",
    severity:   3,
    confidence: 75,
    evidence: [
      `Money moved both ways with ${counterparties.size} counterparty account(s) within ${windowHours} hours`,
      `Sent to them: ₦${sum(returnedFrom).toLocaleString()}; came back from them: ₦${sum(roundTrips).toLocaleString()} (${roundTrips.length} transfer(s))`,
      ...(incomplete ? ["Some transfers had no account details, so the totals may be incomplete"] : []),
    ],
    metadata: { round_trip_count: roundTrips.length, unique_counterparties: counterparties.size, window_hours: windowHours, sent_total: sum(returnedFrom), returned_total: sum(roundTrips), evidence_refs: { transaction_ids: [...returnedFrom.map(t => t.id), ...roundTrips.map(t => t.id)] } },
  };
}

async function checkAbnormalSpike(userId: string): Promise<FraudEvidence | null> {
  const { history_days, multiplier, min_history_count } = FRAUD_CONFIG.spike;
  const since30d = new Date(Date.now() - history_days * 24 * 60 * 60 * 1000).toISOString();
  const since1h  = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const { data: history, error: historyError } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .in("transaction_type", ["transfer", "withdrawal"])
    .gte("created_at", since30d)
    .lt("created_at", since1h);
  if (historyError) { await recordDetectorFailure("spike_read", userId, new Error(historyError.message)); return null; }

  if (!history || history.length < min_history_count) return null;

  const avg = history.reduce((s, t) => s + (t.total_amount ?? 0), 0) / history.length;
  if (avg === 0) return null;

  const { data: recent, error: recentError } = await supabase
    .from("transactions")
    .select("id, total_amount, transaction_type")
    .eq("initiated_by", userId)
    .eq("status", "success")
    .in("transaction_type", ["transfer", "withdrawal"])
    .gte("created_at", since1h)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (recentError && recentError.code !== "PGRST116") { await recordDetectorFailure("spike_read", userId, new Error(recentError.message)); return null; }   // no row at all is the normal quiet case

  if (!recent?.total_amount) return null;

  const ratio = recent.total_amount / avg;
  if (ratio < multiplier) return null;

  const severity: 2 | 4 = ratio > 10 ? 4 : 2;
  const confidence = Math.min(100, Math.round(ratio * 10));

  return {
    pattern:    "abnormal_spike",
    severity,
    confidence,
    evidence: [
      `Transaction of ₦${recent.total_amount.toLocaleString()} is ${ratio.toFixed(1)}× the user's ${history_days}-day average`,
      `${history_days}-day average: ₦${Math.round(avg).toLocaleString()} across ${history.length} transactions`,
      `Spike threshold: ${multiplier}× average`,
    ],
    metadata: {
      transaction_amount: recent.total_amount,
      user_average:       Math.round(avg),
      spike_ratio:        Math.round(ratio * 10) / 10,
      history_count:      history.length,
      evidence_refs:      { transaction_ids: [recent.id] },
    },
  };
}

// ── Network intelligence ──────────────────────────────────────────────────────
// Final Production Closure, item 4 — real implementation, backed by
// crossAccountIntelligence.ts's precomputed cross_account_signals (shared
// device clusters, reciprocal transfer pairs, fan concentration), not a
// synchronous graph query. senderReputation is a real, cheap addition (this
// user's own trust score). recipientReputation/deviceReputation stay null —
// this function only receives a userId, not a specific counterparty/device
// for the transaction under review, so there's no real per-transaction
// context to read yet; filling them here would be inventing a fact this
// call site genuinely doesn't have, not implementing one.
async function enrichWithNetworkContext(userId: string): Promise<NetworkContext> {
  const [networkCtx, trustRes] = await Promise.all([
    getNetworkContextForUser(userId),
    supabase.from("trust_engine").select("chiuba_trust_score").eq("user_id", userId).eq("window_type", "30_day").maybeSingle(),
  ]);

  return {
    senderReputation:    trustRes.data?.chiuba_trust_score ?? null,
    recipientReputation: null, // no counterparty in scope at this call site — see comment above
    deviceReputation:    null, // no specific device in scope at this call site — see comment above
    sharedDeviceCluster: networkCtx.sharedDeviceCluster,
    crossAccountLinks:   networkCtx.crossAccountLinks.length > 0 ? networkCtx.crossAccountLinks : null,
  };
}

// ── Recording ─────────────────────────────────────────────────────────────────

async function recordDetection(userId: string, det: FraudEvidence, networkCtx: NetworkContext | null = null): Promise<void> {
  // Purely additive evidence field — never read by severity/confidence logic
  // above or below this function, only stored for a human investigator.
  const networkEvidence = networkCtx ? { networkContext: networkCtx } : {};

  const { data: alreadyOpen, error: dedupeError } = await supabase.from("fraud_flags").select("id").eq("user_id", userId).eq("flag_type", det.pattern).eq("status", "open").gte("created_at", new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1);
  // W49: an unreadable duplicate check is recorded, and recording still proceeds (a possible duplicate flag is reviewable; a lost detection is not). Outcomes with a working read are unchanged.
  if (dedupeError) await recordDetectorFailure("flag_dedupe_read", userId, new Error(dedupeError.message));
  if (alreadyOpen && alreadyOpen.length > 0) return;                       // this lead is already open for investigation: no duplicate flag, no double-counted risk

  const [ffResult, rsResult] = await Promise.all([
    supabase.from("fraud_flags").insert({
      user_id:           userId,
      flag_type:         det.pattern,
      severity:          det.severity,
      status:            "open",
      linked_risk_score: det.confidence,
      metadata:          { evidence: det.evidence, ...det.metadata, ...networkEvidence },
    }),
    supabase.from("risk_signals").insert({
      user_id:    userId,
      signal_type: det.pattern,
      severity:   det.severity,
      confidence: det.confidence,
      metadata:   { evidence: det.evidence, ...det.metadata, ...networkEvidence },
    }),
  ]);

  if (ffResult.error) await recordDetectorFailure("fraud_flag_write", userId, new Error(ffResult.error.message));
  if (rsResult.error) await recordDetectorFailure("risk_signal_write", userId, new Error(rsResult.error.message));

  console.warn(`[FRAUD] Detected: user=${userId} pattern=${det.pattern} sev=${det.severity} conf=${det.confidence}%`);

  if (!ffResult.error) {
    ingestSystemEvent({
      event_type:   "fraud_flag_created",
      source_layer: 7,
      source_table: "fraud_flags",
      entity_type:  "user",
      entity_id:    userId,
      severity:     mapFraudSeverity(det.severity),
      metadata:     { pattern: det.pattern, confidence: det.confidence },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] fraud_flag_created failed:", (err as Error).message));
  }
}

// A lead is one open flag per pattern per day, flagged lead_only so staff and reports can tell it from a scored detection.
async function recordLead(userId: string, det: FraudEvidence): Promise<void> {
  const { data: alreadyOpen, error: dedupeError } = await supabase.from("fraud_flags").select("id").eq("user_id", userId).eq("flag_type", det.pattern).eq("status", "open").gte("created_at", new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1);
  if (dedupeError) await recordDetectorFailure("lead_dedupe_read", userId, new Error(dedupeError.message));   // W49: recorded; recording still proceeds
  if (alreadyOpen && alreadyOpen.length > 0) return;
  const { error } = await supabase.from("fraud_flags").insert({ user_id: userId, flag_type: det.pattern, severity: det.severity, status: "open", linked_risk_score: null, metadata: { evidence: det.evidence, ...det.metadata, lead_only: true } });
  if (error) { await recordDetectorFailure("lead_flag_write", userId, new Error(error.message)); return; }
  console.warn(`[FRAUD] Lead: user=${userId} pattern=${det.pattern} (investigation only; no scoring, no AML escalation, no action)`);
}

// ── AML evaluation ────────────────────────────────────────────────────────────
// Evaluates all detections independently and decides whether to open an AML case.

// W43 (detection integrity): triggerFraudCheck runs after money movements, and the flag de-duplication above does not cover the AML case. Without this, every re-detection of the same pattern opened another
// AML case and another STR draft, and the STR was attached to "the user's latest case" (which could be a different case). Now: an UNDECIDED auto-escalated case for the same pattern set at the same or higher priority is
// recognised and nothing new is opened (the original evidence is never edited; the suppression is audited); a lookup failure never suppresses recording; the STR is attached to the case this call actually created.
// No threshold, severity or escalation policy changes.
const AML_UNDECIDED = ["open", "investigating", "escalated"];
const normalisePatterns = (p: unknown): string => String(p ?? "").split(",").map(s => s.trim()).filter(Boolean).sort().join(",");
const amlLocks = new Map<string, Promise<void>>();
async function withAmlLock(userId: string, fn: () => Promise<void>): Promise<void> {
  const prev = amlLocks.get(userId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  amlLocks.set(userId, tail);
  try { await next; } finally { if (amlLocks.get(userId) === tail) amlLocks.delete(userId); }
}

export async function evaluateForAml(userId: string, detections: FraudEvidence[]): Promise<void> {
  await withAmlLock(userId, () => evaluateForAmlLocked(userId, detections));
}

async function evaluateForAmlLocked(userId: string, detections: FraudEvidence[]): Promise<void> {
  const toEscalate = detections.filter(d => d.severity >= FRAUD_CONFIG.aml.escalate_at_severity);
  if (toEscalate.length === 0) return;

  {
    const wantKey = normalisePatterns(toEscalate.map(d => d.pattern).join(","));
    const wantPriority = Math.max(...toEscalate.map(d => d.severity));
    try {
      const { data: existing, error: lookupError } = await supabase.from("aml_cases").select("id, priority, metadata").eq("user_id", userId).in("case_status", AML_UNDECIDED);
      if (!lookupError && Array.isArray(existing)) {
        const same = existing.find(c => { const m = (c.metadata ?? {}) as Record<string, unknown>; return m.auto_escalated === true && normalisePatterns(m.patterns) === wantKey && Number(c.priority) >= wantPriority; });
        if (same) {
          await writeAuditLog({ action: "aml_case_duplicate_suppressed", userId, entityId: String(same.id), entityType: "aml_case", metadata: { patterns: wantKey, priority: wantPriority } }).catch(e => console.error("[FRAUD] duplicate-suppressed audit failed:", (e as Error).message));
          return;
        }
      }
    } catch (err) { console.error("[FRAUD] open-case lookup failed; recording the case anyway:", (err as Error).message); }
  }

  const highestSeverity = Math.max(...toEscalate.map(d => d.severity));
  const maxConfidence   = Math.max(...toEscalate.map(d => d.confidence));
  const patterns        = toEscalate.map(d => d.pattern).join(", ");
  const allEvidence     = toEscalate.flatMap(d => d.evidence);
  const amlKey          = `${normalisePatterns(patterns)}|p${highestSeverity}`;

  const { data: createdCase, error } = await supabase.from("aml_cases").insert({
    user_id:           userId,
    case_status:       "open",
    reason:            `Auto-detected: ${patterns}`,
    priority:          highestSeverity,
    linked_risk_score: maxConfidence,
    metadata: {
      patterns,
      evidence:        allEvidence,
      detections:      toEscalate,
      auto_escalated:  true,
      source:          "fraud_detection",
      amlKey,   // identity for the proposed database uniqueness (pattern set + priority); the application computes it, SQL never does
      escalated_at:    new Date().toISOString(),
    },
  }).select("id").single();

  if (error?.code === "23505") {
    // another server recorded the same undecided case between our lookup and this insert (the proposed uq_aml_cases_auto_undecided_key index): already recorded, nothing new, no second STR draft
    await writeAuditLog({ action: "aml_case_duplicate_suppressed", userId, entityId: userId, entityType: "user", metadata: { patterns: amlKey, priority: highestSeverity, viaDatabaseUniqueness: true } }).catch(e => console.error("[FRAUD] duplicate-suppressed audit failed:", (e as Error).message));
    return;
  }
  if (error) {
    // a critical detection that could not become a case must not vanish into a console line
    await recordDetectorFailure("aml_case_write", userId, new Error(error.message));
    return;
  }

  console.error(`[FRAUD] AML CASE OPENED: user=${userId} patterns=${patterns} priority=${highestSeverity} confidence=${maxConfidence}%`);

  ingestSystemEvent({
    event_type:   "aml_case_opened",
    source_layer: 7,
    source_table: "aml_cases",
    entity_type:  "user",
    entity_id:    userId,
    severity:     mapFraudSeverity(highestSeverity),
    metadata:     { patterns, priority: highestSeverity, confidence: maxConfidence },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] aml_case_opened failed:", (err as Error).message));

  // Auto-generate STR for CRITICAL cases (priority 4) — compliance team reviews before CBN submission
  if (highestSeverity >= 4) {
    const amlCase = createdCase as { id?: string } | null;   // the case THIS call created, never "the latest case for the user"
    if (amlCase?.id) {
      generateStr({
        userId,
        amlCaseId:  amlCase.id,
        reason:     `Auto-escalated: ${patterns}`,
        patterns:   toEscalate.map(d => d.pattern),
        evidence:   toEscalate.flatMap(d => d.evidence),
        riskScore:  maxConfidence,
      }).catch(err => { recordDetectorFailure("str_generation", userId, err).catch(e => console.error("[FRAUD] str_generation failure could not be recorded:", (e as Error).message)); });
    } else {
      // the case was written but its id could not be read back: record that no STR draft was made, rather than attach it to a different case
      await writeAuditLog({ action: "str_generation_failed", userId, entityId: userId, entityType: "user", metadata: { reason: "aml_case_id_unavailable", patterns } }).catch(err => console.error("[COMPLIANCE] str_generation_failed audit failed:", (err as Error).message));
    }
  }
}

// ── Risk profile recomputation ────────────────────────────────────────────────
// Reads full risk_signals history (behavior) plus identity_verification and
// the latest sanctions_checks result (identity) — either dimension can drive
// risk_state on its own. A sanctions match must be able to restrict a user
// with a spotless transaction history; this is why identity_risk isn't
// folded away into a hidden average but combined with max(), not mean().
// Never overwrites blindly — always recomputed from source data, called
// after every fraud detection AND after every sanctions screening.

/** Has this customer EVER had a recorded sanctions match? No release process exists, so any recorded match is unresolved. null = could not be read. */
export async function hasRecordedSanctionsMatch(userId: string): Promise<boolean | null> {
  const [checks, flags] = await Promise.all([
    supabase.from("sanctions_checks").select("result").eq("user_id", userId).eq("result", "match").limit(1),
    supabase.from("fraud_flags").select("id").eq("user_id", userId).eq("flag_type", "sanctions_match").limit(1),
  ]);
  if (checks.data?.length || flags.data?.length) return true;
  return checks.error || flags.error ? null : false;
}

async function computeIdentityRisk(userId: string): Promise<number | null> {
  const [{ data: identity }, matched] = await Promise.all([
    supabase.from("identity_verification").select("verification_level").eq("user_id", userId).maybeSingle(),
    hasRecordedSanctionsMatch(userId),
  ]);

  // FG-12: an unreadable screening record is never read as "no match". Keep the identity risk already on record (so a restriction is not lifted); record and report the failure.
  if (matched === null) {
    console.error("[SANCTIONS] screening record could not be read for a risk calculation");
    await writeAuditLog({ action: "sanctions_record_read_failed", userId, entityId: userId, entityType: "user", metadata: { during: "risk_calculation" } }).catch(() => undefined);
    const { data: prior } = await supabase.from("risk_profiles").select("identity_risk").eq("user_id", userId).maybeSingle();
    const kept = (prior as { identity_risk?: number | null } | null)?.identity_risk;
    return typeof kept === "number" ? kept : null;
  }

  // A sanctions match dominates identity risk outright — no verification
  // level should be able to dilute it.
  // A later "no match" never clears an earlier match: only a documented release could, and none exists yet.
  if (matched) return 1.0;

  const level = identity?.verification_level ?? 0;
  if (level <= 0) return 0.6;   // unverified — highest baseline short of a sanctions hit
  if (level === 1) return 0.25; // Tier 1 (phone + BVN/NIN) — moderate
  return 0.1;                   // Tier 2+ — low
}

// normal < watch < review < restricted — only an escalation past the user's
// own prior state is notification-worthy (SR-17/18/19, Roadmap continuation
// Feature 3/9); a downgrade (recovering from restricted back to review, say)
// is good news with no event of its own in the registry, same "only fire on
// the actual crossing" discipline as IG-08/IG-09/GS-14.
const RISK_STATE_RANK: Record<string, number> = { normal: 0, watch: 1, review: 2, restricted: 3 };

export async function recomputeRiskProfile(userId: string, known?: { sanctionsMatch: boolean }): Promise<void> {
  const { decay_30d, decay_90d, decay_old } = FRAUD_CONFIG.risk_profile;

  const [{ data: signals }, identityRisk, { data: prevProfile }] = await Promise.all([
    supabase
      .from("risk_signals")
      .select("severity, confidence, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(FRAUD_CONFIG.risk_profile.signal_lookback),
    known?.sanctionsMatch ? Promise.resolve(1.0) : computeIdentityRisk(userId),
    supabase.from("risk_profiles").select("risk_state").eq("user_id", userId).maybeSingle(),
  ]);

  // FG-12: the screening record could not be read and there is no earlier assessment to keep: write nothing rather than record a clean-looking one.
  if (identityRisk === null) return;

  const now = Date.now();
  let weightedSum = 0;
  let weightTotal = 0;

  for (const signal of signals ?? []) {
    const ageDays = (now - new Date(signal.created_at ?? now).getTime()) / 86_400_000;
    const decay   = ageDays < 30 ? decay_30d : ageDays < 90 ? decay_90d : decay_old;
    const normalizedSeverity = signal.severity / 4; // 0–1
    const confidenceWeight   = signal.confidence / 100; // 0–1

    weightedSum   += normalizedSeverity * confidenceWeight * decay;
    weightTotal   += decay;
  }

  const behaviorRisk = weightTotal > 0 ? Math.min(1, weightedSum / weightTotal) : 0;
  const overallRisk  = Math.max(behaviorRisk, identityRisk);

  // Vocabulary matches the table's own documented design (normal/watch/review/
  // restricted) — a prior version of this function used an unrelated
  // volatile/recovering/stable/trusted scale that never actually produced
  // "restricted", silently breaking anything meant to enforce against it.
  const riskState =
    overallRisk >= 0.75 ? "restricted" :
    overallRisk >= 0.50 ? "review"     :
    overallRisk >= 0.25 ? "watch"      : "normal";

  const { error } = await supabase.from("risk_profiles").upsert({
    user_id:            userId,
    behavior_risk:      behaviorRisk,
    identity_risk:      identityRisk,
    overall_risk:       overallRisk,
    risk_state:         riskState,
    last_calculated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });

  if (error) await recordDetectorFailure("risk_profile_write", userId, new Error(error.message));   // W48: a restriction state that could not be recomputed must not vanish into a console line

  // SR-17/SR-18/SR-19 — never on a user's first-ever computation (no prior
  // state to have crossed from, same rule IG-08 uses), and never on a
  // downgrade. `review` already carries a real, live consequence today
  // (riskPolicy's manual-review hold on withdrawals/utility payments) — this
  // is that same signal finally reaching the user, not a new policy.
  const prevState = prevProfile?.risk_state ?? null;
  if (!error && prevState !== null && RISK_STATE_RANK[riskState] > RISK_STATE_RANK[prevState]) {
    if (riskState === "restricted") {
      await Promise.all([
        emitEvent({ eventType: "reauth_required", aggregateId: userId, aggregateType: "user", payload: {}, source: "fraud" }),
        emitEvent({ eventType: "account_restricted_pending_review", aggregateId: userId, aggregateType: "user", payload: {}, source: "fraud" }),
      ]).catch(err => console.error("[EVENTS] SR-17/18 (risk_state -> restricted) failed:", (err as Error).message));
    } else if (riskState === "review") {
      await emitEvent({ eventType: "additional_verification_required", aggregateId: userId, aggregateType: "user", payload: {}, source: "fraud" })
        .catch(err => console.error("[EVENTS] SR-19 (risk_state -> review) failed:", (err as Error).message));
    }
  }
}
