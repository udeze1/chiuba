import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 1.4 — SR-10 (security setup incomplete) ──────
//
// The one genuinely load-bearing gap this checks is pin_set = false — the
// PIN doubles as this app's real Supabase Auth password (see auth.ts's
// change-pin comment), so a user who never finished setting one can't fully
// use the app, not just "hasn't opted into a convenience feature." Biometric
// (SR-15, opt-in) and phone re-verification (IG-04, separate feature) are
// deliberately NOT part of this check — declining an optional feature isn't
// "incomplete security setup," and folding them in here would nag users for
// preferences they've legitimately chosen.
//
// No natural one-time trigger date exists for "still hasn't set a PIN" (unlike
// GS-26/35/36/37's due-date-driven reminders), so this job needs its own
// dedup guard instead of relying on emitEvent()'s transactionId-based
// idempotency (which only applies when a transactionId is given — there
// isn't one here). Guard: skip anyone reminded in the last 30 days, checked
// directly against notifications.event_type (the canonical id, e.g. "SR-10",
// per notificationDecisionEngine.ts's insert shape).
const REMINDER_COOLDOWN_DAYS = 30;
const GRACE_PERIOD_DAYS = 7; // give a brand-new user a week before nagging

export async function runSecuritySetupReminders(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const cooldownCutoff = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000).toISOString();
  const graceCutoff = new Date(Date.now() - GRACE_PERIOD_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: incompleteUsers } = await supabase
    .from("profiles")
    .select("user_id, created_at")
    .eq("onboarding_completed", true)
    .eq("pin_set", false)
    .lt("created_at", graceCutoff);

  for (const user of incompleteUsers ?? []) {
    try {
      const { data: recentReminder } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", user.user_id)
        .eq("event_type", "SR-10")
        .gte("created_at", cooldownCutoff)
        .limit(1)
        .maybeSingle();

      if (recentReminder) continue;

      await emitEvent({
        eventType: "security_setup_incomplete",
        aggregateId: user.user_id,
        aggregateType: "user",
        payload: {},
        source: "securitySetup",
      });
    } catch (err) {
      errors.push(`${user.user_id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
