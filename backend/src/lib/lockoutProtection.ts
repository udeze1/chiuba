import { supabase } from "./supabase";
import { GRACE_PERIOD_DAYS } from "./groupCalendar";

// Founder (Wave 8): a customer is not penalised for a contribution missed because Chiuba locked them out. While locked out the contribution stays "pending" (no miss, no removal, no Emergency Fund
// claim); after access is restored the EXISTING grace period runs again from the restoration date. Dates come from the recovery case only.
//  - pending: unverified, so the miss is only DEFERRED while the case is open (cases lapse after 7 days) and only if no Login PIN has been proven since it was raised. A rejection ends it.
//  - approved: verified, not yet used.  - completed: verified by the recorded review evidence.
// A forgotten TRANSACTION PIN is not a lockout here: contributing needs the Login PIN, not the Transaction PIN.
type Case = { status: string; opened_at: string; expires_at: string | null; approval_valid_until: string | null; completed_at: string | null; applied_at?: string | null; checks: { policy_evidence?: unknown } | null };

/** A VERIFIED lockout (completed, with review evidence) whose restarted grace period covers `now`. Returns the dates as evidence, or null. Throws on a lookup error. */
export async function restoredWithinGrace(userId: string, graceEndsAt: string | null | undefined, now: Date = new Date()): Promise<{ lockedFrom: string; restoredAt: string } | null> {
  if (!graceEndsAt) return null;
  const { data, error } = await supabase.from("account_recovery_cases").select("opened_at, completed_at, applied_at, checks").eq("user_id", userId).in("kind", ["forgot_pin", "lost_number"]).in("status", ["completed"]);
  if (error) throw new Error(`recovery case lookup failed: ${error.message}`);
  for (const c of (data ?? []) as Case[]) {
    const restored = c.applied_at ?? c.completed_at;
    if (c.checks?.policy_evidence && restored && new Date(c.opened_at).getTime() < new Date(graceEndsAt).getTime() && now.getTime() <= new Date(restored).getTime() + GRACE_PERIOD_DAYS * 86_400_000) return { lockedFrom: c.opened_at, restoredAt: restored };
  }
  return null;
}

/** Throws on any lookup error: the caller must then NOT record a miss this run. */
export async function protectedByLockout(userId: string, graceEndsAt: string | null | undefined, now: Date = new Date()): Promise<boolean> {
  if (!graceEndsAt) return false;
  const { data, error } = await supabase.from("account_recovery_cases")
    .select("status, opened_at, expires_at, approval_valid_until, completed_at, applied_at, checks")
    .eq("user_id", userId).in("kind", ["forgot_pin", "lost_number"]).in("status", ["pending", "approved", "completed"]);
  if (error) throw new Error(`recovery case lookup failed: ${error.message}`);
  const graceEnd = new Date(graceEndsAt).getTime(), at = now.getTime();
  for (const c of (data ?? []) as Case[]) {
    if (new Date(c.opened_at).getTime() >= graceEnd) continue;                       // the lockout began after the grace period had already run out
    if (c.status === "completed") {
      const restored = c.applied_at ?? c.completed_at;
      if (c.checks?.policy_evidence && restored && at <= new Date(restored).getTime() + GRACE_PERIOD_DAYS * 86_400_000) return true;
      continue;
    }
    const until = c.status === "approved" ? c.approval_valid_until : c.expires_at;
    if (!until || new Date(until).getTime() <= at) continue;
    if (c.status === "approved") return true;
    const proof = await supabase.from("auth_session_proofs").select("pin_verified_at").eq("user_id", userId).gt("pin_verified_at", c.opened_at).limit(1);
    if (proof.error) throw new Error(`sign-in proof lookup failed: ${proof.error.message}`);
    if (!proof.data?.length) return true;
  }
  return false;
}
