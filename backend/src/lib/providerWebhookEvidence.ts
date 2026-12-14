import { createHash } from "crypto";
import { supabase } from "./supabase";
import { ingestSystemEvent } from "./systemIntelligence";
import { recordAudit } from "./audit";

// D-MF-08: append-only evidence of what a payment provider sent (supabase migration 20261111150000_provider_webhook_evidence).
//
// RECORDED BEFORE the callback is processed, independently of what processing then does. Secrets and signature material are removed first: a key whose NAME looks
// like a secret has its VALUE replaced, signature/authorisation headers are never copied (only an allow-list of harmless header names is kept), and the exact bytes are
// represented by their SHA-256 so a copy held by the provider can still be matched. Nothing here ever changes a row once written (the database refuses it).
//
// NEVER PROCESSED WITHOUT DURABLE EVIDENCE (founder policy, 2026-11-10). secureWebhookEvidence() tries, in order: (1) the evidence table; (2) a FALLBACK, a REQUIRED audit record in the
// append-only audit trail carrying the same facts (hash, size, event identifiers, redacted payload); (3) neither: the callback is NOT processed and the route answers 503. Why not simply rely on
// the provider retrying after a 503: VFD's retry behaviour is NOT established (no sandbox access yet), so the design does not depend on it. If a refused callback is never re-sent, the
// money is still safe at the provider and shows up as a provider-only inflow in the statement reconciliation (migration 20261111130000), where it is found and handled by a person.
// A repeat delivery is recorded as a duplicate (duplicate_of) and is never suppressed.

const SENSITIVE_KEY = /secret|signature|token|authori[sz]ation|password|passwd|pin\b|private|credential|api[-_]?key|access[-_]?key|bearer|cookie|otp|hmac|sig\b/i;
const SAFE_HEADERS = new Set(["content-type", "content-length", "user-agent", "x-request-id", "x-forwarded-for", "accept", "host", "x-correlation-id"]);
const MAX_TEXT = 64 * 1024;

export const REDACTED = "[REDACTED]";

/** Replaces the VALUE of any key that looks like a secret; recurses through objects and arrays. Pure. */
export function redactPayload(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[TRUNCATED: too deep]";
  if (Array.isArray(value)) return value.map(v => redactPayload(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redactPayload(v, depth + 1);
    return out;
  }
  return value;
}

/** Keeps only harmless header names, and says which sensitive ones were present (by name only). */
export function sanitizeHeaders(headers: Record<string, unknown>): { kept: Record<string, string>; signaturePresent: boolean } {
  const kept: Record<string, string> = {}; let signaturePresent = false;
  for (const [name, raw] of Object.entries(headers ?? {})) {
    const k = name.toLowerCase();
    if (/signature|hmac|authori[sz]ation|x-.*-sig/.test(k)) { signaturePresent = true; continue; }
    if (SAFE_HEADERS.has(k)) kept[k] = String(Array.isArray(raw) ? raw.join(",") : raw).slice(0, 200);
  }
  return { kept, signaturePresent };
}

export const bodySha256 = (raw: Buffer | string): string => createHash("sha256").update(raw).digest("hex");

export type WebhookEvidenceInput = {
  provider: string; rawBody: Buffer | undefined; headers: Record<string, unknown>; signatureVerified: boolean;
  eventType?: string | null; providerReference?: string | null; providerEventTime?: string | null; requestId?: string | null; note?: string;
};

/**
 * Writes the evidence row. A delivery whose signature FAILED is recorded as a minimal row (hash and size only, no payload), so unauthenticated traffic can show
 * that it happened without becoming a way to fill storage with attacker-chosen content. Returns the row id, or null if it could not be written.
 */
export async function recordWebhookEvidence(p: WebhookEvidenceInput): Promise<{ id: string | null; duplicateOf: string | null }> {
  try {
    const raw = p.rawBody ?? Buffer.alloc(0);
    const sha = bodySha256(raw);
    const { kept, signaturePresent } = sanitizeHeaders(p.headers);
    let rawPayload: unknown = null; let rawText: string | null = null;
    if (p.signatureVerified) {
      const text = raw.toString("utf8");
      try { rawPayload = redactPayload(JSON.parse(text)); } catch { rawText = text.slice(0, MAX_TEXT); }
    }
    let duplicateOf: string | null = null;
    if (p.signatureVerified) {
      const { data: prior } = await supabase.from("provider_webhook_events").select("id").eq("provider", p.provider).eq("body_sha256", sha).eq("signature_verified", true).order("received_at", { ascending: true }).limit(1);
      duplicateOf = (prior ?? [])[0]?.id ?? null;
    }
    const { data, error } = await supabase.from("provider_webhook_events").insert({
      provider: p.provider, provider_event_type: p.eventType ?? null, provider_reference: p.providerReference ?? null, provider_event_time: p.providerEventTime ?? null,
      body_sha256: sha, body_bytes: raw.length, raw_payload: rawPayload, raw_text: rawText, headers_redacted: kept,
      signature_present: signaturePresent, signature_verified: p.signatureVerified, verification_note: p.note ?? null, duplicate_of: duplicateOf, request_id: p.requestId ?? null,
    }).select("id").single();
    if (error || !data) throw new Error(error?.message ?? "no row returned");
    return { id: data.id as string, duplicateOf };
  } catch (err) {
    console.error("[WEBHOOK_EVIDENCE] could not record the provider callback; it will still be processed:", (err as Error).message);
    ingestSystemEvent({ event_type: "webhook_evidence_not_recorded", source_layer: 19, source_table: "provider_webhook_events", entity_type: "webhook", severity: "high", metadata: { provider: p.provider, reason: (err as Error).message.slice(0, 200) } })
      .catch(e => console.error("[SYSTEM_INTELLIGENCE] webhook_evidence_not_recorded failed:", (e as Error).message));
    return { id: null, duplicateOf: null };
  }
}

/** Appends what happened to a recorded callback (a new row; the evidence row is never changed). */
export async function recordWebhookOutcome(eventId: string | null, httpStatus: number, detail?: string): Promise<void> {
  if (!eventId) return;
  const status = httpStatus >= 500 ? "error" : httpStatus >= 400 ? "rejected" : "processed";
  const { error } = await supabase.from("provider_webhook_event_outcomes").insert({ event_id: eventId, http_status: httpStatus, status, detail: detail?.slice(0, 300) ?? null });
  if (error) console.error("[WEBHOOK_EVIDENCE] could not record the outcome:", error.message);
}

export type SecuredEvidence = { mode: "primary" | "fallback" | "none"; id: string | null; duplicateOf: string | null };

/**
 * The gate the webhook route uses BEFORE processing a verified callback. mode "none" means the callback must not be processed.
 * The primary write is attempted twice (a transient failure is common); the fallback is the append-only audit trail with a required record.
 */
export async function secureWebhookEvidence(p: WebhookEvidenceInput): Promise<SecuredEvidence> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await recordWebhookEvidence(p);
    if (r.id) return { mode: "primary", id: r.id, duplicateOf: r.duplicateOf };
  }
  try {
    const raw = p.rawBody ?? Buffer.alloc(0);
    let payload: unknown = null; try { payload = redactPayload(JSON.parse(raw.toString("utf8"))); } catch { payload = null; }
    await recordAudit({
      action: "provider_webhook_evidence_fallback", outcome: "unknown", actorType: "webhook", entityType: "provider_webhook", entityId: null,
      reason: "the evidence table could not be written; this record is the durable evidence",
      metadata: { provider: p.provider, eventType: p.eventType ?? null, providerReference: p.providerReference ?? null, bodySha256: bodySha256(raw), bodyBytes: raw.length, requestId: p.requestId ?? null, redactedPayload: payload },
    }, { required: true });
    ingestSystemEvent({ event_type: "webhook_evidence_fallback_used", source_layer: 19, source_table: "provider_webhook_events", entity_type: "webhook", severity: "high", metadata: { provider: p.provider, providerReference: p.providerReference ?? null } })
      .catch(e => console.error("[SYSTEM_INTELLIGENCE] webhook_evidence_fallback_used failed:", (e as Error).message));
    return { mode: "fallback", id: null, duplicateOf: null };
  } catch (err) {
    console.error("[WEBHOOK_EVIDENCE] NO durable evidence could be written; the callback will NOT be processed:", (err as Error).message);
    ingestSystemEvent({ event_type: "webhook_refused_no_evidence", source_layer: 19, source_table: "provider_webhook_events", entity_type: "webhook", severity: "critical", metadata: { provider: p.provider, providerReference: p.providerReference ?? null } })
      .catch(e => console.error("[SYSTEM_INTELLIGENCE] webhook_refused_no_evidence failed:", (e as Error).message));
    return { mode: "none", id: null, duplicateOf: null };
  }
}
