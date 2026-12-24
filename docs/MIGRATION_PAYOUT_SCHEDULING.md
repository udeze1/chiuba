# CHiUBA Migration — Payout Scheduling & Cold-Start Ranking

> **SUPERSEDED (2026-10-28) for how the migrated rotation is ordered.** This document describes the
> earlier design, in which the members still to be paid were re-ranked by trust at activation, with
> `joined_at` (link order) deciding a cold-start cohort. That is no longer how it works:
> the **leader's agreed order is the initial migrated rotation** (`lib/migrationActivationPlan.ts`),
> nothing in a migration influences trust or later rotations (`lib/migrationTrustBoundary.ts`), the tie-break
> is a reproducible draw rather than `joined_at` (`lib/payoutDraw.ts`), and a later rotation is ranked on the
> latest Chiuba data (`lib/groupRenewal.ts`). See `docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md`.
> The rest of this document is kept as history.

**Status: draft, pending approval.** Traced against the actual production
ranking implementation. No new ranking algorithm is proposed anywhere in
this document — that is a hard constraint, not a preference.

## 1. The existing ranking engine (unmodified, reused as-is)

`rankPayoutOrder(groupId)` (`rules.ts:695-735`) reads, per active member:

```
groupBehaviorScore        ← group_behavior_metrics.group_behavior_score (lifetime)
contributionConsistency   ← group_members.total_contributions_made / (made+missed),
                             defaults to 0.5 if no attempts yet
completedContributionHistory ← group_members.total_contributions_made
trustBand                 ← scoreToBand(trust_engine.chiuba_trust_score ?? 0)
earliestTiebreakMs        ← group_members.joined_at
```

and hands them to `rankByCriteria()`/`payoutRankCriteria()`
(`payoutRanking.ts:29-68`), a single, shared, deterministic
lexicographic-comparator sort — **the one and only payout-ranking
implementation in the codebase**, also used by early-payout promotion in
`payoutEngine.ts`. Priority order, exactly as coded:

```
1. groupBehaviorScore          (desc — higher wins)
2. contributionConsistency     (desc)
3. completedContributionHistory (desc)
4. trustBand → TRUST_BAND_RANK (desc — emerging=0 ... elder=4)
5. earliestTiebreakMs = joined_at (asc — earlier wins)
```

Trust is the **4th of 5** inputs — confirmed by the file's own header
comment: *"Trust Band [is] deliberately last before the final tie-break —
it only ever matters once everything else is tied"*
(`payoutRanking.ts:45-46`). There is no `if trustScore < X, block/reorder`
logic anywhere in `rankPayoutOrder()` — Trust is never a hard payout gate,
only one ranking input among five.

## 2. What happens for 10 simultaneously-onboarded, cold-start migrated members

Traced input-by-input:

| Criterion | Cold-start source | Value for every fresh migrated member |
|---|---|---|
| groupBehaviorScore | No `group_behavior_metrics` row exists yet | `0` — **tied** |
| contributionConsistency | `total_contributions_made=0, total_contributions_missed=0` on the fresh row | `0.5` neutral default — **tied** |
| completedContributionHistory | `total_contributions_made=0` | `0` — **tied** |
| trustBand | No `trust_engine` row yet → `scoreToBand(0)` = `"emerging"` | `TRUST_BAND_RANK.emerging=0` — **tied** |
| earliestTiebreakMs | `group_members.joined_at` | **The only value that can differ** |

**Conclusion: for a cold-start migrated cohort, `joined_at` — the order
members were inserted/linked during migration — is the sole effective
determinant of who gets which remaining slot.** This is deterministic (a
plain array-comparator sort, never random), but it is not meritocratic for
this specific cohort — it reflects onboarding/linking order, not real trust
or behavior. This is not a bug in the algorithm; the algorithm is doing
exactly its documented job (tie-break on time once everything else ties).
It is a real, nameable characteristic of applying an unmodified engine to
a cohort that starts uniformly cold.

## 3. The mandatory implementation requirement this creates

Traced `join_group_atomic` (`20260813_group_savings_mvp_atomic_operations.sql:71-72`):
`joined_at=NOW()` is evaluated **inline, per RPC call** — each real join is
its own transaction, so 10 sequential real joins naturally get 10 distinct,
monotonically increasing timestamps.

**The migration member-linking implementation (Phase 4) must preserve this
property.** If it ever bulk-inserts multiple `group_members` rows in a
single multi-row `INSERT` with a `joined_at` value computed once in
application code, all rows in that batch get an **identical** timestamp —
collapsing the only working tie-breaker for the entire cohort simultaneously.
In that exact case, `rankPayoutOrder()`'s `group_members` query
(`rules.ts:696-700`) has **no explicit `.order()` clause**, so the sort's
final fallback (JS's stable `Array.prototype.sort` preserving input order)
depends on whatever order an unordered Postgres/PostgREST query happens to
return — not guaranteed deterministic without an explicit `ORDER BY`.

**Required implementation constraint:** member-linking must either (a)
insert members one at a time, reusing `join_group_atomic`'s exact
per-call-`NOW()` pattern (simplest, reuses an existing primitive, no new
risk), or (b) if bulk-inserting for efficiency, explicitly assign strictly
increasing synthetic `joined_at` offsets rather than relying on a shared
`NOW()`. Option (a) is recommended — it introduces no new pattern at all.

## 4. The exclusion pre-filter (the one narrow integration point)

Already-paid members (`claimed_payout_received=true`) must never enter
`rankPayoutOrder()`'s input array at all. This is implemented as a
**pre-filter in front of the existing function** — not a new parameter deep
inside it, not a new algorithm. The function's own sort logic ranks only
whatever candidate list it's given; removing 2 of 10 candidates before
calling it requires no change to `rankByCriteria`/`payoutRankCriteria`
whatsoever. Their preserved historical `payout_position` and
`payout_collected=true` are written directly, outside the ranking call.

## 5. Confirmed properties (all traced, none assumed)

- **Every member eventually receives exactly one payout, regardless of
  starting Trust.** `generateCycleSchedule()` (`groupCycles.ts:62-90`)
  writes exactly one `payout_recipient_user_id` per `cycle_number` for
  `1..totalCyclesPlanned`, and `total_cycles_planned=max_members` — "one
  full rotation = one payout per member" (`20260718f_...sql:184` comment).
  `rankPayoutOrder()` returns exactly one `position` per active member
  (`rules.ts:734`, `idx+1`, unconditional). Trust affects **which** cycle,
  never **whether**.
- **Future cycles stop being cold-start automatically, with zero
  migration-specific logic.** `triggerTrust()`/`triggerGroupBehavior()`
  fire on real contribution/payout events exactly as for any group. Because
  `rankPayoutOrder()` is only ever called **once**, at activation, "cold
  start" is a one-time, activation-only concern for the *initial* schedule —
  it does not recur.
- **No second ranking algorithm is proposed or needed.** Everything above
  is achieved by (a) a pre-filter before the existing call, (b) two fields
  written directly for already-paid members, and (c) a discipline
  requirement on how rows are inserted — never a change to
  `rankByCriteria`/`payoutRankCriteria`'s logic.

## 6. Edge cases (all traced, none assumed safe)

| Case | Verified outcome |
|---|---|
| 1 remaining payout | Trivial singleton ranking, no real decision |
| 2 remaining payouts | Same 5-criterion chain, `joined_at` decides, deterministic |
| Group halfway complete | No different — both the payout formula (`MIGRATION_EMERGENCY_FUND.md`) and the ranking engine are position-independent |
| Group almost complete | Same as "1 remaining" |
| Already-paid members | **Must** be excluded from the ranking input array — §4, the single most safety-critical piece |
| Tied Trust scores | Resolved by the next criterion down the chain — no special handling needed, this is the lexicographic design's purpose |
| Tied behavioral scores | Same |
| Identical join timestamps | **Real risk if member-linking is implemented carelessly** — §3, the one genuine implementation-discipline requirement |
| Disputed migration history | Resolved entirely at the checkpoint level (`MIGRATION_STATE_MACHINE.md` §2) — a disputed member never reaches `rankPayoutOrder()` until the dispute is resolved |
