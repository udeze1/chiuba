import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 2.4 — RL-02 (KYC-incomplete gentle reminder) ──
//
// "Incomplete" = onboarded but never submitted KYC at all (kyc_status still
// its default 'pending', kyc_tier still 0) — auth.ts's real KYC lifecycle
// moves a submitted user to 'sanctions_review' immediately, so 'pending'
// specifically means "never even started," not "waiting on a decision."
// A user mid-review or already rejected isn't nagged here — kyc_rejected
// (IG-03) already tells a rejected user what to do next.
//
// Same class of "persisting state, no natural one-time trigger date" problem
// as SR-10 (security setup) — needs its own cooldown guard rather than
// emitEvent()'s transactionId-based idempotency.
const REMINDER_COOLDOWN_DAYS = 30;
const GRACE_PERIOD_DAYS = 3; // KYC gates core value (transfers, group savings) — a shorter grace than SR-10's PIN nudge is warranted

export async function runKycIncompleteReminders(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const cooldownCutoff = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000).toISOString();
  const graceCutoff = new Date(Date.now() - GRACE_PERIOD_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: incompleteUsers } = await supabase
    .from("profiles")
    .select("user_id, created_at")
    .eq("onboarding_completed", true)
    .eq("kyc_status", "pending")
    .eq("kyc_tier", 0)
    .lt("created_at", graceCutoff);

  for (const user of incompleteUsers ?? []) {
    try {
      const { data: recentReminder } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", user.user_id)
        .eq("event_type", "RL-02")
        .gte("created_at", cooldownCutoff)
        .limit(1)
        .maybeSingle();

      if (recentReminder) continue;

      await emitEvent({
        eventType: "kyc_incomplete_reminder",
        aggregateId: user.user_id,
        aggregateType: "user",
        payload: {},
        source: "kycReminder",
      });
    } catch (err) {
      errors.push(`${user.user_id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
