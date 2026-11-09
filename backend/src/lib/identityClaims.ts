import { supabase } from "./supabase";

// One verified BVN and one verified NIN may belong to only ONE Chiuba account (founder rule). The database holds the rule (identity_claims UNIQUE constraint, migration
// 20261108140000), so two simultaneous sign-ups cannot both win. A conflict is never settled automatically and never reveals the other holder: it opens a review case.
export type ClaimResult = "claimed" | "already_yours" | "conflict" | "error";
export async function claimIdentity(userId: string, type: "BVN" | "NIN", hash: string): Promise<ClaimResult> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("claim_identity", { p_user_id: userId, p_type: type, p_hash: hash, p_source: "verify_identity" });
    if (error || !data) return "error";
    const outcome = (data as { outcome?: string }).outcome;
    return outcome === "claimed" || outcome === "already_yours" || outcome === "conflict" ? outcome : "error";
  } catch { return "error"; }
}
export const IDENTITY_REVIEW_MESSAGE = "We need to check your details with our team before you can continue. You don't need to do anything now: we'll be in touch.";
