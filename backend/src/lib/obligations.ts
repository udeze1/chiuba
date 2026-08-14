import { supabase } from "./supabase";
import { classifyContributionTiming } from "./groupCalendar";

// Obligation & Intent Intelligence (Phase 2). Reuses the existing, frozen
// group-savings fulfillment-timing model by IMPORT ONLY — groupCalendar.ts
// itself is never edited. classifyContributionTiming() is already generic
// ({dueDate, wasMissed, now} -> paid_early/paid_on_time/paid_late/recovered),
// so new obligation types call it directly rather than reimplementing timing
// logic.
export { classifyContributionTiming };
export type { ContributionTiming } from "./groupCalendar";

// ── Inferred recurring obligations (Tasks 16-22) ──────────────────────────
//
// INFERRED intent, never presented as DECLARED (user-stated) or as an
// OBSERVED FACT beyond "this pattern was seen N times." Only two obligation
// types are genuinely observable from existing metadata (confirmed via a
// live query against real transactions before writing this):
//   bill:  metadata.billType + metadata.customerId  — a stable, repeatable key
//   airtime/data: metadata.network + metadata.phone  — a stable, repeatable key
// Only `status='success'` transactions count — a reversed/failed bill
// payment was never actually fulfilled.

type RecurringOccurrence = { transactionId: string; amount: number; createdAt: string };
type RecurringCandidate = { userId: string; transactionType: string; patternKey: string; occurrences: RecurringOccurrence[] };

const MIN_OCCURRENCES = 3; // Decision #4 — real-data check (Task 16) found this doesn't yet fire for bills (sparse data) but does for airtime/data; kept as the statistically defensible minimum rather than lowered to fit today's thin dataset.
const MAX_COEFFICIENT_OF_VARIATION = 0.5;

async function findRecurringCandidates(): Promise<RecurringCandidate[]> {
  const groups = new Map<string, RecurringCandidate>();

  const { data: bills } = await supabase
    .from("transactions")
    .select("id, initiated_by, total_amount, created_at, metadata")
    .eq("transaction_type", "bill")
    .eq("status", "success")
    .not("initiated_by", "is", null);

  for (const tx of bills ?? []) {
    const metadata = tx.metadata as Record<string, unknown> | null;
    const billType = metadata?.billType as string | undefined;
    const customerId = metadata?.customerId as string | undefined;
    if (!billType || !customerId) continue;
    const patternKey = `bill:${billType}:${customerId}`;
    const key = `${tx.initiated_by}:${patternKey}`;
    if (!groups.has(key)) groups.set(key, { userId: tx.initiated_by as string, transactionType: "bill", patternKey, occurrences: [] });
    groups.get(key)!.occurrences.push({ transactionId: tx.id, amount: Number(tx.total_amount), createdAt: tx.created_at as string });
  }

  const { data: utilities } = await supabase
    .from("transactions")
    .select("id, initiated_by, transaction_type, total_amount, created_at, metadata")
    .in("transaction_type", ["airtime", "data"])
    .eq("status", "success")
    .not("initiated_by", "is", null);

  for (const tx of utilities ?? []) {
    const metadata = tx.metadata as Record<string, unknown> | null;
    const network = metadata?.network as string | undefined;
    const phone = metadata?.phone as string | undefined;
    if (!network || !phone) continue;
    const patternKey = `${tx.transaction_type}:${network}:${phone}`;
    const key = `${tx.initiated_by}:${patternKey}`;
    if (!groups.has(key)) groups.set(key, { userId: tx.initiated_by as string, transactionType: tx.transaction_type as string, patternKey, occurrences: [] });
    groups.get(key)!.occurrences.push({ transactionId: tx.id, amount: Number(tx.total_amount), createdAt: tx.created_at as string });
  }

  return [...groups.values()];
}

function computeIntervalStats(occurrences: RecurringOccurrence[]): { avgDays: number; varianceDays: number; cv: number } | null {
  if (occurrences.length < 2) return null;
  const sorted = [...occurrences].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const intervals: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    intervals.push((new Date(sorted[i].createdAt).getTime() - new Date(sorted[i - 1].createdAt).getTime()) / 86400000);
  }
  const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length;
  const variance = intervals.reduce((s, v) => s + (v - avg) ** 2, 0) / intervals.length;
  const stddev = Math.sqrt(variance);
  const cv = avg > 0 ? stddev / avg : Infinity;
  return { avgDays: avg, varianceDays: variance, cv };
}

// Nightly batch (scheduler: recurring_obligation_detection, 2:15am WAT).
export async function detectRecurringObligations(): Promise<{ success: boolean; errors: string[]; detected: number }> {
  const candidates = await findRecurringCandidates();
  const errors: string[] = [];
  let detected = 0;

  for (const candidate of candidates) {
    if (candidate.occurrences.length < MIN_OCCURRENCES) continue;
    const stats = computeIntervalStats(candidate.occurrences);
    if (!stats || stats.cv >= MAX_COEFFICIENT_OF_VARIATION) continue; // too irregular to surface as a real pattern

    const sorted = [...candidate.occurrences].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const avgAmount = candidate.occurrences.reduce((s, o) => s + o.amount, 0) / candidate.occurrences.length;
    const nextExpected = new Date(new Date(last.createdAt).getTime() + stats.avgDays * 86400000);
    const confidence = candidate.occurrences.length >= 6 ? "high" : candidate.occurrences.length >= 4 ? "moderate" : "low";

    try {
      const { data: obligation, error } = await supabase
        .from("inferred_recurring_obligations")
        .upsert(
          {
            user_id: candidate.userId,
            transaction_type: candidate.transactionType,
            pattern_key: candidate.patternKey,
            first_observed_at: first.createdAt,
            last_observed_at: last.createdAt,
            occurrence_count: candidate.occurrences.length,
            avg_interval_days: stats.avgDays,
            interval_variance_days: stats.varianceDays,
            expected_amount_avg: avgAmount,
            next_expected_date: nextExpected.toISOString().slice(0, 10),
            confidence,
            status: "active",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,pattern_key" }
        )
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      detected++;

      // Fulfillment timing per occurrence (from the 2nd onward — the 1st has
      // no prior occurrence to derive an expected date from), using the
      // rolling "previous occurrence + avg interval" as the due date, via
      // the imported, unmodified group-savings timing classifier.
      for (let i = 1; i < sorted.length; i++) {
        const expectedDate = new Date(new Date(sorted[i - 1].createdAt).getTime() + stats.avgDays * 86400000);
        const timing = classifyContributionTiming({ dueDate: expectedDate, wasMissed: false, now: new Date(sorted[i].createdAt) });
        const amountVariancePct = avgAmount > 0 ? ((sorted[i].amount - avgAmount) / avgAmount) * 100 : null;

        await supabase.from("inferred_obligation_fulfillments").upsert(
          {
            obligation_id: obligation.id,
            transaction_id: sorted[i].transactionId,
            expected_date: expectedDate.toISOString().slice(0, 10),
            actual_date: sorted[i].createdAt,
            timing_classification: timing,
            amount_variance_pct: amountVariancePct,
          },
          { onConflict: "transaction_id" }
        );
      }
    } catch (err) {
      errors.push(`${candidate.userId}/${candidate.patternKey}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors, detected };
}
