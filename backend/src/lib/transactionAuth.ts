import crypto from "node:crypto";
import { supabase } from "./supabase";

// ── Per-transaction authorisation ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// A customer-initiated payment is processed only with an authorisation that is
//   * bound to the customer, the sign-in session, the bound device, the kind of payment, and a HASH OF THE EXACT PAYMENT (amount, recipient/beneficiary, idempotency key),
//   * proved by the 4-digit Transaction PIN (verified here) or by a signature, made by a biometric-gated key held in the phone's secure hardware, over a server challenge that contains
//     that payment hash (so the signature cannot be reused for another payment),
//   * short-lived (2 minutes) and single-use: the money route consumes it atomically in the database before doing anything else.
// A visual biometric prompt on the phone is NEVER accepted as proof: only a verified signature is.
export const AUTH_PURPOSES = ["transfer", "withdraw", "airtime", "data", "bill", "airtime_schedule"] as const;
export type AuthPurpose = (typeof AUTH_PURPOSES)[number];

/** The request fields that identify WHO or WHAT is being paid, per kind of payment. The same list is used when the authorisation is created and when the money route consumes it. */
const PAYEE_FIELDS: Record<AuthPurpose, string[]> = {
  transfer: ["recipientAccountNumber"],
  withdraw: ["bankCode", "bankAccountNumber"],
  airtime: ["phone", "network"],
  data: ["phone", "planCode", "network"],
  bill: ["billType", "customerId"],
  airtime_schedule: ["phone", "network", "scheduledFor"],
};

export type CanonicalPayment = { purpose: AuthPurpose; amount: string; fields: Record<string, string> };

/** Normalise the payment as the customer submitted it. Returns null if it is not a payment we can bind an authorisation to (missing field, bad amount). */
export function canonicalPayment(purpose: string, details: unknown): CanonicalPayment | null {
  if (!(AUTH_PURPOSES as readonly string[]).includes(purpose) || !details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const amount = Number(d.amount);
  if ((typeof d.amount !== "number" && typeof d.amount !== "string") || !Number.isFinite(amount) || amount <= 0) return null;
  const fields: Record<string, string> = {};
  for (const k of PAYEE_FIELDS[purpose as AuthPurpose]) {
    const v = d[k];
    if ((typeof v !== "string" && typeof v !== "number") || String(v).trim() === "") return null;
    fields[k] = String(v).trim();
  }
  return { purpose: purpose as AuthPurpose, amount: amount.toFixed(2), fields };
}

export function paymentHash(p: CanonicalPayment, ctx: { userId: string; sessionId: string; deviceId: string; idempotencyKey: string }): string {
  const sortedFields = Object.fromEntries(Object.entries(p.fields).sort(([a], [b]) => (a < b ? -1 : 1)));
  return crypto.createHash("sha256").update(JSON.stringify({ v: 1, purpose: p.purpose, amount: p.amount, fields: sortedFields, key: ctx.idempotencyKey, user: ctx.userId, session: ctx.sessionId, device: ctx.deviceId })).digest("hex");
}

export const newChallenge = (): string => crypto.randomBytes(32).toString("base64url");
/** What the biometric-gated key signs: the server challenge and the payment hash, so the signature is only ever valid for this payment. */
export const signingMessage = (challenge: string, hash: string): Buffer => Buffer.from(`chiuba-tx-auth-v1.${challenge}.${hash}`, "utf8");

/** ECDSA P-256 / SHA-256 signature (DER, base64) over the signing message, checked against the public key registered for this device. Never throws. */
export function verifyBiometricSignature(publicKeySpkiBase64: string, message: Buffer, signatureBase64: string): boolean {
  try {
    return crypto.verify("sha256", message, { key: Buffer.from(publicKeySpkiBase64, "base64"), format: "der", type: "spki" }, Buffer.from(signatureBase64, "base64"));
  } catch { return false; }
}

/** Is this a well-formed P-256 SPKI public key? Checked before a key is registered. */
export function isP256PublicKey(spkiBase64: string): boolean {
  try {
    const k = crypto.createPublicKey({ key: Buffer.from(spkiBase64, "base64"), format: "der", type: "spki" });
    return k.asymmetricKeyType === "ec" && (k.asymmetricKeyDetails as { namedCurve?: string } | undefined)?.namedCurve === "prime256v1";
  } catch { return false; }
}

// ── database functions (service role only; see migration 20261109110000) ─────────────────────────────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args) as Promise<{ data: unknown; error: { message: string } | null }>;

export async function beginAuthorisation(p: { userId: string; sessionId: string; deviceId: string; purpose: AuthPurpose; hash: string; idempotencyKey: string; challenge: string }): Promise<{ id: string; expiresAt: string } | null> {
  const { data, error } = await rpc("begin_transaction_authorisation", { p_user_id: p.userId, p_session_id: p.sessionId, p_device_id: p.deviceId, p_purpose: p.purpose, p_payload_hash: p.hash, p_idempotency_key: p.idempotencyKey, p_challenge: p.challenge });
  const d = data as { outcome?: string; id?: string; expires_at?: string } | null;
  return !error && d?.outcome === "started" && d.id ? { id: d.id, expiresAt: String(d.expires_at) } : null;
}

export type MarkOutcome = "authorised" | "not_found" | "wrong_context" | "not_pending" | "expired" | "error";
export async function markAuthorised(p: { authId: string; userId: string; sessionId: string; deviceId: string; method: "pin" | "biometric"; txPinVersion: number | null }): Promise<MarkOutcome> {
  const { data, error } = await rpc("mark_transaction_authorised", { p_auth_id: p.authId, p_user_id: p.userId, p_session_id: p.sessionId, p_device_id: p.deviceId, p_method: p.method, p_tx_pin_version: p.txPinVersion });
  return error || !data ? "error" : ((data as { outcome: MarkOutcome }).outcome);
}

export type ConsumeOutcome = "consumed" | "replay_of_same_request" | "not_found" | "wrong_context" | "mismatch" | "already_consumed" | "not_authorised" | "expired" | "credential_changed" | "error";
/** Same as consumeAuthorisation, but also reports how the customer proved it (needed to keep evidence for a recurring instruction). method is present only when this call consumed it. */
export async function consumeAuthorisationDetailed(p: { authId: string; userId: string; sessionId: string; deviceId: string; hash: string; idempotencyKey: string }): Promise<{ outcome: ConsumeOutcome; method: "pin" | "biometric" | null }> {
  const { data, error } = await rpc("consume_transaction_authorisation", { p_auth_id: p.authId, p_user_id: p.userId, p_session_id: p.sessionId, p_device_id: p.deviceId, p_payload_hash: p.hash, p_idempotency_key: p.idempotencyKey });
  if (error || !data) return { outcome: "error", method: null };
  const d = data as { outcome: ConsumeOutcome; method?: "pin" | "biometric" };
  return { outcome: d.outcome, method: d.method ?? null };
}
export async function consumeAuthorisation(p: { authId: string; userId: string; sessionId: string; deviceId: string; hash: string; idempotencyKey: string }): Promise<ConsumeOutcome> {
  return (await consumeAuthorisationDetailed(p)).outcome;
}

export async function getChallengeRow(authId: string, userId: string): Promise<{ challenge: string; payload_hash: string; device_id: string; status: string } | null> {
  const { data } = await supabase.from("transaction_authorisations").select("challenge, payload_hash, device_id, status").eq("id", authId).eq("user_id", userId).maybeSingle();
  return (data as { challenge: string; payload_hash: string; device_id: string; status: string } | null) ?? null;
}

/** After a Login PIN / Transaction PIN change or a recovery: void every authorisation not yet used. Best effort (they live only 2 minutes anyway); failures are logged. */
export async function invalidateTransactionAuthorisations(userId: string): Promise<void> {
  try { const { error } = await rpc("invalidate_transaction_authorisations", { p_user_id: userId }); if (error) console.error("[TX_AUTH] could not invalidate authorisations:", error.message); }
  catch (e) { console.error("[TX_AUTH] could not invalidate authorisations:", (e as Error).message); }
}

export async function getActiveBiometricKey(userId: string, deviceId: string): Promise<{ id: string; public_key: string } | null> {
  const { data } = await supabase.from("transaction_biometric_keys").select("id, public_key").eq("user_id", userId).eq("device_id", deviceId).is("revoked_at", null).maybeSingle();
  return (data as { id: string; public_key: string } | null) ?? null;
}

export async function registerBiometricKey(userId: string, deviceId: string, publicKey: string, platform: "ios" | "android"): Promise<boolean> {
  const { data, error } = await rpc("register_transaction_biometric_key", { p_user_id: userId, p_device_id: deviceId, p_public_key: publicKey, p_platform: platform });
  return !error && (data as { outcome?: string } | null)?.outcome === "registered";
}

/** deviceId null = every device; exceptDeviceId keeps one (used when a device is replaced). */
export async function revokeBiometricKeys(userId: string, opts: { deviceId?: string | null; exceptDeviceId?: string | null; reason: string }): Promise<void> {
  try { const { error } = await rpc("revoke_transaction_biometric_keys", { p_user_id: userId, p_device_id: opts.deviceId ?? null, p_except_device_id: opts.exceptDeviceId ?? null, p_reason: opts.reason }); if (error) console.error("[TX_AUTH] could not revoke biometric keys:", error.message); }
  catch (e) { console.error("[TX_AUTH] could not revoke biometric keys:", (e as Error).message); }
}
