import { supabase } from "./supabase";

// ── Where is this customer in onboarding? The backend's records are the only authority. ──────────────────────────────────────────────────────────────────
// The phone keeps its own notes (a saved session, a "liveness done" flag, a local PIN). Those are conveniences for the phone, never proof: a stale or tampered flag must not
// let anyone skip BVN/NIN or the liveness check. This module reads what the DATABASE says and reduces it to one stage:
//
//   identity  -> no verified BVN/NIN yet (no profile at all, or a profile whose identity step never finished)
//   liveness  -> identity verified, selfie/liveness not yet verified
//   pin       -> liveness verified, no PIN set yet
//   complete  -> all of the above
//
// Every stage requires the one before it: you cannot be "pin" without liveness, nor "liveness" without identity. The routes that move a customer forward re-check this, so
// the order is enforced by the server and not only by the app's navigation.
export type OnboardingStage = "identity" | "liveness" | "pin" | "complete";
export type OnboardingRows = { profileExists: boolean; identityVerified: boolean; selfieVerified: boolean; pinSet: boolean };
export type OnboardingState = OnboardingRows & { stage: OnboardingStage };

/** PURE. The stage implied by the records. Each flag only counts if every earlier stage is satisfied. */
export function stageFromRows(r: OnboardingRows): OnboardingStage {
  if (!r.profileExists || !r.identityVerified) return "identity";
  if (!r.selfieVerified) return "liveness";
  if (!r.pinSet) return "pin";
  return "complete";
}

export async function loadOnboardingState(userId: string): Promise<OnboardingState> {
  const [{ data: profile }, { data: iv }] = await Promise.all([
    supabase.from("profiles").select("user_id, pin_set").eq("user_id", userId).maybeSingle(),
    supabase.from("identity_verification").select("bvn_verified, nin_verified, selfie_verified").eq("user_id", userId).maybeSingle(),
  ]);
  const rows: OnboardingRows = {
    profileExists: !!profile,
    identityVerified: !!iv && (iv.bvn_verified === true || iv.nin_verified === true),
    selfieVerified: !!iv && iv.selfie_verified === true,
    pinSet: !!profile && profile.pin_set === true,
  };
  return { ...rows, stage: stageFromRows(rows) };
}
