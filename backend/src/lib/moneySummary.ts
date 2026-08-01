import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Notification Roadmap Phase 2.1 — MM-18 (weekly/monthly money summary) ──
//
// Runs once a month (scheduler.ts, 1st of the month) and reports on the
// calendar month that just ended, per user, from the ledger — the only
// source of truth for money movement (CLAUDE.md §14). No separate
// "digest batching" infrastructure: this reuses the same
// emit -> processPendingEvents -> notification pipeline every other event
// in the system goes through, it just runs on a monthly cadence instead of
// being triggered by a single business action.
//
// Dedup is by (userId, year, monthIndex) checked directly against the events
// table (same pattern as GS-33/RL-04 anniversaries) — protects against a
// crashed/retried run double-sending the same month's summary, independent
// of emitEvent()'s own transactionId-based idempotency (not applicable here,
// there's no transaction).
export async function runMonthlyMoneySummary(asOfDate?: string): Promise<{ success: boolean; errors: string[]; generated: number }> {
  const errors: string[] = [];
  let generated = 0;
  const now = asOfDate ? new Date(asOfDate) : new Date();

  const firstOfThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const firstOfPrevMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const monthIndex = firstOfPrevMonth.getUTCMonth();
  const year = firstOfPrevMonth.getUTCFullYear();
  const monthLabel = firstOfPrevMonth.toLocaleString("en-US", { month: "long", timeZone: "UTC" });

  const { data: accounts } = await supabase
    .from("accounts")
    .select("id, owner_id")
    .eq("owner_type", "user")
    .eq("account_status", "active");

  for (const account of accounts ?? []) {
    try {
      const { data: entries } = await supabase
        .from("ledger_entries")
        .select("entry_type, amount")
        .eq("account_id", account.id)
        .gte("created_at", firstOfPrevMonth.toISOString())
        .lt("created_at", firstOfThisMonth.toISOString());

      if (!entries || entries.length === 0) continue; // nothing moved this month — no summary worth sending

      let totalIn = 0;
      let totalOut = 0;
      for (const entry of entries) {
        if (entry.entry_type === "credit") totalIn += entry.amount ?? 0;
        else if (entry.entry_type === "debit") totalOut += entry.amount ?? 0;
      }

      const { data: alreadySent } = await supabase
        .from("events")
        .select("id")
        .eq("event_type", "money_summary_generated")
        .eq("aggregate_id", account.owner_id)
        .contains("payload", { monthIndex, year })
        .maybeSingle();
      if (alreadySent) continue;

      await emitEvent({
        eventType: "money_summary_generated",
        aggregateId: account.owner_id,
        aggregateType: "user",
        payload: { month: monthLabel, monthIndex, year, totalIn, totalOut, net: totalIn - totalOut },
        source: "money_summary",
      });
      generated++;
    } catch (err) {
      errors.push(`${account.owner_id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors, generated };
}
