# Obligation & Intent Intelligence — Methodology (Phase 2, built 2026-08-12)

Strictly separates three kinds of intelligence — never conflated:

| Kind | Table | Meaning |
|---|---|---|
| **Observed fact** | `group_cycle_contributions` (existing, frozen, reused as-is) | What actually happened — a real, timestamped, timing-classified contribution |
| **Inferred intent** | `inferred_recurring_obligations` / `inferred_obligation_fulfillments` | What the system reasonably believes, from observed regularity, the user is likely to do again |
| **Declared intent** | `declared_intents` (schema stub, unwired) | What the user explicitly states — does not exist as a real feature yet, reserved only |

## Reuse, not rebuild

`backend/src/lib/obligations.ts` imports `classifyContributionTiming()` from `groupCalendar.ts` — the frozen group-savings timing classifier — rather than reimplementing early/on-time/late/recovered logic. `groupCalendar.ts` itself has zero lines changed (confirmed via `git diff`).

## Detection methodology

Only two obligation types are genuinely observable from data this system already has (confirmed by live query before building): bills (`metadata.billType` + `metadata.customerId`) and airtime/data (`metadata.network` + `metadata.phone`). A pattern is only surfaced once it has **≥3 `status='success'` occurrences** (a reversed or failed payment was never actually fulfilled — filtered out) **with a coefficient of variation on interval spacing below 0.5** (irregular gaps are never surfaced as a "pattern"). These thresholds are explicitly tunable constants, not hard science — flagged in the approved task map as Decision #4.

**Real-data finding (Task 16 investigation, live-queried before building):** bill recurrence in this database is currently too sparse to cross the 3-occurrence threshold (best real candidate: 2 occurrences). Airtime/data recurrence is not — two real phone numbers already exceed the threshold. The detector is correctly conservative, not broken; it will begin surfacing bill patterns organically as real user volume grows.

## Fulfillment timing

For each occurrence after the first, the "due date" is the previous occurrence's timestamp plus the pattern's average interval — fed into the same `classifyContributionTiming()` used for group contributions, so an inferred obligation's fulfillment history uses the identical vocabulary (`paid_early`/`paid_on_time`/`paid_late`/`recovered`) as the observed-fact case.

## Scope discipline

No speculative obligation types were built (e.g. "school fees," "groceries") — CHiUBA cannot reliably observe these from existing transaction metadata, so no table or detector was created for them, per the explicit "do not implement speculative obligations" constraint.
