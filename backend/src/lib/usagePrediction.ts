import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 2.2 — MM-17 (airtime/data predicted to run
// low) ──
//
// Heuristic prediction, not a trained model: average the gaps between a
// user's own last several airtime/data purchases (transactions table,
// transaction_type in ('airtime','data')), and nudge once that average
// interval has almost re-elapsed since their most recent one. Bounded on
// both sides:
//   - an average interval that's too short (same-day repeat top-ups) isn't a
//     real recurring cadence to predict from
//   - a gap stretched far past the average means their usage pattern has
//     already changed — predicting off a stale baseline would be wrong more
//     often than right
const MIN_PURCHASES_FOR_PATTERN = 3;
const MIN_AVG_INTERVAL_DAYS = 2;
const APPROACHING_THRESHOLD = 0.85; // nudge once 85% of the average interval has elapsed
const STALE_THRESHOLD = 1.5;        // beyond 150% of average, the pattern no longer applies
const REMINDER_COOLDOWN_DAYS = 14;  // don't re-nudge the same user more than once per cycle

export async function runUsagePrediction(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();

  const { data: purchases } = await supabase
    .from("transactions")
    .select("initiated_by, created_at")
    .in("transaction_type", ["airtime", "data"])
    .eq("status", "success")
    .order("created_at", { ascending: true });

  const byUser = new Map<string, Date[]>();
  for (const tx of purchases ?? []) {
    if (!tx.initiated_by) continue;
    const list = byUser.get(tx.initiated_by) ?? [];
    list.push(new Date(tx.created_at));
    byUser.set(tx.initiated_by, list);
  }

  for (const [userId, dates] of byUser) {
    try {
      if (dates.length < MIN_PURCHASES_FOR_PATTERN) continue;

      const intervalsMs: number[] = [];
      for (let i = 1; i < dates.length; i++) {
        intervalsMs.push(dates[i].getTime() - dates[i - 1].getTime());
      }
      const avgMs = intervalsMs.reduce((a, b) => a + b, 0) / intervalsMs.length;
      const avgDays = avgMs / (24 * 60 * 60 * 1000);
      if (avgDays < MIN_AVG_INTERVAL_DAYS) continue;

      const lastPurchase = dates[dates.length - 1];
      const daysSinceLast = (now.getTime() - lastPurchase.getTime()) / (24 * 60 * 60 * 1000);
      if (daysSinceLast < avgDays * APPROACHING_THRESHOLD || daysSinceLast > avgDays * STALE_THRESHOLD) continue;

      const cooldownCutoff = new Date(now.getTime() - REMINDER_COOLDOWN_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const { data: recentReminder } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", userId)
        .eq("event_type", "MM-17")
        .gte("created_at", cooldownCutoff)
        .limit(1)
        .maybeSingle();
      if (recentReminder) continue;

      await emitEvent({
        eventType: "utility_low_balance_predicted",
        aggregateId: userId,
        aggregateType: "user",
        payload: { avgIntervalDays: Math.round(avgDays), daysSinceLast: Math.round(daysSinceLast) },
        source: "usagePrediction",
      });
    } catch (err) {
      errors.push(`${userId}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
