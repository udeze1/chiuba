import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 1.7 — RL-03 (dormant account re-engagement) ──
//
// "Dormant" = no login in DORMANCY_DAYS, falling back to account creation
// date for a user who has literally never logged in again since signup
// (last_login_at is only ever set by /auth/login — never at account
// creation, confirmed against auth.ts). 30 days is a tunable default, not a
// fixed product commitment — reasonable for a daily-money-utility app where
// regular use is the expected pattern.
//
// Same class of dedup problem as SR-10 (security setup): "hasn't logged in"
// is a persisting state with no natural one-time trigger date, so this job
// needs its own cooldown guard rather than relying on emitEvent()'s
// transactionId-based idempotency (not applicable here — no transactionId).
const DORMANCY_DAYS = 30;
const REMINDER_COOLDOWN_DAYS = 30; // don't re-nudge a still-dormant user more than once a month

export async function runDormantAccountReengagement(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const dormancyCutoff = new Date(Date.now() - DORMANCY_DAYS * 24 * 3600 * 1000).toISOString();
  const cooldownCutoff = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: dormantUsers } = await supabase
    .from("users")
    .select("id")
    .or(`last_login_at.lt.${dormancyCutoff},and(last_login_at.is.null,created_at.lt.${dormancyCutoff})`);

  for (const user of dormantUsers ?? []) {
    try {
      const { data: recentReminder } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", user.id)
        .eq("event_type", "RL-03")
        .gte("created_at", cooldownCutoff)
        .limit(1)
        .maybeSingle();

      if (recentReminder) continue;

      await emitEvent({
        eventType: "account_reengagement_nudge",
        aggregateId: user.id,
        aggregateType: "user",
        payload: {},
        source: "reengagement",
      });
    } catch (err) {
      errors.push(`${user.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
