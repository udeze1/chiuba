import { supabase } from "./supabase";
import { recordAudit } from "./audit";

// ── Consent types ─────────────────────────────────────────────────────────────
// Required = must be true to register. Optional = user may decline.
const CONSENT_TYPES = {
  required: [
    "terms_of_service",
    "privacy_policy",
    "data_processing",
    "electronic_communications",   // OTPs, emails, push notifications
    "kyc_identity_verification",
    "financial_data_processing",   // transactions, fraud detection, AML, trust scoring, regulatory
  ],
  optional: [
    "marketing_communications",
  ],
} as const;

export type ConsentInput = {
  userId:                  string;
  policyVersion:           string;   // e.g. "1.0.0" — bump when policy changes
  ipAddress?:              string;
  deviceId?:               string;
  marketingCommunications?: boolean; // optional consent — defaults to false
  versionDefaulted?:       boolean;  // true when the CLIENT sent no version and the SERVER supplied one: recorded in the audit entry so a defaulted version is never mistaken for what the customer saw (B2-04)
};

// ── Consent recording ─────────────────────────────────────────────────────────
// Records all 7 consent types at registration (or re-consent on policy update).
// Each consent is a separate row — full audit trail, re-consentable per type.
export async function recordConsents(input: ConsentInput): Promise<void> {
  const { userId, policyVersion, ipAddress, deviceId, marketingCommunications = false, versionDefaulted = false } = input;

  const now = new Date().toISOString();

  const rows = [
    ...CONSENT_TYPES.required.map(type => ({
      user_id:        userId,
      consent_type:   type,
      accepted:       true,          // required — user cannot register without these
      accepted_at:    now,
      policy_version: policyVersion,
      ip_address:     ipAddress ?? null,
      device_id:      deviceId ?? null,
      source:         "mobile_app",  // origin of consent
      created_at:     now,
      updated_at:     now,
    })),
    {
      user_id:        userId,
      consent_type:   "marketing_communications",
      accepted:       marketingCommunications,
      accepted_at:    now,
      policy_version: policyVersion,
      ip_address:     ipAddress ?? null,
      device_id:      deviceId ?? null,
      source:         "mobile_app",
      created_at:     now,
      updated_at:     now,
    },
  ];

  const { error } = await supabase.from("consent_records").insert(rows);

  if (error) {
    console.error("[COMPLIANCE] Failed to record consents:", { userId, error: error.message });
    // Thrown, not swallowed — a caller that needs consent recording to
    // actually succeed (e.g. account creation) must be able to detect this
    // failure. The one pre-existing caller already wraps this call in
    // .catch(), so this is not a behavior change for it.
    throw new Error(`Failed to record consents: ${error.message}`);
  }

  // Audit log — consent grant is a compliance event
  await writeAuditLog({
    action:     "consents_recorded",
    userId,
    entityId:   userId,
    entityType: "user",
    metadata: {
      policy_version:           policyVersion,
      version_defaulted_by_server: versionDefaulted,
      required_consents:        CONSENT_TYPES.required,
      marketing_communications: marketingCommunications,
      ip_address:               ipAddress ?? null,
      device_id:                deviceId ?? null,
    },
  });
}

// ── Audit log ─────────────────────────────────────────────────────────────────
// Logs key system events — auth, KYC, admin actions, compliance events.
// Financial events already go through the events table (emitEvent).
// audit_logs covers the security and compliance action trail.

type AuditLogInput = {
  action:      string;
  userId?:     string;
  entityId?:   string;
  entityType?: string;
  metadata?:   Record<string, unknown>;
};

/**
 * Best-effort audit record (every existing call site). Delegates to recordAudit (lib/audit.ts), so each row now also carries the actor, the request / correlation id and a redacted body, and
 * a failure is logged loudly and kept in evidence_capture_failures instead of vanishing. `userId` is the customer the action is ABOUT. For a payment, use recordAudit({ required: true })
 * through the money-route middleware, which refuses the payment when its audit record cannot be written.
 */
export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  await recordAudit({ action: input.action, subjectUserId: input.userId ?? null, entityId: input.entityId ?? null, entityType: input.entityType ?? null, metadata: input.metadata ?? null });
}

// ── STR generation ────────────────────────────────────────────────────────────
// Auto-generates a Suspicious Transaction Report when AML escalates a CRITICAL case.
// STR status lifecycle: draft → pending_review → submitted → closed
// Human compliance team reviews draft → submits to CBN when required.

type StrInput = {
  userId:     string;
  amlCaseId:  string;   // reference to the aml_cases row that triggered this
  reason:     string;
  patterns:   string[]; // fraud patterns detected (e.g. ["velocity_breach", "structuring_detected"])
  evidence:   string[]; // human-readable evidence lines from fraud detection
  riskScore:  number;
};

export async function generateStr(input: StrInput): Promise<void> {
  const { userId, amlCaseId, reason, patterns, evidence, riskScore } = input;

  // W44 idempotency: one draft per AML case. A retry, a second server or the reconciliation must not create a second draft for the same case (a dismissed or submitted draft counts: it was a decision, not a gap).
  // A failing lookup never suppresses the draft (a duplicate draft is reviewable; a missing one is the harm).
  try {
    const { data: existing, error: lookupError } = await supabase.from("str_reports").select("id").eq("risk_reference_id", amlCaseId).limit(1);
    if (!lookupError && Array.isArray(existing) && existing.length > 0) {
      await writeAuditLog({ action: "str_duplicate_suppressed", userId, entityId: amlCaseId, entityType: "aml_case", metadata: { existingStrId: (existing[0] as { id?: string }).id ?? null } }).catch(e => console.error("[COMPLIANCE] str_duplicate_suppressed audit failed:", (e as Error).message));
      return;
    }
  } catch (lookupErr) { console.error("[COMPLIANCE] STR existing-draft lookup failed; drafting anyway:", (lookupErr as Error).message); }

  const { error } = await supabase.from("str_reports").insert({
    user_id:          userId,
    risk_reference_id: amlCaseId,
    reason,
    status:           "draft",
    details: {
      patterns,
      evidence,
      risk_score:    riskScore,
      generated_at:  new Date().toISOString(),
      generated_by:  "chiuba_fraud_engine",
      note:          "Requires compliance review before submission to CBN",
    },
  });

  if (error) {
    console.error("[COMPLIANCE] STR generation failed:", { userId, amlCaseId, error: error.message });
    // A suspicious-activity draft that could not be written must not vanish into a console line: record the failure (kept in the audit fallback if the database is the problem) and tell the existing operations alert.
    // Identifiers only, no name or evidence. Neither step may break the caller, which has already opened the AML case.
    await writeAuditLog({ action: "str_generation_failed", userId, entityId: amlCaseId, entityType: "aml_case", metadata: { reason, risk_score: riskScore, error: error.message } }).catch(e => console.error("[COMPLIANCE] str_generation_failed audit write failed:", (e as Error).message));
    void import("./opsAlerts").then(async m => { const sent = await m.alertOpsAdmins("scheduled_job_failure_alert", { jobName: "compliance:str_generation_failed", errors: [`aml case ${amlCaseId}`] }); if (sent && sent.reachedAnyone === false) await writeAuditLog({ action: "str_generation_alert_undelivered", userId, entityId: amlCaseId, entityType: "aml_case", metadata: {} }); }).catch(e => console.error("[COMPLIANCE] str_generation_failed alert failed:", (e as Error).message));
    return;
  }

  await writeAuditLog({
    action:     "str_generated",
    userId,
    entityId:   amlCaseId,
    entityType: "aml_case",
    metadata:   { reason, patterns, risk_score: riskScore },
  });

  console.error(`[COMPLIANCE] STR GENERATED: user=${userId} aml_case=${amlCaseId} patterns=${patterns.join(", ")}`);
}

// ── Consent withdrawal ────────────────────────────────────────────────────────
// Only optional consents can be withdrawn (marketing_communications).
// Sets withdrawn_at — never deletes. Preserves full audit trail.
export async function withdrawConsent(userId: string, consentType: string): Promise<void> {
  if (CONSENT_TYPES.required.includes(consentType as never)) {
    console.warn("[COMPLIANCE] Cannot withdraw required consent:", { userId, consentType });
    return;
  }

  const { error } = await supabase
    .from("consent_records")
    .update({ withdrawn_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("consent_type", consentType)
    .is("withdrawn_at", null);

  if (error) {
    console.error("[COMPLIANCE] Consent withdrawal failed:", error.message);
    return;
  }

  await writeAuditLog({
    action:     "consent_withdrawn",
    userId,
    entityId:   userId,
    entityType: "user",
    metadata:   { consent_type: consentType },
  });
}

// ── Consent version check ─────────────────────────────────────────────────────
// Returns true if the user has active consents for the given policy version.
// Use this to prompt re-consent when policies change.
export async function hasActiveConsents(userId: string, policyVersion: string): Promise<boolean> {
  const { data } = await supabase
    .from("consent_records")
    .select("consent_type, accepted")
    .eq("user_id", userId)
    .eq("policy_version", policyVersion)
    .eq("accepted", true)
    .is("withdrawn_at", null);

  if (!data) return false;

  const grantedTypes = new Set(data.map(r => r.consent_type));
  return CONSENT_TYPES.required.every(type => grantedTypes.has(type));
}
