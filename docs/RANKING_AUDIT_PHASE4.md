# Phase 4 — Ranking and payout-priority audit (2026-10-30)

**Audit only.** No code, schema, formula, payout order, trust score, policy or switch was changed. All database reads were read-only against Chiuba-dev (`pjvspgmciblnmmulkena`); no production access. Evidence is source code (file and approximate line), live catalog/data queries and existing tests; intended behaviour was not inferred from names or comments, and where a comment disagrees with code, the code is reported.

## 1. Architecture: who decides what

```
member behaviour & contributions
   │  (group_members counters: total_contributions_made / _missed, consecutive_on_time — incremented in
   │   routes/groups.ts + groupCycles.ts; 'missed' is only ever incremented, never decremented)
   ▼
STORED SCORES (recomputed on events and nightly; history tables append a row per computation)
   ├─ trust_engine (30_day window, 1 row per user)  ← lib/trust.ts      → chiuba_trust_score, early_payout flag
   └─ group_behavior_metrics (lifetime + 30_day)    ← lib/groupBehavior.ts → group_behavior_score
   ▼
RULE ENGINE (lib/rules.ts) — the only decision layer; scores are inputs, never decisions
   ├─ rankPayoutOrder(groupId) ........ ONE ranking function with 3 jobs:
   │       (a) the base payout schedule at ACTIVATION (routes/groups.ts activate → group_members.payout_position + group_cycles)
   │       (b) the SUCCESSOR when a leader leaves or is removed (routes/groups.ts leave, lib/groupMembership.ts)
   │       (c) (dev simulation only)
   ├─ enforceRules("early_payout") .... HARD ELIGIBILITY gate for promotion (trust, violations, group health, in-group record)
   └─ enforceRules("group_lead_transfer") ... gate on who may become leader (EF debt, leadership limit)
   ▼
PAYOUT ENGINE (lib/payoutEngine.ts, daily) — pays the group_cycles row for the current cycle
   ├─ normal: the scheduled recipient is paid in their own slot
   ├─ promotion-on-default: if the scheduled recipient has total_contributions_missed > 0 → rankEarlyPayoutCandidates() picks a
   │       better-ranked ELIGIBLE later member and the two swap slots (promoteEarlyPayoutCandidate); reason stored on the payout transaction
   └─ Paid Early Access: rankPaidEarlyAccessCandidates() — OFF (ENABLE_PAID_EARLY_ACCESS = false), no money flow wired
```

Ranking does **not** directly decide who is paid each cycle. It decides (1) the initial schedule once at activation, (2) a one-cycle swap when a scheduled recipient has a recorded miss, (3) who becomes leader. The schedule is then stored (`group_cycles.payout_recipient_user_id`) and the engine follows the stored schedule. No admin route reorders payouts (checked `routes/admin.ts`); the only writers of `payout_recipient_user_id` are activation/schedule generation and the promotion swap.

## 2. Every ranking mechanism

One shared engine, `lib/payoutRanking.ts`: **lexicographic**, no weights. Order of criteria (first that differs decides):
1. `group_behavior_score` (desc) — stored lifetime GBM score
2. `contributionConsistency` (desc) — **measured differently per caller (see below)**
3. `completedContributionHistory` = `group_members.total_contributions_made` in this group (desc)
4. Trust band rank (desc): emerging 0, known 1, trusted 2, respected 3, elder 4 — from `scoreToBand(trust_engine.chiuba_trust_score)`
5–6. Tie-break (asc), exactly one of: the SHA-256 draw key (two 48-bit values) or, for Paid Early Access only, earliest payment time

| Caller | Where | contributionConsistency | Final tie-break | Eligibility gate before ranking |
|---|---|---|---|---|
| Base schedule at activation; leader succession | `rules.ts rankPayoutOrder` | **lifetime ratio in this group** made/(made+missed); **0.5 if no history** | seeded draw | none (every active member ranks); migrated group rotation 1 excludes members the leader marked already paid |
| Promotion-on-default | `payoutEngine.ts rankEarlyPayoutCandidates` | **current streak** `consecutive_on_time` (a count; 0 if none) | seeded draw (same seed) | `enforceRules("early_payout")` per candidate |
| Paid Early Access (disabled) | `rankPaidEarlyAccessCandidates` | **current streak** | earliest `paid_at` | **none** — only "has a payment row" |

Score formulas (stored, not recomputed at rank time):
- **Trust** (`trust.ts`): behavioural 65% (success ratio .25, consistency .20, recency-weighted .20, recovery .15, streak/10 .10, frequency/2 .10, × circle multiplier) + capacity 35% (capacity .40, cashflow stability .30, inflow rhythm .20, max lump sum/100k .10) + cross-context bonus (0/.05/.10); × confidence (0.15–0.90 by signals and age); minus a one-time Emergency Fund debt penalty; velocity cap +0.10 per run, max drop 0.08; **maturity cap by account age** (<30d 0.12, <90d 0.24, <180d 0.40, <365d 0.55, <730d 0.70, else 1.0); recovery cap 0.05. Bands: <.20 emerging, <.40 known, <.60 trusted, <.80 respected, else elder.
- **Group Behaviour** (`groupBehavior.ts`): 0.35 × commitment (timing .40 [cross-group ratio ×.70 + best streak/10 ×.30], circle completion .35, renewal .25) + 0.20 × cross-group consistency + 0.15 × social capital (**leader role +0.10 each, groups organised +0.15 each**) + 0.10 × (1 − share of early positions held) + 0.05 × average peer trust − Emergency Fund debt penalty.
- **Persistence:** both are stored (`trust_engine`, `group_behavior_metrics`), with append-only history (`trust_engine_history`, `group_behavior_metrics_history`, each with `computed_at`). Rank positions are stored; the ranking itself is recomputed from the stored scores each time and not saved.

Hosted facts (Chiuba-dev, read-only): trust has only the `30_day` window and one row per user (so the rank query's lack of a window filter is currently harmless); 2,922 of 3,033 users are band *emerging*; **0 users have `early_payout = true`**; of 432 members in forming/active groups, **177 have no trust row and 299 have no lifetime behaviour row** (both default to 0).

## 3. Payout ordering vs early payout vs leadership succession

| | Initial payout order | Early payout (promotion) | Leader succession |
|---|---|---|---|
| Function | `rankPayoutOrder` | `rankEarlyPayoutCandidates` | `rankPayoutOrder` then first who passes `group_lead_transfer` |
| When | once, at activation | daily, only when scheduled recipient has missed > 0 | on leave / removal |
| Pool | all active members (minus migrated-paid) | active, unpaid members with a later slot, who pass the early-payout rule | all active members (paid ones included), minus migrated-paid in rotation 1 |
| Trust requirement | **none** | **hard**: stored `early_payout` flag (band ≥ Trusted), no severe violation/recovery, group health ≥ 60, ≥ 2 made and 0 missed in this group | none for rank; gate is EF debt and leadership limit |
| Consistency measure | ratio (0.5 neutral) | streak | ratio (0.5 neutral) |
| Recorded | positions on `group_members`/`group_cycles` | swap on `group_cycles`; reason in the payout events' payload (not transaction metadata) | new leader row; no record of the ranking |

Trust is therefore a **hard requirement for promotion**, only the 4th ranking criterion everywhere (a tiebreaker after behaviour, consistency and history), and **absent from base ordering and succession as a gate**. Ranking cannot override the trust gate for promotion (the gate runs first), but ranking can place a barely-Trusted candidate ahead of an Elder if the earlier criteria favour them.

## 4. Tie-break (SHA-256) and reproducibility

`lib/payoutDraw.ts`: key = SHA-256 of `"payout-draw:<groupId>:rotation-<n>|<memberUserId>"`, split into two 48-bit integers, lower sorts first. Properties verified in code and `ranking-tiebreak.isolated.test.ts`: reproducible by anyone holding the ids; independent of join/accept/approve time; different per rotation and per group; total (no ties); used only when criteria 1–4 tie; ids are server-generated, so a leader or member cannot choose them. Remaining ways to influence it: none inside a group; a creator can only influence timing (when to activate) and group creation (limited by the two-group cap). It cannot favour a particular member by design; it is "random but fixed" per group/rotation. In practice it decides very often on Chiuba-dev because most members have default (0) scores and no history.

## 5. Inconsistencies, loopholes, fairness risks (evidence-based)

1. **Two definitions of "consistency"** — the same person can rank differently at activation vs promotion (ratio vs streak; fresh members 0.5 vs 0). Already characterised by `ranking-measure-divergence.isolated.test.ts` (audit item N7); behaviour pinned, not endorsed.
2. **A missed contribution is permanent in the promotion trigger.** `total_contributions_missed` is only incremented (`groupCycles.ts`), and both the trigger (`> 0`) and the early-payout eligibility (`missed > 0` blocks) read that lifetime counter. The comment says "currently has a missed contribution"; the code means "has ever missed in this group". Whether a later catch-up should clear it is a policy question.
3. **No trust gate on the first slots.** Early *promotion* needs Trusted+, but the initial schedule (including position 1) needs none; a brand-new low-trust member can legitimately be paid first when everything ties and the draw favours them. (Mitigations: Emergency Fund, removal after 2 consecutive misses, debt penalties. The activation composition rule is NOT active: see the correction in RANKING_AUDIT_PHASE4B.md section 0.)
4. **Trust needs account age.** Trusted (≥ 0.40) is unreachable before about 91 days and realistically ~181+ days because of the maturity cap, so early payout is effectively unavailable to newer accounts — consistent with design but worth knowing; today nobody on Chiuba-dev holds the flag.
5. **Missing-data defaults differ.** No behaviour row → 0 (worse than a neutral member); no in-group history → 0.5. 177/432 live members lack a trust row and 299 lack a behaviour row, so many cohorts fall straight to the draw, and a member whose score row happens to exist outranks one whose row does not, regardless of merit.
6. **Structural leader advantage.** Behaviour score adds +0.10 per leader role and +0.15 per group organised (×0.15 weight), so the leader/creator tends to rank first among otherwise equal members once their stored score refreshes; the leader also chooses the activation moment.
7. **Early-position feedback loop.** Behaviour score subtracts for having held early positions (`positionSignal`), so past early payees rank lower next time; an intentional anti-seeking term, but it couples today's order to previous rotations.
8. **Succession reuses payout ranking.** The best payout rank becomes leader, with no trust or tenure requirement beyond the Emergency Fund and leadership-limit gate; in a migrated group's first rotation, members the leader marked already-paid are excluded from succession as a side effect of sharing the function.
9. **Promotion ignores Emergency Fund debt as an eligibility test.** Debt affects the scores (permanent penalties) but `early_payout` does not check outstanding debt directly; a member with debt can still be promoted if their band survives.
10. **Paid Early Access path has no eligibility gate** (disabled today; would need one before it is ever enabled).
11. **Ranking inputs are live, not frozen.** Activation, promotion and succession all read current scores and counters; the same function at a different moment can give a different order.
12. Related, not ranking: the earlier P0 on a removed member's future payout slot remains a payout-order dependency.

## 6. Auditability

Retained: final positions (`group_members.payout_position`, `position_assigned_at`; `position_assigned_by` is null for system ranking), the full schedule (`group_cycles`), a promotion's `originalScheduledUserId` and reason in the `payout_requested` / `payout_completed` event payload, not on the payout transaction (0 promotions recorded on Chiuba-dev so far), the draw seed rule (deterministic from ids), and per-computation trust and behaviour history with `computed_at` (2,817 and 3,830 rows). Not retained: the inputs and ranked list at the moment of any decision, the candidates considered or rejected (and why) in a promotion, the successor ranking, the per-member contribution counters over time, and the rotation `evidence` column (empty for every rotation). **Conclusion:** Chiuba can reproduce the draw part exactly and approximate the score part from history tables by timestamp, but cannot prove *why* a member received a given position, nor why a given candidate was or was not promoted or chosen as leader, because no decision snapshot is stored and `group_members` counters are not versioned.

## 7. Dependencies

`payoutRanking.ts`, `payoutDraw.ts`, `rules.ts` (`rankPayoutOrder`, `early_payout`, `group_lead_transfer`), `payoutEngine.ts`, `groupMembership.ts`, `routes/groups.ts` (activate, leave), `trust.ts`, `groupBehavior.ts`, `groupCycles.ts`, `groupMigration`/`migrationTrustBoundary` (excludes migrated history), `groupRotation`/`rotationCredit`; tables `trust_engine(+_history)`, `group_behavior_metrics(+_history)`, `group_members`, `group_cycles`, `group_rotations`, `group_early_access_requests`. Tests: `ranking-tiebreak`, `ranking-measure-divergence`, `leader-removal-successor`, `migrated-promotion`, `activation-routes`, `rotation-completion`, `full-lifecycle-simulation`. Per CLAUDE.md these are **frozen** areas (Rule Engine, Trust, Group Behaviour, payout engine): any change needs a written impact analysis and explicit approval first.

## 8. Founder decisions required before any implementation

1. Should "contribution consistency" be one measure everywhere, and which (lifetime ratio, current streak, or a blend)? And should a brand-new member be neutral (0.5) or last (0)?
2. Should a missed contribution clear after catch-up (so promotion and eligibility stop treating a recovered member as defaulting), or stay permanent?
3. Should the very first payout slot(s) require a minimum trust or tenure, or is "everyone is equal at the start, the draw decides" the intended principle?
4. Should missing score rows be treated as neutral rather than 0?
5. Should leader/creator social-capital be allowed to improve payout rank?
6. Who should become leader on succession: the best payout rank, or a separate rule (tenure, trust, vote)?
7. Should Emergency Fund debt block promotion directly?
8. Do you want a stored decision snapshot (inputs, candidates, reasons) for every activation, promotion and succession?
9. Before Paid Early Access is ever enabled: which eligibility gate applies?

## 9. Recommended changes (not existing behaviour; none made, none to be made without approval)

Listed in priority order, smallest-risk first: (a) **add the decision snapshot** (append-only table written when a schedule is activated, a promotion swaps, or a successor is chosen: ranked inputs, eligibility results, draw seed) — additive, touches no scoring; (b) decide and document a single consistency definition, then change both callers together with tests; (c) treat missing score rows explicitly (neutral value) after the decision; (d) separate the succession ranking from payout ranking so migration side effects and payout concerns do not mix; (e) fix the "has ever missed" semantics only after decision 2; (f) add an eligibility gate to the Paid Early Access path before enabling it. Each would be an impact analysis plus approval under the freeze rules.


---
**Follow-up:** the deeper investigation of trust eligibility versus behaviour-based priority, with scenarios, a recommended layered architecture and the decision-snapshot design, is in [RANKING_AUDIT_PHASE4B.md](RANKING_AUDIT_PHASE4B.md). It corrects two points in this report (the activation composition rule is switched off; the per-cycle ledger does record recovery, unlike the counter).
