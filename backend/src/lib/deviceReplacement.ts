import { supabase } from "./supabase";
import { deviceReplacementPolicy } from "./deviceReplacementPolicy";
import { getBoundDevice, hasEverBoundDevice } from "./deviceBinding";
import { sessionPinState } from "./pinService";

// G1 / B2 helpers (founder-approved build, 9 December 2026; both switches in deviceReplacementPolicy.ts are OFF). Every lookup throws on a read error so that a caller refuses: nothing here
// ever answers "allowed" because something could not be read.

/** How a phone code is treated for this account when the Option-B switch is on. With it off (today) the code replaces the bound phone, exactly as before. */
export async function replacementRuleFor(userId: string): Promise<{ allowReplacement: boolean; pendingInsteadOfRefusal: boolean }> {
  if (!deviceReplacementPolicy.requirePinForReplacement) return { allowReplacement: true, pendingInsteadOfRefusal: false };
  // An account that has NEVER had a device is a first binding (the FG-33 rules decide it): nothing is being replaced. Any account that has had a device is protected.
  if (!(await hasEverBoundDevice(userId))) return { allowReplacement: true, pendingInsteadOfRefusal: false };
  return { allowReplacement: false, pendingInsteadOfRefusal: true };
}

/**
 * The three account states that must not be treated as interchangeable:
 *   "pin"              a valid server Login PIN record exists: the new phone proves the PIN.
 *   "legacy_pin_flag"  the profile says a PIN was set but no server record exists: a PIN cannot be proved, so only the reviewed recovery path (B2) applies.
 *   "never_set"        no PIN was ever set: there is nothing to prove, so a code alone is NOT enough either; no alternative path exists yet, so the replacement is not available (fail closed).
 */
export type ReplacementAccountState = "pin" | "legacy_pin_flag" | "never_set";
export async function replacementAccountState(userId: string): Promise<ReplacementAccountState> {
  const pin = await supabase.from("account_pins").select("user_id").eq("user_id", userId).maybeSingle();
  if (pin.error) throw new Error(`PIN record lookup failed: ${pin.error.message}`);
  if (pin.data) return "pin";
  const prof = await supabase.from("profiles").select("pin_set").eq("user_id", userId).maybeSingle();
  if (prof.error) throw new Error(`profile lookup failed: ${prof.error.message}`);
  return (prof.data as { pin_set?: boolean } | null)?.pin_set === true ? "legacy_pin_flag" : "never_set";
}

export type ReplacementPath = "pin" | "recovery" | "unavailable";
export const pathFor = (s: ReplacementAccountState): ReplacementPath => (s === "pin" ? "pin" : s === "legacy_pin_flag" ? "recovery" : "unavailable");

/**
 * The server-derived "replacement pending" state of THIS session (the app never decides it, so an app kill and restart resumes correctly): the switch is on, the account has a bound phone, and
 * this session is not on it (it has a phone code on record but no session row on the bound phone).
 */
export async function replacementPendingFor(userId: string, sessionId: string | null): Promise<{ pending: false } | { pending: true; path: ReplacementPath }> {
  if (!deviceReplacementPolicy.requirePinForReplacement || !sessionId) return { pending: false };
  const bound = await getBoundDevice(userId);
  if (!bound) return { pending: false };
  const { data: row, error } = await supabase.from("sessions").select("device_id, is_active").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`session lookup failed: ${error.message}`);
  const r = row as { device_id: string | null; is_active: boolean } | null;
  if (r && r.is_active && r.device_id === bound.device_id) return { pending: false };            // this session is on the bound phone
  if (!(await sessionPinState(userId, sessionId)).otpFresh) return { pending: false };            // an old, stale session is simply refused elsewhere
  return { pending: true, path: pathFor(await replacementAccountState(userId)) };
}

/** The fields the code sign-in answer adds when a replacement is pending (additive: an app that does not know them ignores them). */
export async function replacementPendingAnswer(userId: string): Promise<{ deviceReplacement: "pending"; deviceReplacementPath: ReplacementPath }> {
  return { deviceReplacement: "pending", deviceReplacementPath: pathFor(await replacementAccountState(userId)) };
}
