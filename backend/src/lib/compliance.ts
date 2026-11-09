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
};

// ── Consent recording ─────────────────────────────────────────────────────────
// Records all 7 consent types at registration (or re-consent on policy update).
// Each consent is a separate row — full audit trail, re-consentable per type.
export async function recordConsents(input: ConsentInput): Promise<void> {
  const { userId, policyVersion, ipAddress, deviceId, marketingCommunications = false } = input;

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
