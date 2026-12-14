import crypto from "crypto";
import { supabase } from "./supabase";
import { sumConfirmedReversedOutflow } from "./confirmedOutflow";
import { emitEvent } from "./events";
import { runInBackground } from "./backgroundTask";
import { geoLocationProvider } from "./geoLocation";
import { decodeSupabaseSessionId } from "./deviceTracking";
import { revokeBiometricKeys, invalidateTransactionAuthorisations } from "./transactionAuth";

// ── CBN device binding ────────────────────────────────────────────────────────
// One bound mobile device per user at a time; a ₦20,000 cumulative external-
// outflow cap for the first 24 hours after a *replacement* activation.
//
// What a "device" is here: a P-256 key pair generated on the phone. The private
// key never leaves it; the server stores only the public key (devices.public_key)
// and its SHA-256 (devices.device_fingerprint). No IMEI, MAC address or other
// hardware identifier is collected — the CBN requirement is a single identified
// device, not a specific identifier, and modern iOS/Android don't expose IMEI
// to apps anyway.
//
// Proof of possession: the phone signs a server-issued, short-lived challenge
// (bound to a context string so a signature for one endpoint can't be replayed
// at another). DB-side activation is atomic and serialised per user in
// activate_user_device() (see 20261004120000_device_binding.sql); the partial
// unique index devices_one_bound_per_user is the backstop.

export const NEW_DEVICE_WINDOW_HOURS = 24;
export const NEW_DEVICE_OUTFLOW_CAP = 20_000;
// Actions/transaction types that leave CHiUBA. Internal CHiUBA-to-CHiUBA
// transfers ("transfer"), group contributions, payouts and deposits are
// deliberately absent — they never consume or hit the cap.
export const EXTERNAL_OUTFLOW_TRANSACTION_TYPES = ["withdrawal", "airtime", "data", "bill"] as const;
// Founder-approved policy (2026-11-08): while a REPLACEMENT device is new, money may also not be moved freely to ANOTHER Chiuba account (a "mule"), so Chiuba-to-Chiuba transfers
// count against the same cumulative cap as external payments. Group contributions, payouts, deposits and Emergency Fund repayments are deliberately NOT here: a customer who
// changed phone must still be able to meet their group commitments. The database trigger (20261108120000_new_device_cap_internal_transfers.sql) mirrors this exact list.
export const INTERNAL_TRANSFER_TRANSACTION_TYPES = ["transfer"] as const;
export const NEW_DEVICE_CAPPED_TRANSACTION_TYPES = [...EXTERNAL_OUTFLOW_TRANSACTION_TYPES, ...INTERNAL_TRANSFER_TRANSACTION_TYPES] as const;

const CHALLENGE_TTL_MS = 120_000;
const PUBLIC_KEY_REGEX = /^04[0-9a-f]{128}$/i;      // uncompressed P-256 point
const SIGNATURE_REGEX = /^[0-9a-f]{128}$/i;          // r||s, 32 bytes each (IEEE P1363)
// DER SubjectPublicKeyInfo header for a P-256 EC public key; the 65-byte
// uncompressed point is appended to build a KeyObject Node can verify with.
const P256_SPKI_PREFIX = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

export type DeviceProof = {
  publicKey: string;
  challenge: string;
  signature: string;
  deviceType?: "ios" | "android";
  osVersion?: string;
};

function challengeSecret(): Buffer {
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required to issue device challenges");
  return crypto.createHash("sha256").update(`chiuba-device-challenge-v1:${base}`).digest();
}

function challengeMac(payload: string): string {
  return crypto.createHmac("sha256", challengeSecret()).update(payload).digest("hex");
}

// Stateless, HMAC-authenticated challenge: `${expiresAtMs}.${nonce}.${mac}`.
export function issueDeviceChallenge(now: number = Date.now()): { challenge: string; expiresAt: string } {
  const expiresAtMs = now + CHALLENGE_TTL_MS;
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${expiresAtMs}.${nonce}`;
  return { challenge: `${payload}.${challengeMac(payload)}`, expiresAt: new Date(expiresAtMs).toISOString() };
}

export function isChallengeValid(challenge: string, now: number = Date.now()): boolean {
  const parts = challenge.split(".");
  if (parts.length !== 3) return false;
  const [expiresAtMs, nonce, mac] = parts;
  if (!/^\d+$/.test(expiresAtMs) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(mac)) return false;
  if (Number(expiresAtMs) < now) return false;
  const expected = Buffer.from(challengeMac(`${expiresAtMs}.${nonce}`), "hex");
  const got = Buffer.from(mac, "hex");
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

export function deviceFingerprintOf(publicKeyHex: string): string {
  return crypto.createHash("sha256").update(Buffer.from(publicKeyHex.toLowerCase(), "hex")).digest("hex");
}

// The exact byte string the phone signs. `context` pins the proof to one use
// ("otp:<phone>", "login:<identifier>", "bind:<userId>").
export function deviceProofMessage(challenge: string, publicKeyHex: string, context: string): string {
  return `chiuba-device-v1|${challenge}|${publicKeyHex.toLowerCase()}|${context}`;
}

// Shape check only (never trusts the body): returns null if absent, "invalid" if malformed.
export function parseDeviceProof(raw: unknown): DeviceProof | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") return "invalid";
  const r = raw as Record<string, unknown>;
  if (typeof r.publicKey !== "string" || typeof r.challenge !== "string" || typeof r.signature !== "string") return "invalid";
  const deviceType = r.deviceType === "ios" || r.deviceType === "android" ? r.deviceType : undefined;
  const osVersion = typeof r.osVersion === "string" ? r.osVersion.slice(0, 40) : undefined;
  return { publicKey: r.publicKey, challenge: r.challenge, signature: r.signature, deviceType, osVersion };
}

// Builds a Node KeyObject from an uncompressed P-256 point (hex). Throws for
// anything that is not a valid point on the curve.
export function publicKeyObjectFromHex(publicKeyHex: string): crypto.KeyObject {
  return crypto.createPublicKey({
    key: Buffer.concat([P256_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]),
    format: "der",
    type: "spki",
  });
}

export function challengeNonce(challenge: string): string {
  return challenge.split(".")[1] ?? "";
}

export type ProofVerification = { ok: true; fingerprint: string } | { ok: false; reason: string };

export function verifyDeviceProof(proof: DeviceProof, context: string, now: number = Date.now()): ProofVerification {
  if (!PUBLIC_KEY_REGEX.test(proof.publicKey)) return { ok: false, reason: "invalid_public_key" };
  if (!SIGNATURE_REGEX.test(proof.signature)) return { ok: false, reason: "invalid_signature" };
  if (!isChallengeValid(proof.challenge, now)) return { ok: false, reason: "invalid_or_expired_challenge" };

  try {
    const key = publicKeyObjectFromHex(proof.publicKey);
    const valid = crypto.verify(
      "sha256",
      Buffer.from(deviceProofMessage(proof.challenge, proof.publicKey, context), "utf8"),
      { key, dsaEncoding: "ieee-p1363" },
      Buffer.from(proof.signature, "hex"),
    );
    if (!valid) return { ok: false, reason: "signature_mismatch" };
  } catch {
    return { ok: false, reason: "invalid_public_key" }; // not a valid point on the curve
  }
  return { ok: true, fingerprint: deviceFingerprintOf(proof.publicKey) };
}

export type BoundDevice = {
  device_id: string;
  device_fingerprint: string;
  public_key: string;
  activated_at: string;
  activation_kind: "first" | "replacement";
};

// Throws on a query error — callers on a money path must fail closed.
export async function getBoundDevice(userId: string): Promise<BoundDevice | null> {
  const { data, error } = await supabase
    .from("devices")
    .select("device_id, device_fingerprint, public_key, activated_at, activation_kind")
    .eq("user_id", userId)
    .eq("is_bound", true)
    .maybeSingle();
  if (error) throw new Error(`bound-device lookup failed: ${error.message}`);
  return (data as unknown as BoundDevice | null) ?? null;
}

export type ActivationOutcome = "unchanged" | "bound_first" | "replaced" | "verification_required" | "user_not_found";
export type ActivationResult = {
  outcome: ActivationOutcome;
  deviceId?: string;
  activationKind?: "first" | "replacement";
  activatedAt?: string;
  previousDeviceId?: string | null;
};

// Calls the atomic RPC, then does the non-transactional follow-ups (events,
// revoking the user's other Supabase auth sessions). `allowReplacement` must
// only be true when a fresh OTP for this user has just been verified.
export async function activateDevice(params: {
  userId: string;
  proof: DeviceProof;
  fingerprint: string;
  allowReplacement: boolean;
  accessToken?: string | null;
  ip?: string | null;
  sessionExpiresAt?: string | null;
}): Promise<ActivationResult> {
  const { userId, proof, fingerprint, allowReplacement, accessToken, ip, sessionExpiresAt } = params;

  const sessionId = accessToken ? decodeSupabaseSessionId(accessToken) : null;
  const { location } = ip ? await geoLocationProvider.resolve(ip) : { location: null };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("activate_user_device", {
    p_user_id: userId,
    p_fingerprint: fingerprint,
    p_public_key: proof.publicKey.toLowerCase(),
    p_device_type: proof.deviceType ?? null,
    p_os_version: proof.osVersion ?? null,
    p_session_id: sessionId,
    p_session_expires: sessionExpiresAt ?? null,
    p_ip: ip ?? null,
    p_location: location,
    p_allow_replacement: allowReplacement,
  });
  if (error) throw new Error(`device activation failed: ${error.message}`);

  const result = data as {
    outcome: ActivationOutcome; device_id?: string; activation_kind?: "first" | "replacement";
    activated_at?: string; previous_device_id?: string | null;
  };

  if (result.outcome === "replaced") {
    // The previous phone may no longer authorise payments: its biometric key is revoked and anything already authorised is voided (the Transaction PIN itself is unchanged).
    await revokeBiometricKeys(userId, { exceptDeviceId: result.device_id ?? null, reason: "device_replaced" });
    await invalidateTransactionAuthorisations(userId);
    // One device at a time: end the user's other Supabase auth sessions so old
    // refresh tokens stop working. Best-effort — the sessions-row revocation done
    // inside the RPC plus requireBoundDevice already stop money movement, and
    // authMiddleware already rejects the revoked session on every route.
    if (accessToken) {
      const { error: signOutError } = await supabase.auth.admin.signOut(accessToken, "others");
      if (signOutError) console.error("[DEVICE_BINDING] could not revoke other auth sessions:", signOutError.message);
    }
    // Same two events a new-device login has always emitted (SR-09 / SR-11).
    await Promise.all([
      emitEvent({ eventType: "device_registered", aggregateId: userId, aggregateType: "user", payload: {}, source: "auth" }),
      emitEvent({ eventType: "new_device_login", aggregateId: userId, aggregateType: "user", payload: {}, source: "auth" }),
    ]).catch(err => console.error("[DEVICE_BINDING] event emission failed:", (err as Error).message));
  }

  return {
    outcome: result.outcome,
    deviceId: result.device_id,
    activationKind: result.activation_kind,
    activatedAt: result.activated_at,
    previousDeviceId: result.previous_device_id ?? null,
  };
}

// ── ₦20,000 new-device window ─────────────────────────────────────────────────

export type NewDeviceRestriction = { windowStartedAt: string; windowEndsAt: string };

// Non-null only while the user's bound device is a *replacement* activation
// that is less than 24 hours old. A first binding (new signup, or an existing
// user's first-ever bind) and a re-recognised same device never restrict.
export async function getNewDeviceRestriction(userId: string, now: number = Date.now()): Promise<NewDeviceRestriction | null> {
  const bound = await getBoundDevice(userId);
  if (!bound || bound.activation_kind !== "replacement") return null;
  const startedAt = new Date(bound.activated_at).getTime();
  const endsAt = startedAt + NEW_DEVICE_WINDOW_HOURS * 3_600_000;
  if (now >= endsAt) return null;
  return { windowStartedAt: new Date(startedAt).toISOString(), windowEndsAt: new Date(endsAt).toISOString() };
}

// Cumulative external outflow since the window opened. pending counts (a held or
// in-flight payment will leave CHiUBA); failed/reversed do not (the money came
// back). Throws on a query error so the rule engine fails safe.
// FG-30/FG-41 (founder-approved 10 December 2026): pending, processing and success are the in-flight-or-complete states counted by BOTH the daily limit (rules.ts) and this cap; failed and reversed are not.
export async function getExternalOutflowSince(userId: string, sinceIso: string): Promise<number> {
  const { data, error } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .in("transaction_type", [...EXTERNAL_OUTFLOW_TRANSACTION_TYPES])
    .in("status", ["pending", "processing", "success"])
    .gte("created_at", sinceIso);
  if (error) throw new Error(`external outflow lookup failed: ${error.message}`);
  const confirmedReversed = await sumConfirmedReversedOutflow(userId, EXTERNAL_OUTFLOW_TRANSACTION_TYPES, sinceIso);   // founder decision 11 December 2026: a provider-confirmed outflow of a payment that stayed reversed counts
  return (data ?? []).reduce((sum, t) => sum + Number(t.total_amount ?? 0), 0) + confirmedReversed;
}

// Everything counted against the new-device cap since the window opened: external payments AND Chiuba-to-Chiuba transfers (never group contributions). Same rules as above:
// pending counts, failed/reversed do not; throws on a query error so the rule engine fails safe.
export async function getRestrictedOutflowSince(userId: string, sinceIso: string): Promise<number> {
  const { data, error } = await supabase
    .from("transactions")
    .select("total_amount")
    .eq("initiated_by", userId)
    .in("transaction_type", [...NEW_DEVICE_CAPPED_TRANSACTION_TYPES])
    .in("status", ["pending", "processing", "success"])
    .gte("created_at", sinceIso);
  if (error) throw new Error(`restricted outflow lookup failed: ${error.message}`);
  const confirmedReversed = await sumConfirmedReversedOutflow(userId, NEW_DEVICE_CAPPED_TRANSACTION_TYPES, sinceIso);        // founder decision 11 December 2026: a provider-confirmed outflow of a payment that stayed reversed counts
  return (data ?? []).reduce((sum, t) => sum + Number(t.total_amount ?? 0), 0) + confirmedReversed;
}

// CBN device binding — shared by the paths that mint a session (verify-otp,
// login). A fresh OTP has just been verified for verify-otp, so a different
// device than the bound one is a legitimate replacement activation there
// (allowReplacement); the password-only /login path never replaces a device.
export type DeviceBindingFailure = { ok: false; status: number; error: string; code: string };
export type DeviceBindingResult = { ok: true; restrictedUntil?: string; activation?: string } | DeviceBindingFailure;

export async function bindDeviceOnSessionIssue(params: {
  userId: string;
  rawProof: unknown;
  context: string;
  allowReplacement: boolean;
  accessToken: string | null;
  ip: string | null;
  sessionExpiresAt?: string | null;
  // verify-otp: a brand-new signup has no `users` row yet (created later at
  // /verify-identity), so there is nothing to bind and no proof is required.
  skipIfNoUserRow: boolean;
  // G1 (Option B, switch off by default): when replacement is NOT allowed and the proof is of a different phone, answer ok with activation "replacement_pending" instead of refusing, so the
  // caller keeps an UNBOUND session that can complete the replacement by proving the Login PIN. Nothing is bound, revoked or changed in that case.
  pendingInsteadOfRefusal?: boolean;
}): Promise<DeviceBindingResult> {
  const { userId, rawProof, context, allowReplacement, accessToken, ip, sessionExpiresAt, skipIfNoUserRow, pendingInsteadOfRefusal } = params;

  if (skipIfNoUserRow) {
    const { data: userRow } = await supabase.from("users").select("id").eq("id", userId).maybeSingle();
    if (!userRow) return { ok: true };
  }

  const proof = parseDeviceProof(rawProof);
  if (proof === null) {
    return { ok: false, status: 400, code: "DEVICE_CREDENTIAL_REQUIRED", error: "Please update the Chiuba app to continue signing in." };
  }
  if (proof === "invalid") {
    return { ok: false, status: 400, code: "INVALID_DEVICE_PROOF", error: "We couldn't verify this device. Please try again." };
  }
  const verification = verifyDeviceProof(proof as DeviceProof, context);
  if (!verification.ok) {
    return { ok: false, status: 400, code: "INVALID_DEVICE_PROOF", error: "We couldn't verify this device. Please try again." };
  }
  // A proof is single-use: replaying a captured one (within the challenge's
  // 120s life) is rejected here, atomically, by the nonce's primary key.
  if (await consumeChallengeNonce((proof as DeviceProof).challenge, userId, "bind") === "replayed") {
    return { ok: false, status: 400, code: "INVALID_DEVICE_PROOF", error: "We couldn't verify this device. Please try again." };
  }

  const activation = await activateDevice({
    userId, proof: proof as DeviceProof, fingerprint: verification.fingerprint,
    allowReplacement, accessToken, ip, sessionExpiresAt,
  });
  if (activation.outcome === "verification_required" && pendingInsteadOfRefusal) return { ok: true, activation: "replacement_pending" };
  if (activation.outcome === "verification_required") {
    return { ok: false, status: 403, code: "NEW_DEVICE_VERIFICATION_REQUIRED", error: "This looks like a new device. Please verify with a code sent to your phone to continue." };
  }
  if (activation.outcome === "user_not_found") {
    return { ok: true };
  }

  const restriction = activation.outcome === "replaced" || activation.activationKind === "replacement"
    ? await getNewDeviceRestriction(userId)
    : null;
  return { ok: true, activation: activation.outcome, restrictedUntil: restriction?.windowEndsAt };
}

// ── Atomic cap enforcement (database trigger) ────────────────────────────────
// The trigger transactions_new_device_outflow_cap (20261004140000_new_device_cap_atomic.sql)
// is the real guarantee that concurrent requests can't collectively exceed the
// cap: it re-checks under a per-user advisory lock at the moment the pending
// transaction row is inserted. insertIdempotentTransaction() turns its
// 'NEW_DEVICE_CAP_EXCEEDED' error into this typed error.
export const NEW_DEVICE_CAP_DB_MESSAGE = "NEW_DEVICE_CAP_EXCEEDED";

export class NewDeviceCapExceededError extends Error {
  constructor() {
    super(
      `For your security, this new device can send up to ₦${NEW_DEVICE_OUTFLOW_CAP.toLocaleString()} in total out of your wallet (to bank accounts, other Chiuba accounts, airtime, data and bills) during its first ${NEW_DEVICE_WINDOW_HOURS} hours, and this payment would go over that limit. Group savings contributions aren't affected.`,
    );
    this.name = "NewDeviceCapExceededError";
  }
}

export function isNewDeviceCapExceeded(err: unknown): err is NewDeviceCapExceededError {
  return err instanceof NewDeviceCapExceededError;
}

// ── Single-use challenges (replay protection) ────────────────────────────────
// Every device signature is made over a server-issued challenge. Its nonce may
// be used once: the first use inserts it into device_request_nonces, a second
// use violates the primary key and is a replay. Throws on any other database
// error, so callers fail closed.
export type NonceResult = "consumed" | "replayed";

const UNIQUE_VIOLATION = "23505";

export async function consumeChallengeNonce(challenge: string, userId: string | null, purpose: string, now: number = Date.now()): Promise<NonceResult> {
  const nonce = challengeNonce(challenge);
  const expiresAtMs = Number(challenge.split(".")[0]);
  const { error } = await supabase.from("device_request_nonces").insert({
    nonce,
    user_id: userId,
    purpose,
    expires_at: new Date(Number.isFinite(expiresAtMs) ? expiresAtMs : now).toISOString(),
  });

  // Opportunistic pruning: rows older than the challenge lifetime can never
  // matter again (the challenge's own HMAC-authenticated expiry rejects it).
  if (Math.random() < 0.02) {
    runInBackground("device-nonce-prune", () => supabase.from("device_request_nonces").delete().lt("expires_at", new Date(now - 3_600_000).toISOString())
      .then(({ error: pruneError }) => { if (pruneError) console.error("[DEVICE_BINDING] nonce prune failed:", pruneError.message); }));
  }

  if (!error) return "consumed";
  if (error.code === UNIQUE_VIOLATION) return "replayed";
  throw new Error(`nonce store failed: ${error.message}`);
}

// True once the user has EVER had a device activated (bound now, or since
// replaced/removed). The money gates treat "no bound device" as pre-feature
// behaviour ONLY for users for whom this is false. Without it, an account that
// had been bound and then lost its bound device (removeDevice is bearer-only)
// would silently fall back to bearer-token-only money movement. Throws on a
// query error so callers fail closed.
export async function hasEverBoundDevice(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("devices")
    .select("device_id")
    .eq("user_id", userId)
    .not("activated_at", "is", null)
    .limit(1);
  if (error) throw new Error(`device history lookup failed: ${error.message}`);
  return (data ?? []).length > 0;
}
