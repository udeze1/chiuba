import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { eachPage, readAll, chunk } from "./pagedRead";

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
// Reads every active user account a page at a time and the month's ledger entries for 100
// accounts per query (it used to read all accounts in one unpaged select, which stops at
// 1,000 rows, and then queried the ledger once per account). `opts.ownerIds` limits the run
// to those users.
export async function runMonthlyMoneySummary(asOfDate?: string, opts: { ownerIds?: string[] } = {}): Promise<{ success: boolean; errors: string[]; generated: number }> {
  const errors: string[] = [];
  let generated = 0;
  const now = asOfDate ? new Date(asOfDate) : new Date();

  const firstOfThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const firstOfPrevMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const monthIndex = firstOfPrevMonth.getUTCMonth();
  const year = firstOfPrevMonth.getUTCFullYear();
  const monthLabel = firstOfPrevMonth.toLocaleString("en-US", { month: "long", timeZone: "UTC" });

  await eachPage<{ id: string; owner_id: string }>(
    (from, to) => {
      let q = supabase
        .from("accounts")
        .select("id, owner_id")
        .eq("owner_type", "user")
        .eq("account_status", "active")
        .order("id")
        .range(from, to);
      if (opts.ownerIds) q = q.in("owner_id", opts.ownerIds);
      return q;
    },
    async (accounts) => {
      for (const group of chunk(accounts, 100)) {
        // One month of ledger entries for these 100 accounts, summed per account.
        const entries = await readAll<{ account_id: string; entry_type: string; amount: number | null }>((from, to) =>
          supabase.from("ledger_entries").select("account_id, entry_type, amount")
            .in("account_id", group.map((a) => a.id))
            .gte("created_at", firstOfPrevMonth.toISOString())
            .lt("created_at", firstOfThisMonth.toISOString())
            .order("id").range(from, to));
        const totals = new Map<string, { totalIn: number; totalOut: number }>();
        for (const e of entries) {
          const t = totals.get(e.account_id) ?? { totalIn: 0, totalOut: 0 };
          if (e.entry_type === "credit") t.totalIn += e.amount ?? 0;
          else if (e.entry_type === "debit") t.totalOut += e.amount ?? 0;
          totals.set(e.account_id, t);
        }

        // Which of these owners were already sent this month's summary (one query).
        const active = group.filter((a) => totals.has(a.id));
        if (active.length === 0) continue; // nothing moved this month for any of them
        const { data: sent, error: sentErr } = await supabase
          .from("events").select("aggregate_id")
          .eq("event_type", "money_summary_generated")
          .in("aggregate_id", active.map((a) => a.owner_id))
          .contains("payload", { monthIndex, year });
        if (sentErr) throw new Error("Could not check sent summaries: " + sentErr.message);
        const alreadySent = new Set((sent ?? []).map((r) => r.aggregate_id as string));

        for (const account of active) {
          try {
            if (alreadySent.has(account.owner_id)) continue;
            const { totalIn, totalOut } = totals.get(account.id)!;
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
      }
    },
  );

  return { success: errors.length === 0, errors, generated };
}
