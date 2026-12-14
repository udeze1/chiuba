import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { eachPage, chunk } from "./pagedRead";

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

// Scans every dormant user a page at a time (a bare select stops at 1,000 rows, so users
// beyond the first thousand were never nudged), and checks the cooldown for a whole page
// in one query instead of one query per user. `opts.userIds` limits the scan to those users.
export async function runDormantAccountReengagement(opts: { userIds?: string[] } = {}): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const dormancyCutoff = new Date(Date.now() - DORMANCY_DAYS * 24 * 3600 * 1000).toISOString();
  const cooldownCutoff = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000).toISOString();

  await eachPage<{ id: string }>(
    (from, to) => {
      let q = supabase
        .from("users")
        .select("id")
        .or(`last_login_at.lt.${dormancyCutoff},and(last_login_at.is.null,created_at.lt.${dormancyCutoff})`)
        .order("id")
        .range(from, to);
      if (opts.userIds) q = q.in("id", opts.userIds);
      return q;
    },
    async (dormantUsers) => {
      // Who was already nudged inside the cooldown, for this whole page.
      const alreadyNudged = new Set<string>();
      for (const ids of chunk(dormantUsers.map((u) => u.id), 100)) {
        const { data, error } = await supabase
          .from("notifications")
          .select("user_id")
          .eq("event_type", "RL-03")
          .gte("created_at", cooldownCutoff)
          .in("user_id", ids);
        if (error) throw new Error("Could not check re-engagement cooldowns: " + error.message);
        for (const r of data ?? []) alreadyNudged.add(r.user_id as string);
      }

      for (const user of dormantUsers) {
        try {
          if (alreadyNudged.has(user.id)) continue;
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
    },
  );

  return { success: errors.length === 0, errors };
}
