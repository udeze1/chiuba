// The phone's side of the ACCOUNT PIN. The PIN is now checked by the server (one PIN per account, usable on any phone); this phone also keeps a salted local copy so the lock
// screen opens quickly and offline. Pure logic, with the network call injected, so every branch can be tested without a phone.
export type PinCallResult = { ok: true; pinVersion: number; pinLength?: number; upgradeRequired?: boolean; newDeviceRestrictedUntil?: string | null } | { ok: false; code: string; message: string };
export type PinApi = (path: string, body: Record<string, unknown>) => Promise<PinCallResult>;

export type EstablishOutcome =
  | { kind: "verified"; pinVersion: number; enrolled: boolean; pinLength?: number; upgradeRequired?: boolean }      // the server accepted the PIN for this session (enrolled = this call also created the server PIN from a trusted device)
  | { kind: "wrong"; message: string }                               // the server says this is not the account PIN
  | { kind: "locked"; message: string }                              // too many wrong tries on the account
  | { kind: "needs_reset"; message: string }                         // no server PIN and nothing trusted to migrate from: the customer must reset with a phone code
  | { kind: "error"; message: string };                              // the server could not be reached / is unavailable

/**
 * Prove the PIN to the server for this session.
 *  - `localVerified`: the PIN was just checked against THIS phone's own record, which exists only on a phone that already held the customer's PIN (a trusted device). Only then may
 *    an account that has no server-side PIN yet get one (controlled legacy migration). Without it, nothing is ever enrolled from a typed PIN.
 */
export async function establishServerPin(pin: string, opts: { localVerified: boolean }, api: PinApi): Promise<EstablishOutcome> {
  const first = await api("/auth/pin/verify", { pin });
  if (first.ok) return { kind: "verified", pinVersion: first.pinVersion, enrolled: false, pinLength: first.pinLength, upgradeRequired: first.upgradeRequired };
  if (first.code === "PIN_ENROLMENT_REQUIRED") {
    if (!opts.localVerified) return { kind: "needs_reset", message: "Your PIN needs to be set up again. We'll send a code to confirm it's you." };
    const enrolled = await api("/auth/pin/enroll", { pin });
    if (enrolled.ok) return { kind: "verified", pinVersion: enrolled.pinVersion, enrolled: true, pinLength: enrolled.pinLength, upgradeRequired: enrolled.upgradeRequired };
    if (enrolled.code === "PIN_ALREADY_ENROLLED") return establishAfterRace(pin, api);
    return mapFailure(enrolled);
  }
  return mapFailure(first);
}

async function establishAfterRace(pin: string, api: PinApi): Promise<EstablishOutcome> {
  const again = await api("/auth/pin/verify", { pin });
  return again.ok ? { kind: "verified", pinVersion: again.pinVersion, enrolled: false } : mapFailure(again);
}

/** G1: the answer of the replacement call (the Login PIN proved from a new phone), in the same outcomes as an ordinary PIN proof. */
export function outcomeOfReplacement(r: PinCallResult): EstablishOutcome | { kind: "verified"; pinVersion: number; enrolled: false; newDeviceRestrictedUntil: string | null } {
  if (r.ok) return { kind: "verified", pinVersion: r.pinVersion, enrolled: false, newDeviceRestrictedUntil: r.newDeviceRestrictedUntil ?? null };
  if (r.code === "PIN_CHANGED") return { kind: "wrong", message: r.message };
  if (r.code === "FRESH_OTP_REQUIRED") return { kind: "needs_reset", message: "For your security, please sign in again with a verification code." };
  return mapFailure(r);
}

function mapFailure(r: Extract<PinCallResult, { ok: false }>): EstablishOutcome {
  if (r.code === "PIN_INCORRECT") return { kind: "wrong", message: r.message };
  if (r.code === "PIN_LOCKED") return { kind: "locked", message: r.message };
  return { kind: "error", message: r.message };
}

/** After a server "wrong PIN" for a PIN that this phone's own copy ACCEPTED: the PIN was changed somewhere else, so this phone's copy is out of date. */
export const pinChangedElsewhereMessage = "Your PIN was changed on another phone. Please enter your new PIN.";

/** The server's answers that mean "the PIN must be proven (or set up) before money can move": the app opens the PIN screen instead of showing an error. */
export const isPinGateError = (status: number | undefined, code: string | undefined): boolean => status === 403 && (code === "PIN_VERIFICATION_REQUIRED" || code === "PIN_ENROLMENT_REQUIRED");
